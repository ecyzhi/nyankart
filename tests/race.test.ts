import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forward, right, STEP } from '../src/sim/kart.ts'
import { createRace, type Entry, putBack, type Race, type RaceEvent, stepRace } from '../src/sim/race.ts'
import { direction, gatePoint } from '../src/sim/track.ts'
import type { KartInput, RivalLevel } from '../src/sim/types.ts'
import { json, loadCourse } from './setup.ts'

const course = await loadCourse(), { track } = course
const cats: { id: string; skill: number; lane: number }[] = json('data/cats.json').cats
const entries = (playerDrivesItself: boolean): Entry[] => cats.map((c, i) => ({ cat: c.id, skill: c.skill, lane: c.lane, bot: i > 0 || playerDrivesItself }))
const FULL: KartInput = { gas: 1, steer: 0, drift: false }

function run(race: Race, seconds: number, input?: KartInput, each?: (events: RaceEvent[]) => boolean | void) {
  const all: RaceEvent[] = []
  for (let i = 0; i < seconds / STEP; i++) {
    const events = stepRace(race, [input], course)
    all.push(...events)
    if (each?.(events)) break
  }
  return all
}

test('nobody moves before Go, which comes after three seconds', () => {
  const race = createRace(course, entries(false), 'race', 'normal', 1), before = race.racers.map(r => r.kart.x)
  const first = run(race, 2.9, FULL)
  assert.deepEqual(first.map(e => e.type), ['beep', 'beep'])
  race.racers.forEach((r, i) => assert.ok(Math.abs(r.kart.x - before[i]) < 0.01))
  assert.ok(run(race, 0.2, FULL).some(e => e.type === 'go'))
  assert.equal(race.racers[0].place, 6, 'the player starts at the back')
})

for (const level of ['easy', 'normal', 'hard'] as RivalLevel[])
  test(`six self-driving cats finish three laps (${level})`, () => {
    let resets = 0, closest = Infinity
    for (let seed = 1; seed <= 4; seed++) {
      const race = createRace(course, entries(true), 'race', level, seed * 101)
      let last = race.racers.map(r => ({ x: r.kart.x, z: r.kart.z }))
      const events = run(race, 200, undefined, () => {
        race.racers.forEach((r, i) => {
          if (Math.hypot(r.kart.x - last[i].x, r.kart.z - last[i].z) > 3) resets++
          last[i] = { x: r.kart.x, z: r.kart.z }
          assert.ok(Object.values(r.kart).every(v => typeof v !== 'number' || Number.isFinite(v)))
          for (const o of race.racers) if (o !== r && race.countdown <= 0) closest = Math.min(closest, Math.hypot(o.kart.x - r.kart.x, o.kart.z - r.kart.z))
        })
        return race.racers.every(r => r.finished)
      })
      assert.ok(race.racers.every(r => r.finished), `seed ${seed}: ${race.racers.map(r => `${r.cat} lap ${r.lap}`)}`)
      for (let i = 0; i < 6; i++) {
        assert.equal(events.filter(e => e.type === 'lap' && e.racer === i).length, 3)
        assert.equal(events.filter(e => e.type === 'gate' && e.racer === i).length, 37)
      }
      assert.deepEqual(race.racers.map(r => r.place).sort(), [1, 2, 3, 4, 5, 6])
      const byTime = race.racers.slice().sort((a, b) => a.finishTime - b.finishTime)
      byTime.forEach((r, i) => assert.equal(r.place, i + 1))
      if (seed === 1) console.log(level, byTime.map(r => `${r.cat} ${r.finishTime.toFixed(1)}`).join(', '), 'bumps', events.filter(e => e.type === 'bump').length)
    }
    console.log(`${level}: put back ${resets} times in 4 races, closest ${closest.toFixed(2)} m`)
    assert.ok(resets <= 2, `${resets} resets`)
    assert.ok(closest > 0.5, `karts inside each other: ${closest}`)
  })

test('any number of cats from two to six can race', () => {
  for (let count = 2; count <= 6; count++) {
    const race = createRace(course, entries(true).slice(0, count), 'race', 'normal', count)
    race.racers.forEach((r, i) => race.racers.forEach((o, n) => { if (n > i) assert.ok(Math.hypot(r.kart.x - o.kart.x, r.kart.z - o.kart.z) > 2.9, `${count} cats: ${i} and ${n} start too close`) }))
    run(race, 200, undefined, () => race.racers.every(r => r.finished))
    assert.ok(race.racers.every(r => r.finished))
  }
})

test('checkpoints only count in order, so cutting across gives nothing', () => {
  const race = createRace(course, entries(false).slice(0, 1), 'race', 'normal', 1), r = race.racers[0]
  run(race, 3.1)
  const move = (gate: number) => { const [x, z] = track.gates[gate], [ax, az] = track.centre[(9 + gate * 25 + 1) % 300]; r.kart.x = ax * 1.5 - x * 0.5; r.kart.z = az * 1.5 - z * 0.5; run(race, STEP) }
  move(0)
  assert.deepEqual([r.lap, r.nextGate], [1, 1])
  move(5); move(11); move(0)
  assert.deepEqual([r.lap, r.nextGate], [1, 1])
  for (let g = 1; g < 12; g++) move(g)
  move(0)
  assert.equal(r.lap, 2)
  assert.ok(r.lastLap > 0 && r.bestLap === r.lastLap)
})

test('checkpoints only count when passed within the track', () => {
  const race = createRace(course, entries(false).slice(0, 1), 'race', 'normal', 1), r = race.racers[0]
  run(race, 3.1)
  const placeAt = (gate: number, along: number, across: number) => {
    const [gx, gz] = track.gates[gate], heading = direction(track, gatePoint(track, gate))
    const f = forward(heading), s = right(heading)
    r.kart.x = gx + f.x * along + s.x * across
    r.kart.z = gz + f.z * along + s.z * across
    r.kart.speed = r.kart.slide = 0
    run(race, STEP)
  }
  // Passing beside the track (outside halfWidth, even inside gateReach) does not count.
  placeAt(0, 1.5, track.halfWidth + 1.2)
  assert.deepEqual([r.lap, r.nextGate], [0, 0])
  placeAt(0, 1.5, -(track.halfWidth + 2.5))
  assert.deepEqual([r.lap, r.nextGate], [0, 0])
  // Cutting around a gate and re-entering the track well past it does not count either.
  placeAt(0, 6, 0)
  assert.deepEqual([r.lap, r.nextGate], [0, 0])
  // Passing inside the track (even close to the kerb) counts.
  placeAt(0, 1.5, track.halfWidth - 0.4)
  assert.deepEqual([r.lap, r.nextGate], [1, 1])
  // Same for intermediate checkpoints.
  placeAt(1, 1.5, track.halfWidth + 1.0)
  assert.equal(r.nextGate, 1)
  placeAt(1, 1.5, -(track.halfWidth - 0.4))
  assert.equal(r.nextGate, 2)
})

test('back on track returns to the last checkpoint, not further on', () => {
  const race = createRace(course, entries(true).slice(0, 1), 'race', 'normal', 1), r = race.racers[0]
  run(race, 20)
  assert.ok(r.gatesPassed >= 3)
  const gate = track.gates[(r.nextGate + 11) % 12]
  putBack(race, 0, course)
  assert.ok(Math.hypot(r.kart.x - gate[0], r.kart.z - gate[1]) < 0.01)
  assert.equal(r.kart.speed, 0)
})

test('driving the wrong way is noticed', () => {
  const race = createRace(course, entries(false).slice(0, 1), 'race', 'normal', 1), r = race.racers[0]
  run(race, 3.1)
  r.kart.heading += Math.PI
  run(race, 1.6, FULL)
  assert.ok(r.wrongWayTime > 0.8)
  assert.ok(r.autoReset > 0 && r.autoReset < 3, `countdown running: ${r.autoReset}`)
})

test('auto-resets to the last checkpoint after 3 seconds off track or going the wrong way', () => {
  const race = createRace(course, entries(false).slice(0, 1), 'race', 'normal', 1), r = race.racers[0]
  run(race, 3.1)
  // Move sideways off the start straight into the room: countdown starts at 3 s and cancels if back on track.
  const onRoad = { x: r.kart.x, z: r.kart.z }
  r.kart.z -= 18
  run(race, 1.2)
  assert.ok(r.offTrack && r.autoReset > 1.5 && r.autoReset < 2.2, `offTrack=${r.offTrack} autoReset=${r.autoReset}`)
  r.kart.z = onRoad.z
  run(race, 0.1)
  assert.equal(r.autoReset, 0, 'returning to the track cancels the countdown')

  // Stay off track for the full 3 seconds -> automatic reset puts the kart back and emits reset.
  r.kart.z -= 18
  const events = run(race, 3.1)
  assert.ok(events.some(e => e.type === 'reset' && e.racer === 0), 'auto-reset emitted reset event')
  assert.equal(r.autoReset, 0)
  assert.ok(Math.hypot(r.kart.x - r.respawn.x, r.kart.z - r.respawn.z) < 0.2)
})

test('with auto-reset off, off-track and wrong-way still flag alerts without resetting until manual reset', () => {
  const race = createRace(course, entries(false).slice(0, 1), 'race', 'normal', 1, false), r = race.racers[0]
  assert.equal(race.autoReset, false)
  run(race, 3.1)

  // Drive off track for 5 seconds: flagged offTrack, never auto-reset.
  r.kart.z -= 18
  const offEvents = run(race, 5)
  assert.equal(r.offTrack, true)
  assert.equal(r.autoReset, 0)
  assert.equal(offEvents.some(e => e.type === 'reset'), false, 'no automatic reset off track')
  assert.ok(Math.hypot(r.kart.x - r.respawn.x, r.kart.z - r.respawn.z) > 10, 'kart stayed off track')

  // Manual reset still returns the kart to the last checkpoint.
  const manual = stepRace(race, [{ gas: 0, steer: 0, drift: false, reset: true }], course)
  assert.ok(manual.some(e => e.type === 'reset' && e.racer === 0))
  assert.ok(Math.hypot(r.kart.x - r.respawn.x, r.kart.z - r.respawn.z) < 0.2)

  // Driving the wrong way flags wrongWayTime without auto-resetting.
  r.kart.heading += Math.PI
  const wrongEvents = run(race, 5, FULL)
  assert.ok(r.wrongWayTime > 0.8 || r.offTrack, 'alert condition flagged')
  assert.equal(r.autoReset, 0)
  assert.equal(wrongEvents.some(e => e.type === 'reset'), false, 'no automatic reset going wrong way')
})

test('a parked kart in the way is driven round or pushed, never a dead end', () => {
  const race = createRace(course, entries(false), 'race', 'normal', 3) // the player never touches the keys
  run(race, 200, undefined, () => race.racers.slice(1).every(r => r.finished))
  assert.ok(race.racers.slice(1).every(r => r.finished))
  assert.equal(race.racers[0].place, 6)
})

test('free driving has no laps, clock or countdown', () => {
  const race = createRace(course, entries(true).slice(0, 1), 'free', 'normal', 1)
  const events = run(race, 35)
  assert.deepEqual(events, [])
  assert.equal(race.racers[0].raceTime, 0)
})

test('the same race can be replayed exactly', () => {
  const race = () => { const r = createRace(course, entries(true), 'race', 'hard', 77); run(r, 60); return r }
  assert.deepEqual(race(), race())
})
