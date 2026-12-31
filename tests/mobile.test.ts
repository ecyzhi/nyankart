import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultSettings, sanitizeSettings } from '../src/game/store.ts'
import {
  activeControlIds,
  computeDigitalSteer,
  computeTiltSteer,
  computeTouchDrive,
  computeWheelSteer,
  defaultLayout,
  mirrorLayout,
  resolveControlSlot,
  sanitizeLayout,
  tiltAngleFromOrientation,
  type TouchConfig,
  type TouchDriveState,
} from '../src/game/touchLayout.ts'

const emptyState = (patch: Partial<TouchDriveState> = {}): TouchDriveState => ({
  left: false, right: false, digitalHold: 0.25, wheelAxis: 0,
  tiltDegrees: 0, tiltZero: 0, drift: false, brake: false, gas: false,
  ...patch,
})

const configOf = (patch: Partial<TouchConfig> = {}): TouchConfig => ({
  scheme: 'arrows', autoAccelerate: true, sensitivity: 0.5, flip: false, opacity: 0.85, layout: {},
  ...patch,
})

test('directional arrows auto-accelerate, brake overrides gas, and drift passes through', () => {
  const cfg = configOf({ scheme: 'arrows', autoAccelerate: true })
  assert.deepEqual(computeTouchDrive(emptyState(), cfg), { gas: 1, steer: 0, drift: false })
  assert.deepEqual(computeTouchDrive(emptyState({ brake: true }), cfg), { gas: -1, steer: 0, drift: false })
  const rightDrift = computeTouchDrive(emptyState({ right: true, drift: true }), cfg)
  assert.equal(rightDrift.gas, 1)
  assert.equal(rightDrift.steer, 1)
  assert.equal(rightDrift.drift, true)
  assert.equal(computeTouchDrive(emptyState({ left: true, right: true }), cfg).steer, 0)
})

test('manual gas mode requires holding gas to accelerate', () => {
  const cfg = configOf({ scheme: 'arrows', autoAccelerate: false })
  assert.equal(computeTouchDrive(emptyState(), cfg).gas, 0)
  assert.equal(computeTouchDrive(emptyState({ gas: true }), cfg).gas, 1)
  assert.equal(computeTouchDrive(emptyState({ gas: true, brake: true }), cfg).gas, -1)
})

test('digital sensitivity adds a gentle tap ramp at low values and still reaches full lock', () => {
  const lowStart = computeDigitalSteer(false, true, 0.01, 0.1)
  const lowHeld = computeDigitalSteer(false, true, 0.2, 0.1)
  const highStart = computeDigitalSteer(false, true, 0.01, 0.8)
  assert.ok(lowStart > 0.3 && lowStart < 0.7, `expected gentle ramp start, got ${lowStart}`)
  assert.equal(lowHeld, 1)
  assert.equal(highStart, 1)
})

test('steering wheel applies deadzone, proportional response and sensitivity scaling', () => {
  assert.equal(computeWheelSteer(0.04, 0.5), 0)
  const gentle = computeWheelSteer(0.4, 0.1)
  const sharp = computeWheelSteer(0.4, 0.9)
  assert.ok(gentle > 0 && sharp > gentle, `expected ${sharp} > ${gentle}`)
  assert.equal(computeWheelSteer(-1, 0.5), -1)
})

test('tilt orientation mapping handles landscape-left, landscape-right and calibration zero', () => {
  assert.equal(tiltAngleFromOrientation(18, -5, 90), 18)
  assert.equal(tiltAngleFromOrientation(18, -5, 270), -18)
  assert.equal(tiltAngleFromOrientation(18, -5, -90), -18)
  assert.equal(tiltAngleFromOrientation(18, -5, 0), -5)

  assert.equal(computeTiltSteer(10, 9, 0.5), 0) // within 2.5 deg deadzone
  const soft = computeTiltSteer(14, 0, 0.1)
  const crisp = computeTiltSteer(14, 0, 0.9)
  assert.ok(soft > 0 && crisp > soft && crisp <= 1, `expected crisp ${crisp} > soft ${soft}`)
  assert.equal(computeTiltSteer(-45, 0, 0.5), -1)
})

test('flip keeps left arrow to the left of right arrow in both default and custom layouts', () => {
  const normal = defaultLayout('arrows', true, false)
  const flipped = defaultLayout('arrows', true, true)
  assert.ok(normal.left.x < normal.right.x && normal.right.x < 0.5)
  assert.ok(flipped.left.x < flipped.right.x && flipped.left.x > 0.5)
  assert.ok(flipped.drift.x < 0.5)

  const custom = mirrorLayout({ left: { x: 0.12, y: 0.8, scale: 1.1 }, right: { x: 0.28, y: 0.8, scale: 1.1 }, drift: { x: 0.86, y: 0.78, scale: 1.2 } })
  assert.ok(custom.left!.x < custom.right!.x && custom.left!.x > 0.7)
  assert.ok(custom.drift!.x < 0.2)
})

test('active controls match every scheme and auto-accelerate mode', () => {
  assert.ok(activeControlIds('arrows', true).includes('left'))
  assert.ok(!activeControlIds('arrows', true).includes('gas'))
  assert.ok(!activeControlIds('arrows', true).includes('driftL'))
  assert.ok(activeControlIds('arrows', false).includes('gas'))
  assert.ok(activeControlIds('wheel', true).includes('wheel'))
  const tapIds = activeControlIds('tap', true)
  assert.ok(!tapIds.includes('left'))
  for (const id of ['drift', 'brake', 'driftL', 'brakeL'] as const) {
    assert.ok(tapIds.includes(id), `expected tap controls to include ${id}`)
  }
  const tapLayout = defaultLayout('tap', true, false)
  assert.ok(tapLayout.driftL.x < 0.5 && tapLayout.brakeL.x < 0.5, 'left tap buttons sit on the left half')
  assert.ok(tapLayout.drift.x > 0.5 && tapLayout.brake.x > 0.5, 'right tap buttons sit on the right half')
  assert.ok(!activeControlIds('tilt', true).includes('wheel'))
  assert.ok(!activeControlIds('tilt', true).includes('driftL'))
  for (const id of ['pause', 'reset', 'camera'] as const) {
    assert.ok(activeControlIds('tap', true).includes(id))
  }
})

test('layout sanitization and slot resolution clamp out-of-range values safely', () => {
  const clean = sanitizeLayout({
    drift: { x: 4, y: -2, scale: 9 },
    left: { x: 0.2, y: 0.75 },
    bogus: { x: 0.5, y: 0.5, scale: 1 },
  })
  assert.deepEqual(clean.drift, { x: 0.96, y: 0.06, scale: 1.5 })
  assert.deepEqual(clean.left, { x: 0.2, y: 0.75, scale: 1 })
  assert.equal((clean as Record<string, unknown>).bogus, undefined)

  const resolved = resolveControlSlot('drift', configOf({ layout: clean }))
  assert.deepEqual(resolved, { x: 0.96, y: 0.06, scale: 1.5 })
})

test('mobile defaults pick lower picture quality and hide key hints while desktop keeps high quality', () => {
  const mobile = defaultSettings(true)
  const desktop = defaultSettings(false)
  assert.ok(mobile.quality === 'medium' || mobile.quality === 'low')
  assert.equal(mobile.hints, false)
  assert.equal(mobile.diagnosticsPos, 'top')
  assert.equal(mobile.touchOpacity, 0.6)
  assert.equal(desktop.quality, 'high')
  assert.equal(desktop.hints, true)
  assert.equal(desktop.diagnosticsPos, 'top')
  assert.equal(desktop.touchOpacity, 0.6)

  const migrated = sanitizeSettings({
    cat: 'snow', quality: 'medium', diagnosticsPos: 'bottom', controlScheme: 'invalid', touchMode: 'bad',
    steerSensitivity: 2.5, touchOpacity: 0.05,
    touchLayout: { brake: { x: 0.7, y: 0.85, scale: 1.25 } },
  }, desktop)
  assert.equal(migrated.cat, 'snow')
  assert.equal(migrated.quality, 'medium')
  assert.equal(migrated.diagnosticsPos, 'bottom')
  assert.equal(migrated.controlScheme, 'arrows')
  assert.equal(migrated.touchMode, 'auto')
  assert.equal(migrated.steerSensitivity, 1)
  assert.equal(migrated.touchOpacity, 0.25)
  assert.deepEqual(migrated.touchLayout.brake, { x: 0.7, y: 0.85, scale: 1.25 })

  const badPos = sanitizeSettings({ diagnosticsPos: 'left' }, desktop)
  assert.equal(badPos.diagnosticsPos, 'top')
})
