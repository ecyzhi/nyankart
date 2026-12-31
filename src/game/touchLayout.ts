import { clamp, lerp } from '../sim/math.ts'
import type { KartInput } from '../sim/types.ts'

export type ControlScheme = 'arrows' | 'wheel' | 'tap' | 'tilt'
export type TouchMode = 'auto' | 'on' | 'off'
export type ControlId = 'left' | 'right' | 'wheel' | 'drift' | 'brake' | 'driftL' | 'brakeL' | 'gas' | 'pause' | 'reset' | 'camera'

export interface ControlSlot {
  /** Normalized center X (0..1 across viewport width). */
  x: number
  /** Normalized center Y (0..1 across viewport height). */
  y: number
  /** Button scale multiplier (0.65..1.5). */
  scale: number
}

export type CustomLayout = Partial<Record<ControlId, ControlSlot>>

export interface TouchConfig {
  scheme: ControlScheme
  autoAccelerate: boolean
  /** 0..1 steering sensitivity (0.5 default). */
  sensitivity: number
  /** Swaps left and right control sides for left-handed play. */
  flip: boolean
  /** 0.25..1 button opacity while driving. */
  opacity: number
  layout: CustomLayout
}

export interface TouchDriveState {
  left: boolean
  right: boolean
  /** Seconds the current arrow or tap direction has been held continuously. */
  digitalHold: number
  /** Analog wheel displacement in [-1, 1] from pad center. */
  wheelAxis: number
  /** Tilt steering angle in degrees (negative = left, positive = right). */
  tiltDegrees: number
  /** Neutral tilt calibration offset in degrees. */
  tiltZero: number
  drift: boolean
  brake: boolean
  gas: boolean
}

export interface SchemeInfo {
  id: ControlScheme
  title: string
  short: string
}

export const CONTROL_SCHEMES: readonly SchemeInfo[] = [
  { id: 'arrows', title: 'Directional', short: 'Left & right arrows' },
  { id: 'wheel', title: 'Steering wheel', short: 'Drag wheel to steer' },
  { id: 'tap', title: 'Tap to steer', short: 'Tap screen sides' },
  { id: 'tilt', title: 'Tilt to steer', short: 'Tilt your phone' },
]

export const CONTROL_LABELS: Record<ControlId, string> = {
  left: 'Steer left',
  right: 'Steer right',
  wheel: 'Steering wheel',
  drift: 'Drift',
  brake: 'Brake / Reverse',
  driftL: 'Drift (Left)',
  brakeL: 'Brake (Left)',
  gas: 'Gas',
  pause: 'Pause',
  reset: 'Back on track',
  camera: 'Look at cat',
}

export const ALL_CONTROL_IDS: readonly ControlId[] = ['left', 'right', 'wheel', 'drift', 'brake', 'driftL', 'brakeL', 'gas', 'pause', 'reset', 'camera']

const SLOT_MIN_X = 0.04
const SLOT_MAX_X = 0.96
const SLOT_MIN_Y = 0.06
const SLOT_MAX_Y = 0.94
export const SLOT_MIN_SCALE = 0.65
export const SLOT_MAX_SCALE = 1.5

export function clampSlot(slot: ControlSlot): ControlSlot {
  return {
    x: clamp(Number.isFinite(slot.x) ? slot.x : 0.5, SLOT_MIN_X, SLOT_MAX_X),
    y: clamp(Number.isFinite(slot.y) ? slot.y : 0.5, SLOT_MIN_Y, SLOT_MAX_Y),
    scale: clamp(Number.isFinite(slot.scale) ? slot.scale : 1, SLOT_MIN_SCALE, SLOT_MAX_SCALE),
  }
}

/** Keeps only valid saved control slots, ignoring corrupt or unknown keys. */
export function sanitizeLayout(raw: unknown): CustomLayout {
  const out: CustomLayout = {}
  if (!raw || typeof raw !== 'object') return out
  const record = raw as Record<string, unknown>
  for (const id of ALL_CONTROL_IDS) {
    const entry = record[id]
    if (!entry || typeof entry !== 'object') continue
    const s = entry as Partial<ControlSlot>
    if (typeof s.x === 'number' && typeof s.y === 'number') {
      out[id] = clampSlot({ x: s.x, y: s.y, scale: typeof s.scale === 'number' ? s.scale : 1 })
    }
  }
  return out
}

/** Which on-screen controls belong to a scheme and acceleration mode. */
export function activeControlIds(scheme: ControlScheme, autoAccelerate: boolean): ControlId[] {
  const ids: ControlId[] = []
  if (scheme === 'arrows') ids.push('left', 'right')
  else if (scheme === 'wheel') ids.push('wheel')
  if (scheme === 'tap') ids.push('driftL', 'brakeL')
  ids.push('drift', 'brake')
  if (!autoAccelerate) ids.push('gas')
  ids.push('pause', 'reset', 'camera')
  return ids
}

/** Mirrors a saved layout across the horizontal center while keeping left arrow to the left of right arrow. */
export function mirrorLayout(layout: CustomLayout): CustomLayout {
  const next: CustomLayout = {}
  for (const id of ALL_CONTROL_IDS) {
    const slot = layout[id]
    if (!slot) continue
    next[id] = clampSlot({ ...slot, x: 1 - slot.x })
  }
  if (next.left && next.right && next.left.x > next.right.x) {
    const leftX = next.right.x
    next.right = { ...next.right, x: next.left.x }
    next.left = { ...next.left, x: leftX }
  }
  return next
}

/** Ergonomic landscape defaults tuned for two-thumb mobile play. */
export function defaultLayout(scheme: ControlScheme, autoAccelerate: boolean, flip: boolean): Record<ControlId, ControlSlot> {
  const base: Record<ControlId, ControlSlot> = {
    left: { x: 0.105, y: 0.77, scale: 1 },
    right: { x: 0.245, y: 0.77, scale: 1 },
    wheel: { x: 0.165, y: 0.72, scale: 1 },
    drift: { x: 0.885, y: 0.74, scale: 1 },
    brake: autoAccelerate ? { x: 0.73, y: 0.82, scale: 1 } : { x: 0.65, y: 0.82, scale: 1 },
    driftL: { x: 0.115, y: 0.74, scale: 1 },
    brakeL: { x: 0.265, y: 0.82, scale: 1 },
    gas: { x: 0.76, y: 0.65, scale: 1 },
    // Top-left keeps utility controls clear of the F3 diagnostic bar (top-center) and combined lap+map (top-right).
    pause: { x: 0.055, y: 0.11, scale: 1 },
    reset: { x: 0.125, y: 0.11, scale: 1 },
    camera: { x: 0.195, y: 0.11, scale: 1 },
  }

  // Tap to steer puts Drift and Brake on both sides so whichever thumb is steering, the free thumb can drift or brake.
  if (scheme === 'tap') {
    base.driftL = { x: 0.115, y: 0.74, scale: 1 }
    base.brakeL = { x: 0.265, y: 0.82, scale: 1 }
    base.drift = { x: 0.885, y: 0.74, scale: 1 }
    if (autoAccelerate) {
      base.brake = { x: 0.735, y: 0.82, scale: 1 }
    } else {
      base.brake = { x: 0.65, y: 0.82, scale: 1 }
      base.gas = { x: 0.76, y: 0.64, scale: 1 }
    }
  } else if (scheme === 'tilt') {
    // Tilt frees up the left thumb, so split Brake left and Drift/Gas right for a balanced grip.
    base.brake = { x: 0.12, y: 0.77, scale: 1 }
    if (autoAccelerate) {
      base.drift = { x: 0.885, y: 0.76, scale: 1 }
    } else {
      base.gas = { x: 0.89, y: 0.78, scale: 1 }
      base.drift = { x: 0.745, y: 0.67, scale: 1 }
    }
  }

  if (!flip) return base

  const flipped: Record<ControlId, ControlSlot> = { ...base }
  for (const id of ['left', 'right', 'wheel', 'drift', 'brake', 'driftL', 'brakeL', 'gas'] as const) {
    flipped[id] = clampSlot({ ...base[id], x: 1 - base[id].x })
  }
  // Keep '<' on the left of '>' even when moved to the right thumb side.
  const lx = flipped.right.x
  flipped.right = { ...flipped.right, x: flipped.left.x }
  flipped.left = { ...flipped.left, x: lx }
  return flipped
}

/** Final normalized position and scale for one control, preferring user overrides. */
export function resolveControlSlot(id: ControlId, config: TouchConfig): ControlSlot {
  const custom = config.layout[id]
  if (custom) return clampSlot(custom)
  return defaultLayout(config.scheme, config.autoAccelerate, config.flip)[id]
}

/** Digital arrow/tap steering ramps slightly at low sensitivity for micro-adjustments, while still reaching full lock. */
export function computeDigitalSteer(left: boolean, right: boolean, holdSeconds: number, sensitivity: number): number {
  const dir = (right ? 1 : 0) - (left ? 1 : 0)
  if (dir === 0) return 0
  const s = clamp(sensitivity, 0, 1)
  const ramp = s >= 0.65 ? 0 : (0.65 - s) * 0.24
  if (ramp <= 1e-4) return dir
  const strength = lerp(0.42, 1, clamp(holdSeconds / ramp, 0, 1))
  return dir * strength
}

/** Maps normalized wheel thumb offset [-1, 1] to proportional steering with a small center deadzone. */
export function computeWheelSteer(axis: number, sensitivity: number): number {
  const deadzone = 0.06
  const mag = Math.abs(axis)
  if (mag <= deadzone) return 0
  const norm = (mag - deadzone) / (1 - deadzone)
  const gain = lerp(0.7, 1.55, clamp(sensitivity, 0, 1))
  return Math.sign(axis) * clamp(norm * gain, 0, 1)
}

/** Converts DeviceOrientation (beta, gamma) + screen rotation angle into landscape steering degrees (+ right, - left). */
export function tiltAngleFromOrientation(beta: number, gamma: number, screenAngle: number): number {
  const angle = ((Math.round(screenAngle / 90) * 90) % 360 + 360) % 360
  if (angle === 90) return beta
  if (angle === 270) return -beta
  if (angle === 180) return -gamma
  return gamma
}

/** Maps phone tilt degrees to steering [-1, 1], with a steady center deadzone so straights feel calm. */
export function computeTiltSteer(rawDegrees: number, zeroDegrees: number, sensitivity: number): number {
  const delta = rawDegrees - zeroDegrees
  const deadzone = 2.5
  const mag = Math.abs(delta)
  if (mag <= deadzone) return 0
  const maxAngle = lerp(38, 13, clamp(sensitivity, 0, 1))
  const t = clamp((mag - deadzone) / Math.max(4, maxAngle - deadzone), 0, 1)
  // Slight quadratic curve near center prevents jitter while reaching full lock reliably.
  return Math.sign(delta) * lerp(t * t, t, 0.55)
}

/** Combines touch controls state + config into the exact KartInput expected by src/sim. */
export function computeTouchDrive(state: TouchDriveState, config: TouchConfig): KartInput {
  let steer = 0
  if (config.scheme === 'arrows' || config.scheme === 'tap') {
    steer = computeDigitalSteer(state.left, state.right, state.digitalHold, config.sensitivity)
  } else if (config.scheme === 'wheel') {
    steer = computeWheelSteer(state.wheelAxis, config.sensitivity)
  } else if (config.scheme === 'tilt') {
    steer = computeTiltSteer(state.tiltDegrees, state.tiltZero, config.sensitivity)
  }

  let gas = 0
  if (state.brake) gas = -1
  else if (config.autoAccelerate || state.gas) gas = 1

  return {
    gas: clamp(gas, -1, 1),
    steer: clamp(steer, -1, 1),
    drift: state.drift,
  }
}
