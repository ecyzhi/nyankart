import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createKart, STEP, stepKart } from '../src/sim/kart.ts'
import { autopilot, nearestPoint, startKart } from '../src/sim/track.ts'
import type { KartInput, KartState, KartTuning, TrackData } from '../src/sim/types.ts'
import { createWorld } from '../src/sim/world.ts'

const asset = (p: string) => readFileSync(new URL(`../assets/${p}`, import.meta.url))
const tuning: KartTuning = JSON.parse(asset('data/kart.json').toString()), track: TrackData = JSON.parse(asset('data/track.json').toString())
const glb = asset('models/room_collision.glb')
const world = await createWorld(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer)
const run = (k: KartState, seconds: number, input: (i: number) => KartInput, each?: (i: number) => void) => {
  for (let i = 0; i < seconds / STEP; i++) { stepKart(k, input(i), tuning, world); each?.(i) }
  return k
}
/** Repeatable random numbers, 0-1. */
const random = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
const inRoom = (k: KartState) => Object.values(k).every(v => typeof v !== 'number' || Number.isFinite(v)) && Math.abs(k.x) < 92 && k.z > -76 && k.z < 66 && k.y > 0.3 && k.y < 20

test('stands still on the floor', () => {
  const k = run(startKart(track, tuning), 2, () => ({ gas: 0, steer: 0, drift: false }))
  assert.ok(Math.abs(k.y - tuning.hull.centreHeight) < 0.02, `height ${k.y}`)
  assert.equal(k.speed, 0)
})

test('full gas reaches top speed on the first straight', () => {
  let fastest = 0
  const k = startKart(track, tuning)
  run(k, 4, () => autopilot(track, k), () => (fastest = Math.max(fastest, k.speed)))
  assert.ok(Math.abs(fastest - tuning.topSpeed) < 0.5, `fastest ${fastest}`)
})

test('steering right turns towards +Z when facing +X', () => {
  const k = run(createKart(-20, 45.2, 0, tuning), 0.6, () => ({ gas: 1, steer: 1, drift: false }))
  assert.ok(k.heading > 0.1 && k.z > 45.2, `heading ${k.heading} z ${k.z}`)
})

test('a drift pays out a boost that beats top speed', () => {
  const k = createKart(-20, 45.2, 0, tuning)
  run(k, 2.2, () => autopilot(track, k))
  run(k, 0.9, i => ({ gas: 1, steer: i < 4 ? -1 : 0.9, drift: true }))
  assert.ok(k.driftTime > tuning.drift.chargeTime, `drift time ${k.driftTime}`)
  run(k, 0.1, () => ({ gas: 1, steer: 0, drift: false }))
  assert.ok(k.boostTime > 0.3, `boost ${k.boostTime}`)
})

test('the autopilot gets round three laps without getting stuck', () => {
  const k = startKart(track, tuning), n = track.centre.length
  let last = nearestPoint(track, k.x, k.z), gone = 0, slow = 0, seconds = 0
  while (gone < n * 3 && seconds < 180) {
    run(k, STEP, () => autopilot(track, k))
    seconds += STEP
    const now = nearestPoint(track, k.x, k.z), d = ((now - last + n * 1.5) % n) - n / 2
    if (Math.abs(d) < 20) gone += d
    last = now
    if (seconds > 2 && k.speed < 3) slow += STEP
    assert.ok(inRoom(k), `left the room at ${k.x} ${k.y} ${k.z}`)
  }
  console.log(`three laps in ${seconds.toFixed(1)} s, slow for ${slow.toFixed(1)} s`)
  assert.ok(gone >= n * 3, `only ${(gone / n).toFixed(2)} laps`)
  assert.ok(slow < 2, `slow for ${slow} s`)
})

// Nosed straight into a wall a kart stops, as in Cat Cart. Reversing, as a player would, must always free it
test('wild driving never leaves the room, and reversing always frees the kart', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = random(seed * 7919), k = startKart(track, tuning)
    let input: KartInput = { gas: 1, steer: 0, drift: false }, still = 0, longest = 0, before = { x: k.x, z: k.z }
    run(k, 60, i => {
      if (i % 25 === 0) input = { gas: r() < 0.85 ? 1 : -1, steer: r() * 2 - 1, drift: r() < 0.3 }
      return still >= 2 ? { gas: -1, steer: input.steer, drift: false } : input
    }, i => {
      assert.ok(inRoom(k), `seed ${seed}: left the room at ${k.x} ${k.y} ${k.z}`)
      if (i % 60 === 0) {
        still = Math.hypot(k.x - before.x, k.z - before.z) < 0.15 ? still + 1 : 0
        longest = Math.max(longest, still)
        before = { x: k.x, z: k.z }
      }
    })
    assert.ok(longest < 4, `seed ${seed}: stuck for ${longest} s near ${k.x.toFixed(1)} ${k.z.toFixed(1)}`)
  }
})

test('the same inputs always give exactly the same drive', () => {
  const drive = () => {
    const r = random(42)
    return run(startKart(track, tuning), 20, () => ({ gas: 1, steer: r() * 2 - 1, drift: r() < 0.5 }))
  }
  assert.deepEqual(drive(), drive())
})
