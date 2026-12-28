import { readFileSync } from 'node:fs'
import type { Course } from '../src/sim/race.ts'
import { createWorld } from '../src/sim/world.ts'

const asset = (p: string) => readFileSync(new URL(`../assets/${p}`, import.meta.url))
export const json = (p: string) => JSON.parse(asset(p).toString())
export async function loadCourse(): Promise<Course> {
  const glb = asset('models/room_collision.glb')
  return { tuning: json('data/kart.json'), track: json('data/track.json'), world: await createWorld(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer) }
}
/** Repeatable random numbers, 0-1. */
export const random = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
