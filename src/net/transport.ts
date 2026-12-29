/**
 * Two logical channels per peer connection:
 * - 'ctrl': reliable and ordered, for lobby changes, asset-ready handshake, and race events.
 * - 'sim': unreliable and unordered, for 60 Hz inputs and 30 Hz snapshots with no head-of-line blocking.
 */
export type Channel = 'ctrl' | 'sim'

export interface PeerLink {
  readonly id: string
  send(channel: Channel, data: Uint8Array): void
  close(): void
}

export type BrokerStatus = 'connecting' | 'open' | 'reconnecting' | 'offline'

export interface HostTransport {
  readonly roomCode: string
  onJoin(cb: (peer: PeerLink) => void): void
  onMessage(cb: (peerId: string, channel: Channel, data: Uint8Array) => void): void
  onDrop(cb: (peerId: string) => void): void
  /** Optional signaling-broker state updates so hosts see room connectivity and mobile reconnects. */
  onBrokerStatus?(cb: (status: BrokerStatus) => void): void
  /** Called if the broker had to pick a fresh room code before going online (e.g. code collision). */
  onCodeChange?(cb: (roomCode: string) => void): void
  /** Re-attempts connecting to the matchmaking broker after an offline failure. */
  reconnect?(): void
  close(): void
}

export interface GuestTransport {
  readonly peerId: string
  send(channel: Channel, data: Uint8Array): void
  onMessage(cb: (channel: Channel, data: Uint8Array) => void): void
  onClose(cb: (reason: string) => void): void
  close(): void
}
