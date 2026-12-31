import { createKart, forward, right, STEP, stepKart } from '../sim/kart.ts'
import { approach, clamp, DEG, lerp, wrapAngle } from '../sim/math.ts'
import { bumpPair, type Course, type RaceEvent } from '../sim/race.ts'
import { gridPlace, startPlace } from '../sim/track.ts'
import type { KartInput, KartState, KartTuning, RivalLevel } from '../sim/types.ts'
import {
  type CtrlMsg, decodeCtrl, decodeSnapshot, encodeCtrl, encodeInputs,
  type LobbyState, type RacerSnap, type RaceSlotInfo, REDUNDANT_INPUTS,
  sanitizeInput, type SnapshotPacket, type Standing,
} from './protocol.ts'
import type { Channel, GuestTransport } from './transport.ts'

export interface GuestCallbacks {
  onWelcome?: (peerId: string, lobby: LobbyState) => void
  onLobby?: (lobby: LobbyState) => void
  onLoad?: (raceId: number, trackId: string, level: RivalLevel, entries: RaceSlotInfo[], myIndex: number) => void
  onStart?: (raceId: number, myIndex: number) => void
  onEvents?: (events: RaceEvent[]) => void
  onDnf?: (secondsLeft: number) => void
  onResults?: (standings: Standing[]) => void
  onError?: (message: string) => void
  onClose?: (reason: string) => void
}

interface PendingInput {
  tick: number
  input: KartInput
}

interface TimedSnap {
  time: number
  racers: RacerSnap[]
}

/** Lead the host by 3 ticks (50 ms) beyond full-RTT so inputs land in the jitter buffer before the tick runs. */
const LEAD_TICKS = 3
/** Delay remote karts by 75 ms (~4.5 ticks at 60 Hz) so mobile Wi-Fi/WebRTC jitter doesn't trigger dead-reckoning snaps. */
const INTERP_DELAY = 0.075
/** Cap dead reckoning during packet stalls so a lagging kart never flies through walls. */
const MAX_EXTRAP = 0.15
/** Cap forward projection of remote karts used for local bump prediction (250 ms). */
const MAX_REMOTE_PREDICT_TICKS = 15
const TELEPORT_SNAP = 2.0

function snapToKart(r: RacerSnap): KartState {
  return {
    x: r.x, y: r.y, z: r.z, heading: r.heading, speed: r.speed, slide: r.slide, fallSpeed: 0,
    steer: r.steer, turnRate: r.turnRate, driftSide: r.driftSide, driftTime: 0, boostTime: r.boostTime,
    grounded: r.grounded, groundPitch: r.groundPitch, groundRoll: r.groundRoll, bounce: r.bounce,
    trappedTime: 0, freeX: r.x, freeY: r.y, freeZ: r.z,
  }
}

function interpolateSnap(a: RacerSnap, b: RacerSnap, t: number, spanSec: number): KartState {
  // Scale the teleport cutoff by elapsed snapshot time so normal driving across dropped packets still interpolates.
  const maxTravel = Math.max(2.5, spanSec * 40 + 1.5)
  if (Math.hypot(b.x - a.x, b.z - a.z) > maxTravel) return snapToKart(b)
  return {
    x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t),
    heading: a.heading + wrapAngle(b.heading - a.heading) * t,
    speed: lerp(a.speed, b.speed, t), slide: lerp(a.slide, b.slide, t), fallSpeed: 0,
    steer: lerp(a.steer, b.steer, t), turnRate: lerp(a.turnRate, b.turnRate, t),
    driftSide: t < 0.5 ? a.driftSide : b.driftSide, driftTime: 0,
    boostTime: lerp(a.boostTime, b.boostTime, t), grounded: t < 0.5 ? a.grounded : b.grounded,
    groundPitch: lerp(a.groundPitch, b.groundPitch, t), groundRoll: lerp(a.groundRoll, b.groundRoll, t),
    bounce: lerp(a.bounce, b.bounce, t), trappedTime: 0, freeX: b.x, freeY: b.y, freeZ: b.z,
  }
}

/** Advances a temporary remote kart pose by one fixed tick for local bump prediction. */
function stepRemoteKart(k: KartState, tuning: KartTuning) {
  k.heading += k.turnRate * DEG * STEP
  const f = forward(k.heading), s = right(k.heading)
  k.x += (f.x * k.speed + s.x * k.slide) * STEP
  k.z += (f.z * k.speed + s.z * k.slide) * STEP
  // Gently damp yaw and slide so projected opponents don't spiral on corners over high ping.
  k.slide = approach(k.slide, 0, STEP, tuning.grip)
  k.turnRate = approach(k.turnRate, 0, STEP, 2.5)
}

/** Projects a remote kart forward from its last known velocity and turn rate when snapshots stall. */
function deadReckon(r: RacerSnap, dt: number): KartState {
  const step = clamp(dt, 0, MAX_EXTRAP)
  const heading = r.heading + r.turnRate * DEG * step
  const midHeading = r.heading + r.turnRate * DEG * step * 0.5
  const f = forward(midHeading), s = right(midHeading)
  const x = r.x + (f.x * r.speed + s.x * r.slide) * step
  const z = r.z + (f.z * r.speed + s.z * r.slide) * step
  return {
    ...snapToKart(r), x, z, heading,
    boostTime: Math.max(0, r.boostTime - step),
    bounce: Math.max(0, r.bounce - step * 4),
  }
}

/**
 * Guest multiplayer controller: runs client-side prediction + server reconciliation for the local kart,
 * prediction smoothing on visual residuals, and snapshot interpolation + capped dead reckoning for remote karts.
 */
export class RaceGuest {
  readonly transport: GuestTransport
  private readonly cb: GuestCallbacks
  private readonly token: string
  lobby: LobbyState | null = null
  peerId = ''
  myIndex = 0
  entries: RaceSlotInfo[] = []
  countdown = 3
  dnfSeconds = 0
  rttMs = 0
  /** True for one frame after a hard teleport (>2 m) so the chase camera snaps behind the kart. */
  cameraSnapPending = false
  /** Cumulative prediction corrections applied; exposed for diagnostics and tests. */
  reconciliations = 0
  lastCorrectionMetres = 0

  private course: Course | null = null
  private raceId = 0
  private active = false
  private predictedTick = 0
  private clock = 0
  private clockBias = 0
  private lastServerTick = -1
  private lastPingAt = -10000
  private owner!: KartState
  private prevOwner!: KartState
  private ownerFinished = false
  private ownerBot = false
  private lastRenderedSelf: KartState | null = null
  private pending: PendingInput[] = []
  private recent: KartInput[] = []
  private errX = 0; private errY = 0; private errZ = 0; private errH = 0
  private bumpPunchTime = 0
  private predictedOthers: KartState[] = []
  private remotePredTicks = 0
  private history: TimedSnap[] = []
  private latestRacers: RacerSnap[] = []
  private remoteRenderTime = -1
  private closed = false

  constructor(transport: GuestTransport, name: string, preferredCat: string, token: string, cb: GuestCallbacks = {}) {
    this.transport = transport
    this.cb = cb
    this.token = token
    transport.onMessage((channel, data) => this.handleMessage(channel, data))
    transport.onClose(reason => {
      if (this.closed) return
      this.closed = true
      this.active = false
      this.cb.onClose?.(reason)
    })
    this.sendCtrl({ type: 'hello', name, cat: preferredCat, token: this.token })
  }

  get racing() { return this.active }
  get currentSnaps(): readonly RacerSnap[] { return this.latestRacers }
  get ownerKart(): KartState | null { return this.owner ?? null }

  private sendCtrl(msg: CtrlMsg) {
    if (!this.closed) this.transport.send('ctrl', encodeCtrl(msg))
  }

  rename(name: string) { this.sendCtrl({ type: 'rename', name }) }
  pickCat(cat: string) { this.sendCtrl({ type: 'pick', cat }) }
  setReady(ready: boolean) { this.sendCtrl({ type: 'ready', ready }) }

  /** Signals the host that this browser has built the track's collision world and is ready for countdown. */
  notifyLoaded(raceId: number, course: Course) {
    this.course = course
    this.raceId = raceId
    const e = this.entries[this.myIndex]
    const p = this.entries.length === 1 ? startPlace(course.track) : gridPlace(course.track, e?.slot ?? this.myIndex)
    this.owner = createKart(p.x, p.z, p.heading, course.tuning)
    this.prevOwner = { ...this.owner }
    this.errX = this.errY = this.errZ = this.errH = 0
    this.bumpPunchTime = 0
    this.pending = []
    this.recent = []
    this.history = []
    this.latestRacers = this.entries.map(slot => {
      const gp = this.entries.length === 1 ? startPlace(course.track) : gridPlace(course.track, slot.slot)
      return {
        x: gp.x, y: course.tuning.hull.centreHeight, z: gp.z, heading: gp.heading,
        speed: 0, slide: 0, steer: 0, turnRate: 0, driftSide: 0,
        grounded: true, bot: slot.bot, finished: false, offTrack: false, missed: false, wrongWay: false,
        boostTime: 0, bounce: 0, groundPitch: 0, groundRoll: 0, lap: 0, nextGate: 0, place: slot.slot + 1, raceTime: 0, autoReset: 0,
      }
    })
    this.predictedOthers = this.latestRacers.map(snapToKart)
    this.remotePredTicks = 0
    this.lastServerTick = -1
    this.remoteRenderTime = -1
    this.ownerFinished = false
    this.ownerBot = false
    this.lastRenderedSelf = null
    this.countdown = 3
    this.dnfSeconds = 0
    this.sendCtrl({ type: 'loaded', raceId })
  }

  private handleMessage(channel: Channel, data: Uint8Array) {
    if (this.closed) return
    if (channel === 'sim') {
      const pkt = decodeSnapshot(data)
      if (pkt) this.handleSnapshot(pkt)
      return
    }
    const msg = decodeCtrl(data)
    if (!msg) return
    if (msg.type === 'welcome') {
      this.peerId = msg.peerId
      this.lobby = msg.lobby
      this.cb.onWelcome?.(msg.peerId, msg.lobby)
    } else if (msg.type === 'lobby') {
      this.lobby = msg.lobby
      this.cb.onLobby?.(msg.lobby)
    } else if (msg.type === 'load') {
      this.raceId = msg.raceId
      this.entries = msg.entries
      this.myIndex = msg.myIndex
      this.active = false
      this.cb.onLoad?.(msg.raceId, msg.trackId, msg.level, msg.entries, msg.myIndex)
    } else if (msg.type === 'start') {
      if (msg.raceId !== this.raceId) return
      // Snapshot/start messages arrive half an RTT late and replies take another half-RTT to return,
      // so the client must lead the message's serverTick by one full RTT plus jitter margin.
      const fullRtt = Math.ceil((this.rttMs || 80) / (STEP * 1000))
      this.predictedTick = msg.serverTick + fullRtt + LEAD_TICKS
      this.clock = 0
      this.clockBias = 0
      this.active = true
      this.cameraSnapPending = true
      this.cb.onStart?.(msg.raceId, this.myIndex)
    } else if (msg.type === 'event') {
      if (msg.events.some(e => e.type === 'bump' && e.racers.includes(this.myIndex))) {
        this.bumpPunchTime = 0.22
      }
      this.cb.onEvents?.(msg.events)
    } else if (msg.type === 'dnf') {
      this.dnfSeconds = msg.secondsLeft
      this.cb.onDnf?.(msg.secondsLeft)
    } else if (msg.type === 'results') {
      this.active = false
      this.cb.onResults?.(msg.standings)
    } else if (msg.type === 'pong') {
      this.handlePong(msg.sentAt, msg.serverTick)
    } else if (msg.type === 'error') {
      this.cb.onError?.(msg.message)
    }
  }

  private currentNowMs = 0

  private handlePong(sentAt: number, serverTick: number) {
    const sample = Math.max(0, this.currentNowMs - sentAt)
    this.rttMs = this.rttMs === 0 ? sample : this.rttMs * 0.75 + sample * 0.25
    if (!this.active) return
    const target = serverTick + Math.ceil(this.rttMs / (STEP * 1000)) + LEAD_TICKS
    this.paceClock(target)
  }

  private paceClock(targetTick: number) {
    const diff = targetTick - this.predictedTick
    if (Math.abs(diff) > 28) {
      this.predictedTick = Math.max(0, Math.round(targetTick))
      this.pending = []
      this.clockBias = 0
      return
    }
    this.clockBias = clamp(diff * 0.015, -0.05, 0.05)
  }

  private handleSnapshot(pkt: SnapshotPacket) {
    if (pkt.serverTick <= this.lastServerTick) return
    const first = this.lastServerTick < 0
    const prevServerTick = this.lastServerTick
    const prevRemoteSelf = this.ownerFinished || this.ownerBot
    const prevMeSnap = this.latestRacers[pkt.myIndex]
    this.lastServerTick = pkt.serverTick
    this.myIndex = pkt.myIndex
    this.dnfSeconds = pkt.dnfTicks > 0 ? Math.ceil(pkt.dnfTicks * STEP) : 0
    this.latestRacers = pkt.racers

    const meSnap = pkt.racers[pkt.myIndex]
    if (meSnap) {
      this.ownerFinished = meSnap.finished
      this.ownerBot = meSnap.bot
    }

    const snapTime = pkt.serverTick * STEP
    this.history.push({ time: snapTime, racers: pkt.racers })
    if (this.history.length > 32) this.history.shift()

    // Keep client clock ahead of the server by one full RTT + jitter margin so inputs land before their tick runs.
    if (this.active) {
      const lead = Math.ceil((this.rttMs || 80) / (STEP * 1000)) + LEAD_TICKS
      this.paceClock(pkt.serverTick + lead)
    }

    // Track countdown against predictedTick so stale in-flight countdownTicks don't snap the kart back at Go!.
    const goTick = pkt.serverTick + pkt.countdownTicks
    this.countdown = Math.max(0, (goTick - this.predictedTick) * STEP)

    if (!this.course || !this.owner) return

    const oldSimX = this.owner.x, oldSimY = this.owner.y, oldSimZ = this.owner.z
    const oldSimH = this.owner.heading
    const oldVisX = oldSimX + this.errX, oldVisY = oldSimY + this.errY, oldVisZ = oldSimZ + this.errZ
    const oldVisH = oldSimH + this.errH

    const nowRemoteSelf = this.ownerFinished || this.ownerBot
    if (nowRemoteSelf) {
      this.pending = []
      this.owner = { ...pkt.owner }
      this.prevOwner = { ...pkt.owner }
      this.predictedOthers = pkt.racers.map(snapToKart)
      this.remotePredTicks = 0
      if (first) {
        this.errX = this.errY = this.errZ = this.errH = 0
        this.cameraSnapPending = true
      } else if (!prevRemoteSelf && meSnap) {
        // Transfer the prediction-lead offset into the decaying visual error so crossing the finish line never jumps backward.
        const rem = this.sampleRemote(this.myIndex, meSnap)
        const from = this.lastRenderedSelf ?? { x: oldVisX, y: oldVisY, z: oldVisZ, heading: oldVisH }
        const jump = Math.hypot(from.x - rem.x, from.z - rem.z)
        if (jump <= 6.0) {
          this.errX = from.x - rem.x
          this.errY = from.y - rem.y
          this.errZ = from.z - rem.z
          this.errH = wrapAngle(from.heading - rem.heading)
        } else {
          this.errX = this.errY = this.errZ = this.errH = 0
          this.cameraSnapPending = true
        }
      } else if (prevMeSnap && meSnap) {
        const spanSec = Math.max(STEP, (pkt.serverTick - prevServerTick) * STEP)
        const maxTravel = Math.max(TELEPORT_SNAP, spanSec * 40 + 1.5)
        if (Math.hypot(meSnap.x - prevMeSnap.x, meSnap.z - prevMeSnap.z) > maxTravel) {
          this.errX = this.errY = this.errZ = this.errH = 0
          this.cameraSnapPending = true
        }
      }
      return
    }

    // Server reconciliation: pkt.owner is the authoritative state at the start of pkt.serverTick.
    // Drop everything below pkt.serverTick (even if the host had to repeat lastInput on starvation) so ticks are never simulated twice.
    const simCutoff = Math.max(pkt.serverTick, pkt.lastAckTick + 1)
    this.pending = this.pending.filter(p => p.tick >= simCutoff)
    const reconciled: KartState = { ...pkt.owner }
    const others = pkt.racers.map(snapToKart)
    let predTicks = 0
    for (const p of this.pending) {
      if (p.tick < goTick) continue
      if (predTicks < MAX_REMOTE_PREDICT_TICKS) {
        for (let j = 0; j < others.length; j++) if (j !== this.myIndex) stepRemoteKart(others[j], this.course.tuning)
        predTicks++
      }
      stepKart(reconciled, p.input, this.course.tuning, this.course.world, 1)
      for (let j = 0; j < others.length; j++) {
        if (j !== this.myIndex) bumpPair(reconciled, others[j], this.course.tuning, this.course.world, true)
      }
    }
    this.predictedOthers = others
    this.remotePredTicks = predTicks

    const dx = oldVisX - reconciled.x, dy = oldVisY - reconciled.y, dz = oldVisZ - reconciled.z
    const dh = wrapAngle(oldVisH - reconciled.heading)
    const dist = Math.hypot(dx, dz)
    this.lastCorrectionMetres = dist

    this.owner = reconciled
    if (first || dist > TELEPORT_SNAP) {
      this.errX = this.errY = this.errZ = this.errH = 0
      this.prevOwner = { ...reconciled }
      this.cameraSnapPending = true
    } else {
      // Shift prevOwner by the physics jump so sub-tick interpolation keeps moving smoothly.
      this.prevOwner = {
        ...this.prevOwner,
        x: this.prevOwner.x + (reconciled.x - oldSimX),
        y: this.prevOwner.y + (reconciled.y - oldSimY),
        z: this.prevOwner.z + (reconciled.z - oldSimZ),
        heading: this.prevOwner.heading + wrapAngle(reconciled.heading - oldSimH),
      }
      const simJump = Math.hypot(reconciled.x - oldSimX, reconciled.z - oldSimZ)
      const simTurn = Math.abs(wrapAngle(reconciled.heading - oldSimH))
      if (simJump > 0.005 || simTurn > 0.005) this.reconciliations++
      // Always update the visual residual so old error is never double-counted when reconciled catches up to oldVis.
      const keep = this.bumpPunchTime > 0 ? 0.2 : 1
      this.errX = clamp(dx * keep, -1.8, 1.8)
      this.errY = clamp(dy * keep, -1.0, 1.0)
      this.errZ = clamp(dz * keep, -1.8, 1.8)
      this.errH = clamp(dh * keep, -1.0, 1.0)
    }
  }

  /** Sends a periodic RTT ping so Ping stays live in the diagnostic bar even in the lobby. */
  ping(nowMs: number) {
    this.currentNowMs = nowMs
    if (nowMs - this.lastPingAt >= 1000) {
      this.lastPingAt = nowMs
      this.sendCtrl({ type: 'ping', sentAt: nowMs })
    }
  }

  /**
   * Advances client prediction ticks and returns smoothed render poses for every kart on the grid.
   * Call once per animation frame (or fixed step in tests).
   */
  frame(dt: number, input: KartInput, nowMs: number): KartState[] {
    this.ping(nowMs)

    if (this.active && this.course && this.owner) {
      let resetPending = !!input.reset
      this.clock += Math.min(0.1, dt) * (1 + this.clockBias)
      let ran = 0
      while (this.clock >= STEP && ran < 5) {
        this.clock -= STEP
        ran++
        const tickInput = sanitizeInput({ gas: input.gas, steer: input.steer, drift: input.drift, reset: resetPending })
        resetPending = false
        this.prevOwner = { ...this.owner }
        this.recent.push(tickInput)
        if (this.recent.length > REDUNDANT_INPUTS) this.recent.shift()
        this.transport.send('sim', encodeInputs(this.predictedTick, this.recent))
        if (this.countdown <= 0 && !this.ownerFinished && !this.ownerBot) {
          this.pending.push({ tick: this.predictedTick, input: tickInput })
          if (this.pending.length > 120) this.pending.shift()
          if (this.remotePredTicks < MAX_REMOTE_PREDICT_TICKS) {
            for (let j = 0; j < this.predictedOthers.length; j++) {
              if (j !== this.myIndex) stepRemoteKart(this.predictedOthers[j], this.course.tuning)
            }
            this.remotePredTicks++
          }
          stepKart(this.owner, tickInput, this.course.tuning, this.course.world, 1)
          for (let j = 0; j < this.predictedOthers.length; j++) {
            if (j !== this.myIndex) bumpPair(this.owner, this.predictedOthers[j], this.course.tuning, this.course.world, true)
          }
        } else if (this.countdown > 0) {
          this.countdown = Math.max(0, this.countdown - STEP)
        }
        this.predictedTick++
      }
      if (this.clock > STEP * 2) this.clock = 0
    }

    // Decay prediction smoothing offset visually without touching simulation physics (faster right after a bump).
    this.bumpPunchTime = Math.max(0, this.bumpPunchTime - dt)
    const decay = this.bumpPunchTime > 0 ? 28 : (this.ownerFinished || this.ownerBot) ? 8 : 14
    this.errX = approach(this.errX, 0, dt, decay)
    this.errY = approach(this.errY, 0, dt, decay)
    this.errZ = approach(this.errZ, 0, dt, decay)
    this.errH = approach(this.errH, 0, dt, decay)

    // Advance remote interpolation timeline against the latest server snapshot time.
    if (this.history.length > 0) {
      const latest = this.history[this.history.length - 1].time
      const target = Math.max(0, latest - INTERP_DELAY)
      if (this.remoteRenderTime < 0 || Math.abs(target - this.remoteRenderTime) > 0.35) {
        this.remoteRenderTime = target
      } else {
        const rate = 1 + clamp((target - this.remoteRenderTime) * 1.5, -0.06, 0.06)
        this.remoteRenderTime += dt * rate
      }
    }

    const alpha = clamp(this.clock / STEP, 0, 1)
    return this.latestRacers.map((snap, i) => {
      if (i === this.myIndex) {
        if (this.owner && !this.ownerFinished && !this.ownerBot) {
          const out: KartState = {
            ...this.owner,
            x: lerp(this.prevOwner.x, this.owner.x, alpha) + this.errX,
            y: lerp(this.prevOwner.y, this.owner.y, alpha) + this.errY,
            z: lerp(this.prevOwner.z, this.owner.z, alpha) + this.errZ,
            heading: this.prevOwner.heading + wrapAngle(this.owner.heading - this.prevOwner.heading) * alpha + this.errH,
            groundPitch: lerp(this.prevOwner.groundPitch, this.owner.groundPitch, alpha),
            groundRoll: lerp(this.prevOwner.groundRoll, this.owner.groundRoll, alpha),
          }
          this.lastRenderedSelf = out
          return out
        }
        const rem = this.sampleRemote(i, snap)
        const out: KartState = {
          ...rem,
          x: rem.x + this.errX,
          y: rem.y + this.errY,
          z: rem.z + this.errZ,
          heading: rem.heading + this.errH,
        }
        this.lastRenderedSelf = out
        return out
      }
      return this.sampleRemote(i, snap)
    })
  }

  private sampleRemote(index: number, fallback: RacerSnap): KartState {
    if (this.history.length === 0) return snapToKart(fallback)
    const t = this.remoteRenderTime
    const first = this.history[0], last = this.history[this.history.length - 1]
    if (t <= first.time) return snapToKart(first.racers[index] ?? fallback)
    if (t >= last.time) return deadReckon(last.racers[index] ?? fallback, t - last.time)
    for (let k = this.history.length - 2; k >= 0; k--) {
      const a = this.history[k], b = this.history[k + 1]
      if (t >= a.time && t <= b.time) {
        const span = Math.max(1e-6, b.time - a.time)
        return interpolateSnap(a.racers[index] ?? fallback, b.racers[index] ?? fallback, clamp((t - a.time) / span, 0, 1), span)
      }
    }
    return snapToKart(fallback)
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.active = false
    this.transport.close()
  }
}
