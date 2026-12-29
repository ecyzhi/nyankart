import type { KartState } from '../sim/types.ts'
import { el } from './ui.ts'

const COUNT = 120, WIDE = 120, HIGH = 22

/** The diagnostic bar: one see-through click-through line along the top or bottom edge (F3). */
export class Stats {
  private readonly frames = new Float32Array(COUNT)
  private at = 0; private filled = 0; private wait = 0
  private readonly box: HTMLElement
  private readonly pingRow: HTMLElement
  private readonly graph: HTMLCanvasElement
  private readonly draw: CanvasRenderingContext2D
  private readonly values = new Map<string, HTMLElement>()

  constructor() {
    this.box = el('stats')
    this.pingRow = el('stats-ping')
    this.graph = el<HTMLCanvasElement>('stats-graph')
    this.graph.width = WIDE * 2
    this.graph.height = HIGH * 2
    this.draw = this.graph.getContext('2d')!
    this.draw.scale(2, 2)
    document.addEventListener('visibilitychange', () => { this.filled = 0 }) // the pause of a hidden tab is no slow frame
    for (const e of document.querySelectorAll<HTMLElement>('#stats [data-stat]')) this.values.set(e.dataset.stat!, e)
  }

  setPosition(pos: 'top' | 'bottom') {
    this.box.classList.toggle('bottom', pos === 'bottom')
  }

  private set(name: string, text: string) {
    const e = this.values.get(name)
    if (e && e.textContent !== text) e.textContent = text
  }

  /** `ms` is the time between frames, `work` how long the game itself needed for this one. `pingMs` is null offline or -1 while pending. */
  update(on: boolean, ms: number, work: number, picture: { width: number; height: number; quality: string; triangles: number; calls: number }, me: { kart: KartState }, pingMs: number | null = null) {
    if (this.box.hidden === on) this.box.hidden = !on
    this.frames[this.at] = ms
    this.at = (this.at + 1) % COUNT
    this.filled = Math.min(COUNT, this.filled + 1)
    if (!on) { this.wait = 0; return }

    // Skip 2D canvas work on compact screens where the frame-time graph is hidden by CSS.
    if (this.graph.offsetParent !== null) {
      const g = this.draw
      g.clearRect(0, 0, WIDE, HIGH)
      for (let i = 0; i < this.filled; i++) {
        const v = this.frames[(this.at - this.filled + i + COUNT) % COUNT], h = Math.min(HIGH, (v / 50) * HIGH) // full height is 50 ms
        g.fillStyle = v > 34 ? '#ff6a4d' : v > 21 ? '#ffc61a' : '#8fe08a'
        g.fillRect(((COUNT - this.filled + i) * WIDE) / COUNT, HIGH - h, WIDE / COUNT, h)
      }
    }

    // Numbers that change every frame can't be read: four times a second is enough
    this.wait -= ms
    if (this.wait > 0) return
    this.wait = 250
    const recent = this.frames.subarray(0, this.filled), mean = recent.reduce((a, v) => a + v, 0) / this.filled, k = me.kart
    this.set('fps', String(Math.round(1000 / mean)))
    this.set('frame', `${mean.toFixed(1)} ms`)
    this.set('slowest', `${Math.max(...recent).toFixed(1)} ms`)
    this.set('work', `${work.toFixed(1)} ms`)
    const showPing = pingMs !== null
    if (this.pingRow.hidden === showPing) this.pingRow.hidden = !showPing
    if (showPing) this.set('ping', pingMs >= 0 ? `${Math.round(pingMs)} ms` : '-')
    this.set('picture', `${picture.width} x ${picture.height}`)
    this.set('quality', picture.quality)
    this.set('triangles', `${(picture.triangles / 1e6).toFixed(2)} M`)
    this.set('calls', String(picture.calls))
    this.set('kart', `${k.x.toFixed(0)}, ${k.z.toFixed(0)}`)
    this.set('slide', `${k.slide.toFixed(1)}${k.grounded ? '' : ' air'}`)
  }
}
