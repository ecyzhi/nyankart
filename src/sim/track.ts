import { createKart, forward } from './kart.ts'
import { clamp, DEG, wrapAngle } from './math.ts'
import type { KartInput, KartState, KartTuning, TrackData } from './types.ts'

export function startKart(track: TrackData, tuning: KartTuning): KartState {
  const [x, , z] = track.start.position
  return createKart(x, z, -track.start.yawDegrees * DEG, tuning)
}

export function nearestPoint(track: TrackData, x: number, z: number): number {
  let best = 0, least = Infinity
  track.centre.forEach(([px, pz], i) => {
    const d = (px - x) ** 2 + (pz - z) ** 2
    if (d < least) [best, least] = [i, d]
  })
  return best
}

const at = (track: TrackData, i: number) => track.centre[(i + track.centre.length) % track.centre.length]

/** A stopped kart on the nearest piece of track, facing the way of the race. */
export function putBack(track: TrackData, k: KartState, tuning: KartTuning): KartState {
  const i = nearestPoint(track, k.x, k.z), [x, z] = at(track, i), [ax, az] = at(track, i + 2)
  return createKart(x, z, Math.atan2(az - z, ax - x), tuning)
}

/** Drives along the middle of the track (BP_Kart.Think without the rivals). Used by the tests, and later by rivals. */
export function autopilot(track: TrackData, k: KartState): KartInput {
  const [x, z] = at(track, nearestPoint(track, k.x, k.z) + 3 + Math.trunc(Math.max(0, k.speed) / 4.2))
  const angle = wrapAngle(Math.atan2(z - k.z, x - k.x) - k.heading) / DEG
  return { gas: Math.abs(angle) < 26 || k.speed < 13 ? 1 : 0.25, steer: clamp(angle / 22, -1, 1), drift: false }
}

/** Is the kart pointing against the way of the race? */
export function wrongWay(track: TrackData, k: KartState): boolean {
  const i = nearestPoint(track, k.x, k.z), [x, z] = at(track, i), [ax, az] = at(track, i + 2), f = forward(k.heading)
  const length = Math.hypot(ax - x, az - z)
  if (Math.hypot(k.x - x, k.z - z) > track.offTrackDistance || Math.abs(k.speed) < 3) return false
  return (((ax - x) * f.x + (az - z) * f.z) / length) * Math.sign(k.speed) < -0.35
}
