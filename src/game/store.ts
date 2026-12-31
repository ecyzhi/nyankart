import { clamp } from '../sim/math.ts'
import { type ControlScheme, type CustomLayout, sanitizeLayout, type TouchConfig, type TouchMode } from './touchLayout.ts'

export interface Settings {
  cat: string; track: string; playerName: string
  quality: 'low' | 'medium' | 'high'
  /** 0-1 */
  master: number; music: number; engine: number; effects: number; cameraSpeed: number; viewWidth: number
  hints: boolean; diagnostics: boolean
  /** Whether the F3 diagnostic overlay sits along the top or bottom edge. */
  diagnosticsPos: 'top' | 'bottom'
  /** Whether touch controls appear: automatically on touch devices, always on, or off. */
  touchMode: TouchMode
  controlScheme: ControlScheme
  autoAccelerate: boolean
  /** 0-1 steering sensitivity for touch buttons, wheel, tap and tilt. */
  steerSensitivity: number
  /** Swap left/right control layout for left-handed play. */
  flipControls: boolean
  /** 0.25-1 opacity of on-screen driving buttons. */
  touchOpacity: number
  /** Per-button custom positions and sizes saved by the layout editor. */
  touchLayout: CustomLayout
}
export interface Records { bestLap: number; bestRace: number }

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(pointer: coarse)').matches || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
}

/** Phones have tighter GPU memory and thermal budgets, so start lower there until the player raises it. */
export function defaultQuality(touch = isTouchDevice()): Settings['quality'] {
  if (!touch) return 'high'
  if (typeof navigator !== 'undefined') {
    const nav = navigator as Navigator & { deviceMemory?: number }
    if ((typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) || (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency <= 4)) return 'low'
  }
  return 'medium'
}

export function defaultSettings(touch = isTouchDevice()): Settings {
  return {
    cat: 'grey', track: 'random', playerName: '',
    quality: defaultQuality(touch), master: 1, music: 0.75, engine: 1, effects: 1, cameraSpeed: 0.5, viewWidth: 0.5,
    hints: !touch, diagnostics: false, diagnosticsPos: 'top',
    touchMode: 'auto', controlScheme: 'arrows', autoAccelerate: true,
    steerSensitivity: 0.5, flipControls: false, touchOpacity: 0.5, touchLayout: {},
  }
}

export const DEFAULTS: Settings = defaultSettings()

export const touchConfigOf = (s: Settings): TouchConfig => ({
  scheme: s.controlScheme,
  autoAccelerate: s.autoAccelerate,
  sensitivity: s.steerSensitivity,
  flip: s.flipControls,
  opacity: s.touchOpacity,
  layout: s.touchLayout,
})

const VALID_TOUCH_MODE = new Set<TouchMode>(['auto', 'on', 'off'])
const VALID_SCHEME = new Set<ControlScheme>(['arrows', 'wheel', 'tap', 'tilt'])
const VALID_QUALITY = new Set<Settings['quality']>(['low', 'medium', 'high'])
const VALID_DIAGNOSTICS_POS = new Set<Settings['diagnosticsPos']>(['top', 'bottom'])

export function sanitizeSettings(saved: unknown, defaults: Settings = defaultSettings()): Settings {
  const result: Settings = { ...defaults, touchLayout: { ...defaults.touchLayout } }
  if (!saved || typeof saved !== 'object') return result
  const raw = saved as Record<string, unknown>
  for (const k of Object.keys(defaults) as (keyof Settings)[]) {
    if (k === 'touchLayout') continue
    if (typeof raw[k] === typeof defaults[k]) (result as unknown as Record<string, unknown>)[k] = raw[k]
  }
  if (!VALID_QUALITY.has(result.quality)) result.quality = defaults.quality
  if (!VALID_DIAGNOSTICS_POS.has(result.diagnosticsPos)) result.diagnosticsPos = defaults.diagnosticsPos
  if (!VALID_TOUCH_MODE.has(result.touchMode)) result.touchMode = defaults.touchMode
  if (!VALID_SCHEME.has(result.controlScheme)) result.controlScheme = defaults.controlScheme
  result.master = clamp(Number.isFinite(result.master) ? result.master : defaults.master, 0, 1)
  result.music = clamp(Number.isFinite(result.music) ? result.music : defaults.music, 0, 1)
  result.engine = clamp(Number.isFinite(result.engine) ? result.engine : defaults.engine, 0, 1)
  result.effects = clamp(Number.isFinite(result.effects) ? result.effects : defaults.effects, 0, 1)
  result.steerSensitivity = clamp(Number.isFinite(result.steerSensitivity) ? result.steerSensitivity : defaults.steerSensitivity, 0, 1)
  result.touchOpacity = clamp(Number.isFinite(result.touchOpacity) ? result.touchOpacity : defaults.touchOpacity, 0.25, 1)
  result.touchLayout = sanitizeLayout(raw.touchLayout)
  return result
}

/** Reads saved values, keeping only those of the kind we expect. Storage can be blocked, old or edited. */
function read<T extends object>(key: string, defaults: T): T {
  const result = { ...defaults }
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}')
    for (const k of Object.keys(defaults) as (keyof T)[]) if (typeof saved?.[k] === typeof defaults[k]) result[k] = saved[k]
  } catch { /* start fresh */ }
  return result
}
function write(key: string, value: object) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private window: play on without saving */ }
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem('nyankart.settings')
    const settings = sanitizeSettings(raw ? JSON.parse(raw) : null, defaultSettings())
    // One-time migration so phones upgrading from the old 85%/60% defaults immediately get the new 50% default.
    if (localStorage.getItem('nyankart.opacityDefault') !== '0.5') {
      if (Math.abs(settings.touchOpacity - 0.85) < 0.01 || Math.abs(settings.touchOpacity - 0.6) < 0.01) {
        settings.touchOpacity = 0.5
        saveSettings(settings)
      }
      localStorage.setItem('nyankart.opacityDefault', '0.5')
    }
    // One-time migration so existing players upgrading from the old 'living' default start on Random track.
    if (localStorage.getItem('nyankart.trackDefault') !== 'random') {
      if (settings.track === 'living') {
        settings.track = 'random'
        saveSettings(settings)
      }
      localStorage.setItem('nyankart.trackDefault', 'random')
    }
    return settings
  } catch {
    return defaultSettings()
  }
}
export const saveSettings = (s: Settings) => write('nyankart.settings', s)
/** Best times are kept for every track. The first track keeps the name it had when it was the only one;
 * the others got the 2 when they moved to rooms of their own, because times on the old routes don't compare. */
const recordsOf = (track: string) => (track === 'living' ? 'nyankart.records' : `nyankart.records.${track}.2`)
export const loadRecords = (track: string) => read<Records>(recordsOf(track), { bestLap: 0, bestRace: 0 })
export const saveRecords = (track: string, r: Records) => write(recordsOf(track), r)
