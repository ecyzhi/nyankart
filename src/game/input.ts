import { clamp } from '../sim/math.ts'
import type { KartInput } from '../sim/types.ts'

/** How the camera was moved since the last frame: degrees, and steps of zoom. */
export interface Look { yaw: number; pitch: number; zoom: number; flip: boolean }

const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyQ', 'KeyE', 'KeyC', 'KeyR', 'KeyM', 'Escape', 'KeyP', 'F3'])

/** Keyboard, mouse and gamepad, with the same controls as Cat Cart. */
export class Controls {
  private readonly held = new Set<string>()
  private readonly pressed = new Set<string>()
  private padHeld: boolean[] = []
  /** False while a menu is open: its buttons need the space bar and arrows. */
  driving = false
  private drag = { yaw: 0, pitch: 0, zoom: 0 }

  constructor(view: HTMLElement) {
    addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox' && e.target.type !== 'range') return
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return
      if (!GAME_KEYS.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return
      if (this.driving || e.code === 'F3') e.preventDefault() // the space bar and arrows would scroll the page
      if (!e.repeat) this.pressed.add(e.code)
      this.held.add(e.code)
    })
    addEventListener('keyup', e => this.held.delete(e.code))
    addEventListener('blur', () => this.held.clear())
    view.addEventListener('pointerdown', e => view.setPointerCapture(e.pointerId))
    view.addEventListener('pointermove', e => {
      if (!e.buttons) return
      this.drag.yaw += e.movementX * 0.25
      this.drag.pitch -= e.movementY * 0.18
    })
    view.addEventListener('contextmenu', e => e.preventDefault())
    view.addEventListener('wheel', e => { e.preventDefault(); this.drag.zoom += Math.sign(e.deltaY) }, { passive: false })
  }

  private pad() { return navigator.getGamepads().find(p => p?.connected && p.mapping === 'standard') ?? null }

  drive(): KartInput {
    const on = (...codes: string[]) => (codes.some(c => this.held.has(c)) ? 1 : 0), pad = this.pad(), stick = pad?.axes[0] ?? 0
    return {
      gas: clamp(on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown') + (pad ? pad.buttons[7].value - pad.buttons[6].value : 0), -1, 1),
      steer: clamp(on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft') + (Math.abs(stick) > 0.12 ? stick : 0), -1, 1),
      drift: !!on('Space') || !!pad?.buttons[5].pressed || !!pad?.buttons[0].pressed,
    }
  }

  /** Forgets what is held, so a key from the menu doesn't drive the kart. */
  release() { this.held.clear(); this.pressed.clear() }

  /** Camera movement and single presses. Call once a frame. */
  frame(dt: number): { look: Look; reset: boolean; mute: boolean; back: boolean; stats: boolean; menuStep: number; menuPress: boolean } {
    const pad = this.pad(), now = pad?.buttons.map(b => b.pressed) ?? [], hit = (i: number) => !!now[i] && !this.padHeld[i]
    const axis = (i: number) => { const v = pad?.axes[i] ?? 0; return Math.abs(v) > 0.15 ? v : 0 }
    const turn = (this.held.has('KeyE') ? 1 : 0) - (this.held.has('KeyQ') ? 1 : 0)
    const result = {
      look: { yaw: turn * 75 * dt + axis(2) * 85 * dt + this.drag.yaw, pitch: -axis(3) * 45 * dt + this.drag.pitch, zoom: this.drag.zoom, flip: this.pressed.has('KeyC') || hit(11) },
      reset: this.pressed.has('KeyR') || hit(3), mute: this.pressed.has('KeyM'), stats: this.pressed.has('F3'),
      back: this.pressed.has('Escape') || this.pressed.has('KeyP') || hit(9) || (!this.driving && hit(1)),
      menuStep: (hit(13) || hit(15) ? 1 : 0) - (hit(12) || hit(14) ? 1 : 0), menuPress: hit(0),
    }
    this.padHeld = now
    this.pressed.clear()
    this.drag = { yaw: 0, pitch: 0, zoom: 0 }
    return result
  }
}
