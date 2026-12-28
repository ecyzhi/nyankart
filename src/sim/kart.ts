// How a kart drives. Ported from Cat Cart's Blueprints (reference/kart_graphs/BP_Kart.Drive, Move and FollowGround).
// No drawing, sound, clock or randomness in here: the same state and input always give the same result, which is what
// lets a multiplayer server and a player's browser agree later.
import { approach, clamp, DEG, lerp, moveTo } from './math.ts'
import type { KartInput, KartState, KartTuning, Vec3, World } from './types.ts'

/** Seconds per step. Always the same, whatever the screen's frame rate. */
export const STEP = 1 / 60

export const forward = (heading: number) => ({ x: Math.cos(heading), z: Math.sin(heading) })
export const right = (heading: number) => ({ x: -Math.sin(heading), z: Math.cos(heading) })

export function createKart(x: number, z: number, heading: number, tuning: KartTuning): KartState {
  const y = tuning.hull.centreHeight
  return {
    x, y, z, heading, speed: 0, slide: 0, fallSpeed: 0, steer: 0, turnRate: 0, driftSide: 0, driftTime: 0, boostTime: 0,
    grounded: true, groundPitch: 0, groundRoll: 0, bounce: 0, trappedTime: 0, freeX: x, freeY: y, freeZ: z,
  }
}

/** Moves a kart on by one STEP. `pace` is its share of the full top speed, which keeps rivals beatable. */
export function stepKart(k: KartState, input: KartInput, tuning: KartTuning, world: World, pace = 1) {
  k.bounce = approach(k.bounce, 0, STEP, 7)
  drive(k, input, tuning, pace)
  move(k, tuning, world)
  followGround(k, tuning, world)
}

function drive(k: KartState, input: KartInput, t: KartTuning, pace: number) {
  const gas = clamp(input.gas, -1, 1), wanted = clamp(input.steer, -1, 1)
  // Drift: hold while turning at speed. Letting go after a while pays out a boost
  if (input.drift && k.grounded && k.speed > t.drift.minSpeed) {
    if (k.driftSide === 0) {
      if (Math.abs(wanted) > t.drift.minSteer) {
        k.driftSide = Math.sign(wanted)
        k.bounce = 0.6
      }
    } else k.driftTime += STEP
  } else {
    if (k.driftTime > t.drift.chargeTime) k.boostTime = Math.min(t.drift.maxBoostTime, k.driftTime * t.drift.boostPerSecond)
    k.driftSide = 0
    k.driftTime = 0
  }
  k.boostTime = Math.max(0, k.boostTime - STEP)

  const boosting = k.boostTime > 0, top = t.topSpeed * pace * (boosting ? t.boost.speedFactor : 1), pull = boosting ? 1 : gas
  const ratio = clamp(Math.abs(k.speed) / top, 0, 1), rolling = k.speed > 0.4
  let target = 0, rate = t.coastDeceleration
  if (pull > 0.05) {
    target = top * pull
    rate = lerp(t.acceleration * 1.25, t.acceleration * 0.38, ratio) + (boosting ? t.boost.extraAcceleration : 0)
  } else if (pull < -0.05) {
    target = rolling ? 0 : t.reverseSpeed * pull
    rate = rolling ? t.brakePower : t.reverseAcceleration
  }
  k.speed = moveTo(k.speed, target, STEP, rate)

  // Steering: sharp when slow, calmer when fast, wide open in a drift
  k.steer = approach(k.steer, wanted, STEP, 7.5)
  const drifting = k.driftSide !== 0
  const turn = drifting
    ? (k.driftSide * t.drift.turn + k.steer * t.drift.steerShare) * t.turnSpeed
    : k.steer * t.turnSpeed * clamp(k.speed / 4.5, -1, 1) * lerp(1, 0.66, ratio)
  k.turnRate = approach(k.turnRate, turn * (k.grounded ? 1 : 0.35), STEP, 9)
  const turned = k.turnRate * STEP * DEG
  k.heading += turned
  // The kart keeps going the old way for a moment: that is the slide, and grip takes it away
  k.slide = approach(k.slide - turned * k.speed, 0, STEP, drifting ? t.driftGrip : t.grip)
}

function move(k: KartState, t: KartTuning, world: World) {
  const f = forward(k.heading), r = right(k.heading), radius = t.hull.radius
  const velocity = { x: f.x * k.speed + r.x * k.slide, y: 0, z: f.z * k.speed + r.z * k.slide }
  const start = { x: k.x, y: k.y, z: k.z }
  const shift = (d: Vec3) => { k.x += d.x; k.y += d.y; k.z += d.z }
  const scaled = (v: Vec3, s: number) => ({ x: v.x * s, y: v.y * s, z: v.z * s })
  const slideAlong = (d: Vec3) => shift(scaled(d, world.sweep(k, d, radius)?.share ?? 1))

  const step = scaled(velocity, STEP), hit = world.sweep(k, step, radius)
  if (!hit) {
    shift(step)
    k.trappedTime = 0
    if (Math.abs(k.speed) > 1.2) [k.freeX, k.freeY, k.freeZ] = [start.x, start.y, start.z]
    return
  }
  const flat = Math.hypot(hit.normal.x, hit.normal.z) || 1
  const out = { x: hit.normal.x / flat, y: 0, z: hit.normal.z / flat }
  const into = velocity.x * out.x + velocity.z * out.z
  const lean = out.x * r.x + out.z * r.z // which way along the wall the kart is already leaning

  if (hit.overlap) {
    // Touching or slightly inside something: ease out of it, keeping any speed that leads away
    k.trappedTime += STEP
    shift(scaled(out, 0.03))
    if (into >= 0) shift(step)
    else {
      if (k.speed > 0 && Math.abs(lean) > 0.05) k.heading += Math.sign(lean) * (60 + Math.abs(lean) * 150) * STEP * DEG
      k.speed *= 0.93
      k.slide *= 0.8
    }
    if (k.trappedTime > 0.5) {
      // Really trapped: back to the last place it drove freely
      ;[k.x, k.y, k.z] = [k.freeX, k.freeY, k.freeZ]
      k.trappedTime = k.speed = k.slide = 0
    }
    return
  }
  shift(scaled(step, hit.share))
  const left = STEP * (1 - hit.share)
  if (hit.normal.y > 0.6) {
    // A slope: step up, then carry on along it
    slideAlong({ x: 0, y: 0.15, z: 0 })
    slideAlong(scaled(velocity, left))
  } else if (into < 0) {
    // Glance off walls and furniture instead of stopping dead
    if (k.speed > 0 && Math.abs(lean) > 0.05) k.heading += lean * 9 * DEG
    const after = { x: velocity.x - out.x * into * 1.35, y: 0, z: velocity.z - out.z * into * 1.35 }
    k.speed = (after.x * f.x + after.z * f.z) * 0.92
    k.slide = after.x * r.x + after.z * r.z
    k.bounce = clamp(into / -9, 0, 1)
    slideAlong({ x: after.x * left + out.x * 0.015, y: 0, z: after.z * left + out.z * 0.015 })
  }
}

function followGround(k: KartState, t: KartTuning, world: World) {
  const f = forward(k.heading), r = right(k.heading)
  const probe = (ahead: number, side: number) => world.groundBelow(k.x + f.x * ahead + r.x * side, k.y + 0.4, k.z + f.z * ahead + r.z * side, 9)
  const centre = probe(0, 0), c = centre ?? 0
  const front = probe(0.62, 0) ?? c, back = probe(-0.52, 0) ?? c, left = probe(0, -0.52) ?? c, rightSide = probe(0, 0.52) ?? c
  const ground = centre === null ? -1000 : Math.max(c, (front + back + left + rightSide) / 4) + t.hull.centreHeight
  const gap = k.y - ground
  if (gap <= 0 || (gap < 0.14 && k.grounded)) {
    // On the ground: ride over bumps, and remember the climb so ramps throw the kart
    if (!k.grounded) k.bounce = clamp(k.fallSpeed / -11, 0, 1)
    const y = approach(k.y, ground, STEP, 32)
    k.fallSpeed = clamp((y - k.y) / STEP, -2.5, 9)
    k.y = y
    k.grounded = true
    k.groundPitch = approach(k.groundPitch, Math.atan2(front - back, 1.14) / DEG, STEP, 12)
    k.groundRoll = approach(k.groundRoll, Math.atan2(left - rightSide, 1.04) / DEG, STEP, 12)
  } else {
    k.grounded = false
    k.fallSpeed -= t.gravity * STEP
    k.groundPitch = approach(k.groundPitch, clamp(k.fallSpeed / 0.9, -9, 9), STEP, 3)
    k.groundRoll = approach(k.groundRoll, 0, STEP, 3)
    k.y = Math.max(ground, k.y + k.fallSpeed * STEP)
  }
}

/** Another kart is in the way: moved aside by `way`, and its speed changed by `kick`. */
export function pushKart(k: KartState, way: Vec3, kick: Vec3, tuning: KartTuning, world: World) {
  const share = world.sweep(k, way, tuning.hull.radius)?.share ?? 1, f = forward(k.heading), r = right(k.heading)
  k.x += way.x * share
  k.z += way.z * share
  k.speed += kick.x * f.x + kick.z * f.z
  k.slide += kick.x * r.x + kick.z * r.z
  k.bounce = Math.max(k.bounce, Math.min(0.6, Math.hypot(kick.x, kick.z) / 9))
}
