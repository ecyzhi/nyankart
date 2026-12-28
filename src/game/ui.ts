import type { Race, Racer } from '../sim/race.ts'
import type { KartTuning, TrackPlan } from '../sim/types.ts'
import type { CatLook } from './kartView.ts'
import { DEFAULTS, type Records, type Settings } from './store.ts'
import { url } from './files.ts'

export type Screen = 'menu' | 'choose' | 'tracks' | 'drive' | 'pause' | 'results'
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

export interface Actions {
  race(): void; roam(): void; choose(): void; tracks(): void; pickTrack(id: string): void; resume(): void; restart(): void; menu(): void; back(): void
  pickCat(id: string): void; settings(s: Settings): void; sound(name: 'ui_move' | 'ui_click'): void
}

/** The menus and the race display. They only show things and pass clicks on; the rules live elsewhere. */
export class UI {
  screen: Screen = 'menu'
  settingsOpen = false
  private settings: Settings
  private readonly cats: CatLook[]
  private track: TrackPlan
  private readonly plate = document.createElement('canvas')
  private readonly dots: HTMLElement[]
  private lastFocus: HTMLElement | null = null
  private readonly act: Actions

  constructor(cats: CatLook[], tracks: TrackPlan[], track: TrackPlan, settings: Settings, act: Actions) {
    this.act = act
    this.cats = cats
    this.track = track
    this.settings = settings
    const on = (id: string, run: () => void) => el(id).addEventListener('click', run)
    on('race', act.race); on('roam', act.roam); on('cat', act.choose); on('track', act.tracks); on('track-chosen', act.back); on('again', act.race)
    on('resume', act.resume); on('restart', act.restart); on('to-menu', act.menu); on('results-menu', act.menu); on('chosen', act.back)
    for (const b of document.querySelectorAll('[data-open=settings]')) b.addEventListener('click', () => this.openSettings())
    on('settings-done', () => this.closeSettings())
    on('settings-reset', () => { this.settings = { ...DEFAULTS, cat: this.settings.cat, track: this.settings.track }; this.fillSettings(); act.settings(this.settings) })

    for (const c of cats) {
      const b = document.createElement('button'), face = new Image()
      b.type = 'button'
      b.className = 'card'
      b.dataset.cat = c.id
      face.src = url(c.portrait)
      face.alt = ''
      b.append(face, c.name)
      b.addEventListener('click', () => { act.pickCat(c.id); this.settings.cat = c.id; this.markCat() })
      el('cards').append(b)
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
    for (const input of document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('#settings [name]'))
      input.addEventListener('input', () => {
        const value = input instanceof HTMLSelectElement ? input.value : input.type === 'checkbox' ? input.checked : Number(input.value) / 100
        this.settings = { ...this.settings, [input.name]: value }
        this.fillSettings()
        act.settings(this.settings)
      })
    document.addEventListener('focusin', e => { if (e.target instanceof HTMLButtonElement && this.screen !== 'drive') act.sound('ui_move') })
    document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('button')) act.sound('ui_click') })
    document.addEventListener('keydown', e => {
      const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key], at = document.activeElement
      if (!step || !this.menuOpen) return
      if (at instanceof HTMLSelectElement || (at instanceof HTMLInputElement && at.type === 'range' && /Left|Right/.test(e.key))) return // these use the arrows themselves
      e.preventDefault()
      this.moveFocus(step)
    })

    const map = el('map')
    map.append(this.plate)
    this.dots = Array.from({ length: track.grid.slots.length + 1 }, (_, i) => {
      const d = document.createElement('i')
      d.className = i === 0 ? 'gate' : i === 1 ? 'me' : ''
      map.append(d)
      return d
    })
    this.fillSettings()
    this.markCat()
    this.useTrack(track)
  }

  useTrack(track: TrackPlan) {
    this.track = track
    this.settings.track = track.id
    drawMap(this.plate, track, 440)
    text('track-name', track.name)
    for (const b of document.querySelectorAll<HTMLElement>('.track')) b.setAttribute('aria-pressed', String(b.dataset.track === track.id))
  }

  get menuOpen() { return this.settingsOpen || this.screen !== 'drive' }

  /** Arrow keys and a gamepad step through whatever menu is open. */
  moveFocus(step: number) {
    const panel = this.settingsOpen ? el('settings') : el(this.screen)
    const all = [...panel.querySelectorAll<HTMLElement>('button, select, input')], at = all.indexOf(document.activeElement as HTMLElement)
    all[at < 0 ? 0 : (at + step + all.length) % all.length]?.focus()
  }
  press() { if (document.activeElement instanceof HTMLButtonElement || document.activeElement instanceof HTMLInputElement) document.activeElement.click() }

  go(screen: Screen) {
    this.screen = screen
    for (const s of ['menu', 'choose', 'tracks', 'pause', 'results']) show(s, s === screen)
    show('hud', screen === 'drive' || screen === 'pause')
    if (screen === 'drive') (document.activeElement as HTMLElement | null)?.blur()
    else el(screen).querySelector<HTMLElement>(screen === 'choose' || screen === 'tracks' ? '[aria-pressed=true]' : 'button')?.focus()
  }

  openSettings() {
    this.lastFocus = document.activeElement as HTMLElement
    this.settingsOpen = true
    show('settings', true)
    el('settings').querySelector<HTMLElement>('select')?.focus()
  }
  closeSettings() {
    this.settingsOpen = false
    show('settings', false)
    this.lastFocus?.focus()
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
  }
  private markCat() {
    for (const b of document.querySelectorAll<HTMLElement>('[data-cat]')) b.setAttribute('aria-pressed', String(b.dataset.cat === this.settings.cat))
  }

  showRecords(r: Records) {
    text('records', r.bestLap > 0 ? `Best lap ${clock(r.bestLap)}   Best race ${r.bestRace > 0 ? clock(r.bestRace) : '-'}` : 'No best lap yet')
  }

  private look(r: Racer) { return this.cats.find(c => c.id === r.cat)! }

  hud(race: Race, me: Racer, tuning: KartTuning, records: Records, note: string, driveTime: number) {
    const k = me.kart, racing = race.mode === 'race', boosting = k.boostTime > 0
    text('kmh', ((Math.abs(k.speed) * 3.6) / TOY).toFixed(1))
    el('boost-bar').style.transform = `scaleX(${boosting ? k.boostTime / tuning.drift.maxBoostTime : Math.min(1, (k.driftTime * tuning.drift.boostPerSecond) / tuning.drift.maxBoostTime)})`
    text('boost-text', boosting ? 'BOOST!' : k.driftTime > tuning.drift.chargeTime ? 'let go to boost' : 'drift to charge a boost')
    show('laps', racing)
    show('place', race.racers.length > 1)
    text('place', `${PLACES[me.place]} of ${race.racers.length}`)
    text('lap', `Lap ${Math.min(Math.max(me.lap, 1), this.track.laps)} / ${this.track.laps}`)
    text('time', clock(me.raceTime))
    text('best', `Best lap ${records.bestLap > 0 ? clock(records.bestLap) : '-'}`)
    text('last', me.lastLap > 0 ? `Last lap ${clock(me.lastLap)}` : '')
    show('keys', this.settings.hints && driveTime < 16)

    const { centre: [cx, cz], scalePerMetre } = this.track.map
    const dot = (d: HTMLElement, on: boolean, x = 0, z = 0, color = '') => {
      d.hidden = !on
      d.style.left = `${50 + (x - cx) * scalePerMetre * 100}%`
      d.style.top = `${50 + (z - cz) * scalePerMetre * 100}%`
      if (color) d.style.background = color
    }
    dot(this.dots[0], racing, ...this.track.gates[me.nextGate])
    for (let i = 0; i < this.dots.length - 1; i++) {
      const r = race.racers[i]
      dot(this.dots[i + 1], !!r, r?.kart.x, r?.kart.z, r ? this.look(r).mapColor : '')
    }
    text('count', racing && race.countdown > 0 ? String(Math.ceil(race.countdown - 1e-9)) : '')
    text('note', me.wrongWayTime > 0.8 && racing ? 'Wrong way!' : racing && race.countdown <= 0 && me.offTrack && !me.finished ? 'Follow the white dot on the map' : racing && me.missed ? 'You missed a checkpoint: press R' : note)
  }

  results(race: Race, me: Racer, records: Records, record: boolean) {
    const alone = race.racers.length === 1
    text('results-title', alone ? 'Finished!' : me.place === 1 ? 'You won!' : `${PLACES[me.place]} place`)
    text('results-note', record ? 'New best race!' : 'Well driven')
    text('your-time', clock(me.finishTime))
    text('fastest-lap', clock(me.bestLap))
    text('best-race', clock(records.bestRace))
    text('best-lap', clock(records.bestLap))
    this.standings(race)
  }
  /** Goes on changing after the player's finish, as the rivals come in. */
  standings(race: Race) {
    const list = el('standings')
    list.hidden = race.racers.length === 1
    while (list.children.length > race.racers.length) list.lastChild!.remove()
    race.racers.slice().sort((a, b) => a.place - b.place).forEach((r, i) => {
      const row = list.children[i] ?? list.appendChild(Object.assign(document.createElement('li'), { innerHTML: '<i></i><b></b><span></span>' }))
      const [dot, name, when] = row.children as unknown as HTMLElement[]
      dot.style.background = this.look(r).mapColor
      name.textContent = this.look(r).name + (r === race.racers[0] ? ' (you)' : '')
      when.textContent = r.finished ? clock(r.finishTime) : 'still racing'
    })
  }
}
