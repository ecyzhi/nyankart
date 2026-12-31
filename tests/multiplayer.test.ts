import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RaceGuest } from '../src/net/guest.ts'
import { type CatEntry, RaceHost } from '../src/net/host.ts'
import { LoopbackNetwork } from '../src/net/loopback.ts'
import { describeConnectTimeout, parseIceServers } from '../src/net/ice.ts'
import { decodeInputs, decodeSnapshot, encodeInputs, encodeSnapshot, type Standing } from '../src/net/protocol.ts'
import { createKart, STEP } from '../src/sim/kart.ts'
import type { RaceEvent } from '../src/sim/race.ts'
import type { KartInput } from '../src/sim/types.ts'
import { json, loadCourse } from './setup.ts'

const course = await loadCourse()
const cats: CatEntry[] = json('data/cats.json').cats
const IDLE: KartInput = { gas: 0, steer: 0, drift: false }

test('binary protocol round-trips redundant inputs and snapshots accurately', () => {
  const packed = encodeInputs(42, [
    { gas: 1, steer: -0.5, drift: true },
    { gas: 2.5, steer: -9, drift: false, reset: true },
  ])
  const unpacked = decodeInputs(packed)!
  assert.equal(unpacked.latestTick, 42)
  assert.equal(unpacked.inputs.length, 2)
  assert.ok(Math.abs(unpacked.inputs[0].gas - 1) < 1e-4)
  assert.ok(Math.abs(unpacked.inputs[0].steer - -0.5) < 1e-4)
  assert.equal(unpacked.inputs[0].drift, true)
  assert.equal(unpacked.inputs[0].reset, false)
  // Clamping happens on encode so spoofed magnitudes never reach the wire.
  assert.equal(unpacked.inputs[1].gas, 1)
  assert.equal(unpacked.inputs[1].steer, -1)
  assert.equal(unpacked.inputs[1].reset, true)

  const owner = createKart(12.5, -34.25, 1.23, course.tuning)
  owner.speed = 18.4
  owner.slide = -2.1
  owner.driftSide = -1
  owner.driftTime = 0.85
  owner.boostTime = 0.4
  const snapBytes = encodeSnapshot({
    serverTick: 180,
    lastAckTick: 178,
    countdownTicks: 0,
    dnfTicks: 600,
    myIndex: 1,
    owner,
    racers: [
      {
        x: 1, y: 0.74, z: 2, heading: 0.5, speed: 20, slide: -1.5, steer: 0.6, turnRate: 45, driftSide: 1,
        grounded: true, bot: false, finished: false, offTrack: false, missed: false, wrongWay: false,
        boostTime: 0.9, bounce: 0.5, groundPitch: 4, groundRoll: -3, lap: 2, nextGate: 5, place: 1, raceTime: 31.25, autoReset: 2.4,
      },
    ],
  })
  const back = decodeSnapshot(snapBytes)!
  assert.equal(back.serverTick, 180)
  assert.equal(back.lastAckTick, 178)
  assert.equal(back.dnfTicks, 600)
  assert.equal(back.myIndex, 1)
  assert.ok(Math.abs(back.owner.x - owner.x) < 1e-4)
  assert.ok(Math.abs(back.owner.speed - owner.speed) < 1e-4)
  assert.equal(back.owner.driftSide, -1)
  assert.equal(back.racers.length, 1)
  assert.equal(back.racers[0].lap, 2)
  assert.equal(back.racers[0].nextGate, 5)
  assert.ok(Math.abs(back.racers[0].boostTime - 0.9) < 0.02)
  assert.ok(Math.abs(back.racers[0].autoReset - 2.4) < 0.04)
})

test('lobby enforces unique cat picks and rejects a seventh player', () => {
  const net = new LoopbackNetwork('CATS01', 11)
  const host = new RaceHost(net.host, cats, 'Alice', 'grey', { trackId: 'living', maxPlayers: 6, bots: 'normal' })
  const guests: RaceGuest[] = []
  let rejected = ''

  for (let i = 1; i <= 6; i++) {
    const g = new RaceGuest(net.connect(`p${i}`, { latencyMs: 10, jitterMs: 0, lossRate: 0 }), `P${i}`, 'grey', `tok-${i}`, {
      onError: msg => { rejected = msg },
    })
    guests.push(g)
  }
  net.flush(100)

  // First 5 guests join alongside the host (6 total); the 6th guest is rejected.
  assert.equal(host.lobby.players.length, 6)
  assert.equal(new Set(host.lobby.players.map(p => p.cat)).size, 6, 'every cat in the lobby must be unique')
  assert.match(rejected, /full/i)

  // Attempting to steal the host's cat is ignored.
  const p1Before = host.lobby.players[1].cat
  guests[0].pickCat('grey')
  net.flush(200)
  assert.equal(host.lobby.players[1].cat, p1Before)
  host.close()
})

test('players can change their name in the lobby before pressing ready', () => {
  const net = new LoopbackNetwork('NAME01', 21)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living' })
  const guest = new RaceGuest(net.connect('g1', { latencyMs: 10, jitterMs: 0, lossRate: 0 }), 'Cat 2', 'ginger', 'tok-name')
  net.flush(100)

  // Before pressing ready, both host and guest can rename themselves.
  host.renameHost('Captain Whiskers')
  guest.rename('Mochi')
  net.flush(200)
  assert.equal(host.lobby.players[0].name, 'Captain Whiskers')
  assert.equal(host.lobby.players[1].name, 'Mochi')
  assert.equal(guest.lobby?.players[1].name, 'Mochi')

  // Once the guest presses ready, name changes are ignored until they un-ready.
  guest.setReady(true)
  net.flush(260)
  guest.rename('LockedName')
  net.flush(320)
  assert.equal(host.lobby.players[1].name, 'Mochi', 'cannot rename while ready')

  guest.setReady(false)
  net.flush(380)
  guest.rename('Mochi II')
  net.flush(440)
  assert.equal(host.lobby.players[1].name, 'Mochi II', 'can rename again after un-readying')
  host.close()
})

test('host cannot start until everyone is ready and can kick unready players', () => {
  const net = new LoopbackNetwork('KICK01', 41)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living' })
  let kickedMsg = ''
  const g1 = new RaceGuest(net.connect('g1', { latencyMs: 10, jitterMs: 0, lossRate: 0 }), 'ReadyCat', 'ginger', 'tok-1')
  const g2 = new RaceGuest(net.connect('g2', { latencyMs: 10, jitterMs: 0, lossRate: 0 }), 'AfkCat', 'ragdoll', 'tok-2', {
    onError: msg => { kickedMsg = msg },
  })
  net.flush(100)

  // Nobody is ready yet: allReady is false and beginLoad is refused.
  assert.equal(host.allReady, false)
  host.beginLoad(1)
  assert.equal(host.lobby.phase, 'lobby')

  // g1 readies up; g2 is still waiting so start remains blocked and g1 cannot be kicked.
  g1.setReady(true)
  net.flush(200)
  assert.equal(host.allReady, false)
  assert.equal(host.kickPlayer('g1'), false, 'cannot kick a ready player')
  assert.equal(host.kickPlayer('host'), false, 'cannot kick the host')

  // Host kicks unready g2 -> g2 gets notified, seat & cat are freed, and start is now unlocked.
  assert.equal(host.kickPlayer('g2'), true)
  net.flush(300)
  assert.match(kickedMsg, /kicked/i)
  assert.equal(host.lobby.players.length, 2)
  assert.equal(host.allReady, true)
  assert.equal(host.pickHostCat('ragdoll'), true, 'kicked player cat is freed immediately')
  host.beginLoad(2)
  assert.equal(host.lobby.phase, 'loading')
  void g2
  host.close()
})

test('prediction, reconciliation, and interpolation stay synced under 120 ms RTT and 5% packet loss', () => {
  const net = new LoopbackNetwork('SYNC01', 77)
  let started = false
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living', maxPlayers: 4, bots: 'normal' }, {
    onStart: () => { started = true },
  })
  const guestEvents: RaceEvent[] = []
  const guest = new RaceGuest(
    net.connect('g1', { latencyMs: 55, jitterMs: 15, lossRate: 0.05 }),
    'Friend', 'ginger', 'tok-friend',
    {
      onLoad: (raceId) => guest.notifyLoaded(raceId, course),
      onEvents: ev => guestEvents.push(...ev),
    },
  )

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(200)
  assert.equal(host.lobby.players.length, 2)
  guest.setReady(true)
  advance(200)

  // Ready barrier: race must not launch until both host and guest have loaded the track.
  host.beginLoad(42)
  assert.equal(started, false)
  host.setHostCourse(course)
  assert.equal(started, false, 'waiting for guest asset load')
  advance(300)
  assert.equal(started, true, 'launches once guest reports loaded')
  assert.equal(guest.racing, true)

  // Distinct grid slots with safe spacing.
  const live = host.currentRace!
  assert.equal(live.racers.length, 4)
  for (let i = 0; i < live.racers.length; i++) {
    for (let j = i + 1; j < live.racers.length; j++) {
      assert.ok(Math.hypot(live.racers[i].kart.x - live.racers[j].kart.x, live.racers[i].kart.z - live.racers[j].kart.z) > 2.9)
    }
  }

  // Drive 6 seconds under 125 ms RTT + jitter + 5% packet loss, then brake to a stop and verify convergence.
  const stepMs = STEP * 1000
  let maxGap = 0, peakSpeed = 0
  let lastGuestPoses = guest.frame(STEP, IDLE, nowMs)
  for (let t = 0; t < 8 * 60; t++) {
    const drive = t > 200 && t < 380
    const hostInput: KartInput = drive ? { gas: 1, steer: 0, drift: false } : IDLE
    const guestInput: KartInput = drive ? { gas: 1, steer: t > 280 && t < 320 ? 0.35 : 0, drift: t > 285 && t < 315 } : IDLE
    host.stepTick(hostInput)
    lastGuestPoses = guest.frame(STEP, guestInput, nowMs)
    advance(stepMs)

    const auth = live.racers[guest.myIndex].kart
    peakSpeed = Math.max(peakSpeed, auth.speed)
    if (t > 240 && guest.ownerKart) {
      const dist = Math.hypot(guest.ownerKart.x - auth.x, guest.ownerKart.z - auth.z)
      maxGap = Math.max(maxGap, dist)
    }
  }

  const finalAuth = live.racers[guest.myIndex].kart
  const finalGap = Math.hypot(guest.ownerKart!.x - finalAuth.x, guest.ownerKart!.z - finalAuth.z)
  assert.ok(guestEvents.some(e => e.type === 'go'), 'guest received reliable Go event')
  assert.ok(peakSpeed > 18, `guest kart accelerated on host (peak ${peakSpeed.toFixed(1)} m/s)`)
  assert.ok(maxGap < 6.0, `predicted kart stayed bounded during lead (max gap ${maxGap.toFixed(2)} m)`)
  assert.ok(finalGap < 0.25, `reconciled kart converged with host after coasting (final gap ${finalGap.toFixed(3)} m)`)
  for (const k of lastGuestPoses) {
    assert.ok(Number.isFinite(k.x) && Number.isFinite(k.z) && Number.isFinite(k.heading), 'all rendered poses finite')
  }
  host.close()
})

test('networked reset teleports kart back to last checkpoint and snaps guest camera', () => {
  const net = new LoopbackNetwork('RST01', 99)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living' })
  let resetEvent = false
  const guest = new RaceGuest(net.connect('g1', { latencyMs: 25, jitterMs: 5, lossRate: 0 }), 'Friend', 'ragdoll', 'tok-r', {
    onLoad: id => guest.notifyLoaded(id, course),
    onEvents: evs => { if (evs.some(e => e.type === 'reset' && e.racer === guest.myIndex)) resetEvent = true },
  })

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(100)
  guest.setReady(true)
  advance(100)
  host.beginLoad(7)
  host.setHostCourse(course)
  advance(200)

  const stepMs = STEP * 1000
  // Drive past start line so respawn is established and kart moves >5 m away.
  for (let t = 0; t < 6 * 60; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, { gas: 1, steer: 0, drift: false }, nowMs)
    advance(stepMs)
  }
  const auth = host.currentRace!.racers[guest.myIndex]
  const beforeReset = { x: auth.kart.x, z: auth.kart.z }
  assert.ok(Math.hypot(beforeReset.x - auth.respawn.x, beforeReset.z - auth.respawn.z) > 4)

  // Press reset once and tick for 0.5 s.
  guest.cameraSnapPending = false
  for (let t = 0; t < 30; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, { gas: 0, steer: 0, drift: false, reset: t === 0 }, nowMs)
    advance(stepMs)
  }
  assert.equal(resetEvent, true, 'host emitted reset event for guest')
  assert.ok(Math.hypot(auth.kart.x - auth.respawn.x, auth.kart.z - auth.respawn.z) < 0.2, 'kart moved back to checkpoint')
  assert.equal(guest.cameraSnapPending, true, 'guest snapped camera instead of smoothing across the room')
  host.close()
})

test('mid-race disconnect hands kart to a bot and matching token reclaims control', () => {
  const net = new LoopbackNetwork('DROP01', 123)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living' })
  const guest = new RaceGuest(net.connect('g1', { latencyMs: 20, jitterMs: 0, lossRate: 0 }), 'Friend', 'tuxedo', 'rejoin-secret', {
    onLoad: id => guest.notifyLoaded(id, course),
  })

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(100)
  guest.setReady(true)
  advance(100)
  host.beginLoad(5)
  host.setHostCourse(course)
  advance(150)

  const gIdx = guest.myIndex
  assert.equal(host.currentRace!.racers[gIdx].bot, false)

  // Abrupt drop during live race -> bot takes over seamlessly.
  net.sever('g1')
  advance(50)
  assert.equal(host.currentRace!.racers[gIdx].bot, true, 'bot takes over disconnected guest kart')
  assert.equal(host.lobby.players.find(p => !p.host)?.connected, false)

  // Race keeps running while disconnected; bot accelerates once Go! fires.
  for (let t = 0; t < 5 * 60; t++) {
    host.stepTick(IDLE)
    advance(STEP * 1000)
  }
  assert.ok(host.currentRace!.racers[gIdx].kart.speed > 10, 'bot kept driving the dropped seat')

  // Guest reconnects with the same token and regains control of their seat.
  const rejoined = new RaceGuest(net.connect('g1-rejoin', { latencyMs: 20, jitterMs: 0, lossRate: 0 }), 'Friend', 'tuxedo', 'rejoin-secret', {
    onLoad: id => rejoined.notifyLoaded(id, course),
  })
  advance(200)
  assert.equal(host.currentRace!.racers[gIdx].bot, false, 'human reclaimed control on reconnect')
  assert.equal(rejoined.myIndex, gIdx)
  assert.equal(rejoined.racing, true)
  host.close()
})

test('DNF timer finishes a multi-human race cleanly after the leader crosses', () => {
  const net = new LoopbackNetwork('DNF01', 303)
  let hostStandings: Standing[] | null = null
  let guestStandings: Standing[] | null = null
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living' }, {
    onResults: s => { hostStandings = s },
  })
  const guest = new RaceGuest(net.connect('g1', { latencyMs: 15, jitterMs: 0, lossRate: 0 }), 'Friend', 'snow', 'tok-dnf', {
    onLoad: id => guest.notifyLoaded(id, course),
    onResults: s => { guestStandings = s },
  })

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(100)
  guest.setReady(true)
  advance(100)
  host.beginLoad(9)
  host.setHostCourse(course)
  advance(150)

  // Let host finish while guest stays parked; DNF countdown should end the race after 25 s.
  const live = host.currentRace!
  live.countdown = 0
  live.racers[host.myIndex].finished = true
  live.racers[host.myIndex].bot = true
  live.racers[host.myIndex].finishTime = 90
  live.racers[host.myIndex].place = 1

  for (let t = 0; t < 27 * 60 && !hostStandings; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, IDLE, nowMs)
    advance(STEP * 1000)
  }
  advance(100)

  assert.ok(hostStandings, 'host reached results via DNF timer')
  assert.ok(guestStandings, 'guest received results standings')
  assert.equal(host.lobby.phase, 'results')
  assert.equal((hostStandings as Standing[])[0].finished, true)
  assert.equal((hostStandings as Standing[])[1].finished, false)
  host.close()
})

test('guest predicts kart-to-kart bumps instead of phasing through a parked kart', () => {
  const net = new LoopbackNetwork('BUMP01', 55)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living' })
  let bumpedOnHost = false
  const guest = new RaceGuest(net.connect('g1', { latencyMs: 45, jitterMs: 5, lossRate: 0 }), 'Friend', 'ginger', 'tok-b', {
    onLoad: id => guest.notifyLoaded(id, course),
    onEvents: evs => { if (evs.some(e => e.type === 'bump')) bumpedOnHost = true },
  })

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(100)
  guest.setReady(true)
  advance(100)
  host.beginLoad(17)
  host.setHostCourse(course)
  advance(200)

  const live = host.currentRace!
  live.countdown = 0
  const hostKart = live.racers[host.myIndex].kart
  const guestKart = live.racers[guest.myIndex].kart
  // Park host directly 4 m in front of the guest on the start straight, facing the same direction.
  hostKart.x = guestKart.x + Math.cos(guestKart.heading) * 4
  hostKart.z = guestKart.z + Math.sin(guestKart.heading) * 4
  hostKart.heading = guestKart.heading
  hostKart.speed = 0
  // Let guest receive the new host pose before accelerating.
  for (let t = 0; t < 15; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, IDLE, nowMs)
    advance(STEP * 1000)
  }

  let closestPredicted = Infinity
  for (let t = 0; t < 90; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, { gas: 1, steer: 0, drift: false }, nowMs)
    advance(STEP * 1000)
    const d = Math.hypot(guest.ownerKart!.x - hostKart.x, guest.ownerKart!.z - hostKart.z)
    closestPredicted = Math.min(closestPredicted, d)
  }

  assert.equal(bumpedOnHost, true, 'bump event triggered on host')
  assert.ok(hostKart.speed > 2, `parked host got knocked forward (speed ${hostKart.speed.toFixed(1)})`)
  assert.ok(closestPredicted > 0.6, `guest never phased straight through the host (closest ${closestPredicted.toFixed(2)} m)`)
  host.close()
})

test('multiplayer Random track rolls a concrete shared track and avoids immediate repeats', () => {
  const net = new LoopbackNetwork('RND01', 88)
  const pool = ['living', 'night', 'kitchen', 'playroom']
  const hostLoaded: string[] = []
  const guestLoaded: string[] = []
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'random' }, {
    trackIds: pool,
    onLoad: trackId => { hostLoaded.push(trackId); host.setHostCourse(course) },
  })
  const guest = new RaceGuest(net.connect('g1', { latencyMs: 10, jitterMs: 0, lossRate: 0 }), 'Friend', 'calico', 'tok-rnd', {
    onLoad: (raceId, trackId) => { guestLoaded.push(trackId); guest.notifyLoaded(raceId, course) },
  })

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(100)
  assert.equal(host.lobby.trackId, 'random')
  assert.equal(guest.lobby?.trackId, 'random')

  guest.setReady(true)
  advance(100)
  host.beginLoad(101)
  advance(200)
  assert.equal(hostLoaded.length, 1)
  assert.equal(guestLoaded.length, 1)
  assert.ok(pool.includes(hostLoaded[0]), `rolled concrete track: ${hostLoaded[0]}`)
  assert.equal(guestLoaded[0], hostLoaded[0], 'host and guest load the same rolled track')
  assert.equal(host.lobby.trackId, 'random', 'lobby selection stays random for next race')

  // Return to lobby, ready up again, and start a second race -> rolls a different track.
  host.returnToLobby()
  advance(100)
  guest.setReady(true)
  advance(100)
  host.beginLoad(202)
  advance(200)
  assert.equal(hostLoaded.length, 2)
  assert.equal(guestLoaded[1], hostLoaded[1])
  assert.notEqual(hostLoaded[1], hostLoaded[0], 'avoids rolling the exact same track twice in a row')
  host.close()
})

test('parseIceServers handles both Metered array and Cloudflare object TURN responses', () => {
  const fromArray = parseIceServers([
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'turn:relay.example:443?transport=tcp', username: 'u', credential: 'p' },
    { bad: true },
  ])
  assert.equal(fromArray.length, 2)
  assert.equal(fromArray[1].username, 'u')
  assert.equal(fromArray[1].credential, 'p')

  const fromObject = parseIceServers({
    iceServers: [{ urls: ['turn:a.example:3478', 'turns:a.example:443?transport=tcp'], username: 'cf', credential: 'tok' }],
  })
  assert.equal(fromObject.length, 1)
  assert.deepEqual(fromObject[0].urls, ['turn:a.example:3478', 'turns:a.example:443?transport=tcp'])

  assert.deepEqual(parseIceServers(null), [])
})

test('describeConnectTimeout distinguishes broker, unanswered host, and NAT/firewall blocks', () => {
  assert.match(describeConnectTimeout('WH647P', 'broker', false), /matchmaking/i)
  assert.match(describeConnectTimeout('WH647P', 'offer', false), /did not answer/i)
  assert.match(describeConnectTimeout('WH647P', 'ice', false), /TURN relay/i)
  assert.doesNotMatch(describeConnectTimeout('WH647P', 'ice', true), /TURN relay/i)
})

test('room maxPlayers clamps to current players, gates joins, and controls empty-slot bot fill', () => {
  const net = new LoopbackNetwork('SLOTS1', 61)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living' })

  // Defaults: 6 slots, bots None, autoReset On.
  assert.equal(host.lobby.maxPlayers, 6)
  assert.equal(host.lobby.bots, 'none')
  assert.equal(host.lobby.autoReset, true)

  // Two guests join -> 3 players total. Lowering maxPlayers below 3 is prevented.
  const g1 = new RaceGuest(net.connect('g1', { latencyMs: 5, jitterMs: 0, lossRate: 0 }), 'P2', 'ginger', 't1', {
    onLoad: id => g1.notifyLoaded(id, course),
  })
  const g2 = new RaceGuest(net.connect('g2', { latencyMs: 5, jitterMs: 0, lossRate: 0 }), 'P3', 'snow', 't2', {
    onLoad: id => g2.notifyLoaded(id, course),
  })
  net.flush(50)
  assert.equal(host.lobby.players.length, 3)

  assert.equal(host.setMaxPlayers(2), false, 'cannot lower maxPlayers below current player count')
  assert.equal(host.lobby.maxPlayers, 3)

  // At 3/3 slots, a fourth player is rejected.
  let fullMsg = ''
  const g3 = new RaceGuest(net.connect('g3', { latencyMs: 5, jitterMs: 0, lossRate: 0 }), 'P4', 'calico', 't3', {
    onError: msg => { fullMsg = msg },
  })
  net.flush(100)
  assert.match(fullMsg, /full/i)
  assert.equal(host.lobby.players.length, 3)
  void g3

  // Raise maxPlayers to 5 -> 2 empty slots. With Bot = None, starting runs with only the 3 current players.
  assert.equal(host.setMaxPlayers(5), true)
  g1.setReady(true)
  g2.setReady(true)
  net.flush(150)

  host.beginLoad(11)
  host.setHostCourse(course)
  net.flush(200)
  assert.equal(host.currentRace!.racers.length, 3, 'Bot=None starts with only current players even with empty slots')
  assert.ok(host.currentRace!.racers.every(r => r.human))

  // Return to room, choose Bot = Hard -> starting auto-fills the 2 empty slots with Hard bots (5 racers total).
  host.returnToLobby()
  host.setBots('hard')
  net.flush(250)
  assert.equal(g1.lobby?.bots, 'hard')
  g1.setReady(true)
  g2.setReady(true)
  net.flush(300)

  host.beginLoad(22)
  host.setHostCourse(course)
  net.flush(350)
  assert.equal(host.currentRace!.racers.length, 5, 'Bot=Hard auto-fills the 2 empty slots')
  assert.equal(host.currentRace!.level, 'hard')
  assert.equal(host.currentRace!.racers.filter(r => r.bot).length, 2)
  assert.equal(host.currentRace!.racers.filter(r => r.human).length, 3)
  host.close()
})

test('solo host room can start with empty slots either alone or auto-filled with bots', () => {
  const net = new LoopbackNetwork('SOLO01', 62)
  const host = new RaceHost(net.host, cats, 'Solo', 'grey', { trackId: 'living' })
  assert.equal(host.lobby.maxPlayers, 6)
  assert.equal(host.lobby.bots, 'none')

  // Bot = None -> 1 racer.
  host.beginLoad(1)
  host.setHostCourse(course)
  assert.equal(host.currentRace!.racers.length, 1)

  // Return to room, set Players = 4, Bot = Easy -> 1 human + 3 Easy bots.
  host.returnToLobby()
  host.setMaxPlayers(4)
  host.setBots('easy')
  host.beginLoad(2)
  host.setHostCourse(course)
  assert.equal(host.currentRace!.racers.length, 4)
  assert.equal(host.currentRace!.level, 'easy')
  assert.equal(host.currentRace!.racers.filter(r => !r.human).length, 3)
  host.close()
})

test('room autoReset toggle propagates to guests and disables off-track auto-reset while preserving manual reset', () => {
  const net = new LoopbackNetwork('AUTO01', 63)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living' })
  const guest = new RaceGuest(net.connect('g1', { latencyMs: 15, jitterMs: 0, lossRate: 0 }), 'Friend', 'tuxedo', 'tok-ar', {
    onLoad: id => guest.notifyLoaded(id, course),
  })

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(100)

  host.setAutoReset(false)
  advance(100)
  assert.equal(host.lobby.autoReset, false)
  assert.equal(guest.lobby?.autoReset, false)

  guest.setReady(true)
  advance(100)
  host.beginLoad(33)
  host.setHostCourse(course)
  advance(150)

  const live = host.currentRace!
  assert.equal(live.autoReset, false)
  live.countdown = 0

  // Place guest off-track and run 4.5 seconds: offTrack flag reaches guest, autoReset stays 0, kart is not reset.
  const gRacer = live.racers[guest.myIndex]
  gRacer.kart.z -= 18
  for (let t = 0; t < 270; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, IDLE, nowMs)
    advance(STEP * 1000)
  }
  const snap = guest.currentSnaps[guest.myIndex]
  assert.equal(snap.offTrack, true, 'guest HUD receives offTrack alert flag')
  assert.equal(snap.autoReset, 0, 'no auto-reset countdown when toggle is off')
  assert.ok(Math.hypot(gRacer.kart.x - gRacer.respawn.x, gRacer.kart.z - gRacer.respawn.z) > 10)

  // Manual reset via guest input still puts them back on track.
  for (let t = 0; t < 20; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, { gas: 0, steer: 0, drift: false, reset: t === 0 }, nowMs)
    advance(STEP * 1000)
  }
  assert.ok(Math.hypot(gRacer.kart.x - gRacer.respawn.x, gRacer.kart.z - gRacer.respawn.z) < 0.2)
  host.close()
})

test('guest does not double-simulate or snap during heavy jitter and packet loss', () => {
  const net = new LoopbackNetwork('JITT01', 909)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living', maxPlayers: 2, bots: 'none' })
  const guest = new RaceGuest(
    net.connect('g1', { latencyMs: 55, jitterMs: 35, lossRate: 0.15 }),
    'Friend', 'ginger', 'tok-jitt',
    { onLoad: id => guest.notifyLoaded(id, course) },
  )

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(200)
  guest.setReady(true)
  advance(200)
  host.beginLoad(42)
  host.setHostCourse(course)
  advance(350)

  const live = host.currentRace!
  live.countdown = 0
  const drive: KartInput = { gas: 1, steer: 0, drift: false }
  // Warm up initial snapshot so first-packet snap is behind us.
  for (let t = 0; t < 20; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, drive, nowMs)
    advance(STEP * 1000)
  }
  guest.cameraSnapPending = false

  let prevSelf: { x: number; z: number } | null = null
  let maxStepJump = 0
  let falseSnaps = 0
  for (let t = 0; t < 4 * 60; t++) {
    host.stepTick(IDLE)
    const poses = guest.frame(STEP, drive, nowMs)
    advance(STEP * 1000)
    if (guest.cameraSnapPending) { falseSnaps++; guest.cameraSnapPending = false }
    const self = poses[guest.myIndex]
    if (prevSelf) maxStepJump = Math.max(maxStepJump, Math.hypot(self.x - prevSelf.x, self.z - prevSelf.z))
    prevSelf = { x: self.x, z: self.z }
  }

  assert.equal(falseSnaps, 0, `no false camera snaps during jittery driving (got ${falseSnaps})`)
  assert.ok(maxStepJump < 1.0, `rendered kart stayed smooth per tick under 15% loss + 35 ms jitter (max step ${maxStepJump.toFixed(2)} m)`)
  host.close()
})

test('guest finishing first hands off smoothly to post-finish bot without snapping backward', () => {
  const net = new LoopbackNetwork('FIN01', 910)
  const host = new RaceHost(net.host, cats, 'Host', 'grey', { trackId: 'living', maxPlayers: 2, bots: 'none' })
  const guest = new RaceGuest(
    net.connect('g1', { latencyMs: 60, jitterMs: 20, lossRate: 0.08 }),
    'Friend', 'ragdoll', 'tok-fin',
    { onLoad: id => guest.notifyLoaded(id, course) },
  )

  let nowMs = 0
  const advance = (ms: number) => { nowMs += ms; net.flush(nowMs) }
  advance(200)
  guest.setReady(true)
  advance(200)
  host.beginLoad(55)
  host.setHostCourse(course)
  advance(350)

  const live = host.currentRace!
  live.countdown = 0
  const drive: KartInput = { gas: 1, steer: 0, drift: false }
  for (let t = 0; t < 120; t++) {
    host.stepTick(IDLE)
    guest.frame(STEP, drive, nowMs)
    advance(STEP * 1000)
  }

  // Mark the guest as finished while the host is still racing (enters DNF window with post-finish bot).
  const gRacer = live.racers[guest.myIndex]
  gRacer.finished = true
  gRacer.bot = true
  gRacer.finishTime = 80
  gRacer.place = 1
  guest.cameraSnapPending = false

  let prevSelf: { x: number; z: number } | null = null
  let maxStepJump = 0
  let falseSnaps = 0
  for (let t = 0; t < 3 * 60; t++) {
    host.stepTick(IDLE)
    const poses = guest.frame(STEP, drive, nowMs)
    advance(STEP * 1000)
    if (guest.cameraSnapPending) { falseSnaps++; guest.cameraSnapPending = false }
    const self = poses[guest.myIndex]
    if (prevSelf) maxStepJump = Math.max(maxStepJump, Math.hypot(self.x - prevSelf.x, self.z - prevSelf.z))
    prevSelf = { x: self.x, z: self.z }
  }

  assert.equal(falseSnaps, 0, `no camera snaps after crossing finish line (got ${falseSnaps})`)
  assert.ok(maxStepJump < 1.0, `post-finish transition stayed smooth without backward snap (max step ${maxStepJump.toFixed(2)} m)`)
  host.close()
})
