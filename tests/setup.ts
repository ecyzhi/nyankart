import { readFileSync } from 'node:fs'
import { buildCourse } from '../src/sim/course.ts'
import { readParts } from '../src/sim/glb.ts'
import type { TrackPlan } from '../src/sim/types.ts'

const asset = (p: string) => readFileSync(new URL(`../assets/${p}`, import.meta.url))
const parts = (p: string) => { const b = asset(p); return readParts(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) }
export const json = (p: string) => JSON.parse(asset(p).toString())
export const plans: TrackPlan[] = json('data/tracks.json').tracks
const props = [...await parts('models/props.glb'), ...await parts('models/common.glb')]
export async function loadCourse(id = 'living') {
  const plan = plans.find(t => t.id === id)!
  return buildCourse(plan, json('data/kart.json'), await parts(plan.room.file === 'living' ? 'models/room_collision.glb' : `models/room_${plan.room.file}.glb`), props)
}
/** Repeatable random numbers, 0-1. */
export const random = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
