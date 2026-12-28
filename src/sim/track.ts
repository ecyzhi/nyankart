import { DEG } from './math.ts'
import type { TrackData } from './types.ts'

export interface Place { x: number; z: number; heading: number }

/** Point i of the middle line, counting on past the end into the next lap. */
export const point = (track: TrackData, i: number) => {
  const n = track.centre.length
  return track.centre[((i % n) + n) % n]
}

const away = (track: TrackData, i: number, x: number, z: number) => Math.hypot(point(track, i)[0] - x, point(track, i)[1] - z)

/** Which way the track runs at point i, as a heading. */
export function direction(track: TrackData, i: number, ahead = 1) {
  const [x, z] = point(track, i), [ax, az] = point(track, i + ahead)
  return Math.atan2(az - z, ax - x)
}

/**
 * The piece of track a kart is on. It looks near the last known piece first, because the track passes close to itself
 * and the nearest point of all could belong to another part of the lap.
 */
export function locate(track: TrackData, x: number, z: number, last: number): { index: number; distance: number } {
  const n = track.centre.length
  let index = last, distance = away(track, last, x, z)
  for (let i = last - 6; i <= last + 6; i++) {
    const d = away(track, i, x, z)
    if (d < distance) [index, distance] = [((i % n) + n) % n, d]
  }
  if (distance > track.offTrackDistance)
    for (let i = 0; i < n; i++) {
      const d = away(track, i, x, z)
      if (d < distance) [index, distance] = [i, d]
    }
  return { index, distance }
}

/** The middle-line point a checkpoint stands on. Checkpoint 0 is the finish line. */
export const gatePoint = (track: TrackData, gate: number) => (9 + Math.round((gate * track.centre.length) / track.gates.length)) % track.centre.length

export const startPlace = (track: TrackData): Place => ({ x: track.start.position[0], z: track.start.position[2], heading: -track.start.yawDegrees * DEG })

/** Two staggered columns behind the start line; the last slot is at the back. */
export function gridPlace(track: TrackData, slot: number): Place {
  const [bx, bz] = point(track, 8), [ax, az] = point(track, 10), [x, z] = point(track, 9), length = Math.hypot(ax - bx, az - bz)
  const dx = (ax - bx) / length, dz = (az - bz) / length, [back, side] = track.grid.slots[slot]
  return { x: x - dx * back - dz * side, z: z - dz * back + dx * side, heading: Math.atan2(dz, dx) }
}
