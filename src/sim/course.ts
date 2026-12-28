import { type Matrix, type Part, stand } from './glb.ts'
import type { Course } from './race.ts'
import type { KartTuning, TrackPlan } from './types.ts'
import { createWorld } from './world.ts'

/**
 * The painted ropes along both edges of the road: a low half-round, in blocks of two colours. The same shape is drawn
 * and driven over.
 */
export function kerbs(track: TrackPlan) {
  const BLOCK = 3.6, FINE = 4, ARC = 6, WIDE = 0.5, HIGH = 0.19, n = track.centre.length
  const at = (i: number) => track.centre[((i % n) + n) % n], positions: number[] = [], normals: number[] = [], first: number[] = [], second: number[] = []
  for (const side of [-1, 1]) {
    // the middle line in finer steps, moved to the edge of the road
    const line: [number, number, number, number][] = []
    for (let i = 0; i < n * FINE; i++) {
      const k = Math.floor(i / FINE), t = (i % FINE) / FINE, [a, b, c, d] = [at(k - 1), at(k), at(k + 1), at(k + 2)]
      const curve = (q: 0 | 1) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3)
      const slope = (q: 0 | 1) => 0.5 * (c[q] - a[q] + 2 * (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t + 3 * (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t)
      const l = Math.hypot(slope(0), slope(1)), x = (-slope(1) / l) * side, z = (slope(0) / l) * side
      line.push([curve(0) + x * track.halfWidth, curve(1) + z * track.halfWidth, x, z])
    }
    const lengths = line.map((p, i) => Math.hypot(line[(i + 1) % line.length][0] - p[0], line[(i + 1) % line.length][1] - p[1])), total = lengths.reduce((a, b) => a + b, 0)
    const block = total / (2 * Math.round(total / (2 * BLOCK))), base = positions.length / 3
    for (const [x, z, ox, oz] of line) for (let j = 0; j < ARC; j++) {
      const a = (j / (ARC - 1)) * Math.PI, out = -Math.cos(a), up = Math.sin(a)
      positions.push(x + ox * out * WIDE, up * HIGH, z + oz * out * WIDE)
      const l = Math.hypot(out / WIDE, up / HIGH)
      normals.push((ox * out) / WIDE / l, up / HIGH / l, (oz * out) / WIDE / l)
    }
    let along = 0
    line.forEach((_, i) => {
      const list = Math.floor((along + lengths[i] / 2) / block) % 2 ? second : first, next = (i + 1) % line.length
      along += lengths[i]
      for (let j = 0; j < ARC - 1; j++) {
        const [a, b, c, d] = [base + i * ARC + j, base + i * ARC + j + 1, base + next * ARC + j, base + next * ARC + j + 1]
        list.push(...(side > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d]))
      }
    })
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), first, second }
}

/** Builds everything solid of one track: the room as arranged for it, its furniture and toys, and its kerbs. */
export async function buildCourse(track: TrackPlan, tuning: KartTuning, room: Part[], props: Part[]): Promise<Course> {
  const vertices: number[] = [], indices: number[] = []
  const add = (v: ArrayLike<number>, i: ArrayLike<number>, m?: Matrix) => {
    const base = vertices.length / 3
    for (let k = 0; k < v.length; k += 3) {
      const x = v[k], y = v[k + 1], z = v[k + 2]
      if (m) vertices.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14])
      else vertices.push(x, y, z)
    }
    for (let k = 0; k < i.length; k++) indices.push(base + i[k])
  }
  for (const p of room) {
    if (p.name.startsWith('Air') || track.room.hide.includes(p.name) || (track.curbs && p.name.startsWith('SM_Curb'))) continue
    const to = track.room.move[p.name], m = p.matrix, size = (c: number) => Math.hypot(m[c], m[c + 1], m[c + 2])
    add(p.vertices, p.indices, to ? stand(to.at[0], m[13], to.at[1], to.yaw, [size(0), size(4), size(8)]) : m)
  }
  for (const o of track.props) {
    if (o.model === 'SM_StartLine') continue // only painted on
    const p = props.find(q => q.name === o.model), s = o.scale ?? 1
    if (!p) throw new Error(`There is no prop called ${o.model}`)
    add(p.vertices, p.indices, stand(...o.at, o.yaw, [s, s, s]))
  }
  if (track.curbs) {
    const k = kerbs(track)
    add(k.positions, [...k.first, ...k.second])
  }
  return { track, tuning, world: await createWorld(new Float32Array(vertices), new Uint32Array(indices)) }
}
