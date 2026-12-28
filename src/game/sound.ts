import { clamp } from '../sim/math.ts'
import type { KartState } from '../sim/types.ts'
import { bytes } from './files.ts'

/** Engine, tyres and boost. Browsers only allow sound after the first key press or click, so it starts then. */
export class Sound {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private engine: { source: AudioBufferSourceNode; gain: GainNode } | null = null
  private skid: { source: AudioBufferSourceNode; gain: GainNode } | null = null
  private boostSound: AudioBuffer | null = null
  private muted = false

  constructor() {
    const start = () => {
      removeEventListener('keydown', start)
      removeEventListener('pointerdown', start)
      this.start().catch(e => console.warn('No sound:', e))
    }
    addEventListener('keydown', start)
    addEventListener('pointerdown', start)
    document.addEventListener('visibilitychange', () => (document.hidden ? this.context?.suspend() : this.context?.resume()))
  }

  private async start() {
    const c = (this.context = new AudioContext())
    this.master = new GainNode(c, { gain: this.muted ? 0 : 1 })
    this.master.connect(c.destination)
    const [engine, skid, boost] = await Promise.all(['engine', 'skid', 'race_boost'].map(async n => c.decodeAudioData(await bytes(`sounds/${n}.wav`))))
    const loop = (buffer: AudioBuffer) => {
      const source = new AudioBufferSourceNode(c, { buffer, loop: true }), gain = new GainNode(c, { gain: 0 })
      source.connect(gain).connect(this.master!)
      source.start()
      return { source, gain }
    }
    this.engine = loop(engine)
    this.skid = loop(skid)
    this.boostSound = boost
  }

  toggle() {
    this.muted = !this.muted
    if (this.master) this.master.gain.value = this.muted ? 0 : 1
    return this.muted
  }

  update(k: KartState, gas: number, ratio: number, boostLit: boolean) {
    if (!this.context || !this.engine || !this.skid) return
    const now = this.context.currentTime
    this.engine.source.playbackRate.setTargetAtTime(0.8 + ratio * 1.05 + gas * 0.12, now, 0.03)
    this.engine.gain.gain.setTargetAtTime(0.34 + gas * 0.14, now, 0.05)
    this.skid.gain.gain.setTargetAtTime(k.grounded ? 0.5 * clamp((Math.abs(k.slide) - 2.6) / 7, 0, 1) : 0, now, 0.04)
    if (boostLit) {
      const s = new AudioBufferSourceNode(this.context, { buffer: this.boostSound })
      s.connect(this.master!)
      s.start()
    }
  }
}
