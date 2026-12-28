import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createKart, STEP, stepKart } from '../src/sim/kart.ts'
import { startPlace } from '../src/sim/track.ts'
import type { KartInput, KartState } from '../src/sim/types.ts'
import { loadCourse, random } from './setup.ts'

const { tuning, track, world } = await loadCourse()
const start = () => { const p = startPlace(track); return createKart(p.x, p.z, p.heading, tuning) }
const FULL: KartInput = { gas: 1, steer: 0, drift: false }
const run = (k: KartState, seconds: number, input: (i: number) => KartInput, each?: (i: number) => void) => {
  for (let i = 0; i < seconds / STEP; i++) { stepKart(k, input(i), tuning, world); each?.(i) }
  return k
}
const inRoom = (k: KartState) => Object.values(k).every(v => typeof v !== 'number' || Number.isFinite(v)) && Math.abs(k.x) < 92 && k.z > -76 && k.z < 66 && k.y > 0.3 && k.y < 20

test('stands still on the floor', () => {
  const k = run(start(), 2, () => ({ gas: 0, steer: 0, drift: false }))
  assert.ok(Math.abs(k.y - tuning.hull.centreHeight) < 0.02, `height ${k.y}`)
  assert.equal(k.speed, 0)
})

test('full gas reaches top speed on the first straight', () => {
  let fastest = 0
  const k = start()
  run(k, 3, () => FULL, () => (fastest = Math.max(fastest, k.speed)))
  assert.ok(Math.abs(fastest - tuning.topSpeed) < 0.5, `fastest ${fastest}`)
})

test('steering right turns towards +Z when facing +X', () => {
  const k = run(createKart(-20, 45.2, 0, tuning), 0.6, () => ({ gas: 1, steer: 1, drift: false }))
  assert.ok(k.heading > 0.1 && k.z > 45.2, `heading ${k.heading} z ${k.z}`)
})

test('a drift pays out a boost that beats top speed', () => {
  const k = createKart(-20, 45.2, 0, tuning)
  run(k, 1.6, () => FULL)
  run(k, 0.9, i => ({ gas: 1, steer: i < 4 ? -1 : 0.9, drift: true }))
  assert.ok(k.driftTime > tuning.drift.chargeTime, `drift time ${k.driftTime}`)
  run(k, 0.1, () => ({ gas: 1, steer: 0, drift: false }))
  assert.ok(k.boostTime > 0.3, `boost ${k.boostTime}`)
})

// Nosed straight into a wall a kart stops, as in Cat Cart. Reversing, as a player would, must always free it
test('wild driving never leaves the room, and reversing always frees the kart', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = random(seed * 7919), k = start()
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
    return run(start(), 20, () => ({ gas: 1, steer: r() * 2 - 1, drift: r() < 0.5 }))
  }
  assert.deepEqual(drive(), drive())
})
