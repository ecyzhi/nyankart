import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createKart, right, STEP, stepKart } from '../src/sim/kart.ts'
import { createRace, stepRace } from '../src/sim/race.ts'
import { direction, gatePoint, gridPlace, point } from '../src/sim/track.ts'
import { json, loadCourse, plans, random } from './setup.ts'

const cats: { id: string; skill: number; lane: number }[] = json('data/cats.json').cats

for (const plan of plans) {
  const course = await loadCourse(plan.id), { track, world, tuning } = course, n = track.centre.length
  const ramps = plan.props.filter(p => p.model === 'Ramp'), nearRamp = (x: number, z: number) => ramps.some(p => Math.hypot(p.at[0] - x, p.at[2] - z) < 9)

  test(`${plan.id}: the road is free from kerb to kerb`, () => {
    const hits: string[] = []
    for (let i = 0; i < n; i++) for (const lane of [-4.4, -2.2, 0, 2.2, 4.4]) {
      const at = (k: number) => { const [x, z] = point(track, k), s = right(direction(track, k)); return { x: x + s.x * lane, y: tuning.hull.centreHeight, z: z + s.z * lane } }
      const a = at(i), b = at(i + 1)
      if (nearRamp(a.x, a.z)) continue
      // rugs lift the floor by a hand's breadth
      const floor = Math.max(world.groundBelow(a.x, 1.2, a.z, 3) ?? -1, 0)
      if (floor > 0.6 || world.sweep({ ...a, y: a.y + floor }, { x: b.x - a.x, y: 0, z: b.z - a.z }, 0.5)) hits.push(`${a.x.toFixed(0)},${a.z.toFixed(0)} lane ${lane}`)
    }
    assert.deepEqual(hits, [])
  })

  test(`${plan.id}: checkpoints and starting places fit the road`, () => {
    assert.equal(track.gates.length, 12)
    track.gates.forEach(([x, z], g) => { const [px, pz] = point(track, gatePoint(track, g)); assert.ok(Math.hypot(px - x, pz - z) < 0.6, `gate ${g}`) })
    for (let s = 0; s < 6; s++) {
      const p = gridPlace(track, s), off = Math.min(...track.centre.map(([x, z]) => Math.hypot(x - p.x, z - p.z)))
      assert.ok(off < 4.3, `slot ${s} is ${off.toFixed(1)} m from the middle`)
      const ground = world.groundBelow(p.x, 1.5, p.z, 3)
      assert.ok(ground !== null && Math.abs(ground) < 0.45, `slot ${s} stands on ${ground}`)
    }
  })

  test(`${plan.id}: six cats finish at every level`, () => {
    let resets = 0
    const best: string[] = []
    for (const [q, level] of (['easy', 'normal', 'hard'] as const).entries()) {
      const race = createRace(course, cats.map(c => ({ cat: c.id, skill: c.skill, lane: c.lane, bot: true })), 'race', level, 31 + q)
      let last = race.racers.map(r => ({ x: r.kart.x, z: r.kart.z }))
      for (let i = 0; i < 220 / STEP && !race.racers.every(r => r.finished); i++) {
        stepRace(race, [], course)
        race.racers.forEach((r, k) => { if (Math.hypot(r.kart.x - last[k].x, r.kart.z - last[k].z) > 3) resets++; last[k] = { x: r.kart.x, z: r.kart.z } })
      }
      assert.ok(race.racers.every(r => r.finished), `${level}: ${race.racers.map(r => `${r.cat} lap ${r.lap} gate ${r.nextGate}`)}`)
      const times = race.racers.map(r => r.finishTime)
      assert.ok(Math.max(...times) < Math.min(...times) * 1.25, `${level}: somebody had trouble: ${race.racers.map(r => `${r.cat} ${r.finishTime.toFixed(0)}`)}`)
      best.push(`${level} ${Math.min(...race.racers.map(r => r.finishTime)).toFixed(1)}-${Math.max(...race.racers.map(r => r.finishTime)).toFixed(1)} s`)
    }
    console.log(`${plan.id}: ${best.join(', ')}; put back ${resets} times`)
    assert.ok(resets <= 2, `${resets} resets`)
  })

  test(`${plan.id}: wild driving never leaves the room or gets stuck`, () => {
    for (let seed = 1; seed <= 8; seed++) {
      const r = random(seed * 6007), k = createKart(...(([x, z]) => [x, z] as const)(point(track, seed * 31)), direction(track, seed * 31), tuning)
      let gas = 1, steer = 0, drift = false, still = 0, longest = 0, x = k.x, z = k.z
      for (let i = 0; i < 60 / STEP; i++) {
        if (i % 25 === 0) [gas, steer, drift] = [r() < 0.85 ? 1 : -1, r() * 2 - 1, r() < 0.3]
        stepKart(k, still >= 2 ? { gas: -1, steer, drift: false } : { gas, steer, drift }, tuning, world)
        assert.ok(k.x > plan.bounds[0] && k.x < plan.bounds[1] && k.z > plan.bounds[2] && k.z < plan.bounds[3] && k.y > 0.3 && k.y < 45, `seed ${seed}: at ${k.x} ${k.y} ${k.z}`)
        if (i % 60 === 0) { still = Math.hypot(k.x - x, k.z - z) < 0.15 ? still + 1 : 0; longest = Math.max(longest, still); [x, z] = [k.x, k.z] }
      }
      assert.ok(longest < 5, `seed ${seed}: stuck for ${longest} s near ${k.x.toFixed(0)} ${k.z.toFixed(0)}`)
    }
  })
}
