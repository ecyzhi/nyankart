import type { Channel, GuestTransport, HostTransport, PeerLink } from './transport.ts'

export interface LinkProfile {
  /** One-way base latency, milliseconds. */
  latencyMs: number
  /** Maximum extra random delay added per packet, milliseconds. */
  jitterMs: number
  /** Drop probability (0-1) applied only to the unreliable 'sim' channel. */
  lossRate: number
}

interface Packet {
  deliverAt: number
  seq: number
  run: () => void
}

const DEFAULT_PROFILE: LinkProfile = { latencyMs: 40, jitterMs: 12, lossRate: 0 }

/**
 * In-memory transport for tests and local checks: simulates one-way latency, jitter, and unreliable packet loss
 * without touching the network or a browser.
 */
export class LoopbackNetwork {
  private seed: number
  private seq = 0
  private now = 0
  private queue: Packet[] = []
  private readonly hostJoin: ((peer: PeerLink) => void)[] = []
  private readonly hostMsg: ((peerId: string, channel: Channel, data: Uint8Array) => void)[] = []
  private readonly hostDrop: ((peerId: string) => void)[] = []
  private readonly peers = new Map<string, { profile: LinkProfile; guestMsg: ((c: Channel, d: Uint8Array) => void)[]; guestClose: ((r: string) => void)[]; open: boolean; lastCtrlAt: number }>()
  private closed = false
  readonly host: HostTransport

  constructor(roomCode = 'TEST01', seed = 1337) {
    this.seed = (Math.abs(Math.trunc(seed)) % 2147483646) + 1
    this.host = {
      roomCode,
      onJoin: cb => void this.hostJoin.push(cb),
      onMessage: cb => void this.hostMsg.push(cb),
      onDrop: cb => void this.hostDrop.push(cb),
      close: () => {
        if (this.closed) return
        this.closed = true
        for (const [id, p] of this.peers) {
          if (!p.open) continue
          p.open = false
          for (const cb of p.guestClose) cb('Host closed the room')
          this.peers.delete(id)
        }
      },
    }
  }

  private nextRandom() {
    this.seed = (this.seed * 48271) % 2147483647
    return this.seed / 2147483647
  }

  private schedule(profile: LinkProfile, channel: Channel, lastCtrlAt: { value: number }, run: () => void) {
    if (channel === 'sim' && profile.lossRate > 0 && this.nextRandom() < profile.lossRate) return
    let deliverAt = this.now + profile.latencyMs + this.nextRandom() * profile.jitterMs
    // Reliable control messages stay in order even when jitter varies.
    if (channel === 'ctrl') {
      deliverAt = Math.max(deliverAt, lastCtrlAt.value)
      lastCtrlAt.value = deliverAt
    }
    this.queue.push({ deliverAt, seq: ++this.seq, run })
  }

  connect(peerId: string, profile: Partial<LinkProfile> = {}): GuestTransport {
    const p: LinkProfile = { ...DEFAULT_PROFILE, ...profile }
    const entry = { profile: p, guestMsg: [] as ((c: Channel, d: Uint8Array) => void)[], guestClose: [] as ((r: string) => void)[], open: true, lastCtrlAt: 0 }
    const upCtrl = { value: 0 }, downCtrl = { value: 0 }
    this.peers.set(peerId, entry)

    const drop = (reason: string, notifyHost: boolean, notifyGuest: boolean) => {
      if (!entry.open) return
      entry.open = false
      if (notifyHost) for (const cb of this.hostDrop) cb(peerId)
      if (notifyGuest) for (const cb of entry.guestClose) cb(reason)
    }

    const link: PeerLink = {
      id: peerId,
      send: (channel, data) => {
        const copy = new Uint8Array(data)
        this.schedule(entry.profile, channel, downCtrl, () => {
          if (!entry.open || this.closed) return
          for (const cb of entry.guestMsg) cb(channel, copy)
        })
      },
      close: () => {
        // Flush any already-queued reliable control messages (e.g. "room is full") before closing.
        this.schedule(entry.profile, 'ctrl', downCtrl, () => drop('Removed by host', false, true))
      },
    }

    const guest: GuestTransport = {
      peerId,
      send: (channel, data) => {
        const copy = new Uint8Array(data)
        this.schedule(entry.profile, channel, upCtrl, () => {
          if (!entry.open || this.closed) return
          for (const cb of this.hostMsg) cb(peerId, channel, copy)
        })
      },
      onMessage: cb => void entry.guestMsg.push(cb),
      onClose: cb => void entry.guestClose.push(cb),
      close: () => drop('Disconnected', true, false),
    }

    for (const cb of this.hostJoin) cb(link)
    return guest
  }

  /** Simulates an abrupt network drop on one guest without changing the host. */
  sever(peerId: string) {
    const entry = this.peers.get(peerId)
    if (!entry || !entry.open) return
    entry.open = false
    for (const cb of this.hostDrop) cb(peerId)
    for (const cb of entry.guestClose) cb('Connection lost')
  }

  /** Advances virtual clock to `nowMs`, delivering packets and any replies they trigger in timestamp order. */
  flush(nowMs: number) {
    const target = Math.max(this.now, nowMs)
    while (this.queue.length > 0) {
      this.queue.sort((a, b) => a.deliverAt - b.deliverAt || a.seq - b.seq)
      if (this.queue[0].deliverAt > target) break
      const pkt = this.queue.shift()!
      this.now = Math.max(this.now, pkt.deliverAt)
      pkt.run()
    }
    this.now = target
  }

  get timeMs() { return this.now }
}
