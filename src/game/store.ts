import type { RivalLevel } from '../sim/types.ts'

export interface Settings {
  cat: string; track: string; playerName: string
  rivals: 'none' | RivalLevel
  /** How many rivals join, '1' to '5'. */
  rivalCount: string
  quality: 'low' | 'medium' | 'high'
  /** 0-1 */
  master: number; engine: number; effects: number; cameraSpeed: number; viewWidth: number
  hints: boolean; diagnostics: boolean
}
export interface Records { bestLap: number; bestRace: number }

export const DEFAULTS: Settings = { cat: 'grey', track: 'living', playerName: '', rivals: 'normal', rivalCount: '5', quality: 'high', master: 1, engine: 1, effects: 1, cameraSpeed: 0.5, viewWidth: 0.5, hints: true, diagnostics: false }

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

export const loadSettings = () => read('nyankart.settings', DEFAULTS)
export const saveSettings = (s: Settings) => write('nyankart.settings', s)
/** Best times are kept for every track. The first track keeps the name it had when it was the only one;
 * the others got the 2 when they moved to rooms of their own, because times on the old routes don't compare. */
const recordsOf = (track: string) => (track === 'living' ? 'nyankart.records' : `nyankart.records.${track}.2`)
export const loadRecords = (track: string) => read<Records>(recordsOf(track), { bestLap: 0, bestRace: 0 })
export const saveRecords = (track: string, r: Records) => write(recordsOf(track), r)
