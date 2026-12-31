import type { LobbyState, Standing } from '../net/protocol.ts'
import type { BrokerStatus } from '../net/transport.ts'
import type { Race, Racer } from '../sim/race.ts'
import type { KartState, KartTuning, RivalLevel, TrackPlan } from '../sim/types.ts'
import { url } from './files.ts'
import type { CatLook } from './kartView.ts'
import type { MusicSnapshot, MusicTrack } from './music.ts'
import { defaultSettings, isTouchDevice, type Records, type Settings } from './store.ts'
import type { TiltStatus } from './touch.ts'
import { CONTROL_SCHEMES, type ControlScheme, mirrorLayout } from './touchLayout.ts'

export type Screen = 'menu' | 'lobby' | 'drive' | 'pause' | 'results'
export const el = <T extends HTMLElement>(id: string) => {
  const e = document.getElementById(id)
  if (!e) throw new Error(`index.html has no #${id}`)
  return e as T
}
const show = (id: string, on: boolean) => { const e = el(id); if (e.hidden === on) e.hidden = !on }
const text = (id: string, value: string) => { const e = el(id); if (e.textContent !== value) e.textContent = value }

/** 83.456 -> 01:23.45 */
export function clock(seconds: number) {
  const c = Math.floor(seconds * 100 + 1e-6), two = (n: number) => String(n).padStart(2, '0')
  return `${two(Math.floor(c / 6000))}:${two(Math.floor(c / 100) % 60)}.${two(c % 100)}`
}
/**
 * The world is built 17 times larger than life: its room is 45 m high, its bookcase 31 m and its sofa 39 m wide, which are
 * 2.6, 1.8 and 2.3 m in a real home. That makes the kart 12 cm long, so speeds and distances are shown at that size.
 */
const TOY = 17
const PLACES = ['', '1st', '2nd', '3rd', '4th', '5th', '6th']
// Fitted circle of hud-speedometer-track.png (741 x 213) for the live golden arc & gliding paw knob.
const SPD_IMG_W = 741
const SPD_IMG_H = 213
const SPD_ARC_CX = 370.5
const SPD_ARC_CY = 510.4
const SPD_ARC_R = 482.6
const SPD_ARC_START = -2.338
const SPD_ARC_SWEEP = 1.534

const PAW_IMG = () => `<img class="paw-ico" src="${url('ui/icon-paw.png')}" alt="" draggable="false" />`

const ILLUSTRATED_CATS = new Set(['grey', 'ginger', 'ragdoll', 'calico', 'tuxedo', 'snow'])
const RANK_FILES: Record<number, string> = { 1: 'ui/rank-1st.png', 2: 'ui/rank-2nd.png', 3: 'ui/rank-3rd.png' }
const COUNTDOWN_FILES: Record<'3' | '2' | '1' | 'GO!', string> = {
  '3': 'ui/countdown-3.png',
  '2': 'ui/countdown-2.png',
  '1': 'ui/countdown-1.png',
  'GO!': 'ui/countdown-go.png',
}

/** Uses the illustrated transparent cat portrait PNG when available, falling back to cats.json. */
function catPortraitUrl(cat: CatLook): string {
  return ILLUSTRATED_CATS.has(cat.id) ? url(`ui/cat-${cat.id}.png`) : url(cat.portrait)
}

/** Renders the illustrated rank medal PNG for 1st-3rd, or a matching warm badge for 4th-6th. */
function rankBadgeMarkup(place: number): string {
  const label = PLACES[place] ?? `${place}th`
  const file = RANK_FILES[place]
  if (file) return `<img class="rank-medal" src="${url(file)}" alt="${label} place" draggable="false" />`
  return `<span class="rank-pill" aria-label="${label} place">${label}</span>`
}

/** Renders the illustrated countdown PNG for 3, 2, 1, and GO!. */
function countdownMarkup(step: '3' | '2' | '1' | 'GO!'): string {
  const cls = step === 'GO!' ? 'count-graphic count-go' : 'count-graphic count-num'
  return `<img class="${cls}" src="${url(COUNTDOWN_FILES[step])}" alt="${step}" draggable="false" />`
}

/** Draws a mini phone diagram for each control scheme card, reflecting Auto-accelerate and Flip L/R live. */
function schemeDiagram(scheme: ControlScheme, autoGas: boolean, flip: boolean): string {
  const lx = flip ? 74 : 30
  const rx = flip ? 32 : 88
  const bx = flip ? 46 : 74
  const gx = flip ? 47 : 73
  const actionIcons = `
    <circle cx="${rx}" cy="51" r="7.5" fill="var(--yellow)"/>
    <circle cx="${bx}" cy="54" r="5" fill="#fff4e0" opacity="0.82"/>
    ${autoGas ? '' : `<circle cx="${gx}" cy="40" r="5.5" fill="#9ef08c"/>`}`

  if (scheme === 'arrows') {
    const aL = flip ? 67 : 27, aR = flip ? 85 : 45
    return `<svg viewBox="0 0 120 80" aria-hidden="true">
      <rect x="16" y="13" width="88" height="54" rx="8" fill="rgb(255 244 224 / 0.08)" stroke="#fff4e0" stroke-width="3"/>
      <polygon points="${aL + 11},41 ${aL},51 ${aL + 11},60" fill="#fff4e0"/>
      <polygon points="${aR},41 ${aR + 11},51 ${aR},60" fill="#fff4e0"/>
      ${actionIcons}
    </svg>`
  }
  if (scheme === 'wheel') {
    const wx = flip ? 82 : 38
    return `<svg viewBox="0 0 120 80" aria-hidden="true">
      <rect x="16" y="13" width="88" height="54" rx="8" fill="rgb(255 244 224 / 0.08)" stroke="#fff4e0" stroke-width="3"/>
      <circle cx="${wx}" cy="46" r="12" fill="none" stroke="#fff4e0" stroke-width="3.2"/>
      <circle cx="${wx}" cy="46" r="3" fill="#fff4e0"/>
      <path d="M${wx - 11} 45h22M${wx} 49v9" stroke="#fff4e0" stroke-width="2.6" stroke-linecap="round"/>
      ${actionIcons}
    </svg>`
  }
  if (scheme === 'tap') {
    const gasX = flip ? 42 : 78
    return `<svg viewBox="0 0 120 80" aria-hidden="true">
      <rect x="16" y="13" width="88" height="54" rx="8" fill="rgb(255 244 224 / 0.08)" stroke="#fff4e0" stroke-width="3"/>
      <line x1="60" y1="17" x2="60" y2="63" stroke="#fff4e0" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.35"/>
      <circle cx="35" cy="29" r="7.5" fill="none" stroke="#fff4e0" stroke-width="2" opacity="0.65"/>
      <circle cx="35" cy="29" r="3" fill="#fff4e0"/>
      <circle cx="85" cy="29" r="7.5" fill="none" stroke="#fff4e0" stroke-width="2" opacity="0.65"/>
      <circle cx="85" cy="29" r="3" fill="#fff4e0"/>
      <circle cx="29" cy="53" r="6.5" fill="var(--yellow)"/>
      <circle cx="43" cy="55" r="4.8" fill="#fff4e0" opacity="0.85"/>
      <circle cx="77" cy="55" r="4.8" fill="#fff4e0" opacity="0.85"/>
      <circle cx="91" cy="53" r="6.5" fill="var(--yellow)"/>
      ${autoGas ? '' : `<circle cx="${gasX}" cy="43" r="4.8" fill="#9ef08c"/>`}
    </svg>`
  }
  // tilt
  const brakeX = flip ? 86 : 34
  const driftX = flip ? 34 : 86
  const gasX = flip ? 48 : 72
  void lx
  return `<svg viewBox="0 0 120 80" aria-hidden="true">
    <path d="M12 31c-2-10 4-19 14-21" fill="none" stroke="var(--yellow)" stroke-width="3" stroke-linecap="round"/>
    <path d="M23 7l5 3-4 4" fill="none" stroke="var(--yellow)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M108 49c2 10-4 19-14 21" fill="none" stroke="var(--yellow)" stroke-width="3" stroke-linecap="round"/>
    <path d="M97 73l-5-3 4-4" fill="none" stroke="var(--yellow)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <g transform="rotate(-8 60 40)">
      <rect x="20" y="16" width="80" height="48" rx="8" fill="rgb(255 244 224 / 0.08)" stroke="#fff4e0" stroke-width="3"/>
      <circle cx="${brakeX}" cy="50" r="5.5" fill="#fff4e0" opacity="0.85"/>
      <circle cx="${driftX}" cy="50" r="7" fill="var(--yellow)"/>
      ${autoGas ? '' : `<circle cx="${gasX}" cy="49" r="5.5" fill="#9ef08c"/>`}
    </g>
  </svg>`
}

/** Draws a track from above: a cream road with a warm chocolate outline, and a checkered start line. */
export function drawMap(canvas: HTMLCanvasElement, track: TrackPlan, size: number) {
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!, { centre: [cx, cz], scalePerMetre: s } = track.map, at = ([x, z]: [number, number]) => [(0.5 + (x - cx) * s) * size, (0.5 + (z - cz) * s) * size] as const
  g.lineJoin = 'round'
  for (const [width, color] of [[0.072, '#5c3a21'], [0.044, '#fff9ee']] as const) {
    g.beginPath()
    track.centre.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...at(p)))
    g.closePath()
    g.lineWidth = width * size
    g.strokeStyle = color
    g.stroke()
  }
  const [a, b] = [at(track.centre[8]), at(track.centre[10])], [x, y] = at(track.centre[9])
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0])
  const len = 0.08 * size, thick = 0.028 * size
  g.save()
  g.translate(x, y)
  g.rotate(angle)
  g.fillStyle = '#fff9ee'
  g.strokeStyle = '#5c3a21'
  g.lineWidth = 0.008 * size
  g.fillRect(-thick / 2, -len / 2, thick, len)
  const cells = 4, cellH = len / cells, cellW = thick / 2
  g.fillStyle = '#5c3a21'
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < 2; c++) {
      if ((r + c) % 2 === 0) g.fillRect(-thick / 2 + c * cellW, -len / 2 + r * cellH, cellW, cellH)
    }
  }
  g.strokeRect(-thick / 2, -len / 2, thick, len)
  g.restore()
}

const BOT_LABELS: Record<'none' | RivalLevel, string> = {
  none: 'None',
  easy: 'Easy',
  normal: 'Normal',
  hard: 'Hard',
}

export interface HudRacer {
  cat: string; x: number; z: number
  place: number; lap: number; nextGate: number; raceTime: number; lastLap: number
  finished: boolean; offTrack: boolean; missed: boolean; wrongWay: boolean; autoReset: number
}

export interface HudState {
  mode: 'race' | 'free'
  countdown: number
  racers: HudRacer[]
  meIndex: number
  kart: KartState
  online: boolean
}

export interface Actions {
  play(): void; raceAgain(): void; resume(): void; restart(): void; menu(): void; back(): void
  settings(s: Settings): void; sound(name: 'ui_move' | 'ui_click'): void
  joinRoom(code: string): void
  lobbyName(name: string): void; lobbyPickCat(id: string): void; lobbyTrack(id: string): void
  lobbyMaxPlayers(count: number): void; lobbyBots(bots: 'none' | RivalLevel): void; lobbyAutoReset(on: boolean): void
  lobbyAction(): void; lobbyKick(playerId: string): void; lobbyLeave(): void; backToRoom(): void; copyInvite(): void
  lobbyRetryBroker(): void
  pickScheme(scheme: ControlScheme): void
  customizeLayout(): void
  toggleFullscreen(): void
  rotateFullscreen(): void
  rotateExit(): void
  musicToggle(): void
  musicPrev(): void
  musicNext(): void
  musicSelect(id: string): void
}

/** Formats seconds as m:ss for the track picker. */
function songLength(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export interface ConfirmOptions {
  title: string
  message: string
  okLabel: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => void
}

/** The menus and the race display. They only show things and pass clicks on; the rules live elsewhere. */
export class UI {
  screen: Screen = 'menu'
  settingsOpen = false
  controlsOpen = false
  fsHelpOpen = false
  confirmOpen = false
  editingLayout = false
  private settings: Settings
  private readonly cats: CatLook[]
  private readonly tracks: TrackPlan[]
  private track: TrackPlan
  private readonly plate = document.createElement('canvas')
  private readonly dots: HTMLElement[]
  private lastFocus: HTMLElement | null = null
  private confirmReturnFocus: HTMLElement | null = null
  private confirmAction: (() => void) | null = null
  private controlsReturnToSettings = false
  private lobbyMyName = ''
  private brokerStatus: BrokerStatus = 'connecting'
  private lobbyIsHost = true
  private tiltStatus: TiltStatus = 'idle'
  private musicListOpen = false
  private pauseMusicListOpen = false
  private hasMusic = false
  private lastMusicChange = -1
  private musicSnap: MusicSnapshot | null = null
  private musicFreshTimer: number | null = null
  private lastPlaceRendered = -1
  private lastCountRendered = ''
  private readonly act: Actions

  constructor(cats: CatLook[], tracks: TrackPlan[], track: TrackPlan, settings: Settings, act: Actions) {
    this.act = act
    this.cats = cats
    this.tracks = tracks
    this.track = track
    this.settings = settings
    const on = (id: string, run: () => void) => el(id).addEventListener('click', run)
    on('play', act.play); on('again', act.raceAgain)
    on('resume', act.resume); on('restart', act.restart); on('pause-room', act.backToRoom)
    on('to-menu', act.menu); on('results-menu', act.menu); on('results-lobby', act.backToRoom)
    on('copy-link', act.copyInvite); on('lobby-go', act.lobbyAction); on('lobby-leave', act.lobbyLeave)
    on('lobby-retry', act.lobbyRetryBroker)
    for (const b of document.querySelectorAll('[data-fullscreen]')) b.addEventListener('click', act.toggleFullscreen)
    on('fs-help-done', () => this.closeFsHelp())
    on('confirm-cancel', () => this.closeConfirm(false))
    on('confirm-ok', () => this.closeConfirm(true))
    el('confirm-modal').addEventListener('click', e => { if (e.target === el('confirm-modal')) this.closeConfirm(false) })
    on('rotate-lock', act.rotateFullscreen)
    on('rotate-menu', act.rotateExit)

    const blurIfDriving = (e: Event) => { if (this.screen === 'drive') (e.currentTarget as HTMLElement | null)?.blur() }
    for (const b of document.querySelectorAll('[data-music-toggle]')) b.addEventListener('click', e => { act.musicToggle(); blurIfDriving(e) })
    for (const b of document.querySelectorAll('[data-music-prev]')) b.addEventListener('click', e => { act.musicPrev(); blurIfDriving(e) })
    for (const b of document.querySelectorAll('[data-music-next]')) b.addEventListener('click', e => { act.musicNext(); blurIfDriving(e) })
    el('music-info').addEventListener('click', e => {
      if (this.musicSnap?.mode !== 'track' || el('music-list').childElementCount === 0) return
      this.setMusicListOpen(!this.musicListOpen)
      blurIfDriving(e)
    })
    el('pause-music-info').addEventListener('click', () => {
      if (this.musicSnap?.mode !== 'track' || el('pause-music-list').childElementCount === 0) return
      this.setPauseMusicListOpen(!this.pauseMusicListOpen)
    })
    document.addEventListener('pointerdown', e => {
      if (!this.musicListOpen) return
      if (e.target instanceof Element && e.target.closest('#music-pill')) return
      this.setMusicListOpen(false)
    })

    const lobbyNameInput = el<HTMLInputElement>('lobby-name')
    const codeInput = el<HTMLInputElement>('join-code')
    lobbyNameInput.value = settings.playerName
    lobbyNameInput.addEventListener('input', () => {
      const trimmed = lobbyNameInput.value.trim().slice(0, 16)
      this.settings = { ...this.settings, playerName: trimmed }
      act.settings(this.settings)
      if (trimmed) act.lobbyName(trimmed)
    })
    lobbyNameInput.addEventListener('blur', () => {
      if (!lobbyNameInput.value.trim() && this.lobbyMyName) lobbyNameInput.value = this.lobbyMyName
    })
    lobbyNameInput.addEventListener('keydown', e => { if (e.key === 'Enter') lobbyNameInput.blur() })
    on('join-room', () => act.joinRoom(codeInput.value))
    codeInput.addEventListener('keydown', e => { if (e.key === 'Enter') act.joinRoom(codeInput.value) })

    const lobbyTrack = el<HTMLSelectElement>('lobby-track')
    const lobbyMaxPlayers = el<HTMLSelectElement>('lobby-max-players')
    const lobbyBots = el<HTMLSelectElement>('lobby-bots')
    const lobbyAutoReset = el<HTMLInputElement>('lobby-auto-reset')
    lobbyTrack.append(new Option('Random', 'random'))
    for (const t of tracks) lobbyTrack.append(new Option(t.name, t.id))
    lobbyTrack.addEventListener('change', () => act.lobbyTrack(lobbyTrack.value))
    lobbyMaxPlayers.addEventListener('change', () => act.lobbyMaxPlayers(Number(lobbyMaxPlayers.value)))
    lobbyBots.addEventListener('change', () => act.lobbyBots(lobbyBots.value as 'none' | RivalLevel))
    lobbyAutoReset.addEventListener('change', () => act.lobbyAutoReset(lobbyAutoReset.checked))

    for (const b of document.querySelectorAll('[data-open=settings]')) b.addEventListener('click', () => this.openSettings())
    on('settings-controls', () => this.openControls(true))
    on('settings-done', () => this.closeSettings())
    on('controls-done', () => this.closeControls())
    on('settings-reset', () => {
      const fresh = defaultSettings()
      this.settings = { ...fresh, cat: this.settings.cat, track: this.settings.track, playerName: this.settings.playerName }
      this.fillSettings()
      act.settings(this.settings)
    })

    this.initControlsModal()

    for (const c of cats) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'card cat-card'
      b.dataset.lobbyCat = c.id
      const crown = document.createElement('span')
      crown.className = 'cat-crown'
      crown.setAttribute('aria-hidden', 'true')
      crown.innerHTML = `<svg viewBox="0 0 36 22"><path d="M3 19 L6 5 L13 12 L18 2 L23 12 L30 5 L33 19 Z" fill="#ffd84d" stroke="#5c3a21" stroke-width="2.4" stroke-linejoin="round"/></svg>`
      const picWrap = document.createElement('span')
      picWrap.className = 'cat-pic-wrap'
      const face = new Image()
      face.src = catPortraitUrl(c)
      face.alt = ''
      face.draggable = false
      const ribbon = document.createElement('span')
      ribbon.className = 'cat-selected-ribbon'
      ribbon.textContent = 'SELECTED'
      picWrap.append(face, ribbon)
      const name = document.createElement('span')
      name.className = 'cat-name'
      name.textContent = c.name
      b.append(crown, picWrap, name)
      b.addEventListener('click', () => act.lobbyPickCat(c.id))
      el('lobby-cats').append(b)
    }
    for (const input of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('#settings [name]'))
      input.addEventListener('input', () => {
        const value = input instanceof HTMLSelectElement ? input.value : input.type === 'checkbox' ? input.checked : Number(input.value) / 100
        this.settings = { ...this.settings, [input.name]: value }
        this.fillSettings()
        act.settings(this.settings)
      })
    document.addEventListener('focusin', e => { if (e.target instanceof HTMLButtonElement && this.screen !== 'drive') act.sound('ui_move') })
    document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button:not(.touch-btn, .music-btn, .music-info, .music-item)')) act.sound('ui_click') })
    document.addEventListener('keydown', e => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key], at = document.activeElement
      if (!step || !this.menuOpen || this.editingLayout) return
      if (at instanceof HTMLSelectElement || (at instanceof HTMLInputElement && (at.type === 'text' || (at.type === 'range' && /Left|Right/.test(e.key))))) return
      e.preventDefault()
      this.moveFocus(step)
    })

    const map = el('map')
    map.append(this.plate)
    this.dots = Array.from({ length: track.grid.slots.length + 1 }, (_, i) => {
      const d = document.createElement('i')
      d.className = i === 0 ? 'gate' : ''
      map.append(d)
      return d
    })
    this.fillSettings()
    this.useTrack(track, settings.track === 'random' ? 'random' : track.id)

    // Preload countdown and rank medal PNGs so race starts and overtakes never flicker.
    for (const file of [...Object.values(RANK_FILES), ...Object.values(COUNTDOWN_FILES)]) {
      const pre = new Image()
      pre.src = url(file)
    }
  }

  private initControlsModal() {
    const cards = el('scheme-cards')
    for (const info of CONTROL_SCHEMES) {
      const card = document.createElement('button')
      card.type = 'button'
      card.className = 'scheme-card'
      card.role = 'radio'
      card.dataset.scheme = info.id
      card.innerHTML = `<span class="scheme-head">${info.title}</span><div class="scheme-art"></div><span class="scheme-mode"></span><span class="scheme-badge">Selected</span>`
      card.addEventListener('click', () => {
        this.settings = { ...this.settings, controlScheme: info.id }
        this.fillSettings()
        this.act.pickScheme(info.id)
        this.act.settings(this.settings)
      })
      cards.append(card)
    }

    const sens = el<HTMLInputElement>('ctrl-sensitivity')
    const opacity = el<HTMLInputElement>('ctrl-opacity')
    const autoGas = el<HTMLInputElement>('ctrl-auto-gas')
    const flip = el<HTMLInputElement>('ctrl-flip')
    const touchMode = el<HTMLSelectElement>('ctrl-touch-mode')

    sens.addEventListener('input', () => {
      this.settings = { ...this.settings, steerSensitivity: Number(sens.value) / 100 }
      this.fillSettings()
      this.act.settings(this.settings)
    })
    opacity.addEventListener('input', () => {
      this.settings = { ...this.settings, touchOpacity: Number(opacity.value) / 100 }
      this.fillSettings()
      this.act.settings(this.settings)
    })
    autoGas.addEventListener('change', () => {
      this.settings = { ...this.settings, autoAccelerate: autoGas.checked }
      this.fillSettings()
      this.act.settings(this.settings)
    })
    flip.addEventListener('change', () => {
      this.settings = {
        ...this.settings,
        flipControls: flip.checked,
        touchLayout: mirrorLayout(this.settings.touchLayout),
      }
      this.fillSettings()
      this.act.settings(this.settings)
    })
    touchMode.addEventListener('change', () => {
      this.settings = { ...this.settings, touchMode: touchMode.value as Settings['touchMode'] }
      this.fillSettings()
      this.act.settings(this.settings)
    })
    el('ctrl-custom').addEventListener('click', () => this.act.customizeLayout())
    el('ctrl-reset').addEventListener('click', () => {
      const fresh = defaultSettings()
      this.settings = {
        ...this.settings,
        controlScheme: fresh.controlScheme,
        autoAccelerate: fresh.autoAccelerate,
        steerSensitivity: fresh.steerSensitivity,
        flipControls: fresh.flipControls,
        touchOpacity: fresh.touchOpacity,
        touchLayout: {},
      }
      this.fillSettings()
      this.act.settings(this.settings)
    })
  }

  syncSettings(settings: Settings) {
    this.settings = settings
    this.fillSettings()
  }

  setTiltStatus(status: TiltStatus) {
    this.tiltStatus = status
    this.renderTiltStatus()
  }

  private renderTiltStatus() {
    const box = el('tilt-status')
    if (this.settings.controlScheme !== 'tilt') { box.hidden = true; return }
    box.hidden = false
    if (this.tiltStatus === 'active') box.textContent = 'Tilt sensor active. Tap Zero while driving to recenter.'
    else if (this.tiltStatus === 'needs-permission') box.textContent = 'Tap Tilt to steer again or Enable tilt while driving to allow motion access.'
    else if (this.tiltStatus === 'denied') box.textContent = 'Motion access was blocked by the browser. Allow Motion & Orientation in site settings.'
    else if (this.tiltStatus === 'unsupported') box.textContent = 'This device has no tilt sensor. Try Directional, Steering wheel, or Tap to steer.'
    else box.textContent = 'Tilt your phone like a steering wheel once the race starts.'
  }

  useTrack(track: TrackPlan, selectedId = track.id) {
    this.track = track
    this.settings.track = selectedId
    drawMap(this.plate, track, 440)
  }

  get menuOpen() { return this.confirmOpen || this.settingsOpen || this.controlsOpen || this.fsHelpOpen || this.editingLayout || this.screen !== 'drive' }

  /** Arrow keys and a gamepad step through whatever menu is open. */
  moveFocus(step: number) {
    const panel = this.confirmOpen ? el('confirm-modal') : this.fsHelpOpen ? el('fs-help') : this.controlsOpen ? el('controls-modal') : this.settingsOpen ? el('settings') : el(this.screen)
    const all = [...panel.querySelectorAll<HTMLElement>('button:not(:disabled), select, input')].filter(e => e.offsetParent !== null)
    const at = all.indexOf(document.activeElement as HTMLElement)
    all[at < 0 ? 0 : (at + step + all.length) % all.length]?.focus()
  }
  press() {
    const at = document.activeElement
    if (at instanceof HTMLInputElement && at.type === 'text') return
    if (at instanceof HTMLButtonElement || at instanceof HTMLInputElement) at.click()
  }

  /** Avoids focusing elements on touch screens, where focusing a <select> opens Safari's native picker immediately. */
  private focusSafe(target: HTMLElement | null | undefined) {
    if (isTouchDevice()) { (document.activeElement as HTMLElement | null)?.blur(); return }
    target?.focus()
  }

  go(screen: Screen) {
    this.screen = screen
    this.setMusicListOpen(false)
    this.setPauseMusicListOpen(false)
    for (const s of ['menu', 'lobby', 'pause', 'results'] as const) show(s, s === screen && !this.editingLayout)
    show('hud', (screen === 'drive' || screen === 'pause') && !this.editingLayout)
    this.syncMusicVisibility()
    if (screen === 'drive') (document.activeElement as HTMLElement | null)?.blur()
    else if (!this.editingLayout) {
      const panel = el(screen)
      const target = panel.querySelector<HTMLElement>('button.main:not(:disabled)') ?? panel.querySelector<HTMLElement>('button:not(:disabled)')
      this.focusSafe(target)
    }
  }

  openSettings() {
    this.lastFocus = document.activeElement as HTMLElement
    this.settingsOpen = true
    show('settings', true)
    // Focus the Done button (never a <select>), so desktop/gamepad users stay oriented without popping a dropdown.
    this.focusSafe(el('settings-done'))
  }
  closeSettings() {
    this.settingsOpen = false
    show('settings', false)
    this.focusSafe(this.lastFocus)
  }

  openFsHelp() {
    this.lastFocus = document.activeElement as HTMLElement
    this.fsHelpOpen = true
    show('fs-help', true)
    this.focusSafe(el('fs-help-done'))
  }
  closeFsHelp() {
    this.fsHelpOpen = false
    show('fs-help', false)
    this.focusSafe(this.lastFocus)
  }

  /** Opens a modal confirmation dialog focused on Cancel so accidental taps or Enter presses stay safe. */
  confirm(opts: ConfirmOptions) {
    if (!this.confirmOpen) this.confirmReturnFocus = document.activeElement as HTMLElement
    this.confirmOpen = true
    this.confirmAction = opts.onConfirm
    text('confirm-title', opts.title)
    text('confirm-message', opts.message)
    text('confirm-cancel', opts.cancelLabel ?? 'Cancel')
    const ok = el('confirm-ok')
    ok.textContent = opts.okLabel
    const danger = opts.danger !== false
    ok.classList.toggle('danger', danger)
    ok.classList.toggle('main', !danger)
    show('confirm-modal', true)
    this.focusSafe(el('confirm-cancel'))
  }

  closeConfirm(run = false) {
    if (!this.confirmOpen) return
    const action = run ? this.confirmAction : null
    const prevFocus = this.confirmReturnFocus
    this.confirmOpen = false
    this.confirmAction = null
    this.confirmReturnFocus = null
    show('confirm-modal', false)
    if (action) action()
    else this.focusSafe(prevFocus)
  }

  openControls(fromSettings = false) {
    if (!fromSettings) this.lastFocus = document.activeElement as HTMLElement
    this.controlsReturnToSettings = fromSettings
    if (fromSettings) {
      this.settingsOpen = false
      show('settings', false)
    }
    this.controlsOpen = true
    this.fillSettings()
    show('controls-modal', true)
    this.focusSafe(el('controls-modal').querySelector<HTMLElement>('[aria-checked=true]'))
  }

  closeControls() {
    this.controlsOpen = false
    show('controls-modal', false)
    if (this.controlsReturnToSettings) {
      this.controlsReturnToSettings = false
      this.settingsOpen = true
      show('settings', true)
      this.focusSafe(el('settings-controls'))
    } else {
      this.focusSafe(this.lastFocus)
    }
  }

  setLayoutEditing(editing: boolean) {
    this.editingLayout = editing
    this.setMusicListOpen(false)
    show('confirm-modal', !editing && this.confirmOpen)
    show('controls-modal', !editing && this.controlsOpen)
    for (const s of ['menu', 'lobby', 'pause', 'results'] as const) show(s, !editing && s === this.screen)
    show('hud', !editing && (this.screen === 'drive' || this.screen === 'pause'))
    this.syncMusicVisibility()
  }

  get isMusicListOpen() { return this.musicListOpen }

  closeMusicList() { this.setMusicListOpen(false) }

  private setMusicListOpen(open: boolean) {
    this.musicListOpen = open
    show('music-list', open)
    el('music-pill').classList.toggle('open', open)
    el('music-info').setAttribute('aria-expanded', String(open))
  }

  private setPauseMusicListOpen(open: boolean) {
    this.pauseMusicListOpen = open
    show('pause-music-list', open)
    el('pause-music').classList.toggle('open', open)
    el('pause-music-info').setAttribute('aria-expanded', String(open))
  }

  private syncMusicVisibility() {
    const pill = el('music-pill')
    const inMenu = this.screen === 'menu' || this.screen === 'lobby'
    const menuTop = this.screen === 'menu'
    const visible = this.hasMusic && !this.editingLayout && (inMenu || this.screen === 'drive')
    pill.hidden = !visible
    pill.classList.toggle('in-menu', inMenu)
    pill.classList.toggle('in-menu-top', menuTop)
    pill.classList.toggle('in-lobby', this.screen === 'lobby')
    pill.classList.toggle('in-drive', !inMenu)
  }

  setMusicTracks(tracks: readonly MusicTrack[]) {
    const list = el('music-list')
    const pauseList = el('pause-music-list')
    list.replaceChildren()
    pauseList.replaceChildren()
    tracks.forEach((t, i) => {
      const makeItem = (closeFn: () => void, blurOnDrive: boolean) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'music-item'
        btn.role = 'option'
        btn.dataset.songId = t.id
        btn.setAttribute('aria-selected', 'false')
        const num = Object.assign(document.createElement('span'), { className: 'item-num', textContent: String(i + 1) })
        const title = Object.assign(document.createElement('span'), { textContent: t.title })
        const len = Object.assign(document.createElement('small'), { textContent: songLength(t.duration) })
        btn.append(num, title, len)
        btn.addEventListener('click', () => {
          this.act.musicSelect(t.id)
          closeFn()
          if (blurOnDrive && this.screen === 'drive') btn.blur()
        })
        return btn
      }
      list.append(makeItem(() => this.setMusicListOpen(false), true))
      pauseList.append(makeItem(() => this.setPauseMusicListOpen(false), false))
    })
  }

  showMusic(snap: MusicSnapshot) {
    this.musicSnap = snap
    this.hasMusic = Boolean(snap.track)
    this.syncMusicVisibility()
    const pauseBox = el('pause-music')
    if (!snap.track) {
      pauseBox.hidden = true
      return
    }
    const isTrack = snap.mode === 'track'
    const meta = snap.locked
      ? (isTouchDevice() ? 'Tap for music' : 'Click for music')
      : snap.muted
        ? 'Muted'
        : snap.paused
          ? 'Paused'
          : isTrack
            ? `RACE BGM · ${snap.index}/${snap.total}`
            : 'MENU BGM:'

    text('music-title', snap.track.title)
    text('music-meta', meta)
    text('pause-music-title', snap.track.title)
    text('pause-music-meta', snap.muted ? 'Muted' : snap.paused ? 'Paused' : isTrack ? `Track ${snap.index} / ${snap.total}` : 'Menu BGM')
    pauseBox.hidden = !isTrack

    const pausedVisual = !snap.playing
    for (const box of [el('music-pill'), pauseBox]) {
      box.classList.toggle('is-playing', snap.playing)
      box.classList.toggle('is-paused', pausedVisual)
    }
    for (const btn of document.querySelectorAll<HTMLElement>('[data-music-toggle]')) {
      btn.setAttribute('aria-label', snap.playing ? 'Pause music' : 'Play music')
    }
    for (const btn of document.querySelectorAll<HTMLElement>('#music-pill [data-music-prev], #music-pill [data-music-next]')) {
      btn.hidden = !isTrack || snap.total <= 1
    }
    const infoBtn = el('music-info')
    const pauseInfoBtn = el('pause-music-info')
    const canPick = isTrack && snap.total > 1
    infoBtn.classList.toggle('can-pick', canPick)
    infoBtn.title = canPick ? `${snap.track.title} — click to pick song` : snap.track.title
    pauseInfoBtn.classList.toggle('can-pick', canPick)
    pauseInfoBtn.title = canPick ? `${snap.track.title} — click to pick song` : snap.track.title
    if (!canPick && this.musicListOpen) this.setMusicListOpen(false)
    if (!canPick && this.pauseMusicListOpen) this.setPauseMusicListOpen(false)

    for (const item of document.querySelectorAll<HTMLElement>('#music-list [data-song-id], #pause-music-list [data-song-id]')) {
      item.setAttribute('aria-selected', String(item.dataset.songId === snap.track.id))
    }

    if (snap.changeId !== this.lastMusicChange) {
      this.lastMusicChange = snap.changeId
      const pill = el('music-pill')
      pill.classList.remove('fresh')
      void pill.offsetWidth
      pill.classList.add('fresh')
      if (this.musicFreshTimer !== null) clearTimeout(this.musicFreshTimer)
      this.musicFreshTimer = setTimeout(() => {
        pill.classList.remove('fresh')
        this.musicFreshTimer = null
      }, 4200) as unknown as number
    }
  }

  setRotateOverlay(visible: boolean, note: string, canLock: boolean, showExit = true) {
    show('rotate-overlay', visible)
    text('rotate-note', note)
    show('rotate-lock', canLock)
    show('rotate-menu', showExit)
    text('rotate-menu', this.editingLayout ? 'Back to controls' : 'Back to menu')
  }

  setFullscreenButton(available: boolean, active: boolean) {
    const label = active ? 'Exit full screen' : 'Full screen'
    for (const b of document.querySelectorAll<HTMLElement>('[data-fullscreen]')) {
      b.hidden = !available
      b.setAttribute('aria-label', label)
      b.title = label
      if (b.classList.contains('btn-icon-only')) continue
      const span = b.querySelector('span')
      if (span) span.textContent = label
      else b.textContent = label
    }
  }

  toggleDiagnostics() {
    this.settings = { ...this.settings, diagnostics: !this.settings.diagnostics }
    this.fillSettings()
    this.act.settings(this.settings)
  }

  private fillSettings() {
    for (const input of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('#settings [name]')) {
      const value = this.settings[input.name as keyof Settings]
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = value === true
      else if (typeof value === 'number') {
        input.value = String(Math.round(value * 100))
        input.nextElementSibling!.textContent = input.name === 'touchOpacity' ? `${input.value}%` : input.value
      } else input.value = String(value)
    }

    // Keep the visual Controls modal in sync with Settings.
    const sens = el<HTMLInputElement>('ctrl-sensitivity')
    sens.value = String(Math.round(this.settings.steerSensitivity * 100))
    text('ctrl-sensitivity-out', `${sens.value}%`)

    const opacity = el<HTMLInputElement>('ctrl-opacity')
    opacity.value = String(Math.round(this.settings.touchOpacity * 100))
    text('ctrl-opacity-out', `${opacity.value}%`)

    el<HTMLInputElement>('ctrl-auto-gas').checked = this.settings.autoAccelerate
    el<HTMLInputElement>('ctrl-flip').checked = this.settings.flipControls
    el<HTMLSelectElement>('ctrl-touch-mode').value = this.settings.touchMode

    const modeLabel = this.settings.autoAccelerate ? 'Auto-accelerate' : 'Manual gas'
    for (const card of document.querySelectorAll<HTMLElement>('.scheme-card')) {
      const scheme = card.dataset.scheme as ControlScheme
      const active = scheme === this.settings.controlScheme
      card.setAttribute('aria-checked', String(active))
      card.classList.toggle('selected', active)
      card.querySelector('.scheme-art')!.innerHTML = schemeDiagram(scheme, this.settings.autoAccelerate, this.settings.flipControls)
      card.querySelector('.scheme-mode')!.textContent = modeLabel
    }
    this.renderTiltStatus()
  }
  showRoomRecords(r: Records, trackId: string) {
    if (trackId === 'random') {
      text('lobby-records', 'Random track — best times are kept per track')
      return
    }
    const t = this.tracks.find(item => item.id === trackId) ?? this.track
    const dist = `${t.place}, ${Math.round(t.length / TOY)} m`
    const rec = r.bestLap > 0
      ? `Best lap ${clock(r.bestLap)} · Best race ${r.bestRace > 0 ? clock(r.bestRace) : '-'}`
      : 'No best lap yet'
    text('lobby-records', `${dist} · ${rec}`)
  }

  setJoinStatus(message: string, busy = false) {
    const box = el('join-status')
    box.hidden = !message
    box.textContent = message
    el<HTMLButtonElement>('join-room').disabled = busy
    el<HTMLInputElement>('join-code').disabled = busy
  }

  setJoinCode(code: string) { el<HTMLInputElement>('join-code').value = code }

  setLobbyCopyText(label: string) {
    const btn = el('copy-link')
    const copied = /copied|shared/i.test(label)
    btn.classList.toggle('copied', copied)
    btn.setAttribute('aria-label', label)
    btn.title = label
    if (copied) btn.dataset.toast = label
    else delete btn.dataset.toast
  }

  setBrokerStatus(status: BrokerStatus) {
    this.brokerStatus = status
    this.renderBrokerStatus()
  }

  private renderBrokerStatus() {
    const pill = el('lobby-broker')
    const retry = el<HTMLButtonElement>('lobby-retry')
    const copy = el<HTMLButtonElement>('copy-link')
    if (!this.lobbyIsHost || this.brokerStatus === 'open') {
      pill.hidden = true
      retry.hidden = true
      copy.disabled = false
      copy.title = 'Copy invite link'
      return
    }
    pill.hidden = false
    pill.className = `broker-pill ${this.brokerStatus}`
    if (this.brokerStatus === 'connecting') pill.textContent = 'Connecting…'
    else if (this.brokerStatus === 'reconnecting') pill.textContent = 'Reconnecting…'
    else pill.textContent = 'Offline'
    retry.hidden = this.brokerStatus !== 'offline'
    copy.disabled = this.brokerStatus === 'offline'
    copy.title = this.brokerStatus === 'offline' ? 'Room is offline — retry to share invite link' : 'Copy invite link'
  }

  showLobby(lobby: LobbyState, myId: string, isHost: boolean) {
    this.lobbyIsHost = isHost
    this.renderBrokerStatus()
    text('lobby-code', lobby.roomCode)
    const readyCount = lobby.players.filter(p => p.ready).length
    const summary = lobby.phase === 'loading'
      ? 'Loading track…'
      : lobby.players.length > 1
        ? `${lobby.players.length} / ${lobby.maxPlayers} players · ${readyCount} ready`
        : `${lobby.players.length} / ${lobby.maxPlayers} players`
    const statusEl = el('lobby-status')
    const statusHtml = `${PAW_IMG()}<span>${summary}</span>`
    if (statusEl.innerHTML !== statusHtml) statusEl.innerHTML = statusHtml

    show('lobby-join-bar', isHost && lobby.phase === 'lobby')

    const list = el('lobby-players')
    list.replaceChildren()
    for (let slot = 0; slot < lobby.maxPlayers; slot++) {
      const p = lobby.players[slot]
      const li = document.createElement('li')
      if (p) {
        const look = this.cats.find(c => c.id === p.cat) ?? this.cats[0]
        const avatar = new Image()
        avatar.className = 'slot-avatar'
        avatar.src = catPortraitUrl(look)
        avatar.alt = ''
        avatar.draggable = false
        const dot = document.createElement('i')
        dot.className = 'slot-dot'
        dot.style.background = look.mapColor
        const label = document.createElement('b')
        const tags = [p.host ? 'host' : '', p.id === myId ? 'you' : ''].filter(Boolean).join(', ')
        label.textContent = `${p.name} — ${look.name}${tags ? ` (${tags})` : ''}`
        const state = document.createElement('span')
        state.textContent = !p.connected ? 'reconnecting…' : p.host ? 'host' : p.ready ? 'ready' : 'waiting'
        state.className = !p.connected ? 'slot-tag' : p.host ? 'slot-tag host' : p.ready ? 'slot-tag ready' : 'slot-tag'
        const right = document.createElement('div')
        right.className = 'player-right'
        right.append(state)
        if (isHost && lobby.phase === 'lobby' && !p.host && !p.ready) {
          const kick = document.createElement('button')
          kick.type = 'button'
          kick.className = 'kick-btn'
          kick.textContent = 'Kick'
          kick.setAttribute('aria-label', `Kick ${p.name}`)
          kick.addEventListener('click', () => this.act.lobbyKick(p.id))
          right.append(kick)
        }
        li.append(avatar, dot, label, right)
      } else {
        li.className = 'slot-empty'
        const paw = document.createElement('span')
        paw.className = 'slot-paw'
        paw.innerHTML = PAW_IMG()
        const label = document.createElement('b')
        label.textContent = 'Empty'
        const right = document.createElement('div')
        right.className = 'player-right'
        if (lobby.bots !== 'none') {
          const tag = document.createElement('span')
          tag.className = 'bot-fill'
          tag.textContent = `Bot · ${BOT_LABELS[lobby.bots]}`
          right.append(tag)
        }
        li.append(paw, label, right)
      }
      list.append(li)
    }

    const me = lobby.players.find(p => p.id === myId)
    if (me) this.lobbyMyName = me.name
    const lobbyNameInput = el<HTMLInputElement>('lobby-name')
    lobbyNameInput.disabled = lobby.phase !== 'lobby' || (!isHost && !!me?.ready)
    if (document.activeElement !== lobbyNameInput && me) lobbyNameInput.value = me.name

    const takenByOther = new Set(lobby.players.filter(p => p.id !== myId).map(p => p.cat))
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-lobby-cat]')) {
      const id = b.dataset.lobbyCat!
      b.disabled = lobby.phase !== 'lobby' || takenByOther.has(id)
      b.setAttribute('aria-pressed', String(me?.cat === id))
    }

    show('lobby-host-opts', isHost)
    show('lobby-guest-opts', !isHost)
    if (isHost) {
      const locked = lobby.phase !== 'lobby'
      const trackSel = el<HTMLSelectElement>('lobby-track')
      const maxSel = el<HTMLSelectElement>('lobby-max-players')
      const botSel = el<HTMLSelectElement>('lobby-bots')
      const autoResetEl = el<HTMLInputElement>('lobby-auto-reset')
      trackSel.value = lobby.trackId
      trackSel.disabled = locked
      for (const opt of maxSel.options) opt.disabled = Number(opt.value) < lobby.players.length
      maxSel.value = String(lobby.maxPlayers)
      maxSel.disabled = locked
      botSel.value = lobby.bots
      botSel.disabled = locked
      autoResetEl.checked = lobby.autoReset
      autoResetEl.disabled = locked
      text('lobby-auto-reset-state', lobby.autoReset ? 'On' : 'Off')
    } else {
      const tName = lobby.trackId === 'random' ? 'Random' : (this.tracks.find(t => t.id === lobby.trackId)?.name ?? lobby.trackId)
      const botText = BOT_LABELS[lobby.bots]
      text('lobby-guest-opts', `Track: ${tName} · Players: ${lobby.players.length}/${lobby.maxPlayers} · Bot: ${botText} · Auto reset: ${lobby.autoReset ? 'On' : 'Off'}`)
    }

    const emptySlots = Math.max(0, lobby.maxPlayers - lobby.players.length)
    const hints: string[] = []
    if (emptySlots > 0) {
      if (lobby.bots !== 'none') hints.push(`${emptySlots} empty ${emptySlots === 1 ? 'slot' : 'slots'} will fill with ${lobby.bots} bots on start.`)
      else hints.push(lobby.players.length === 1 ? 'Empty slots stay open — press Start to race solo.' : 'Empty slots stay open on start.')
    }
    if (!lobby.autoReset) {
      hints.push(isTouchDevice() ? 'Auto reset off — drive around freely; tap ↺ to reset.' : 'Auto reset off — drive around freely; press R to reset.')
    }
    text('lobby-note', hints.join(' '))
    show('lobby-note', hints.length > 0)

    const goBtn = el<HTMLButtonElement>('lobby-go')
    const leaveBtn = el<HTMLButtonElement>('lobby-leave')
    if (isHost) {
      const waiting = lobby.players.filter(p => !p.host && p.connected && !p.ready).length
      const isStart = lobby.phase !== 'loading'
      const goText = isStart ? 'Start race' : 'Starting…'
      text('lobby-go-label', goText)
      goBtn.classList.toggle('has-img', isStart)
      goBtn.setAttribute('aria-label', goText)
      goBtn.disabled = lobby.phase !== 'lobby' || waiting > 0
      goBtn.title = waiting > 0 ? 'Waiting for all players to be ready' : ''
      const leaveLabel = lobby.players.length > 1 ? 'Close room' : 'Main menu'
      leaveBtn.setAttribute('aria-label', leaveLabel)
      leaveBtn.title = leaveLabel
    } else {
      const goText = me?.ready ? 'Not ready' : 'Ready'
      text('lobby-go-label', goText)
      goBtn.classList.remove('has-img')
      goBtn.setAttribute('aria-label', goText)
      goBtn.disabled = lobby.phase !== 'lobby'
      goBtn.title = ''
      leaveBtn.setAttribute('aria-label', 'Leave room')
      leaveBtn.title = 'Leave room'
    }
  }

  setPauseMode(multiHuman: boolean, isHost: boolean) {
    text('pause-title', multiHuman ? 'Online race' : 'Paused')
    show('pause-note', multiHuman)
    show('restart', !multiHuman)
    show('pause-room', !multiHuman)
    text('to-menu', multiHuman ? (isHost ? 'Close room' : 'Leave room') : 'Main menu')
  }

  private lookById(catId: string) { return this.cats.find(c => c.id === catId) ?? this.cats[0] }

  hud(state: HudState, tuning: KartTuning, records: Records, note: string, driveTime: number, touchActive = false) {
    const me = state.racers[state.meIndex], k = state.kart, racing = state.mode === 'race', boosting = k.boostTime > 0
    const online = state.online
    text('kmh', ((Math.abs(k.speed) * 3.6) / TOY).toFixed(1))

    // Illustrated speedometer arc progress and gliding paw knob (hud-speedometer-track/fill/paw.png)
    const maxSpd = tuning.topSpeed * tuning.boost.speedFactor
    const spdRatio = Math.min(1, Math.max(0, Math.abs(k.speed) / maxSpd))
    const theta = SPD_ARC_START + spdRatio * SPD_ARC_SWEEP
    const pawPctX = ((SPD_ARC_CX + SPD_ARC_R * Math.cos(theta)) / SPD_IMG_W) * 100
    const pawPctY = ((SPD_ARC_CY + SPD_ARC_R * Math.sin(theta)) / SPD_IMG_H) * 100
    const speedFill = document.getElementById('speed-fill-img')
    const fillClip = spdRatio <= 0.005 ? 'inset(0 100% 0 0)' : `inset(0 ${Math.max(0, 100 - pawPctX).toFixed(2)}% 0 0)`
    if (speedFill && speedFill.style.clipPath !== fillClip) speedFill.style.clipPath = fillClip
    const speedPaw = document.getElementById('speed-paw-img')
    if (speedPaw) {
      const left = `${pawPctX.toFixed(2)}%`
      const top = `${pawPctY.toFixed(2)}%`
      if (speedPaw.style.left !== left) speedPaw.style.left = left
      if (speedPaw.style.top !== top) speedPaw.style.top = top
    }

    const boostReady = !boosting && k.driftTime > tuning.drift.chargeTime
    const barRatio = boosting ? k.boostTime / tuning.drift.maxBoostTime : Math.min(1, (k.driftTime * tuning.drift.boostPerSecond) / tuning.drift.maxBoostTime)
    const boostFill = document.getElementById('boost-fill-img')
    const boostClip = barRatio <= 0.005
      ? 'inset(0 100% 0 0)'
      : barRatio >= 0.99
        ? 'inset(0 0% 0 0)'
        : `inset(0 ${(100 - (11.3 + barRatio * 77.4)).toFixed(2)}% 0 0)`
    if (boostFill && boostFill.style.clipPath !== boostClip) boostFill.style.clipPath = boostClip
    const speedBox = el('speed')
    const boostState = boosting ? 'boost' : boostReady ? 'ready' : barRatio > 0.02 ? 'charging' : ''
    if (speedBox.dataset.boost !== boostState) speedBox.dataset.boost = boostState

    el('corner-hud').classList.toggle('racing', racing)
    show('laps', racing)
    const showPlace = racing && state.racers.length > 1
    show('place-badge', showPlace)
    if (showPlace && me.place !== this.lastPlaceRendered) {
      this.lastPlaceRendered = me.place
      el('place-badge').innerHTML = rankBadgeMarkup(me.place)
    }
    text('lap', `Lap ${Math.min(Math.max(me.lap, 1), this.track.laps)} / ${this.track.laps}`)
    text('time', clock(me.raceTime))
    text('best', online ? 'Online race' : `Best lap ${records.bestLap > 0 ? clock(records.bestLap) : '--'}`)
    text('last', me.lastLap > 0 ? `Last lap ${clock(me.lastLap)}` : '')
    show('keys', !touchActive && this.settings.hints && driveTime < 16)

    const { centre: [cx, cz], scalePerMetre } = this.track.map
    const dot = (d: HTMLElement, on: boolean, x = 0, z = 0, color = '', isMe = false) => {
      if (d.hidden === on) d.hidden = !on
      if (!on) return
      d.classList.toggle('me', isMe)
      const left = `${(50 + (x - cx) * scalePerMetre * 100).toFixed(1)}%`
      const top = `${(50 + (z - cz) * scalePerMetre * 100).toFixed(1)}%`
      if (d.style.left !== left) d.style.left = left
      if (d.style.top !== top) d.style.top = top
      if (color && d.style.background !== color) d.style.background = color
    }
    dot(this.dots[0], racing, ...this.track.gates[me.nextGate])
    for (let i = 0; i < this.dots.length - 1; i++) {
      const r = state.racers[i]
      dot(this.dots[i + 1], !!r, r?.x, r?.z, r ? this.lookById(r.cat).mapColor : '', i === state.meIndex)
    }
    const countEl = el('count')
    const startCount = racing && state.countdown > 0
    const activeRace = racing && state.countdown <= 0 && !me.finished
    const resetting = activeRace && me.autoReset > 0
    const resetSec = resetting ? Math.ceil(me.autoReset - 1e-9) : 0
    countEl.classList.toggle('reset', resetting)

    const showGoGraphic = !startCount && !resetting && note === 'Go!'
    const countKey = startCount
      ? `start:${Math.ceil(state.countdown - 1e-9)}`
      : showGoGraphic
        ? 'go'
        : resetting
          ? `reset:${resetSec}`
          : ''
    if (countKey !== this.lastCountRendered) {
      this.lastCountRendered = countKey
      if (startCount) {
        const n = Math.max(1, Math.min(3, Math.ceil(state.countdown - 1e-9)))
        countEl.innerHTML = countdownMarkup(String(n) as '1' | '2' | '3')
      } else if (showGoGraphic) {
        countEl.innerHTML = countdownMarkup('GO!')
      } else if (resetting) {
        countEl.textContent = String(resetSec)
      } else {
        countEl.textContent = ''
      }
    }

    const resetHint = touchActive ? 'Tap ↺ to reset' : 'Press R to reset'
    let alertNote = ''
    if (resetting) {
      alertNote = me.wrongWay
        ? `Wrong way! Resetting in ${resetSec}…`
        : me.missed
          ? `Missed a checkpoint! Resetting in ${resetSec}…`
          : `Off track! Resetting in ${resetSec}…`
    } else if (activeRace) {
      if (me.wrongWay) alertNote = `Wrong way! ${resetHint}`
      else if (me.missed) alertNote = `Missed a checkpoint! ${resetHint}`
      else if (me.offTrack) alertNote = `Off track! ${resetHint}`
    }
    text('note', alertNote || (showGoGraphic ? '' : note))
  }

  results(race: Race, me: Racer, records: Records, record: boolean) {
    const alone = race.racers.length === 1
    for (const e of document.querySelectorAll<HTMLElement>('.solo-only')) e.hidden = false
    show('again', true)
    show('results-lobby', true)
    text('results-menu', 'Main menu')
    text('results-title', alone ? 'Finished!' : me.place === 1 ? 'You won!' : `${PLACES[me.place]} place`)
    text('results-note', record ? 'New best race!' : 'Well driven')
    show('results-medal', !alone)
    if (!alone) el('results-medal').innerHTML = rankBadgeMarkup(me.place)
    text('your-time', clock(me.finishTime))
    text('fastest-lap', clock(me.bestLap))
    text('best-race', clock(records.bestRace))
    text('best-lap', clock(records.bestLap))
    this.standings(race, me)
  }

  /** Goes on changing after the player's finish, as the rivals come in. */
  standings(race: Race, me = race.racers[0]) {
    const list = el('standings')
    list.hidden = race.racers.length === 1
    while (list.children.length > race.racers.length) list.lastChild!.remove()
    race.racers.slice().sort((a, b) => a.place - b.place).forEach((r, i) => {
      const row = list.children[i] ?? list.appendChild(Object.assign(document.createElement('li'), { innerHTML: '<i></i><b></b><span></span>' }))
      const [dot, name, when] = row.children as unknown as HTMLElement[]
      dot.style.background = this.lookById(r.cat).mapColor
      name.textContent = this.lookById(r.cat).name + (r === me ? ' (you)' : '')
      when.textContent = r.finished ? clock(r.finishTime) : 'still racing'
    })
  }

  onlineResults(standings: Standing[], myIndex: number, isHost: boolean) {
    const mine = standings.find(s => s.racer === myIndex) ?? standings[0]
    for (const e of document.querySelectorAll<HTMLElement>('.solo-only')) e.hidden = true
    show('again', isHost)
    show('results-lobby', isHost)
    text('results-menu', isHost ? 'Close room' : 'Leave room')
    text('results-title', mine.place === 1 ? 'You won!' : `${PLACES[mine.place] ?? `${mine.place}th`} place`)
    text('results-note', isHost ? 'Start another race or head back to the room' : 'Waiting for host…')
    show('results-medal', standings.length > 1)
    if (standings.length > 1) el('results-medal').innerHTML = rankBadgeMarkup(mine.place)
    text('your-time', mine.finished ? clock(mine.finishTime) : 'DNF')
    text('fastest-lap', mine.bestLap > 0 ? clock(mine.bestLap) : '-')

    const list = el('standings')
    list.hidden = false
    while (list.children.length > standings.length) list.lastChild!.remove()
    standings.forEach((s, i) => {
      const row = list.children[i] ?? list.appendChild(Object.assign(document.createElement('li'), { innerHTML: '<i></i><b></b><span></span>' }))
      const [dot, name, when] = row.children as unknown as HTMLElement[]
      dot.style.background = this.lookById(s.cat).mapColor
      const suffix = s.racer === myIndex ? ' (you)' : !s.human ? ' (bot)' : ''
      name.textContent = `${s.name}${suffix}`
      when.textContent = s.finished ? clock(s.finishTime) : 'DNF'
    })
  }
}
