// A whole race: countdown, checkpoints, laps, places, rivals and karts bumping. Ported from BP_Kart.Race, CrossLine and
// Think, and BP_Player.RunRivals, Bumps, Knock and Rank. Like the driving it has no clock or real randomness of its own.
import { createKart, forward, pushKart, right, STEP, stepKart } from './kart.ts'
import { approach, clamp, DEG, moveTo, wrapAngle } from './math.ts'
import { direction, gatePoint, gridPlace, locate, type Place, point, startPlace } from './track.ts'
import type { KartInput, KartState, KartTuning, RivalLevel, TrackData, World } from './types.ts'

export interface Racer {
  /** Which cat drives. */
  cat: string
  kart: KartState
  /** Drove past its next checkpoint without going through it. */
  missed: boolean
  /** Drives itself: a rival, a disconnected player, or a player who has finished. */
  bot: boolean
  /** True for a player-owned seat, even after finishing or temporary bot takeover. */
  human: boolean
  /** Seconds before another manual reset is allowed. */
  resetCooldown: number
  /** Seconds left until an automatic reset puts a lost/wrong-way driver back on track (0 when inactive). */
  autoReset: number
  /** How far right of the middle a bot likes to drive, metres. */
  lane: number; laneNow: number
  skill: number; pace: number
  // finding a way out of trouble
  stuckTime: number; reverseTime: number; lostTime: number; tries: number; burstWait: number
  // how far it has come
  trackIndex: number; offTrack: boolean; wrongWayTime: number
  nextGate: number; gatesPassed: number; progress: number; place: number
  /** 0 until the start line is crossed. */
  lap: number; lapTime: number; raceTime: number
  lastLap: number; bestLap: number; finished: boolean; finishTime: number
  respawn: Place
}

export interface Entry { cat: string; skill: number; lane: number; bot: boolean; human?: boolean; slot?: number }

export interface Race {
  /** 'free' is driving around without laps. */
  mode: 'race' | 'free'
  level: RivalLevel
  /** Whether lost/off-track/wrong-way human drivers are automatically reset after 3 seconds. */
  autoReset: boolean
  /** Seconds to "Go!". */
  countdown: number
  racers: Racer[]
  seed: number
}

export type RaceEvent =
  | { type: 'beep' } | { type: 'go' }
  | { type: 'gate' | 'finish' | 'reset'; racer: number }
  | { type: 'lap'; racer: number; time: number }
  | { type: 'bump'; racers: [number, number]; strength: number }

export interface Course { track: TrackData; tuning: KartTuning; world: World }

const IDLE: KartInput = { gas: 0, steer: 0, drift: false }
/** Seconds a driver can stay off track, past a missed checkpoint, or going the wrong way before auto-resetting. */
export const AUTO_RESET_TIME = 3

/** Repeatable random numbers, so that a race can be replayed exactly. */
function random(race: Race, low: number, high: number) {
  race.seed = (race.seed * 48271) % 2147483647
  return low + (high - low) * (race.seed / 2147483647)
}

const kartAt = (p: Place, tuning: KartTuning) => createKart(p.x, p.z, p.heading, tuning)

/** Racer 0 starts at the back of the grid by default; entries may pass explicit grid slots for multiplayer. */
export function createRace(course: Course, entries: Entry[], mode: Race['mode'], level: RivalLevel, seed: number, autoReset = true): Race {
  const { track, tuning } = course
  const race: Race = { mode, level, autoReset, countdown: mode === 'race' ? 3 : 0, racers: [], seed: (Math.abs(Math.trunc(seed)) % 2147483646) + 1 }
  race.racers = entries.map((e, i) => {
    const slot = e.slot ?? (i + entries.length - 1) % entries.length
    const place = entries.length === 1 ? startPlace(track) : gridPlace(track, slot)
    return {
      cat: e.cat, skill: e.skill, lane: e.lane, bot: e.bot, human: e.human ?? !e.bot, resetCooldown: 0, autoReset: 0,
      kart: kartAt(place, tuning), laneNow: e.lane, pace: 1, stuckTime: 0, reverseTime: 0, lostTime: 0, tries: 0, burstWait: random(race, 5, 12),
      trackIndex: 4, missed: false, offTrack: false, wrongWayTime: 0, nextGate: 0, gatesPassed: 0, progress: 0, place: i + 1,
      lap: 0, lapTime: 0, raceTime: 0, lastLap: 0, bestLap: 0, finished: false, finishTime: 0, respawn: place,
    }
  })
  for (const r of race.racers) follow(r, course)
  rank(race)
  return race
}

/** Moves the race on by one STEP. `inputs` holds what each player wants; bots decide for themselves. */
export function stepRace(race: Race, inputs: (KartInput | undefined)[], course: Course): RaceEvent[] {
  const events: RaceEvent[] = []
  if (race.countdown > 0) {
    const left = race.countdown - STEP
    if (left <= 1e-9) events.push({ type: 'go' })
    else if (Math.ceil(left - 1e-9) !== Math.ceil(race.countdown - 1e-9)) events.push({ type: 'beep' })
    race.countdown = left <= 1e-9 ? 0 : left
  }
  const going = race.countdown <= 0
  const hasHumans = race.racers.some(r => r.human)
  race.racers.forEach((r, i) => {
    if (r.resetCooldown > 0) r.resetCooldown = Math.max(0, r.resetCooldown - STEP)
    if (r.bot && (hasHumans ? !r.human : i > 0)) setPace(race, r, hasHumans, course.tuning)
    const raw = inputs[i]
    if (going && !r.bot && !r.finished && raw?.reset && r.resetCooldown <= 0) {
      putBack(race, i, course)
      r.resetCooldown = 1.2
      events.push({ type: 'reset', racer: i })
    } else {
      const input = !going ? IDLE : r.bot ? think(race, r, course) : (raw ?? IDLE)
      stepKart(r.kart, input, course.tuning, course.world, r.pace)
    }
    follow(r, course)
    if (going && race.mode === 'race' && !r.finished) count(r, i, course, events)
    if (r.kart.y < -5) putBack(race, i, course)
    if (going && race.mode === 'race' && race.autoReset && !r.bot && !r.finished) {
      if (r.missed || r.offTrack || r.wrongWayTime > 0.8) {
        r.autoReset = r.autoReset > 0 ? Math.max(0, r.autoReset - STEP) : AUTO_RESET_TIME
        if (r.autoReset <= 1e-9) {
          putBack(race, i, course)
          follow(r, course)
          events.push({ type: 'reset', racer: i })
        }
      } else {
        r.autoReset = 0
      }
    } else {
      r.autoReset = 0
    }
  })
  bumps(race, course, events)
  rank(race)
  return events
}

/** Back on the track: at the last checkpoint in a race, otherwise at the nearest piece of track. */
export function putBack(race: Race, i: number, { track, tuning }: Course) {
  const r = race.racers[i], [x, z] = point(track, r.trackIndex)
  r.kart = kartAt(race.mode === 'race' && !r.finished ? r.respawn : { x, z, heading: direction(track, r.trackIndex, 2) }, tuning)
  r.stuckTime = r.reverseTime = r.lostTime = r.tries = r.wrongWayTime = r.autoReset = 0
  r.trackIndex = locate(track, r.kart.x, r.kart.z, r.trackIndex).index
}

/** Where is the kart on the track, and is it going the right way? */
function follow(r: Racer, { track }: Course) {
  const k = r.kart, { index, distance } = locate(track, k.x, k.z, r.trackIndex), [gx, gz] = track.gates[r.nextGate]
  r.trackIndex = index
  r.offTrack = distance > track.offTrackDistance
  const wrong = !r.offTrack && Math.abs(k.speed) > 3 && Math.cos(direction(track, index, 2) - k.heading) * Math.sign(k.speed) < -0.35
  r.wrongWayTime = wrong ? r.wrongWayTime + STEP : 0
  const n = track.centre.length, past = (index - gatePoint(track, r.nextGate) + n) % n
  r.missed = r.gatesPassed > 0 && !r.finished && past > 9 && past < n / 2
  // a hundred for every checkpoint, less the metres still to go to the next one
  if (!r.finished) r.progress = 100 * r.gatesPassed - Math.hypot(k.x - gx, k.z - gz)
}

/** Clocks, checkpoints and laps. Checkpoints have to be passed in order, within the track. */
function count(r: Racer, i: number, { track }: Course, events: RaceEvent[]) {
  r.raceTime += STEP
  r.lapTime += STEP
  const [gx, gz] = track.gates[r.nextGate], heading = direction(track, gatePoint(track, r.nextGate))
  const f = forward(heading), s = right(heading), x = r.kart.x - gx, z = r.kart.z - gz
  const along = x * f.x + z * f.z, across = x * s.x + z * s.z
  if (along <= 0 || along >= Math.min(track.gateReach, 4) || Math.abs(across) > track.halfWidth) return
  r.respawn = { x: gx, z: gz, heading }
  events.push({ type: 'gate', racer: i })
  if (r.nextGate === 0) {
    if (r.lap > 0) {
      r.lastLap = r.lapTime
      if (r.bestLap === 0 || r.lastLap < r.bestLap) r.bestLap = r.lastLap
      events.push({ type: 'lap', racer: i, time: r.lastLap })
    }
    r.lapTime = 0
    r.lap++
    if (r.lap > track.laps) {
      // Over the line: the cat drives itself round while the results are up
      r.finished = r.bot = true
      r.finishTime = r.raceTime
      events.push({ type: 'finish', racer: i })
    }
  }
  r.gatesPassed++
  r.tries = 0
  r.nextGate = (r.nextGate + 1) % track.gates.length
}

/** Leading human progress for bot rubber-banding; ignores already-finished drivers unless all humans have finished. */
function leadProgress(race: Race) {
  let best = -Infinity, any = -Infinity
  for (const r of race.racers) {
    if (!r.human) continue
    if (r.progress > any) any = r.progress
    if (!r.finished && r.progress > best) best = r.progress
  }
  return best > -Infinity ? best : any
}

/** Rivals far ahead of the leading human ease off, those far behind try harder. */
function setPace(race: Race, r: Racer, hasHumans: boolean, { rivals }: KartTuning) {
  const lead = hasHumans ? leadProgress(race) : race.racers[0].progress
  const gap = r.progress - lead
  r.pace = approach(r.pace, rivals.paceByLevel[race.level] * r.skill * clamp(1 - gap * rivals.rubberBandPerMetre, ...rivals.rubberBandRange), STEP, 1.5)
}

function think(race: Race, r: Racer, course: Course): KartInput {
  const { track } = course, k = r.kart
  // Aim at a point further along the track, a little to the left or right of its middle
  const j = r.trackIndex + 3 + Math.trunc(Math.max(k.speed, 0) / 4.2), [px, pz] = point(track, j), side = right(direction(track, j)), f = forward(k.heading), s = right(k.heading)
  // Someone slow just ahead? Pick the side with more room
  let want = r.lane
  for (const other of race.racers) {
    if (other === r) continue
    const x = other.kart.x - k.x, z = other.kart.z - k.z, far = x * f.x + z * f.z, off = x * s.x + z * s.z
    if (far > 0.6 && far < 9 && Math.abs(off) < 1.7 && k.speed > other.kart.speed - 0.8) want = clamp(r.laneNow - (off > 0 ? 2.4 : -2.4), -3.3, 3.3)
  }
  r.laneNow = moveTo(r.laneNow, want, STEP, 2.6)
  const angle = wrapAngle(Math.atan2(pz + side.z * r.laneNow - k.z, px + side.x * r.laneNow - k.x) - k.heading) / DEG
  let gas = Math.abs(angle) < 26 || k.speed < 13 ? 1 : Math.abs(angle) < 40 ? 0.25 : 0, steer = clamp(angle / 22, -1, 1)
  // Now and then a burst on a straight, as a player gets from a drift, if the road stays clear of sharp bends ahead
  r.burstWait -= STEP
  if (r.burstWait <= 0 && Math.abs(angle) < 3.5 && k.speed > 19) {
    const bend = Math.max(
      Math.abs(wrapAngle(direction(track, r.trackIndex + 8) - k.heading)),
      Math.abs(wrapAngle(direction(track, r.trackIndex + 16) - k.heading)),
      Math.abs(wrapAngle(direction(track, r.trackIndex + 24) - k.heading)),
    ) / DEG
    if (bend < 18) {
      k.boostTime = 0.7
      r.burstWait = random(race, 9, 20)
    }
  }
  // Caught on something: back off, and after a few tries start again on the track
  if (r.reverseTime > 0) {
    r.reverseTime -= STEP
    gas = -1
    steer = -steer
  } else {
    r.stuckTime = Math.abs(k.speed) < 1.6 ? r.stuckTime + STEP : 0
    if (r.stuckTime > 0.9) {
      r.stuckTime = 0
      r.reverseTime = 0.8
      r.tries++
    }
  }
  r.lostTime = r.offTrack || r.missed ? r.lostTime + (r.missed ? 4 : 1) * STEP : 0
  if (r.tries > 3 || r.lostTime > 4) {
    putBack(race, race.racers.indexOf(r), course)
    return IDLE
  }
  return { gas, steer, drift: false }
}

/** Two-disc collision between two karts. Returns hit strength (0 if not overlapping). */
export function bumpPair(a: KartState, b: KartState, tuning: KartTuning, world: World, moveB = true): number {
  if (Math.hypot(b.x - a.x, b.z - a.z) > 2.9) return 0
  const { offset, touchDistance, bounce } = tuning.bumpDiscs
  let strength = 0
  for (const [ea, eb] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const fa = forward(a.heading), fb = forward(b.heading), ra = right(a.heading), rb = right(b.heading)
    const dx = b.x + fb.x * offset * eb - a.x - fa.x * offset * ea, dz = b.z + fb.z * offset * eb - a.z - fa.z * offset * ea, far = Math.hypot(dx, dz)
    if (far >= touchDistance || far < 0.01 || Math.abs(b.y - a.y) > 0.9) continue
    const x = dx / far, z = dz / far, deep = (touchDistance - far) / 2
    // Closing speed along the line between them, shared out with a little bounce
    const vx = fa.x * a.speed + ra.x * a.slide - fb.x * b.speed - rb.x * b.slide, vz = fa.z * a.speed + ra.z * a.slide - fb.z * b.speed - rb.z * b.slide
    const hit = Math.max(0, bounce * (vx * x + vz * z))
    pushKart(a, { x: -x * deep, y: 0, z: -z * deep }, { x: -x * hit, y: 0, z: -z * hit }, tuning, world)
    if (moveB) pushKart(b, { x: x * deep, y: 0, z: z * deep }, { x: x * hit, y: 0, z: z * hit }, tuning, world)
    strength = Math.max(strength, hit)
  }
  return strength
}

/** Karts are two discs each, front and rear. Where discs overlap both karts are moved apart and knocked. */
function bumps(race: Race, { tuning, world }: Course, events: RaceEvent[]) {
  const list = race.racers
  for (let i = 0; i < list.length; i++)
    for (let n = i + 1; n < list.length; n++) {
      const strength = bumpPair(list[i].kart, list[n].kart, tuning, world, true)
      if (strength > 0.9) events.push({ type: 'bump', racers: [i, n], strength })
    }
}

/** Finished karts count by their time, the others by how far round they are. */
function rank(race: Race) {
  const score = (r: Racer) => (r.finished ? 1e6 - r.finishTime : r.progress)
  const order = race.racers.slice().sort((a, b) => score(b) - score(a))
  for (const r of race.racers) r.place = order.indexOf(r) + 1
}
