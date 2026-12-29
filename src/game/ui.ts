import type { LobbyState, Standing } from '../net/protocol.ts'
import type { Race, Racer } from '../sim/race.ts'
import type { KartState, KartTuning, RivalLevel, TrackPlan } from '../sim/types.ts'
import { url } from './files.ts'
import type { CatLook } from './kartView.ts'
import type { MusicSnapshot, MusicTrack } from './music.ts'
import { defaultSettings, isTouchDevice, type Records, type Settings } from './store.ts'
import type { TiltStatus } from './touch.ts'
import { CONTROL_SCHEMES, type ControlScheme, mirrorLayout } from './touchLayout.ts'

export type Screen = 'menu' | 'choose' | 'tracks' | 'multi-screen' | 'lobby' | 'drive' | 'pause' | 'results'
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

/** Draws a track from above: a light road with a dark edge, and the start line. */
export function drawMap(canvas: HTMLCanvasElement, track: TrackPlan, size: number) {
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!, { centre: [cx, cz], scalePerMetre: s } = track.map, at = ([x, z]: [number, number]) => [(0.5 + (x - cx) * s) * size, (0.5 + (z - cz) * s) * size] as const
  g.lineJoin = 'round'
  for (const [width, color] of [[0.062, 'rgb(43 22 14 / 0.92)'], [0.04, '#fff4e0']] as const) {
    g.beginPath()
    track.centre.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](...at(p)))
    g.closePath()
    g.lineWidth = width * size
    g.strokeStyle = color
    g.stroke()
  }
  const [a, b] = [at(track.centre[8]), at(track.centre[10])], [x, y] = at(track.centre[9]), l = Math.hypot(b[0] - a[0], b[1] - a[1]), w = 0.034 * size
  g.beginPath()
  g.moveTo(x - ((b[1] - a[1]) / l) * w, y + ((b[0] - a[0]) / l) * w)
  g.lineTo(x + ((b[1] - a[1]) / l) * w, y - ((b[0] - a[0]) / l) * w)
  g.lineWidth = 0.017 * size
  g.strokeStyle = '#d8352a'
  g.stroke()
}

/** Draws a dashed track ring with a question mark for the Random track card. */
function drawRandomMap(canvas: HTMLCanvasElement, size: number) {
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!, c = size / 2, r = size * 0.34
  g.lineCap = 'round'
  g.setLineDash([size * 0.11, size * 0.08])
  g.beginPath()
  g.arc(c, c, r, 0, Math.PI * 2)
  g.lineWidth = size * 0.062
  g.strokeStyle = 'rgb(43 22 14 / 0.92)'
  g.stroke()
  g.lineWidth = size * 0.04
  g.strokeStyle = '#fff4e0'
  g.stroke()
  g.setLineDash([])
  g.fillStyle = '#ffc61a'
  g.font = `800 ${Math.round(size * 0.44)}px Roboto, "Segoe UI", system-ui, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('?', c, c + size * 0.02)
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
  netLabel: string
}

export interface Actions {
  race(): void; roam(): void; multi(): void; choose(): void; tracks(): void; pickTrack(id: string): void; resume(): void; restart(): void; menu(): void; back(): void
  pickCat(id: string): void; settings(s: Settings): void; sound(name: 'ui_move' | 'ui_click'): void
  hostRoom(name: string): void; joinRoom(code: string, name: string): void
  lobbyName(name: string): void; lobbyPickCat(id: string): void; lobbyTrack(id: string): void; lobbyRivals(rivals: 'none' | RivalLevel, count: number): void
  lobbyAction(): void; lobbyKick(playerId: string): void; lobbyLeave(): void; backToLobby(): void; copyInvite(): void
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

/** The menus and the race display. They only show things and pass clicks on; the rules live elsewhere. */
export class UI {
  screen: Screen = 'menu'
  settingsOpen = false
  controlsOpen = false
  fsHelpOpen = false
  editingLayout = false
  private settings: Settings
  private readonly cats: CatLook[]
  private readonly tracks: TrackPlan[]
  private track: TrackPlan
  private readonly plate = document.createElement('canvas')
  private readonly dots: HTMLElement[]
  private lastFocus: HTMLElement | null = null
  private controlsReturnToSettings = false
  private lobbyMyName = ''
  private lobbyBrokerNote = ''
  private lastLobbySummary = ''
  private tiltStatus: TiltStatus = 'idle'
  private musicListOpen = false
  private hasMusic = false
  private lastMusicChange = -1
  private musicSnap: MusicSnapshot | null = null
  private musicFreshTimer: number | null = null
  private readonly act: Actions

  constructor(cats: CatLook[], tracks: TrackPlan[], track: TrackPlan, settings: Settings, act: Actions) {
    this.act = act
    this.cats = cats
    this.tracks = tracks
    this.track = track
    this.settings = settings
    const on = (id: string, run: () => void) => el(id).addEventListener('click', run)
    on('race', act.race); on('roam', act.roam); on('multi', act.multi); on('cat', act.choose); on('track', act.tracks); on('track-chosen', act.back); on('again', act.race)
    on('resume', act.resume); on('restart', act.restart); on('to-menu', act.menu); on('results-menu', act.menu); on('results-lobby', act.backToLobby); on('chosen', act.back)
    on('multi-back', act.back); on('copy-link', act.copyInvite); on('lobby-go', act.lobbyAction); on('lobby-leave', act.lobbyLeave)
    for (const b of document.querySelectorAll('[data-fullscreen]')) b.addEventListener('click', act.toggleFullscreen)
    on('fs-help-done', () => this.closeFsHelp())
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
    document.addEventListener('pointerdown', e => {
      if (!this.musicListOpen) return
      if (e.target instanceof Element && e.target.closest('#music-pill')) return
      this.setMusicListOpen(false)
    })

    const nameInput = el<HTMLInputElement>('player-name')
    const lobbyNameInput = el<HTMLInputElement>('lobby-name')
    const codeInput = el<HTMLInputElement>('join-code')
    nameInput.value = settings.playerName
    nameInput.addEventListener('input', () => {
      this.settings = { ...this.settings, playerName: nameInput.value.trim().slice(0, 16) }
      act.settings(this.settings)
    })
    lobbyNameInput.addEventListener('input', () => {
      const trimmed = lobbyNameInput.value.trim().slice(0, 16)
      nameInput.value = trimmed
      this.settings = { ...this.settings, playerName: trimmed }
      act.settings(this.settings)
      if (trimmed) act.lobbyName(trimmed)
    })
    lobbyNameInput.addEventListener('blur', () => {
      if (!lobbyNameInput.value.trim() && this.lobbyMyName) lobbyNameInput.value = this.lobbyMyName
    })
    lobbyNameInput.addEventListener('keydown', e => { if (e.key === 'Enter') lobbyNameInput.blur() })
    on('host-room', () => act.hostRoom(nameInput.value))
    on('join-room', () => act.joinRoom(codeInput.value, nameInput.value))
    codeInput.addEventListener('keydown', e => { if (e.key === 'Enter') act.joinRoom(codeInput.value, nameInput.value) })

    const lobbyTrack = el<HTMLSelectElement>('lobby-track')
    const lobbyRivals = el<HTMLSelectElement>('lobby-rivals')
    const lobbyCount = el<HTMLSelectElement>('lobby-rival-count')
    lobbyTrack.append(new Option('Random', 'random'))
    for (const t of tracks) lobbyTrack.append(new Option(t.name, t.id))
    lobbyTrack.addEventListener('change', () => act.lobbyTrack(lobbyTrack.value))
    const sendRivals = () => act.lobbyRivals(lobbyRivals.value as 'none' | RivalLevel, Number(lobbyCount.value))
    lobbyRivals.addEventListener('change', sendRivals)
    lobbyCount.addEventListener('change', sendRivals)

    for (const b of document.querySelectorAll('[data-open=settings]')) b.addEventListener('click', () => this.openSettings())
    for (const b of document.querySelectorAll('[data-open=controls]')) b.addEventListener('click', () => this.openControls(false))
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
      const makeCard = (click: () => void, attr: 'cat' | 'lobbyCat') => {
        const b = document.createElement('button'), face = new Image()
        b.type = 'button'
        b.className = 'card'
        b.dataset[attr] = c.id
        face.src = url(c.portrait)
        face.alt = ''
        b.append(face, c.name)
        b.addEventListener('click', click)
        return b
      }
      el('cards').append(makeCard(() => { act.pickCat(c.id); this.settings.cat = c.id; this.markCat() }, 'cat'))
      el('lobby-cats').append(makeCard(() => act.lobbyPickCat(c.id), 'lobbyCat'))
    }
    for (const t of tracks) {
      const b = document.createElement('button'), map = document.createElement('canvas'), words = document.createElement('span')
      b.type = 'button'
      b.className = 'card track'
      b.dataset.track = t.id
      drawMap(map, t, 220)
      words.append(t.name, Object.assign(document.createElement('small'), { textContent: `${t.place}, ${Math.round(t.length / TOY)} m` }))
      b.append(map, words)
      b.addEventListener('click', () => act.pickTrack(t.id))
      el('track-cards').append(b)
    }
    {
      const b = document.createElement('button'), map = document.createElement('canvas'), words = document.createElement('span')
      b.type = 'button'
      b.className = 'card track'
      b.dataset.track = 'random'
      drawRandomMap(map, 220)
      words.append('Random', Object.assign(document.createElement('small'), { textContent: 'New track every race' }))
      b.append(map, words)
      b.addEventListener('click', () => act.pickTrack('random'))
      el('track-cards').append(b)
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
    this.markCat()
    this.useTrack(track, settings.track === 'random' ? 'random' : track.id)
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
    text('track-name', selectedId === 'random' ? 'Random' : track.name)
    for (const b of document.querySelectorAll<HTMLElement>('.track')) b.setAttribute('aria-pressed', String(b.dataset.track === selectedId))
  }

  get menuOpen() { return this.settingsOpen || this.controlsOpen || this.fsHelpOpen || this.editingLayout || this.screen !== 'drive' }

  /** Arrow keys and a gamepad step through whatever menu is open. */
  moveFocus(step: number) {
    const panel = this.fsHelpOpen ? el('fs-help') : this.controlsOpen ? el('controls-modal') : this.settingsOpen ? el('settings') : el(this.screen)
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
    for (const s of ['menu', 'choose', 'tracks', 'multi-screen', 'lobby', 'pause', 'results'] as const) show(s, s === screen && !this.editingLayout)
    show('hud', (screen === 'drive' || screen === 'pause') && !this.editingLayout)
    this.syncMusicVisibility()
    if (screen === 'drive') (document.activeElement as HTMLElement | null)?.blur()
    else if (!this.editingLayout) {
      const panel = el(screen)
      const target = screen === 'choose' || screen === 'tracks'
        ? panel.querySelector<HTMLElement>('[aria-pressed=true]')
        : (panel.querySelector<HTMLElement>('button.main:not(:disabled)') ?? panel.querySelector<HTMLElement>('button:not(:disabled)'))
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
    show('controls-modal', !editing && this.controlsOpen)
    for (const s of ['menu', 'choose', 'tracks', 'multi-screen', 'lobby', 'pause', 'results'] as const) show(s, !editing && s === this.screen)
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

  private syncMusicVisibility() {
    const pill = el('music-pill')
    const inMenu = this.screen === 'menu' || this.screen === 'choose' || this.screen === 'tracks' || this.screen === 'multi-screen' || this.screen === 'lobby'
    const menuTop = this.screen === 'menu' || this.screen === 'choose' || this.screen === 'tracks'
    const visible = this.hasMusic && !this.editingLayout && (inMenu || this.screen === 'drive')
    pill.hidden = !visible
    pill.classList.toggle('in-menu', inMenu)
    pill.classList.toggle('in-menu-top', menuTop)
    pill.classList.toggle('in-lobby', this.screen === 'lobby')
    pill.classList.toggle('in-drive', !inMenu)
  }

  setMusicTracks(tracks: readonly MusicTrack[]) {
    const list = el('music-list')
    list.replaceChildren()
    tracks.forEach((t, i) => {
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
        this.setMusicListOpen(false)
        if (this.screen === 'drive') btn.blur()
      })
      list.append(btn)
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
            ? `Track ${snap.index} / ${snap.total}`
            : 'Menu BGM'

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
    const canPick = isTrack && snap.total > 1
    infoBtn.classList.toggle('can-pick', canPick)
    infoBtn.title = canPick ? `${snap.track.title} — click to pick song` : snap.track.title
    if (!canPick && this.musicListOpen) this.setMusicListOpen(false)

    for (const item of document.querySelectorAll<HTMLElement>('#music-list [data-song-id]')) {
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

  setRotateOverlay(visible: boolean, note: string, canLock: boolean) {
    show('rotate-overlay', visible)
    text('rotate-note', note)
    show('rotate-lock', canLock)
    text('rotate-menu', this.editingLayout ? 'Back to controls' : 'Back to menu')
  }

  setFullscreenButton(available: boolean, active: boolean) {
    const label = active ? 'Exit full screen' : 'Full screen'
    for (const b of document.querySelectorAll<HTMLElement>('[data-fullscreen]')) {
      b.hidden = !available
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
        input.nextElementSibling!.textContent = input.value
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
  private markCat() {
    for (const b of document.querySelectorAll<HTMLElement>('[data-cat]')) b.setAttribute('aria-pressed', String(b.dataset.cat === this.settings.cat))
  }

  showRecords(r: Records, randomTrack = false) {
    if (randomTrack) { text('records', 'Random track — best times saved per track'); return }
    text('records', r.bestLap > 0 ? `Best lap ${clock(r.bestLap)}   Best race ${r.bestRace > 0 ? clock(r.bestRace) : '-'}` : 'No best lap yet')
  }

  setMultiStatus(message: string, busy = false) {
    const box = el('multi-status')
    box.hidden = !message
    box.textContent = message
    el<HTMLButtonElement>('host-room').disabled = busy
    el<HTMLButtonElement>('join-room').disabled = busy
  }

  setJoinCode(code: string) { el<HTMLInputElement>('join-code').value = code }

  setLobbyCopyText(label: string) { text('copy-link', label) }

  setLobbyBrokerNote(note: string) {
    this.lobbyBrokerNote = note
    text('lobby-status', note || this.lastLobbySummary)
  }

  showLobby(lobby: LobbyState, myId: string, isHost: boolean) {
    text('lobby-code', lobby.roomCode)
    const readyCount = lobby.players.filter(p => p.ready).length
    this.lastLobbySummary = lobby.phase === 'loading' ? 'Loading track for everyone…' : `${lobby.players.length} / 6 cats · ${readyCount} ready`
    text('lobby-status', this.lobbyBrokerNote || this.lastLobbySummary)

    const list = el('lobby-players')
    list.replaceChildren()
    for (const p of lobby.players) {
      const look = this.cats.find(c => c.id === p.cat) ?? this.cats[0]
      const li = document.createElement('li')
      const dot = document.createElement('i')
      dot.style.background = look.mapColor
      const label = document.createElement('b')
      const tags = [p.host ? 'host' : '', p.id === myId ? 'you' : ''].filter(Boolean).join(', ')
      label.textContent = `${p.name} — ${look.name}${tags ? ` (${tags})` : ''}`
      const state = document.createElement('span')
      state.textContent = !p.connected ? 'reconnecting…' : p.host ? 'host' : p.ready ? 'ready' : 'waiting'
      if (p.ready && p.connected) state.className = 'ready'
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
      li.append(dot, label, right)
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
      el<HTMLSelectElement>('lobby-track').value = lobby.trackId
      el<HTMLSelectElement>('lobby-rivals').value = lobby.rivals
      el<HTMLSelectElement>('lobby-rival-count').value = String(lobby.rivalCount)
    } else {
      const tName = lobby.trackId === 'random' ? 'Random' : (this.tracks.find(t => t.id === lobby.trackId)?.name ?? lobby.trackId)
      const bots = lobby.rivals === 'none' || lobby.rivalCount === 0 ? 'no AI rivals' : `up to ${lobby.rivalCount} ${lobby.rivals} AI rivals`
      text('lobby-guest-opts', `Track: ${tName} · ${bots}`)
    }

    const goBtn = el<HTMLButtonElement>('lobby-go')
    if (isHost) {
      const waiting = lobby.players.filter(p => !p.host && p.connected && !p.ready).length
      goBtn.textContent = lobby.phase === 'loading' ? 'Starting…' : 'Start race'
      goBtn.disabled = lobby.phase !== 'lobby' || waiting > 0
      goBtn.title = waiting > 0 ? 'Waiting for all players to be ready' : ''
      text('lobby-leave', 'Close room')
    } else {
      goBtn.textContent = me?.ready ? 'Not ready' : 'Ready'
      goBtn.disabled = lobby.phase !== 'lobby'
      goBtn.title = ''
      text('lobby-leave', 'Leave room')
    }
  }

  setPauseOnline(online: boolean) {
    text('pause-title', online ? 'Online race' : 'Paused')
    show('pause-note', online)
    show('restart', !online)
    text('to-menu', online ? 'Leave room' : 'Main menu')
  }

  private lookById(catId: string) { return this.cats.find(c => c.id === catId) ?? this.cats[0] }

  hud(state: HudState, tuning: KartTuning, records: Records, note: string, driveTime: number, touchActive = false) {
    const me = state.racers[state.meIndex], k = state.kart, racing = state.mode === 'race', boosting = k.boostTime > 0
    const online = !!state.netLabel
    text('kmh', ((Math.abs(k.speed) * 3.6) / TOY).toFixed(1))
    const barScale = `scaleX(${(boosting ? k.boostTime / tuning.drift.maxBoostTime : Math.min(1, (k.driftTime * tuning.drift.boostPerSecond) / tuning.drift.maxBoostTime)).toFixed(3)})`
    const boostBar = el('boost-bar')
    if (boostBar.style.transform !== barScale) boostBar.style.transform = barScale
    text('boost-text', boosting ? 'BOOST!' : k.driftTime > tuning.drift.chargeTime ? 'let go to boost' : 'drift to charge a boost')
    el('corner-hud').classList.toggle('racing', racing)
    show('laps', racing)
    show('place', state.racers.length > 1)
    show('net-pill', online)
    if (online) text('net-pill', state.netLabel)
    text('place', `${PLACES[me.place] ?? `${me.place}th`} of ${state.racers.length}`)
    text('lap', `Lap ${Math.min(Math.max(me.lap, 1), this.track.laps)} / ${this.track.laps}`)
    text('time', clock(me.raceTime))
    text('best', online ? 'Online race' : `Best lap ${records.bestLap > 0 ? clock(records.bestLap) : '-'}`)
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
    const resetting = racing && state.countdown <= 0 && !me.finished && me.autoReset > 0
    const resetSec = resetting ? Math.ceil(me.autoReset - 1e-9) : 0
    countEl.classList.toggle('reset', resetting)
    text('count', startCount ? String(Math.ceil(state.countdown - 1e-9)) : resetting ? String(resetSec) : '')
    const resetNote = me.wrongWay
      ? `Wrong way! Resetting in ${resetSec}…`
      : me.missed
        ? `Missed a checkpoint! Resetting in ${resetSec}…`
        : `Off track! Resetting in ${resetSec}…`
    const missedText = touchActive ? 'You missed a checkpoint: tap ↺' : 'You missed a checkpoint: press R'
    text('note', resetting ? resetNote : me.wrongWay && racing ? 'Wrong way!' : racing && state.countdown <= 0 && me.offTrack && !me.finished ? 'Follow the white dot on the map' : racing && me.missed ? missedText : note)
  }

  results(race: Race, me: Racer, records: Records, record: boolean) {
    const alone = race.racers.length === 1
    for (const e of document.querySelectorAll<HTMLElement>('.solo-only')) e.hidden = false
    show('again', true)
    show('results-lobby', false)
    text('results-menu', 'Main menu')
    text('results-title', alone ? 'Finished!' : me.place === 1 ? 'You won!' : `${PLACES[me.place]} place`)
    text('results-note', record ? 'New best race!' : 'Well driven')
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
    text('results-note', isHost ? 'Start another race or head back to the lobby' : 'Waiting for host…')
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
