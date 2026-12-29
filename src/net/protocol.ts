import { clamp } from '../sim/math.ts'
import type { RaceEvent } from '../sim/race.ts'
import type { KartInput, KartState, RivalLevel } from '../sim/types.ts'

/** Send snapshots every 60 Hz sim tick (~20 KB/s per guest) to cut remote interpolation lag in half for closer bumps. */
export const SNAPSHOT_EVERY = 1
/** Pack this many recent inputs in each packet so single lost datagrams never starve the host's jitter buffer. */
export const REDUNDANT_INPUTS = 4

export type RoomPhase = 'lobby' | 'loading' | 'racing' | 'results'

export interface LobbyPlayer {
  id: string
  name: string
  cat: string
  host: boolean
  ready: boolean
  connected: boolean
}

export interface LobbyState {
  roomCode: string
  phase: RoomPhase
  trackId: string
  /** Max player slots in the room (1 to 6). Cannot be lowered below the current number of players. */
  maxPlayers: number
  /** Difficulty of bots that auto-fill empty slots on race start, or 'none' to start without bots. */
  bots: 'none' | RivalLevel
  /** Whether off-track, wrong-way, or missed-checkpoint drivers auto-reset after 3 seconds. */
  autoReset: boolean
  players: LobbyPlayer[]
}

export interface RaceSlotInfo {
  cat: string
  name: string
  skill: number
  lane: number
  bot: boolean
  human: boolean
  slot: number
  peerId: string | null
}

export interface Standing {
  racer: number
  cat: string
  name: string
  place: number
  finished: boolean
  finishTime: number
  bestLap: number
  bot: boolean
  human: boolean
}

export type CtrlMsg =
  | { type: 'hello'; name: string; cat: string; token: string }
  | { type: 'rename'; name: string }
  | { type: 'pick'; cat: string }
  | { type: 'ready'; ready: boolean }
  | { type: 'loaded'; raceId: number }
  | { type: 'ping'; sentAt: number }
  | { type: 'welcome'; peerId: string; roomCode: string; lobby: LobbyState }
  | { type: 'lobby'; lobby: LobbyState }
  | { type: 'load'; raceId: number; trackId: string; level: RivalLevel; autoReset: boolean; seed: number; myIndex: number; entries: RaceSlotInfo[] }
  | { type: 'start'; raceId: number; serverTick: number }
  | { type: 'event'; tick: number; events: RaceEvent[] }
  | { type: 'dnf'; secondsLeft: number }
  | { type: 'results'; raceId: number; standings: Standing[] }
  | { type: 'pong'; sentAt: number; serverTick: number; serverNow: number }
  | { type: 'error'; message: string }

export interface RacerSnap {
  x: number; y: number; z: number
  heading: number; speed: number; slide: number
  steer: number; turnRate: number; driftSide: number
  grounded: boolean; bot: boolean; finished: boolean; offTrack: boolean; missed: boolean; wrongWay: boolean
  boostTime: number; bounce: number; groundPitch: number; groundRoll: number
  lap: number; nextGate: number; place: number; raceTime: number; autoReset: number
}

export interface SnapshotPacket {
  serverTick: number
  lastAckTick: number
  countdownTicks: number
  dnfTicks: number
  myIndex: number
  owner: KartState
  racers: RacerSnap[]
}

export interface InputPacket {
  latestTick: number
  inputs: KartInput[]
}

const enc = new TextEncoder(), dec = new TextDecoder()

export const encodeCtrl = (msg: CtrlMsg): Uint8Array => enc.encode(JSON.stringify(msg))

export function decodeCtrl(data: Uint8Array): CtrlMsg | null {
  try {
    const parsed = JSON.parse(dec.decode(data))
    return parsed && typeof parsed === 'object' && typeof parsed.type === 'string' ? (parsed as CtrlMsg) : null
  } catch {
    return null
  }
}

const PKT_INPUT = 1
const PKT_SNAP = 2
const INPUT_HEADER = 6
const INPUT_STRIDE = 5
const SNAP_HEADER = 15
const OWNER_BYTES = 74
const RACER_BYTES = 40

/** Clamps untrusted remote inputs so no client can inject out-of-range gas or steer. */
export function sanitizeInput(raw: KartInput): KartInput {
  const gas = Number.isFinite(raw.gas) ? clamp(raw.gas, -1, 1) : 0
  const steer = Number.isFinite(raw.steer) ? clamp(raw.steer, -1, 1) : 0
  return { gas, steer, drift: !!raw.drift, reset: !!raw.reset }
}

/** Encodes the latest tick plus up to 8 recent redundant inputs in chronological order (oldest first). */
export function encodeInputs(latestTick: number, inputs: KartInput[]): Uint8Array {
  const count = Math.min(8, inputs.length)
  const slice = inputs.slice(inputs.length - count)
  const buf = new ArrayBuffer(INPUT_HEADER + count * INPUT_STRIDE)
  const v = new DataView(buf)
  v.setUint8(0, PKT_INPUT)
  v.setUint32(1, latestTick >>> 0, true)
  v.setUint8(5, count)
  let o = INPUT_HEADER
  for (const inp of slice) {
    v.setInt16(o, Math.round(clamp(inp.gas, -1, 1) * 32767), true)
    v.setInt16(o + 2, Math.round(clamp(inp.steer, -1, 1) * 32767), true)
    v.setUint8(o + 4, (inp.drift ? 1 : 0) | (inp.reset ? 2 : 0))
    o += INPUT_STRIDE
  }
  return new Uint8Array(buf)
}

export function decodeInputs(data: Uint8Array): InputPacket | null {
  if (data.byteLength < INPUT_HEADER) return null
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (v.getUint8(0) !== PKT_INPUT) return null
  const latestTick = v.getUint32(1, true)
  const count = v.getUint8(5)
  if (count === 0 || count > 8 || data.byteLength < INPUT_HEADER + count * INPUT_STRIDE) return null
  const inputs: KartInput[] = []
  let o = INPUT_HEADER
  for (let i = 0; i < count; i++) {
    const flags = v.getUint8(o + 4)
    inputs.push({
      gas: clamp(v.getInt16(o, true) / 32767, -1, 1),
      steer: clamp(v.getInt16(o + 2, true) / 32767, -1, 1),
      drift: (flags & 1) !== 0,
      reset: (flags & 2) !== 0,
    })
    o += INPUT_STRIDE
  }
  return { latestTick, inputs }
}

/**
 * Packs an authoritative snapshot: full physics KartState for the receiving player (for lossless reconciliation)
 * plus compact quantized poses for every racer (for interpolation, dead reckoning, HUD, and audio).
 */
export function encodeSnapshot(s: SnapshotPacket): Uint8Array {
  const n = s.racers.length
  const buf = new ArrayBuffer(SNAP_HEADER + OWNER_BYTES + n * RACER_BYTES)
  const v = new DataView(buf)
  v.setUint8(0, PKT_SNAP)
  v.setUint32(1, s.serverTick >>> 0, true)
  v.setUint32(5, s.lastAckTick >>> 0, true)
  v.setUint16(9, clamp(s.countdownTicks, 0, 65535), true)
  v.setUint16(11, clamp(s.dnfTicks, 0, 65535), true)
  v.setUint8(13, s.myIndex)
  v.setUint8(14, n)

  let o = SNAP_HEADER
  const k = s.owner
  const ownerFloats = [
    k.x, k.y, k.z, k.heading, k.speed, k.slide, k.fallSpeed, k.steer, k.turnRate,
    k.driftTime, k.boostTime, k.groundPitch, k.groundRoll, k.bounce, k.trappedTime,
    k.freeX, k.freeY, k.freeZ,
  ]
  for (const f of ownerFloats) { v.setFloat32(o, f, true); o += 4 }
  v.setInt8(o++, clamp(Math.trunc(k.driftSide), -1, 1))
  v.setUint8(o++, k.grounded ? 1 : 0)

  for (const r of s.racers) {
    v.setFloat32(o, r.x, true); o += 4
    v.setFloat32(o, r.y, true); o += 4
    v.setFloat32(o, r.z, true); o += 4
    v.setFloat32(o, r.heading, true); o += 4
    v.setFloat32(o, r.speed, true); o += 4
    v.setFloat32(o, r.slide, true); o += 4
    v.setFloat32(o, r.raceTime, true); o += 4
    v.setInt8(o++, Math.round(clamp(r.steer, -1, 1) * 127))
    v.setInt8(o++, Math.round(clamp(r.turnRate / 180, -1, 1) * 127))
    v.setInt8(o++, clamp(Math.trunc(r.driftSide), -1, 1))
    v.setUint8(o++, (r.grounded ? 1 : 0) | (r.bot ? 2 : 0) | (r.finished ? 4 : 0) | (r.offTrack ? 8 : 0) | (r.missed ? 16 : 0) | (r.wrongWay ? 32 : 0))
    v.setUint8(o++, Math.round(clamp(r.boostTime / 2.55, 0, 1) * 255))
    v.setUint8(o++, Math.round(clamp(r.bounce, 0, 1) * 255))
    v.setInt8(o++, Math.round(clamp(r.groundPitch, -90, 90)))
    v.setInt8(o++, Math.round(clamp(r.groundRoll, -90, 90)))
    v.setUint8(o++, clamp(r.lap, 0, 255))
    v.setUint8(o++, clamp(r.nextGate, 0, 255))
    v.setUint8(o++, clamp(r.place, 0, 255))
    v.setUint8(o++, Math.round(clamp(r.autoReset / 5.1, 0, 1) * 255))
  }
  return new Uint8Array(buf)
}

export function decodeSnapshot(data: Uint8Array): SnapshotPacket | null {
  if (data.byteLength < SNAP_HEADER + OWNER_BYTES) return null
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (v.getUint8(0) !== PKT_SNAP) return null
  const serverTick = v.getUint32(1, true)
  const lastAckTick = v.getUint32(5, true)
  const countdownTicks = v.getUint16(9, true)
  const dnfTicks = v.getUint16(11, true)
  const myIndex = v.getUint8(13)
  const n = v.getUint8(14)
  if (n === 0 || n > 12 || data.byteLength < SNAP_HEADER + OWNER_BYTES + n * RACER_BYTES) return null

  let o = SNAP_HEADER
  const f = () => { const val = v.getFloat32(o, true); o += 4; return val }
  const x = f(), y = f(), z = f(), heading = f(), speed = f(), slide = f(), fallSpeed = f(), steer = f(), turnRate = f()
  const driftTime = f(), boostTime = f(), groundPitch = f(), groundRoll = f(), bounce = f(), trappedTime = f()
  const freeX = f(), freeY = f(), freeZ = f()
  const driftSide = v.getInt8(o++)
  const grounded = v.getUint8(o++) !== 0
  const owner: KartState = {
    x, y, z, heading, speed, slide, fallSpeed, steer, turnRate, driftSide, driftTime, boostTime,
    grounded, groundPitch, groundRoll, bounce, trappedTime, freeX, freeY, freeZ,
  }

  const racers: RacerSnap[] = []
  for (let i = 0; i < n; i++) {
    const rx = f(), ry = f(), rz = f(), rHeading = f(), rSpeed = f(), rSlide = f(), raceTime = f()
    const rSteer = v.getInt8(o++) / 127
    const rTurnRate = (v.getInt8(o++) / 127) * 180
    const rDriftSide = v.getInt8(o++)
    const flags = v.getUint8(o++)
    const rBoost = (v.getUint8(o++) / 255) * 2.55
    const rBounce = v.getUint8(o++) / 255
    const rPitch = v.getInt8(o++)
    const rRoll = v.getInt8(o++)
    const lap = v.getUint8(o++)
    const nextGate = v.getUint8(o++)
    const place = v.getUint8(o++)
    const autoReset = (v.getUint8(o++) / 255) * 5.1
    racers.push({
      x: rx, y: ry, z: rz, heading: rHeading, speed: rSpeed, slide: rSlide, raceTime,
      steer: rSteer, turnRate: rTurnRate, driftSide: rDriftSide,
      grounded: (flags & 1) !== 0, bot: (flags & 2) !== 0, finished: (flags & 4) !== 0,
      offTrack: (flags & 8) !== 0, missed: (flags & 16) !== 0, wrongWay: (flags & 32) !== 0,
      boostTime: rBoost, bounce: rBounce, groundPitch: rPitch, groundRoll: rRoll,
      lap, nextGate, place, autoReset,
    })
  }
  return { serverTick, lastAckTick, countdownTicks, dnfTicks, myIndex, owner, racers }
}

/** Room code generator avoiding look-alike characters (0/O, 1/I/L). */
export function makeRoomCode(length = 6): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let out = ''
  for (let i = 0; i < length; i++) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}
