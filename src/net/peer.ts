import { type DataConnection, Peer, type PeerJSOption } from 'peerjs'
import { makeRoomCode } from './protocol.ts'
import type { Channel, GuestTransport, HostTransport, PeerLink } from './transport.ts'

const ROOM_PREFIX = 'nyankart-'
/** High stream ID avoids PeerJS's auto-assigned data channel IDs (0 and 1). */
const SIM_CHANNEL_ID = 7

const DEFAULT_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

function peerOptions(extra?: PeerJSOption): PeerJSOption {
  return {
    debug: 1,
    config: { iceServers: DEFAULT_ICE },
    ...extra,
  }
}

function deliverBytes(data: unknown, cb: (bytes: Uint8Array) => void) {
  if (data instanceof Uint8Array) { cb(data); return }
  if (data instanceof ArrayBuffer) { cb(new Uint8Array(data)); return }
  if (ArrayBuffer.isView(data)) { cb(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)); return }
  if (typeof data === 'string') { cb(new TextEncoder().encode(data)); return }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    void data.arrayBuffer().then(buf => cb(new Uint8Array(buf)))
  }
}

/**
 * Opens an unordered, zero-retransmit RTCDataChannel on PeerJS's already-negotiated PeerConnection
 * so inputs and snapshots travel without head-of-line blocking or an extra ICE handshake.
 */
function openSimChannel(conn: DataConnection, onSimData: (bytes: Uint8Array) => void): RTCDataChannel | null {
  const pc = conn.peerConnection
  if (!pc) return null
  try {
    const dc = pc.createDataChannel('sim', { negotiated: true, id: SIM_CHANNEL_ID, ordered: false, maxRetransmits: 0 })
    dc.binaryType = 'arraybuffer'
    dc.onmessage = e => deliverBytes(e.data, onSimData)
    return dc
  } catch {
    return null
  }
}

/** Sends bytes over the unreliable sim channel when open, falling back to ctrl only while sim is warming up. */
function sendOn(conn: DataConnection, sim: RTCDataChannel | null, channel: Channel, data: Uint8Array) {
  if (channel === 'sim' && sim && sim.readyState === 'open') {
    try {
      sim.send(data.slice().buffer)
      return
    } catch { /* fall through if buffer full or closing */ }
  }
  if (!conn.open) return
  try {
    conn.send(data.slice().buffer)
  } catch { /* connection closing */ }
}

function classifyInbound(bytes: Uint8Array, channel: Channel): Channel {
  // Binary sim packets start with 1 (input) or 2 (snapshot); JSON ctrl messages start with '{' (123).
  if (channel === 'ctrl' && bytes.byteLength > 0 && (bytes[0] === 1 || bytes[0] === 2)) return 'sim'
  return channel
}

export function cleanRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

/** Opens a host peer on PeerJS under `nyankart-<CODE>` and accepts star connections from guests. */
export function createPeerHost(preferredCode?: string, options?: PeerJSOption): Promise<HostTransport> {
  const roomCode = cleanRoomCode(preferredCode ?? '') || makeRoomCode(6)
  const peerId = ROOM_PREFIX + roomCode

  return new Promise((resolve, reject) => {
    const peer = new Peer(peerId, peerOptions(options))
    const joinCbs: ((p: PeerLink) => void)[] = []
    const msgCbs: ((peerId: string, channel: Channel, data: Uint8Array) => void)[] = []
    const dropCbs: ((peerId: string) => void)[] = []
    const links = new Map<string, { conn: DataConnection; sim: RTCDataChannel | null }>()
    let settled = false
    let closed = false

    const timeout = setTimeout(() => {
      if (settled) return
      settled = true
      peer.destroy()
      reject(new Error('Could not reach the matchmaking broker. Check your connection and try again.'))
    }, 12000)

    peer.on('error', err => {
      if (!settled) {
        settled = true
        clearTimeout(timeout)
        peer.destroy()
        reject(new Error(err.type === 'unavailable-id' ? 'That room code is already in use. Try again.' : `Network error: ${err.message || err.type}`))
      }
    })

    peer.on('open', () => {
      if (settled) return
      settled = true
      clearTimeout(timeout)

      peer.on('connection', conn => {
        if (closed) { conn.close(); return }
        let sim: RTCDataChannel | null = null
        let dropped = false
        const id = conn.peer

        const onDrop = () => {
          if (dropped) return
          dropped = true
          links.delete(id)
          sim?.close()
          for (const cb of dropCbs) cb(id)
        }

        const attach = () => {
          if (dropped || closed) return
          sim = openSimChannel(conn, bytes => {
            for (const cb of msgCbs) cb(id, 'sim', bytes)
          })
          links.set(id, { conn, sim })
          const link: PeerLink = {
            id,
            send: (channel, data) => sendOn(conn, sim, channel, data),
            close: () => { conn.close({ flush: true }); onDrop() },
          }
          for (const cb of joinCbs) cb(link)
        }

        conn.on('open', attach)
        conn.on('data', data => {
          deliverBytes(data, bytes => {
            if (dropped) return
            const ch = classifyInbound(bytes, 'ctrl')
            for (const cb of msgCbs) cb(id, ch, bytes)
          })
        })
        conn.on('close', onDrop)
        conn.on('error', onDrop)
        conn.on('iceStateChanged', state => {
          if (state === 'failed' || state === 'closed') onDrop()
        })
      })

      resolve({
        roomCode,
        onJoin: cb => void joinCbs.push(cb),
        onMessage: cb => void msgCbs.push(cb),
        onDrop: cb => void dropCbs.push(cb),
        close: () => {
          if (closed) return
          closed = true
          for (const { conn, sim } of links.values()) { sim?.close(); conn.close() }
          links.clear()
          peer.destroy()
        },
      })
    })
  })
}

/** Connects a guest browser directly to the host's PeerJS room ID. */
export function connectPeerGuest(rawCode: string, options?: PeerJSOption): Promise<GuestTransport> {
  const code = cleanRoomCode(rawCode)
  if (!code) return Promise.reject(new Error('Enter a valid room code.'))
  const hostPeerId = ROOM_PREFIX + code

  return new Promise((resolve, reject) => {
    const peer = new Peer(peerOptions(options))
    const msgCbs: ((channel: Channel, data: Uint8Array) => void)[] = []
    const closeCbs: ((reason: string) => void)[] = []
    let settled = false
    let closed = false
    let conn: DataConnection | null = null
    let sim: RTCDataChannel | null = null

    const fail = (message: string) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      peer.destroy()
      reject(new Error(message))
    }

    const notifyClose = (reason: string) => {
      if (closed) return
      closed = true
      sim?.close()
      conn?.close()
      peer.destroy()
      for (const cb of closeCbs) cb(reason)
    }

    const timeout = setTimeout(() => {
      fail(`Could not connect to room ${code}. Ask the host if the room is still open (strict Wi-Fi/mobile networks can also block direct P2P).`)
    }, 15000)

    peer.on('error', err => {
      if (!settled) {
        const msg = err.type === 'peer-unavailable'
          ? `Room ${code} was not found. Check the code or ask the host for a new link.`
          : `Could not connect (${err.message || err.type}).`
        fail(msg)
      } else {
        notifyClose('Lost connection to host.')
      }
    })

    peer.on('open', myId => {
      conn = peer.connect(hostPeerId, { label: 'ctrl', reliable: true, serialization: 'raw' })
      conn.on('open', () => {
        if (settled || !conn) return
        settled = true
        clearTimeout(timeout)
        sim = openSimChannel(conn, bytes => {
          for (const cb of msgCbs) cb('sim', bytes)
        })
        const activeConn = conn
        resolve({
          peerId: myId,
          send: (channel, data) => sendOn(activeConn, sim, channel, data),
          onMessage: cb => void msgCbs.push(cb),
          onClose: cb => void closeCbs.push(cb),
          close: () => notifyClose('Left the room.'),
        })
      })
      conn.on('data', data => {
        deliverBytes(data, bytes => {
          if (closed) return
          const ch = classifyInbound(bytes, 'ctrl')
          for (const cb of msgCbs) cb(ch, bytes)
        })
      })
      conn.on('close', () => {
        if (!settled) fail(`Room ${code} closed before joining.`)
        else notifyClose('Host ended the room.')
      })
      conn.on('error', () => {
        if (!settled) fail(`Could not connect to room ${code}.`)
        else notifyClose('Lost connection to host.')
      })
      conn.on('iceStateChanged', state => {
        if (state === 'failed' || state === 'closed') {
          if (!settled) fail(`Direct WebRTC connection to room ${code} failed (blocked by network firewall/NAT).`)
          else notifyClose('Lost connection to host.')
        }
      })
    })
  })
}
