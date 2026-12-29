import { clamp } from '../sim/math.ts'
import type { KartInput, KartState, KartTuning } from '../sim/types.ts'
import type { TouchController } from './touch.ts'

/** How the camera was moved since the last frame: degrees, and steps of zoom. */
export interface Look { yaw: number; pitch: number; zoom: number; flip: boolean }

const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyQ', 'KeyE', 'KeyC', 'KeyR', 'KeyM', 'KeyN', 'Escape', 'KeyP', 'F3'])

/** Keyboard, mouse, gamepad and touch controls, all feeding the same KartInput. */
export class Controls {
  private readonly held = new Set<string>()
  private readonly pressed = new Set<string>()
  private readonly pointers = new Map<number, { x: number; y: number }>()
  private pinchDist: number | null = null
  private padHeld: boolean[] = []
  private readonly touch: TouchController | null
  private _driving = false
  private drag = { yaw: 0, pitch: 0, zoom: 0 }

  constructor(view: HTMLElement, touch: TouchController | null = null) {
    this.touch = touch
    addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement && e.target.type !== 'checkbox' && e.target.type !== 'range') return
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return
      if (!GAME_KEYS.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return
      if (this._driving || e.code === 'F3') e.preventDefault() // the space bar and arrows would scroll the page
      if (!e.repeat) this.pressed.add(e.code)
      this.held.add(e.code)
    })
    addEventListener('keyup', e => this.held.delete(e.code))
    addEventListener('blur', () => { this.held.clear(); this.pointers.clear(); this.pinchDist = null })

    // Track clientX/clientY per pointer because mobile browsers leave movementX/Y at zero for touch events.
    view.addEventListener('pointerdown', e => {
      if (this.touch?.isEditing || this.touch?.ownsCanvasTouch) return
      if (e.pointerType === 'mouse' && e.button !== 0) return
      view.setPointerCapture(e.pointerId)
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      this.pinchDist = this.twoFingerDistance()
    })
    view.addEventListener('pointermove', e => {
      const prev = this.pointers.get(e.pointerId)
      if (!prev) return
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y
      prev.x = e.clientX
      prev.y = e.clientY
      if (this.pointers.size >= 2) {
        const dist = this.twoFingerDistance()
        if (dist !== null && this.pinchDist !== null) this.drag.zoom += (this.pinchDist - dist) * 0.025
        this.pinchDist = dist
      } else {
        this.drag.yaw += dx * 0.25
        this.drag.pitch -= dy * 0.18
      }
    })
    const clearPointer = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId)
      this.pinchDist = this.twoFingerDistance()
    }
    view.addEventListener('pointerup', clearPointer)
    view.addEventListener('pointercancel', clearPointer)
    view.addEventListener('contextmenu', e => e.preventDefault())
    view.addEventListener('wheel', e => { e.preventDefault(); this.drag.zoom += Math.sign(e.deltaY) }, { passive: false })
  }

  /** False while a menu is open: its buttons need the space bar and arrows, and touch controls hide. */
  get driving() { return this._driving }
  set driving(on: boolean) {
    this._driving = on
    this.touch?.setDriving(on)
  }

  private twoFingerDistance(): number | null {
    if (this.pointers.size < 2) return null
    const [a, b] = this.pointers.values()
    return Math.hypot(a.x - b.x, a.y - b.y)
  }

  private pad() { return navigator.getGamepads?.().find(p => p?.connected && p.mapping === 'standard') ?? null }

  drive(): KartInput {
    const on = (...codes: string[]) => (codes.some(c => this.held.has(c)) ? 1 : 0), pad = this.pad(), stick = pad?.axes[0] ?? 0
    const kbGas = clamp(on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown') + (pad ? pad.buttons[7].value - pad.buttons[6].value : 0), -1, 1)
    const kbSteer = clamp(on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft') + (Math.abs(stick) > 0.12 ? stick : 0), -1, 1)
    const kbDrift = !!on('Space') || !!pad?.buttons[5].pressed || !!pad?.buttons[0].pressed
    const touch = this.touch?.drive() ?? null
    if (!touch) return { gas: kbGas, steer: kbSteer, drift: kbDrift }
    // Keyboard or gamepad throttle overrides touch auto-accelerate if both are used together.
    const gas = Math.abs(kbGas) > 0.01 ? kbGas : touch.gas
    return {
      gas: clamp(gas, -1, 1),
      steer: clamp(kbSteer + touch.steer, -1, 1),
      drift: kbDrift || touch.drift,
    }
  }

  /** Forgets what is held, so a key or touch from the menu doesn't drive the kart. */
  release() {
    this.held.clear()
    this.pressed.clear()
    this.pointers.clear()
    this.pinchDist = null
    this.touch?.release()
  }

  /** Camera movement and single presses. Call once a frame. */
  frame(dt: number, kart?: KartState, tuning?: KartTuning): { look: Look; reset: boolean; mute: boolean; nextMusic: boolean; back: boolean; stats: boolean; menuStep: number; menuPress: boolean } {
    const pad = this.pad(), now = pad?.buttons.map(b => b.pressed) ?? [], hit = (i: number) => !!now[i] && !this.padHeld[i]
    const axis = (i: number) => { const v = pad?.axes[i] ?? 0; return Math.abs(v) > 0.15 ? v : 0 }
    const turn = (this.held.has('KeyE') ? 1 : 0) - (this.held.has('KeyQ') ? 1 : 0)
    const touch = this.touch?.frame(dt, kart, tuning)
    const result = {
      look: {
        yaw: turn * 75 * dt + axis(2) * 85 * dt + this.drag.yaw,
        pitch: -axis(3) * 45 * dt + this.drag.pitch,
        zoom: this.drag.zoom,
        flip: this.pressed.has('KeyC') || hit(11) || !!touch?.flipCamera,
      },
      reset: this.pressed.has('KeyR') || hit(3) || !!touch?.reset,
      mute: this.pressed.has('KeyM'),
      nextMusic: this.pressed.has('KeyN'),
      stats: this.pressed.has('F3'),
      back: this.pressed.has('Escape') || this.pressed.has('KeyP') || hit(9) || (!this._driving && hit(1)) || !!touch?.pause,
      menuStep: (hit(13) || hit(15) ? 1 : 0) - (hit(12) || hit(14) ? 1 : 0),
      menuPress: hit(0),
    }
    this.padHeld = now
    this.pressed.clear()
    this.drag = { yaw: 0, pitch: 0, zoom: 0 }
    return result
  }
}
