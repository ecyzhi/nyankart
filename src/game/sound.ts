import type * as THREE from 'three'
import { clamp } from '../sim/math.ts'
import type { KartState } from '../sim/types.ts'
import { bytes } from './files.ts'

const EFFECTS = ['race_beep', 'race_go', 'race_gate', 'race_lap', 'race_bump', 'race_boost', 'race_win', 'ui_move', 'ui_click'] as const
export type Effect = (typeof EFFECTS)[number]

interface Voice { engine: AudioBufferSourceNode; engineGain: GainNode; skidGain: GainNode; pan: StereoPannerNode }

/** Engines, tyres, race and menu sounds. Browsers only allow sound after the first key press or click, so it starts then. */
export class Sound {
  volumes = { master: 1, engine: 1, effects: 1 }
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private readonly effects = new Map<Effect, AudioBuffer>()
  private loops: { engine: AudioBuffer; skid: AudioBuffer } | null = null
  private voices: Voice[] = []
  private muted = false

  constructor() {
    const start = () => {
      removeEventListener('keydown', start)
      removeEventListener('pointerdown', start)
      removeEventListener('touchend', start)
      this.start().catch(e => console.warn('No sound:', e))
    }
    const wake = () => { if (this.context?.state === 'suspended') void this.context.resume() }
    addEventListener('keydown', start)
    addEventListener('pointerdown', start)
    addEventListener('touchend', start)
    addEventListener('pointerdown', wake)
    document.addEventListener('visibilitychange', () => (document.hidden ? this.context?.suspend() : this.context?.resume()))
  }

  private async start() {
    const c = (this.context = new AudioContext())
    void c.resume()
    this.master = new GainNode(c)
    this.master.connect(c.destination)
    const load = async (name: string) => c.decodeAudioData(await bytes(`sounds/${name}.wav`))
    await Promise.all([
      ...EFFECTS.map(async n => void this.effects.set(n, await load(n))),
      Promise.all([load('engine'), load('skid')]).then(([engine, skid]) => (this.loops = { engine, skid })),
    ])
  }

  toggle() { return (this.muted = !this.muted) }

  play(name: Effect, volume = 1) {
    const buffer = this.effects.get(name)
    if (!this.context || !this.master || !buffer) return
    const source = new AudioBufferSourceNode(this.context, { buffer }), gain = new GainNode(this.context, { gain: volume * this.volumes.effects })
    source.connect(gain).connect(this.master)
    source.start()
  }

  private voice(i: number) {
    if (this.voices[i] || !this.context || !this.loops) return this.voices[i]
    const c = this.context, pan = new StereoPannerNode(c), loop = (buffer: AudioBuffer) => {
      const source = new AudioBufferSourceNode(c, { buffer, loop: true }), gain = new GainNode(c, { gain: 0 })
      source.connect(gain).connect(pan)
      source.start(0, (i * 0.37) % buffer.duration) // four engines in step would sound like one loud one
      return { source, gain }
    }
    pan.connect(this.master!)
    const engine = loop(this.loops.engine), skid = loop(this.loops.skid)
    return (this.voices[i] = { engine: engine.source, engineGain: engine.gain, skidGain: skid.gain, pan })
  }

  /** The running sounds of every kart. Rivals fade with their distance. `quiet` is for the menus and the pause. */
  update(karts: { kart: KartState; gas: number }[], topSpeed: number, camera: THREE.Camera, quiet: boolean, meIndex = 0) {
    if (!this.context || !this.master) return
    const now = this.context.currentTime, e = camera.matrixWorld.elements
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volumes.master, now, 0.02)
    for (let i = 0; i < Math.max(karts.length, this.voices.length); i++) {
      const v = this.voice(i), one = karts[i]
      if (!v) return
      if (!one || quiet) {
        v.engineGain.gain.setTargetAtTime(0, now, 0.05)
        v.skidGain.gain.setTargetAtTime(0, now, 0.05)
        continue
      }
      const { kart: k, gas } = one, ratio = clamp(Math.abs(k.speed) / topSpeed, 0, 1.3), mine = i === meIndex
      const x = k.x - e[12], z = k.z - e[14], far = Math.hypot(x, z), near = mine ? 1 : 0.75 * clamp(1 - (far - 2.5) / 26, 0, 1) ** 2
      v.pan.pan.setTargetAtTime(mine ? 0 : clamp((x * e[0] + z * e[2]) / Math.max(far, 3), -0.8, 0.8), now, 0.05)
      v.engine.playbackRate.setTargetAtTime(0.8 + ratio * 1.05 + gas * 0.12 + i * 0.03, now, 0.03)
      v.engineGain.gain.setTargetAtTime((0.34 + gas * 0.14) * near * this.volumes.engine, now, 0.05)
      v.skidGain.gain.setTargetAtTime(k.grounded ? 0.5 * clamp((Math.abs(k.slide) - 2.6) / 7, 0, 1) * near * this.volumes.effects : 0, now, 0.04)
    }
  }
}
