import { clamp } from '../sim/math.ts'
import type { KartInput, KartState, KartTuning } from '../sim/types.ts'
import { url } from './files.ts'
import {
  activeControlIds,
  ALL_CONTROL_IDS,
  clampSlot,
  computeTouchDrive,
  CONTROL_LABELS,
  type ControlId,
  type CustomLayout,
  mirrorLayout,
  SLOT_MAX_SCALE,
  SLOT_MIN_SCALE,
  tiltAngleFromOrientation,
  type TouchConfig,
  type TouchDriveState,
} from './touchLayout.ts'

export type TiltStatus = 'idle' | 'needs-permission' | 'active' | 'denied' | 'unsupported'

export interface TouchActions {
  pause: boolean
  reset: boolean
  flipCamera: boolean
}

export interface EditorResult {
  layout: CustomLayout
  flip: boolean
  opacity: number
}

type OrientationCtor = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>
}

const DRIFT_RING_R = 42
const DRIFT_RING_C = 2 * Math.PI * DRIFT_RING_R

const IMG_BUTTON_IDS = new Set<ControlId>(['left', 'right', 'brake', 'brakeL', 'drift', 'driftL', 'pause', 'reset', 'camera'])

function buttonMarkup(id: ControlId): string {
  switch (id) {
    case 'left':
      return `<img class="ctrl-img" src="${url('ui/btn-left.png')}" alt="" draggable="false" />`
    case 'right':
      return `<img class="ctrl-img" src="${url('ui/btn-right.png')}" alt="" draggable="false" />`
    case 'wheel':
      return `
        <svg class="wheel-svg" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="46" fill="none" stroke="currentColor" stroke-width="9" opacity="0.9"/>
          <circle cx="60" cy="60" r="12" fill="currentColor" opacity="0.95"/>
          <path d="M18 54h30M72 54h30M60 72v33" stroke="currentColor" stroke-width="8" stroke-linecap="round"/>
          <path d="M51 15h18" stroke="#ffd84d" stroke-width="6" stroke-linecap="round"/>
        </svg>
        <i class="wheel-puck" aria-hidden="true"></i>`
    case 'drift':
    case 'driftL':
      return `
        <svg class="drift-ring" viewBox="0 0 96 96" aria-hidden="true">
          <circle class="ring-bg" cx="48" cy="48" r="${DRIFT_RING_R}"/>
          <circle class="ring-fill" cx="48" cy="48" r="${DRIFT_RING_R}" stroke-dasharray="${DRIFT_RING_C.toFixed(1)}" stroke-dashoffset="${DRIFT_RING_C.toFixed(1)}"/>
        </svg>
        <img class="ctrl-img" src="${url('ui/btn-drift.png')}" alt="" draggable="false" />
        <span class="ctrl-label drift-badge"></span>`
    case 'brake':
    case 'brakeL':
      return `<img class="ctrl-img" src="${url('ui/btn-brake.png')}" alt="" draggable="false" />`
    case 'gas':
      return `
        <svg class="ctrl-icon" viewBox="0 0 64 64" aria-hidden="true">
          <path d="M20 44 32 19 44 44" fill="none" stroke="currentColor" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M24 36h16" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>
        </svg>
        <span class="ctrl-label">GAS</span>`
    case 'pause':
      return `<img class="ctrl-img" src="${url('ui/icon-pause.png')}" alt="" draggable="false" />`
    case 'reset':
      return `<img class="ctrl-img" src="${url('ui/icon-reset.png')}" alt="" draggable="false" />`
    case 'camera':
      return `<img class="ctrl-img" src="${url('ui/icon-camera.png')}" alt="" draggable="false" />`
  }
}

function screenAngle(): number {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle
  const w = window as Window & { orientation?: number }
  return typeof w.orientation === 'number' ? w.orientation : 0
}

function buzz(ms: number) {
  try { navigator.vibrate?.(ms) } catch { /* unsupported or blocked */ }
}

/** On-screen touch controls, multi-touch pointer tracker, tilt steering, and interactive layout editor. */
export class TouchController {
  private readonly root: HTMLElement
  private readonly tapLayer: HTMLElement
  private readonly steerZone: HTMLElement
  private readonly tapLeftGlow: HTMLElement
  private readonly tapRightGlow: HTMLElement
  private readonly tiltBar: HTMLElement
  private readonly tiltDot: HTMLElement
  private readonly tiltBtn: HTMLButtonElement
  private readonly toolbar: HTMLElement
  private readonly buttons = new Map<ControlId, HTMLButtonElement>()
  private readonly wheelSvg: SVGElement
  private readonly wheelPuck: HTMLElement
  private readonly driftVisuals: { btn: HTMLButtonElement; ring: SVGCircleElement; label: HTMLElement }[]

  private config: TouchConfig
  private enabled = false
  private driving = false
  private editing = false
  private lastSteerDir = 0
  private wasBoostReady = false

  private readonly state: TouchDriveState = {
    left: false, right: false, digitalHold: 0, wheelAxis: 0,
    tiltDegrees: 0, tiltZero: 0, drift: false, brake: false, gas: false,
  }

  private readonly steerPointers = new Map<number, 'left' | 'right' | null>()
  private readonly actionPointers = new Map<number, 'drift' | 'driftL' | 'brake' | 'brakeL' | 'gas'>()
  private wheelPointer: { id: number; centerX: number; radius: number } | null = null
  private pending: TouchActions = { pause: false, reset: false, flipCamera: false }

  // Tilt sensor state
  private tiltListening = false
  private tiltStatus: TiltStatus = 'idle'
  private tiltListeners: ((status: TiltStatus) => void)[] = []

  // Layout editor draft state
  private draftLayout: CustomLayout = {}
  private draftFlip = false
  private draftOpacity = 0.5
  private selectedId: ControlId = 'drift'
  private dragState: { pointerId: number; id: ControlId; offsetX: number; offsetY: number } | null = null
  private onEditorSave: ((result: EditorResult) => void) | null = null
  private onEditorCancel: (() => void) | null = null

  private readonly onOrient = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return
    const raw = tiltAngleFromOrientation(e.beta, e.gamma, screenAngle())
    // Low-pass filter removes hand tremor while staying crisp through S-bends.
    this.state.tiltDegrees = this.tiltStatus === 'active'
      ? this.state.tiltDegrees + (raw - this.state.tiltDegrees) * 0.4
      : raw
    if (this.tiltStatus !== 'active') this.setTiltStatus('active')
  }

  constructor(root: HTMLElement, toolbar: HTMLElement, config: TouchConfig) {
    this.root = root
    this.toolbar = toolbar
    this.config = config

    this.tapLayer = document.createElement('div')
    this.tapLayer.className = 'tap-layer'
    this.tapLeftGlow = document.createElement('div')
    this.tapLeftGlow.className = 'tap-glow tap-left'
    this.tapLeftGlow.innerHTML = '<span>‹</span>'
    this.tapRightGlow = document.createElement('div')
    this.tapRightGlow.className = 'tap-glow tap-right'
    this.tapRightGlow.innerHTML = '<span>›</span>'
    this.tapLayer.append(this.tapLeftGlow, this.tapRightGlow)
    this.root.append(this.tapLayer)

    // Wide invisible hit pad bridging '<' and '>' so thumbs never miss or trigger camera drag between them.
    this.steerZone = document.createElement('div')
    this.steerZone.className = 'steer-zone'
    this.steerZone.hidden = true
    this.root.append(this.steerZone)

    this.tiltBar = document.createElement('div')
    this.tiltBar.className = 'tilt-hud glass'
    this.tiltBar.hidden = true
    this.tiltBar.innerHTML = `<div class="tilt-track"><i></i><b class="tilt-dot"></b></div><button type="button" class="tilt-zero">Zero</button>`
    this.tiltDot = this.tiltBar.querySelector<HTMLElement>('.tilt-dot')!
    this.tiltBtn = this.tiltBar.querySelector<HTMLButtonElement>('.tilt-zero')!
    this.tiltBtn.addEventListener('pointerdown', e => e.stopPropagation())
    this.tiltBtn.addEventListener('click', e => {
      e.stopPropagation()
      if (this.tiltStatus === 'needs-permission') void this.requestTiltPermission()
      else this.recenterTilt()
    })
    this.root.append(this.tiltBar)

    for (const id of ALL_CONTROL_IDS) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `touch-btn ctrl-${id}`
      if (IMG_BUTTON_IDS.has(id)) btn.classList.add('img-btn')
      if (id === 'driftL') btn.classList.add('ctrl-drift')
      else if (id === 'brakeL') btn.classList.add('ctrl-brake')
      else if (id === 'pause' || id === 'reset' || id === 'camera') btn.classList.add('ctrl-util')
      btn.dataset.ctrl = id
      btn.setAttribute('aria-label', CONTROL_LABELS[id])
      btn.innerHTML = buttonMarkup(id)
      this.buttons.set(id, btn)
      this.root.append(btn)
      this.bindControl(id, btn)
    }

    this.wheelSvg = this.buttons.get('wheel')!.querySelector<SVGElement>('.wheel-svg')!
    this.wheelPuck = this.buttons.get('wheel')!.querySelector<HTMLElement>('.wheel-puck')!
    this.driftVisuals = (['drift', 'driftL'] as const).map(id => {
      const btn = this.buttons.get(id)!
      return {
        btn,
        ring: btn.querySelector<SVGCircleElement>('.ring-fill')!,
        label: btn.querySelector<HTMLElement>('.ctrl-label')!,
      }
    })

    this.bindTapLayer()
    this.bindSteerZone()
    this.bindGlobalPointers()
    this.bindToolbar()
    this.checkInitialTiltSupport()
    window.visualViewport?.addEventListener('resize', () => { if (!this.root.hidden) this.renderLayout() })
    this.renderLayout()
  }

  get isEditing() { return this.editing }
  get isEnabled() { return this.enabled }
  get currentTiltStatus() { return this.tiltStatus }
  /** True when the tap-to-steer overlay owns touches on the main canvas. */
  get ownsCanvasTouch() { return this.enabled && this.driving && !this.editing && this.config.scheme === 'tap' }

  onTiltStatus(fn: (status: TiltStatus) => void) {
    this.tiltListeners.push(fn)
    fn(this.tiltStatus)
  }

  private setTiltStatus(status: TiltStatus) {
    if (this.tiltStatus === status) return
    this.tiltStatus = status
    this.syncTiltButton()
    for (const fn of this.tiltListeners) fn(status)
  }

  private checkInitialTiltSupport() {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      this.tiltStatus = 'unsupported'
      return
    }
    const ctor = window.DeviceOrientationEvent as OrientationCtor
    if (typeof ctor.requestPermission === 'function') this.tiltStatus = 'needs-permission'
    else this.tiltStatus = 'idle'
    this.syncTiltButton()
  }

  private syncTiltButton() {
    if (this.tiltStatus === 'needs-permission') this.tiltBtn.textContent = 'Enable tilt'
    else if (this.tiltStatus === 'denied') this.tiltBtn.textContent = 'Blocked'
    else this.tiltBtn.textContent = 'Zero'
  }

  /** Requests iOS motion permission (must be called directly from a tap handler) and starts listening. */
  async requestTiltPermission(): Promise<TiltStatus> {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      this.setTiltStatus('unsupported')
      return this.tiltStatus
    }
    const ctor = window.DeviceOrientationEvent as OrientationCtor
    if (typeof ctor.requestPermission === 'function') {
      try {
        const answer = await ctor.requestPermission()
        if (answer === 'granted') {
          this.startTiltListener()
          this.setTiltStatus('idle')
        } else {
          this.setTiltStatus('denied')
        }
      } catch {
        this.setTiltStatus('denied')
      }
      return this.tiltStatus
    }
    this.startTiltListener()
    return this.tiltStatus
  }

  private startTiltListener() {
    if (this.tiltListening || typeof window === 'undefined') return
    window.addEventListener('deviceorientation', this.onOrient)
    this.tiltListening = true
  }

  private stopTiltListener() {
    if (!this.tiltListening || typeof window === 'undefined') return
    window.removeEventListener('deviceorientation', this.onOrient)
    this.tiltListening = false
  }

  recenterTilt() {
    this.state.tiltZero = clamp(this.state.tiltDegrees, -30, 30)
  }

  configure(config: TouchConfig, enabled: boolean) {
    this.config = config
    this.enabled = enabled
    if (enabled && config.scheme === 'tilt' && this.tiltStatus !== 'needs-permission' && this.tiltStatus !== 'denied' && this.tiltStatus !== 'unsupported') {
      this.startTiltListener()
    } else if (!enabled || config.scheme !== 'tilt') {
      this.stopTiltListener()
    }
    this.syncVisibility()
    if (!this.editing) this.renderLayout()
  }

  setDriving(driving: boolean) {
    if (this.driving === driving) return
    this.driving = driving
    if (!driving) this.release()
    else if (this.config.scheme === 'tilt' && this.tiltStatus === 'active') this.recenterTilt()
    this.syncVisibility()
  }

  private syncVisibility() {
    const show = this.editing || (this.enabled && this.driving)
    this.root.hidden = !show
    this.root.classList.toggle('editing', this.editing)
    const showTap = this.enabled && this.driving && !this.editing && this.config.scheme === 'tap'
    this.tapLayer.hidden = !showTap
    const showArrows = this.enabled && this.driving && !this.editing && this.config.scheme === 'arrows'
    this.steerZone.hidden = !showArrows
    this.tiltBar.hidden = !(this.enabled && this.driving && !this.editing && this.config.scheme === 'tilt')
    this.toolbar.hidden = !this.editing
    this.syncTiltButton()
    if (show) {
      this.renderLayout()
      requestAnimationFrame(() => { if (!this.root.hidden) this.renderLayout() })
    }
  }

  /** Clears every held touch so opening a menu or rotating never leaves steering stuck. */
  release() {
    this.steerPointers.clear()
    this.actionPointers.clear()
    this.wheelPointer = null
    this.state.left = false
    this.state.right = false
    this.state.digitalHold = 0
    this.state.wheelAxis = 0
    this.state.drift = false
    this.state.brake = false
    this.state.gas = false
    this.lastSteerDir = 0
    this.wasBoostReady = false
    this.syncPressedClasses()
  }

  /** Computes the current KartInput from touch/tilt state. Returns null when touch driving is inactive. */
  drive(): KartInput | null {
    if (!this.enabled || !this.driving || this.editing) return null
    return computeTouchDrive(this.state, this.config)
  }

  /** Advances digital steering ramp, refreshes visual feedback (wheel angle, drift ring, tilt meter), and drains single-tap actions. */
  frame(dt: number, kart?: KartState, tuning?: KartTuning): TouchActions {
    const out = this.pending
    this.pending = { pause: false, reset: false, flipCamera: false }

    if (!this.enabled || !this.driving || this.editing) return out

    const dir = (this.state.right ? 1 : 0) - (this.state.left ? 1 : 0)
    if (dir !== 0 && dir === this.lastSteerDir) this.state.digitalHold += dt
    else this.state.digitalHold = 0
    this.lastSteerDir = dir

    // Visual wheel rotation + thumb indicator
    if (this.config.scheme === 'wheel') {
      const steer = computeTouchDrive(this.state, this.config).steer
      this.wheelSvg.style.transform = `rotate(${(steer * 115).toFixed(1)}deg)`
      this.wheelPuck.style.transform = `translate(${(this.state.wheelAxis * 34).toFixed(1)}px, 0)`
    }

    // Visual tilt horizon indicator
    if (this.config.scheme === 'tilt') {
      const steer = computeTouchDrive(this.state, this.config).steer
      this.tiltDot.style.left = `${(50 + steer * 44).toFixed(1)}%`
    }

    // Drift charge ring + ready/boost glow (mirrored across right and left drift buttons in Tap mode)
    if (kart && tuning) {
      const boosting = kart.boostTime > 0
      const ready = !boosting && kart.driftTime > tuning.drift.chargeTime
      const fill = boosting
        ? clamp(kart.boostTime / tuning.drift.maxBoostTime, 0, 1)
        : clamp((kart.driftTime * tuning.drift.boostPerSecond) / tuning.drift.maxBoostTime, 0, 1)
      const dash = (DRIFT_RING_C * (1 - fill)).toFixed(1)
      const charge = boosting ? 'boost' : ready ? 'ready' : fill > 0.02 ? 'charging' : ''
      const label = boosting ? 'BOOST!' : ready ? 'GO!' : ''
      for (const d of this.driftVisuals) {
        if (d.btn.hidden) continue
        if (d.ring.style.strokeDashoffset !== dash) d.ring.style.strokeDashoffset = dash
        if (d.btn.dataset.charge !== charge) d.btn.dataset.charge = charge
        if (d.label.textContent !== label) d.label.textContent = label
      }
      if (ready && !this.wasBoostReady) buzz(14)
      this.wasBoostReady = ready
    }

    return out
  }

  // --- Layout rendering -----------------------------------------------------------------------------------

  private activeConfig(): TouchConfig {
    if (!this.editing) return this.config
    return {
      ...this.config,
      flip: this.draftFlip,
      opacity: this.draftOpacity,
      layout: this.draftLayout,
    }
  }

  /** Measures the actual rendered (or estimated) pixel size of a touch button. */
  private buttonSize(id: ControlId, _w: number, h: number): { w: number; h: number } {
    const btn = this.buttons.get(id)!
    if (btn.offsetWidth > 0 && btn.offsetHeight > 0) return { w: btn.offsetWidth, h: btn.offsetHeight }
    if (id === 'pause' || id === 'reset' || id === 'camera') { const s = clamp(h * 0.14, 50, 58); return { w: s, h: s } }
    if (id === 'left' || id === 'right') { const s = clamp(h * 0.24, 88, 116); return { w: s, h: s } }
    if (id === 'wheel') { const s = clamp(h * 0.34, 124, 162); return { w: s, h: s } }
    if (id === 'drift' || id === 'driftL') { const s = clamp(h * 0.34, 122, 156); return { w: s, h: s } }
    if (id === 'brake' || id === 'brakeL') { const s = clamp(h * 0.17, 62, 78); return { w: s, h: s } }
    const s = clamp(h * 0.22, 78, 96)
    return { w: s, h: s }
  }

  private hudMetrics() {
    const W = Math.max(1, this.root.clientWidth || window.innerWidth)
    const H = Math.max(1, this.root.clientHeight || window.innerHeight)
    const cs = getComputedStyle(this.root)
    const padFallback = clamp(Math.min(W, H) * 0.025, 14, 20)
    return {
      W,
      H,
      padT: parseFloat(cs.paddingTop) || padFallback,
      padR: parseFloat(cs.paddingRight) || padFallback,
      padB: parseFloat(cs.paddingBottom) || padFallback,
      padL: parseFloat(cs.paddingLeft) || padFallback,
    }
  }

  /**
   * Computes edge-anchored default button slots aligned to the exact screen HUD padding so controls and HUD
   * share the same top, bottom, left and right margins across every aspect ratio (phones, tablets, desktop).
   * Any user-customized slot in `cfg.layout[id]` overrides this default cleanly.
   */
  private resolveSlot(id: ControlId, cfg: TouchConfig): { x: number; y: number; scale: number } {
    const custom = cfg.layout[id]
    if (custom) return clampSlot(custom)

    const { W, H, padT, padR, padB, padL } = this.hudMetrics()

    const util = this.buttonSize('pause', W, H)
    const uGap = 8
    const sGap = 12
    const aGap = 14

    if (id === 'pause' || id === 'reset' || id === 'camera') {
      const idx = id === 'pause' ? 0 : id === 'reset' ? 1 : 2
      const cx = padL + util.w * 0.5 + idx * (util.w + uGap)
      const cy = padT + util.h * 0.5
      return { x: cx / W, y: cy / H, scale: 1 }
    }

    const leftSz = this.buttonSize('left', W, H)
    const wheelSz = this.buttonSize('wheel', W, H)
    const driftSz = this.buttonSize('drift', W, H)
    const brakeSz = this.buttonSize('brake', W, H)
    const gasSz = this.buttonSize('gas', W, H)

    let cx = W * 0.5
    let cy = H - padB - 48

    if (id === 'left' || id === 'right') {
      cy = H - padB - leftSz.h * 0.5
      if (!cfg.flip) {
        cx = id === 'left'
          ? padL + leftSz.w * 0.5
          : padL + leftSz.w + sGap + leftSz.w * 0.5
      } else {
        cx = id === 'right'
          ? W - padR - leftSz.w * 0.5
          : W - padR - leftSz.w - sGap - leftSz.w * 0.5
      }
      return { x: cx / W, y: cy / H, scale: 1 }
    }

    if (id === 'wheel') {
      cy = H - padB - wheelSz.h * 0.5
      cx = cfg.flip ? W - padR - wheelSz.w * 0.5 : padL + wheelSz.w * 0.5
      return { x: cx / W, y: cy / H, scale: 1 }
    }

    if (id === 'driftL') {
      return { x: (padL + driftSz.w * 0.5) / W, y: (H - padB - driftSz.h * 0.5) / H, scale: 1 }
    }
    if (id === 'brakeL') {
      return { x: (padL + driftSz.w + aGap + brakeSz.w * 0.5) / W, y: (H - padB - brakeSz.h * 0.5) / H, scale: 1 }
    }

    if (cfg.scheme === 'tilt') {
      if (id === 'brake') {
        cx = padL + brakeSz.w * 0.5
        cy = H - padB - brakeSz.h * 0.5
      } else if (cfg.autoAccelerate) {
        cx = W - padR - driftSz.w * 0.5
        cy = H - padB - driftSz.h * 0.5
      } else if (id === 'gas') {
        cx = W - padR - gasSz.w * 0.5
        cy = H - padB - gasSz.h * 0.5
      } else {
        cx = W - padR - gasSz.w - aGap - driftSz.w * 0.5
        cy = H - padB - driftSz.h * 0.5
      }
      if (cfg.flip) cx = W - cx
      return { x: cx / W, y: cy / H, scale: 1 }
    }

    // arrows, wheel, and right-side tap actions
    if (id === 'drift') {
      cx = W - padR - driftSz.w * 0.5
      cy = H - padB - driftSz.h * 0.5
    } else if (id === 'brake') {
      cx = W - padR - driftSz.w - aGap - brakeSz.w * 0.5
      cy = H - padB - brakeSz.h * 0.5
    } else if (id === 'gas') {
      cx = W - padR - driftSz.w - aGap - gasSz.w * 0.5
      cy = H - padB - brakeSz.h - 12 - gasSz.h * 0.5
    }
    if (cfg.flip && cfg.scheme !== 'tap') cx = W - cx
    return { x: cx / W, y: cy / H, scale: 1 }
  }

  private renderLayout() {
    const cfg = this.activeConfig()
    const visible = new Set(activeControlIds(cfg.scheme, cfg.autoAccelerate))
    this.root.style.setProperty('--touch-opacity', String(cfg.opacity))

    const resolved = new Map<ControlId, { x: number; y: number; scale: number }>()
    for (const id of ALL_CONTROL_IDS) {
      const btn = this.buttons.get(id)!
      const on = visible.has(id)
      btn.hidden = !on
      if (!on) continue
      const slot = this.resolveSlot(id, cfg)
      resolved.set(id, slot)
      btn.style.left = `${(slot.x * 100).toFixed(2)}%`
      btn.style.top = `${(slot.y * 100).toFixed(2)}%`
      btn.style.setProperty('--ctrl-scale', slot.scale.toFixed(3))
      btn.classList.toggle('selected', this.editing && id === this.selectedId)
    }

    // Publish the right edge and height of the top-left utility row so the Race BGM pill aligns on the exact same row.
    const { W, H } = this.hudMetrics()
    const utilSz = this.buttonSize('pause', W, H)
    const cam = resolved.get('camera')
    if (cam) {
      const rightEdge = Math.round(cam.x * W + (utilSz.w * cam.scale) * 0.5 + 10)
      document.documentElement.style.setProperty('--touch-util-end', `${rightEdge}px`)
      document.documentElement.style.setProperty('--touch-util-h', `${Math.round(utilSz.h * cam.scale)}px`)
    }

    // Wrap nearby arrow buttons in one wide invisible hit zone so taps near edges or in the gap still steer cleanly.
    if (visible.has('left') && visible.has('right')) {
      const l = resolved.get('left')!, r = resolved.get('right')!
      const grouped = Math.abs(l.x - r.x) <= 0.35 && Math.abs(l.y - r.y) <= 0.25
      this.steerZone.classList.toggle('split', !grouped)
      if (grouped) {
        const minX = Math.max(0, Math.min(l.x, r.x) - 0.1)
        const maxX = Math.min(1, Math.max(l.x, r.x) + 0.1)
        const minY = Math.max(0.25, Math.min(l.y, r.y) - 0.18)
        const maxY = Math.min(1, Math.max(l.y, r.y) + 0.18)
        this.steerZone.style.left = `${(minX * 100).toFixed(2)}%`
        this.steerZone.style.top = `${(minY * 100).toFixed(2)}%`
        this.steerZone.style.width = `${((maxX - minX) * 100).toFixed(2)}%`
        this.steerZone.style.height = `${((maxY - minY) * 100).toFixed(2)}%`
      }
    }

    if (this.editing) this.syncToolbar()
  }

  // --- Multi-touch driving bindings -----------------------------------------------------------------------

  private bindControl(id: ControlId, btn: HTMLButtonElement) {
    // Non-passive touchend preventDefault kills iOS Safari double-tap zoom and text callouts on rapid driving taps.
    if (id !== 'pause') {
      btn.addEventListener('touchend', e => {
        if (!this.editing && this.enabled && this.driving) e.preventDefault()
      }, { passive: false })
    }

    btn.addEventListener('pointerdown', e => {
      e.stopPropagation()
      if (this.editing) {
        e.preventDefault()
        this.beginDrag(id, e)
        return
      }
      if (!this.enabled || !this.driving) return

      if (id === 'pause') return // pause fires on click so lifting the finger cannot hit a pause menu button
      e.preventDefault()

      if (id === 'reset') {
        this.pending.reset = true
        this.flashButton(btn)
        buzz(10)
        return
      }
      if (id === 'camera') {
        this.pending.flipCamera = true
        this.flashButton(btn)
        buzz(8)
        return
      }
      if (id === 'left' || id === 'right') {
        this.steerPointers.set(e.pointerId, id)
        this.recomputeSteer()
        buzz(6)
        return
      }
      if (id === 'wheel') {
        const rect = btn.getBoundingClientRect()
        const centerX = rect.left + rect.width * 0.5
        const radius = Math.max(36, rect.width * 0.44)
        this.wheelPointer = { id: e.pointerId, centerX, radius }
        this.state.wheelAxis = clamp((e.clientX - centerX) / radius, -1, 1)
        this.syncPressedClasses()
        buzz(6)
        return
      }
      if (id === 'drift' || id === 'driftL' || id === 'brake' || id === 'brakeL' || id === 'gas') {
        this.actionPointers.set(e.pointerId, id)
        this.recomputeActions()
        buzz(8)
      }
    })

    if (id === 'pause') {
      btn.addEventListener('click', e => {
        e.stopPropagation()
        if (this.editing || !this.enabled || !this.driving) return
        this.pending.pause = true
        buzz(8)
      })
    }
  }

  private bindTapLayer() {
    this.tapLayer.addEventListener('touchend', e => {
      if (!this.editing && this.enabled && this.driving && this.config.scheme === 'tap') e.preventDefault()
    }, { passive: false })
    this.tapLayer.addEventListener('pointerdown', e => {
      if (this.editing || !this.enabled || !this.driving || this.config.scheme !== 'tap') return
      e.preventDefault()
      e.stopPropagation()
      const side: 'left' | 'right' = e.clientX < window.innerWidth * 0.5 ? 'left' : 'right'
      this.steerPointers.set(e.pointerId, side)
      this.recomputeSteer()
    })
  }

  private bindSteerZone() {
    this.steerZone.addEventListener('touchend', e => {
      if (!this.editing && this.enabled && this.driving && this.config.scheme === 'arrows') e.preventDefault()
    }, { passive: false })
    this.steerZone.addEventListener('pointerdown', e => {
      if (this.editing || !this.enabled || !this.driving || this.config.scheme !== 'arrows') return
      e.preventDefault()
      e.stopPropagation()
      const side = this.hitArrowSlide(e.clientX, e.clientY, true)
      if (!side) return
      this.steerPointers.set(e.pointerId, side)
      this.recomputeSteer()
      buzz(6)
    })
  }

  private bindGlobalPointers() {
    window.addEventListener('pointermove', e => {
      if (this.editing && this.dragState && e.pointerId === this.dragState.pointerId) {
        e.preventDefault()
        this.moveDrag(e)
        return
      }
      if (!this.enabled || !this.driving || this.editing) return

      if (this.wheelPointer && e.pointerId === this.wheelPointer.id) {
        this.state.wheelAxis = clamp((e.clientX - this.wheelPointer.centerX) / this.wheelPointer.radius, -1, 1)
        return
      }
      if (this.steerPointers.has(e.pointerId)) {
        if (this.config.scheme === 'arrows') {
          this.steerPointers.set(e.pointerId, this.hitArrowSlide(e.clientX, e.clientY))
          this.recomputeSteer()
        } else if (this.config.scheme === 'tap') {
          this.steerPointers.set(e.pointerId, e.clientX < window.innerWidth * 0.5 ? 'left' : 'right')
          this.recomputeSteer()
        }
      }
    })

    const endPointer = (e: PointerEvent) => {
      if (this.editing && this.dragState && e.pointerId === this.dragState.pointerId) {
        this.dragState = null
        return
      }
      let changed = false
      if (this.steerPointers.delete(e.pointerId)) {
        this.recomputeSteer()
        changed = true
      }
      if (this.actionPointers.delete(e.pointerId)) {
        this.recomputeActions()
        changed = true
      }
      if (this.wheelPointer && this.wheelPointer.id === e.pointerId) {
        this.wheelPointer = null
        this.state.wheelAxis = 0
        changed = true
      }
      if (changed) this.syncPressedClasses()
    }
    window.addEventListener('pointerup', endPointer)
    window.addEventListener('pointercancel', endPointer)
    window.addEventListener('blur', () => this.release())
  }

  /** Lets players slide their thumb smoothly between '<' and '>' without lifting it or hitting a dead gap. */
  private hitArrowSlide(x: number, y: number, snapInside = false): 'left' | 'right' | null {
    const leftRect = this.buttons.get('left')!.getBoundingClientRect()
    const rightRect = this.buttons.get('right')!.getBoundingClientRect()
    const pad = 42
    const minX = Math.min(leftRect.left, rightRect.left) - pad
    const maxX = Math.max(leftRect.right, rightRect.right) + pad
    const minY = Math.min(leftRect.top, rightRect.top) - pad
    const maxY = Math.max(leftRect.bottom, rightRect.bottom) + pad
    if (!snapInside && (x < minX || x > maxX || y < minY || y > maxY)) return null
    const dl = Math.hypot(x - (leftRect.left + leftRect.width * 0.5), y - (leftRect.top + leftRect.height * 0.5))
    const dr = Math.hypot(x - (rightRect.left + rightRect.width * 0.5), y - (rightRect.top + rightRect.height * 0.5))
    return dl <= dr ? 'left' : 'right'
  }

  private recomputeSteer() {
    let left = false, right = false
    for (const side of this.steerPointers.values()) {
      if (side === 'left') left = true
      else if (side === 'right') right = true
    }
    this.state.left = left
    this.state.right = right
    this.syncPressedClasses()
  }

  private recomputeActions() {
    let drift = false, brake = false, gas = false
    for (const act of this.actionPointers.values()) {
      if (act === 'drift' || act === 'driftL') drift = true
      else if (act === 'brake' || act === 'brakeL') brake = true
      else if (act === 'gas') gas = true
    }
    this.state.drift = drift
    this.state.brake = brake
    this.state.gas = gas
    this.syncPressedClasses()
  }

  private syncPressedClasses() {
    const held = new Set(this.actionPointers.values())
    this.buttons.get('left')!.classList.toggle('pressed', this.state.left)
    this.buttons.get('right')!.classList.toggle('pressed', this.state.right)
    this.buttons.get('wheel')!.classList.toggle('pressed', this.wheelPointer !== null)
    this.buttons.get('drift')!.classList.toggle('pressed', held.has('drift'))
    this.buttons.get('driftL')!.classList.toggle('pressed', held.has('driftL'))
    this.buttons.get('brake')!.classList.toggle('pressed', held.has('brake'))
    this.buttons.get('brakeL')!.classList.toggle('pressed', held.has('brakeL'))
    this.buttons.get('gas')!.classList.toggle('pressed', held.has('gas'))
    this.tapLeftGlow.classList.toggle('pressed', this.state.left)
    this.tapRightGlow.classList.toggle('pressed', this.state.right)
  }

  private flashButton(btn: HTMLElement) {
    btn.classList.add('pressed')
    setTimeout(() => btn.classList.remove('pressed'), 140)
  }

  // --- Interactive Custom Layout Editor -------------------------------------------------------------------

  openEditor(onSave: (result: EditorResult) => void, onCancel: () => void) {
    this.release()
    this.editing = true
    this.onEditorSave = onSave
    this.onEditorCancel = onCancel
    this.draftLayout = {}
    for (const [k, v] of Object.entries(this.config.layout)) {
      if (v) this.draftLayout[k as ControlId] = { ...v }
    }
    this.draftFlip = this.config.flip
    this.draftOpacity = this.config.opacity
    const active = activeControlIds(this.config.scheme, this.config.autoAccelerate)
    this.selectedId = active.includes('drift') ? 'drift' : active[0]
    this.toolbar.classList.remove('dock-bottom')
    this.syncVisibility()
    this.renderLayout()
  }

  closeEditor(save: boolean) {
    if (!this.editing) return
    const result: EditorResult = { layout: this.draftLayout, flip: this.draftFlip, opacity: this.draftOpacity }
    const onSave = this.onEditorSave
    const onCancel = this.onEditorCancel
    this.editing = false
    this.dragState = null
    this.onEditorSave = null
    this.onEditorCancel = null
    this.syncVisibility()
    this.renderLayout()
    if (save) onSave?.(result)
    else onCancel?.()
  }

  private beginDrag(id: ControlId, e: PointerEvent) {
    this.selectedId = id
    const btn = this.buttons.get(id)!
    const rect = btn.getBoundingClientRect()
    this.dragState = {
      pointerId: e.pointerId,
      id,
      offsetX: e.clientX - (rect.left + rect.width * 0.5),
      offsetY: e.clientY - (rect.top + rect.height * 0.5),
    }
    this.renderLayout()
  }

  private moveDrag(e: PointerEvent) {
    if (!this.dragState) return
    const { id, offsetX, offsetY } = this.dragState
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight)
    const nx = (e.clientX - offsetX) / w
    const ny = (e.clientY - offsetY) / h
    const current = this.resolveSlot(id, this.activeConfig())
    this.draftLayout[id] = clampSlot({ x: nx, y: ny, scale: current.scale })
    // Move the floating toolbar out of the way when positioning buttons near the top or bottom edge.
    if (ny < 0.24) this.toolbar.classList.add('dock-bottom')
    else if (ny > 0.72) this.toolbar.classList.remove('dock-bottom')
    this.renderLayout()
  }

  private bindToolbar() {
    const sizeInput = this.toolbar.querySelector<HTMLInputElement>('[data-ed="size"]')!
    const opacityInput = this.toolbar.querySelector<HTMLInputElement>('[data-ed="opacity"]')!
    const flipBtn = this.toolbar.querySelector<HTMLButtonElement>('[data-ed="flip"]')!
    const resetBtn = this.toolbar.querySelector<HTMLButtonElement>('[data-ed="reset"]')!
    const cancelBtn = this.toolbar.querySelector<HTMLButtonElement>('[data-ed="cancel"]')!
    const saveBtn = this.toolbar.querySelector<HTMLButtonElement>('[data-ed="save"]')!

    this.toolbar.addEventListener('pointerdown', e => e.stopPropagation())

    sizeInput.addEventListener('input', () => {
      const slot = this.resolveSlot(this.selectedId, this.activeConfig())
      this.draftLayout[this.selectedId] = clampSlot({ ...slot, scale: Number(sizeInput.value) / 100 })
      this.renderLayout()
    })

    opacityInput.addEventListener('input', () => {
      this.draftOpacity = clamp(Number(opacityInput.value) / 100, 0.25, 1)
      this.renderLayout()
    })

    flipBtn.addEventListener('click', () => {
      this.draftFlip = !this.draftFlip
      this.draftLayout = mirrorLayout(this.draftLayout)
      this.renderLayout()
    })

    resetBtn.addEventListener('click', () => {
      this.draftLayout = {}
      this.draftOpacity = 0.5
      this.renderLayout()
    })

    cancelBtn.addEventListener('click', () => this.closeEditor(false))
    saveBtn.addEventListener('click', () => this.closeEditor(true))
  }

  private syncToolbar() {
    const cfg = this.activeConfig()
    const slot = this.resolveSlot(this.selectedId, cfg)
    const nameEl = this.toolbar.querySelector<HTMLElement>('[data-ed="name"]')!
    const sizeInput = this.toolbar.querySelector<HTMLInputElement>('[data-ed="size"]')!
    const sizeOut = this.toolbar.querySelector<HTMLElement>('[data-ed="size-out"]')!
    const opacityInput = this.toolbar.querySelector<HTMLInputElement>('[data-ed="opacity"]')!
    const opacityOut = this.toolbar.querySelector<HTMLElement>('[data-ed="opacity-out"]')!
    const flipBtn = this.toolbar.querySelector<HTMLButtonElement>('[data-ed="flip"]')!

    nameEl.textContent = CONTROL_LABELS[this.selectedId]
    sizeInput.min = String(Math.round(SLOT_MIN_SCALE * 100))
    sizeInput.max = String(Math.round(SLOT_MAX_SCALE * 100))
    sizeInput.value = String(Math.round(slot.scale * 100))
    sizeOut.textContent = `${sizeInput.value}%`
    opacityInput.value = String(Math.round(this.draftOpacity * 100))
    opacityOut.textContent = `${opacityInput.value}%`
    flipBtn.setAttribute('aria-pressed', String(this.draftFlip))
  }
}
