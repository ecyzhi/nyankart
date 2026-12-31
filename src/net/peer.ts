import { type DataConnection, Peer, type PeerJSOption } from 'peerjs'
import { cleanRoomCode, DEFAULT_ICE, describeConnectTimeout, type GuestConnectStage, hasTurnServer, parseIceServers } from './ice.ts'
import { makeRoomCode } from './protocol.ts'
import type { BrokerStatus, Channel, GuestTransport, HostTransport, PeerLink } from './transport.ts'

export { cleanRoomCode, describeConnectTimeout, parseIceServers }

const ROOM_PREFIX = 'nyankart-'
/** High stream ID avoids PeerJS's auto-assigned data channel IDs (0 and 1). */
const SIM_CHANNEL_ID = 7

/** Broker-only error types that should not tear down an already-established direct P2P data connection. */
const BROKER_ONLY_ERRORS = new Set(['network', 'disconnected', 'server-error', 'socket-error', 'socket-closed'])

const TURN_CACHE_MS = 10 * 60 * 1000
let cachedTurn: { servers: RTCIceServer[]; expiresAt: number } | null = null

function readTurnUrl(): string {
  const meta = (import.meta as unknown as { env?: Record<string, unknown> }).env
  const val = meta?.VITE_TURN_URL
  return typeof val === 'string' ? val.trim() : ''
}

/**
 * Loads optional short-lived TURN servers from VITE_TURN_URL (a backend/Worker credential endpoint),
 * always keeping default STUN servers so local/direct connections stay fast even if TURN fetch fails.
 */
async function resolveIceServers(): Promise<RTCIceServer[]> {
  const extra: RTCIceServer[] = []
  const turnUrl = readTurnUrl()
  if (turnUrl) {
    const now = Date.now()
    if (cachedTurn && cachedTurn.expiresAt > now) {
      extra.push(...cachedTurn.servers)
    } else if (typeof fetch === 'function') {
      const controller = typeof AbortController === 'function' ? new AbortController() : null
      const timer = controller ? setTimeout(() => controller.abort(), 4000) : null
      try {
        const res = await fetch(turnUrl, controller ? { signal: controller.signal } : undefined)
        if (res.ok) {
          const parsed = parseIceServers(await res.json())
          if (parsed.length) {
            cachedTurn = { servers: parsed, expiresAt: now + TURN_CACHE_MS }
            extra.push(...parsed)
          }
        }
      } catch { /* fall back to STUN-only */ } finally {
        if (timer !== null) clearTimeout(timer)
      }
    }
  }
  return [...DEFAULT_ICE, ...extra]
}

function peerOptions(iceServers: RTCIceServer[], extra?: PeerJSOption): PeerJSOption {
  return {
    debug: 1,
    config: { iceServers, iceCandidatePoolSize: 4 },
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

/** Opens a host peer on PeerJS under `nyankart-<CODE>` and auto-reconnects to the broker after mobile app switches. */
export async function createPeerHost(preferredCode?: string, options?: PeerJSOption): Promise<HostTransport> {
  const roomCode = cleanRoomCode(preferredCode ?? '') || makeRoomCode(5)
  const peerId = ROOM_PREFIX + roomCode
  const iceServers = options?.config?.iceServers ?? await resolveIceServers()

  return new Promise((resolve, reject) => {
    const peer = new Peer(peerId, peerOptions(iceServers, options))
    const joinCbs: ((p: PeerLink) => void)[] = []
    const msgCbs: ((peerId: string, channel: Channel, data: Uint8Array) => void)[] = []
    const dropCbs: ((peerId: string) => void)[] = []
    const brokerCbs: ((status: BrokerStatus) => void)[] = []
    const links = new Map<string, { conn: DataConnection; sim: RTCDataChannel | null }>()
    let settled = false
    let closed = false
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let backoffMs = 1000

    const emitBroker = (status: BrokerStatus) => {
      for (const cb of brokerCbs) cb(status)
    }

    const scheduleReconnect = (delayMs: number) => {
      if (closed || peer.destroyed || !peer.disconnected || reconnectTimer !== null) return
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        if (closed || peer.destroyed || !peer.disconnected) return
        // Wait for the user to return if the mobile OS has backgrounded the tab.
        if (typeof document !== 'undefined' && document.hidden) return
        try {
          peer.reconnect()
        } catch {
          backoffMs = Math.min(backoffMs * 2, 10000)
          scheduleReconnect(backoffMs)
        }
      }, delayMs)
    }

    // Mobile browsers suspend WebSockets when switching to WhatsApp/Messages to paste an invite link.
    // Reconnect immediately when returning to the tab or regaining network so the room code stays joinable.
    const onWake = () => {
      if (closed || peer.destroyed || !settled) return
      if (typeof document !== 'undefined' && document.hidden) return
      if (peer.disconnected) {
        if (reconnectTimer !== null) { clearTimeout(reconnectTimer); reconnectTimer = null }
        emitBroker('reconnecting')
        try {
          peer.reconnect()
        } catch {
          scheduleReconnect(1000)
        }
      }
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onWake)
    if (typeof addEventListener === 'function') addEventListener('online', onWake)

    const detachWake = () => {
      if (reconnectTimer !== null) { clearTimeout(reconnectTimer); reconnectTimer = null }
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onWake)
      if (typeof removeEventListener === 'function') removeEventListener('online', onWake)
    }

    const timeout = setTimeout(() => {
      if (settled) return
      settled = true
      detachWake()
      peer.destroy()
      reject(new Error('Could not reach the matchmaking broker. Check your connection and try again.'))
    }, 12000)

    peer.on('disconnected', () => {
      if (closed || !settled || peer.destroyed) return
      emitBroker('reconnecting')
      scheduleReconnect(backoffMs)
      backoffMs = Math.min(backoffMs * 2, 10000)
    })

    peer.on('error', err => {
      if (!settled) {
        settled = true
        clearTimeout(timeout)
        detachWake()
        peer.destroy()
        reject(new Error(err.type === 'unavailable-id' ? 'That room code is already in use. Try again.' : `Network error: ${err.message || err.type}`))
        return
      }
      if (!closed && peer.disconnected && !peer.destroyed) {
        emitBroker('reconnecting')
        scheduleReconnect(backoffMs)
        backoffMs = Math.min(backoffMs * 2, 10000)
      }
    })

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
          // PeerJS raw DataConnections ignore { flush: true }; delay tearing down the channel slightly so a final error flushes.
          close: () => { onDrop(); setTimeout(() => conn.close(), 120) },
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

    peer.on('open', () => {
      backoffMs = 1000
      if (reconnectTimer !== null) { clearTimeout(reconnectTimer); reconnectTimer = null }
      if (settled) {
        emitBroker('open')
        return
      }
      settled = true
      clearTimeout(timeout)

      resolve({
        roomCode,
        onJoin: cb => void joinCbs.push(cb),
        onMessage: cb => void msgCbs.push(cb),
        onDrop: cb => void dropCbs.push(cb),
        onBrokerStatus: cb => void brokerCbs.push(cb),
        close: () => {
          if (closed) return
          closed = true
          detachWake()
          for (const { conn, sim } of links.values()) { sim?.close(); conn.close() }
          links.clear()
          peer.destroy()
        },
      })
    })
  })
}

/**
 * Returns a HostTransport immediately with a room code while registering on PeerJS in the background.
 * Solo players can configure and start right away even if offline; friends can join as soon as the broker opens.
 */
export function createRoomHostTransport(preferredCode?: string, options?: PeerJSOption): HostTransport {
  let currentCode = cleanRoomCode(preferredCode ?? '') || makeRoomCode(5)
  let inner: HostTransport | null = null
  let status: BrokerStatus = 'connecting'
  let closed = false
  let attemptId = 0

  const joinCbs: ((p: PeerLink) => void)[] = []
  const msgCbs: ((peerId: string, channel: Channel, data: Uint8Array) => void)[] = []
  const dropCbs: ((peerId: string) => void)[] = []
  const brokerCbs: ((s: BrokerStatus) => void)[] = []
  const codeCbs: ((code: string) => void)[] = []

  const emitStatus = (next: BrokerStatus) => {
    status = next
    for (const cb of brokerCbs) cb(next)
  }

  const connect = (code: string, retriesLeft: number) => {
    if (closed) return
    const myAttempt = ++attemptId
    inner?.close()
    inner = null
    emitStatus('connecting')

    void createPeerHost(code, options).then(
      live => {
        if (closed || myAttempt !== attemptId) { live.close(); return }
        inner = live
        live.onJoin(p => { for (const cb of joinCbs) cb(p) })
        live.onMessage((pid, ch, data) => { for (const cb of msgCbs) cb(pid, ch, data) })
        live.onDrop(pid => { for (const cb of dropCbs) cb(pid) })
        live.onBrokerStatus?.(s => { if (!closed && myAttempt === attemptId) emitStatus(s) })
        emitStatus('open')
      },
      err => {
        if (closed || myAttempt !== attemptId) return
        const msg = err instanceof Error ? err.message : ''
        if (retriesLeft > 0 && /already in use/i.test(msg)) {
          currentCode = makeRoomCode(5)
          for (const cb of codeCbs) cb(currentCode)
          connect(currentCode, retriesLeft - 1)
          return
        }
        emitStatus('offline')
      },
    )
  }

  const onOnline = () => {
    if (!closed && status === 'offline') connect(currentCode, 1)
  }
  if (typeof addEventListener === 'function') addEventListener('online', onOnline)

  connect(currentCode, 2)

  return {
    get roomCode() { return currentCode },
    onJoin: cb => void joinCbs.push(cb),
    onMessage: cb => void msgCbs.push(cb),
    onDrop: cb => void dropCbs.push(cb),
    onBrokerStatus: cb => { brokerCbs.push(cb); cb(status) },
    onCodeChange: cb => void codeCbs.push(cb),
    reconnect: () => { if (!closed && (status === 'offline' || !inner)) connect(currentCode, 1) },
    close: () => {
      if (closed) return
      closed = true
      attemptId++
      if (typeof removeEventListener === 'function') removeEventListener('online', onOnline)
      inner?.close()
      inner = null
    },
  }
}

export interface ConnectGuestOptions {
  peerOptions?: PeerJSOption
  onProgress?: (status: string) => void
}

/** Connects a guest browser to the host's PeerJS room ID, retrying once if the host tab was briefly backgrounded. */
export async function connectPeerGuest(rawCode: string, opts: ConnectGuestOptions | PeerJSOption = {}): Promise<GuestTransport> {
  const code = cleanRoomCode(rawCode)
  if (!code) return Promise.reject(new Error('Enter a valid room code.'))
  const hostPeerId = ROOM_PREFIX + code
  const connectOpts: ConnectGuestOptions = 'onProgress' in opts || 'peerOptions' in opts
    ? opts as ConnectGuestOptions
    : { peerOptions: opts as PeerJSOption }
  const iceServers = connectOpts.peerOptions?.config?.iceServers ?? await resolveIceServers()
  const hasTurn = hasTurnServer(iceServers)
  const progress = (msg: string) => connectOpts.onProgress?.(msg)

  return new Promise((resolve, reject) => {
    const peer = new Peer(peerOptions(iceServers, connectOpts.peerOptions))
    const msgCbs: ((channel: Channel, data: Uint8Array) => void)[] = []
    const closeCbs: ((reason: string) => void)[] = []
    let settled = false
    let closed = false
    let conn: DataConnection | null = null
    let sim: RTCDataChannel | null = null
    let stage: GuestConnectStage = 'broker'
    let attempt = 0
    let retryTimer: ReturnType<typeof setTimeout> | null = null

    const clearTimers = () => {
      clearTimeout(timeout)
      if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null }
    }

    const fail = (message: string) => {
      if (settled) return
      settled = true
      clearTimers()
      conn?.close()
      peer.destroy()
      reject(new Error(message))
    }

    const notifyClose = (reason: string) => {
      if (closed) return
      closed = true
      clearTimers()
      sim?.close()
      conn?.close()
      peer.destroy()
      for (const cb of closeCbs) cb(reason)
    }

    const timeout = setTimeout(() => {
      fail(describeConnectTimeout(code, stage, hasTurn))
    }, 22000)

    const dial = (myId: string) => {
      if (settled || closed || peer.destroyed) return
      attempt++
      stage = 'offer'
      progress(attempt === 1 ? `Reaching host ${code}…` : `Waiting for host ${code} (retrying)…`)
      const activeConn = peer.connect(hostPeerId, { label: 'ctrl', reliable: true, serialization: 'raw' })
      conn = activeConn

      const pc = activeConn.peerConnection
      const markIce = () => {
        if (conn !== activeConn || settled || stage === 'ice') return
        stage = 'ice'
        if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null }
        progress(`Negotiating P2P link to ${code}…`)
      }
      if (pc) {
        pc.addEventListener('signalingstatechange', () => {
          if (pc.remoteDescription) markIce()
        })
      }

      // If the host didn't answer the first offer within 7 s (e.g. switching back from a messaging app), try once more.
      if (attempt === 1) {
        retryTimer = setTimeout(() => {
          retryTimer = null
          if (settled || closed || conn !== activeConn || stage !== 'offer') return
          if (activeConn.peerConnection?.remoteDescription) { markIce(); return }
          conn = null
          try { activeConn.close() } catch { /* ignore */ }
          dial(myId)
        }, 7000)
      }

      activeConn.on('open', () => {
        if (settled || conn !== activeConn) return
        settled = true
        clearTimers()
        sim = openSimChannel(activeConn, bytes => {
          for (const cb of msgCbs) cb('sim', bytes)
        })
        resolve({
          peerId: myId,
          send: (channel, data) => sendOn(activeConn, sim, channel, data),
          onMessage: cb => void msgCbs.push(cb),
          onClose: cb => void closeCbs.push(cb),
          close: () => notifyClose('Left the room.'),
        })
      })
      activeConn.on('data', data => {
        if (conn !== activeConn) return
        deliverBytes(data, bytes => {
          if (closed) return
          const ch = classifyInbound(bytes, 'ctrl')
          for (const cb of msgCbs) cb(ch, bytes)
        })
      })
      activeConn.on('close', () => {
        if (conn !== activeConn) return
        if (!settled) fail(`Room ${code} closed before joining.`)
        else notifyClose('Host ended the room.')
      })
      activeConn.on('error', () => {
        if (conn !== activeConn) return
        if (!settled) fail(describeConnectTimeout(code, stage, hasTurn))
        else notifyClose('Lost connection to host.')
      })
      activeConn.on('iceStateChanged', state => {
        if (conn !== activeConn) return
        if (state === 'checking' || state === 'connected' || state === 'completed') markIce()
        if (state === 'failed' || state === 'closed') {
          if (!settled) fail(describeConnectTimeout(code, 'ice', hasTurn))
          else notifyClose('Lost connection to host.')
        }
      })
    }

    peer.on('error', err => {
      if (!settled) {
        const msg = err.type === 'peer-unavailable'
          ? `Room ${code} was not found. Ask the host to keep Nyankart open or share a new link.`
          : `Could not connect (${err.message || err.type}).`
        fail(msg)
      } else if (!BROKER_ONLY_ERRORS.has(err.type)) {
        // Once the direct WebRTC data channel is open, ignore signaling-broker blips; conn events track the real link.
        notifyClose('Lost connection to host.')
      }
    })

    peer.on('open', myId => {
      if (settled || closed || attempt > 0) return
      dial(myId)
    })
  })
}
