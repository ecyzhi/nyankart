export const DEFAULT_ICE: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
]

export type GuestConnectStage = 'broker' | 'offer' | 'ice'

export function cleanRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)
}

/** Accepts either a raw RTCIceServer[] (e.g. Metered REST API) or { iceServers: [...] } (e.g. Cloudflare Realtime TURN). */
export function parseIceServers(raw: unknown): RTCIceServer[] {
  const list = Array.isArray(raw)
    ? raw
    : (raw && typeof raw === 'object' && Array.isArray((raw as { iceServers?: unknown }).iceServers))
      ? (raw as { iceServers: unknown[] }).iceServers
      : []
  const out: RTCIceServer[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const urls = typeof rec.urls === 'string'
      ? rec.urls
      : Array.isArray(rec.urls) && rec.urls.every(u => typeof u === 'string')
        ? rec.urls as string[]
        : null
    if (!urls || (Array.isArray(urls) && urls.length === 0)) continue
    const entry: RTCIceServer = { urls }
    if (typeof rec.username === 'string') entry.username = rec.username
    if (typeof rec.credential === 'string') entry.credential = rec.credential
    out.push(entry)
  }
  return out
}

/** True when at least one TURN/TURNS relay server is present for symmetric NAT / 4G traversal. */
export function hasTurnServer(servers: readonly RTCIceServer[]): boolean {
  return servers.some(s => (Array.isArray(s.urls) ? s.urls : [s.urls]).some(u => /^turns?:/i.test(u)))
}

/** Explains clearly why a guest timed out, separating an unanswered host tab from a NAT/firewall block. */
export function describeConnectTimeout(code: string, stage: GuestConnectStage, hasTurn: boolean): string {
  if (stage === 'broker') {
    return 'Could not reach the matchmaking server. Check your internet connection and try again.'
  }
  if (stage === 'offer') {
    return `Room ${code} did not answer. Ask the host to keep Nyankart open on screen, then tap Join again.`
  }
  return hasTurn
    ? `Could not finish the WebRTC link to room ${code}. Ask the host if the room is still open and try again.`
    : `Mobile/Wi-Fi firewall blocked direct P2P to room ${code}. Try putting both devices on the same Wi-Fi, or configure a TURN relay for 4G/5G play.`
}
