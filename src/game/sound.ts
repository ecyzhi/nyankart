import type * as THREE from 'three'
import { clamp } from '../sim/math.ts'
import type { KartState } from '../sim/types.ts'
import { bytes, url } from './files.ts'
import { type MusicCatalog, MusicDeck, type MusicMode, type MusicSnapshot, type MusicTrack } from './music.ts'

const EFFECTS = ['race_beep', 'race_go', 'race_gate', 'race_lap', 'race_bump', 'race_boost', 'race_win', 'ui_move', 'ui_click'] as const
export type Effect = (typeof EFFECTS)[number]

interface Voice { engine: AudioBufferSourceNode; engineGain: GainNode; skidGain: GainNode; pan: StereoPannerNode }

// Calibrated against the mastered RMS of raw/music (-15.4 dB) vs engine/SFX (~-19 dB) so BGM sits cleanly under gameplay.
const MUSIC_GAIN_MENU = 0.58
const MUSIC_GAIN_TRACK = 0.48
const MUSIC_GAIN_DUCK = 0.24

/** Engines, tyres, race/menu effects and streaming background music. Starts after the browser's first gesture. */
export class Sound {
  private _volumes = { master: 1, music: 0.75, engine: 1, effects: 1 }
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private musicGain: GainNode | null = null
  private bgm: HTMLAudioElement | null = null
  private bgmConnected = false
  private readonly effects = new Map<Effect, AudioBuffer>()
  private loops: { engine: AudioBuffer; skid: AudioBuffer } | null = null
  private voices: Voice[] = []
  private muted = false
  private started = false
  private unlockedByMusicToggle = false
  private musicPaused = false
  private musicDucked = false
  private deck: MusicDeck | null = null
  private activeFile: string | null = null
  private switchToken = 0
  private readonly musicListeners = new Set<(snap: MusicSnapshot) => void>()

  constructor() {
    const start = (e: Event) => {
      removeEventListener('keydown', start)
      removeEventListener('pointerdown', start)
      removeEventListener('touchend', start)
      // Clicking the music play/pause button as the very first gesture should start music, not immediately pause it.
      this.unlockedByMusicToggle = e.target instanceof Element && Boolean(e.target.closest('[data-music-toggle]'))
      this.ensureStarted()
    }
    const wake = () => {
      if (this.context?.state === 'suspended') void this.context.resume()
      if (this.started && !this.musicPaused && !document.hidden && this.bgm?.paused && this.activeFile) {
        void this.bgm.play().then(() => this.emitMusic()).catch(() => {})
      }
    }
    addEventListener('keydown', start)
    addEventListener('pointerdown', start)
    addEventListener('touchend', start)
    addEventListener('pointerdown', wake)
    addEventListener('keydown', wake)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        void this.context?.suspend()
        this.bgm?.pause()
      } else {
        void this.context?.resume()
        if (this.started && !this.musicPaused && this.bgm && this.activeFile) {
          void this.bgm.play().then(() => this.emitMusic()).catch(() => {})
        }
      }
      this.emitMusic()
    })
  }

  get volumes() { return this._volumes }
  set volumes(v: { master: number; music: number; engine: number; effects: number }) {
    this._volumes = { ...v }
    this.applyGains()
    this.emitMusic()
  }

  private ensureStarted() {
    if (this.started) return
    this.started = true
    this.start().catch(e => console.warn('No sound:', e))
  }

  private ensureAudioElement(): HTMLAudioElement {
    if (this.bgm) return this.bgm
    const a = new Audio()
    a.preload = 'auto'
    a.crossOrigin = 'anonymous'
    a.addEventListener('ended', () => {
      if (this.deck?.onEnded()) this.syncMusic(false)
    })
    a.addEventListener('play', () => this.emitMusic())
    a.addEventListener('playing', () => this.emitMusic())
    a.addEventListener('pause', () => this.emitMusic())
    this.bgm = a
    return a
  }

  private async start() {
    const c = (this.context = new AudioContext())
    void c.resume()
    this.master = new GainNode(c, { gain: this.muted ? 0 : this._volumes.master })
    this.master.connect(c.destination)
    this.musicGain = new GainNode(c, { gain: 0 })
    this.musicGain.connect(this.master)

    const a = this.ensureAudioElement()
    if (!this.bgmConnected) {
      c.createMediaElementSource(a).connect(this.musicGain)
      this.bgmConnected = true
    }
    this.syncMusic(false)
    this.emitMusic()

    const load = async (name: string) => c.decodeAudioData(await bytes(`sounds/${name}.wav`))
    await Promise.all([
      ...EFFECTS.map(async n => void this.effects.set(n, await load(n))),
      Promise.all([load('engine'), load('skid')]).then(([engine, skid]) => (this.loops = { engine, skid })),
    ])
  }

  /** Supplies the catalog loaded from assets/data/music.json. */
  setMusicCatalog(catalog: MusicCatalog) {
    this.deck = new MusicDeck(catalog)
    this.syncMusic(false)
    this.emitMusic()
  }

  get trackList(): readonly MusicTrack[] { return this.deck?.allTracks ?? [] }

  onMusicChange(listener: (snap: MusicSnapshot) => void): () => void {
    this.musicListeners.add(listener)
    listener(this.musicSnapshot())
    return () => this.musicListeners.delete(listener)
  }

  musicSnapshot(): MusicSnapshot {
    const mode = this.deck?.mode ?? 'menu'
    const track = this.deck?.current ?? null
    const silenced = this.muted || this._volumes.master <= 0.001 || this._volumes.music <= 0.001
    const locked = !this.started
    const playing = Boolean(track && this.started && !this.musicPaused && !silenced && !document.hidden && this.bgm && !this.bgm.paused)
    return {
      mode,
      track,
      index: this.deck?.index ?? 0,
      total: this.deck?.total ?? 0,
      playing,
      paused: this.musicPaused,
      muted: silenced,
      locked,
      changeId: this.deck?.changeId ?? 0,
    }
  }

  /** Switches between menu BGM and racing track music, optionally ducking while paused. */
  setMusicMode(mode: MusicMode, opts: { fresh?: boolean; duck?: boolean } = {}) {
    this.musicDucked = Boolean(opts.duck)
    const changed = this.deck?.setMode(mode, { fresh: opts.fresh }) ?? false
    if (changed) this.syncMusic(true)
    else this.applyGains()
    this.emitMusic()
  }

  setMusicDuck(duck: boolean) {
    if (this.musicDucked === duck) return
    this.musicDucked = duck
    this.applyGains()
  }

  nextTrack() {
    this.ensureStarted()
    if (!this.deck?.next()) return
    this.musicPaused = false
    this.syncMusic(false)
    this.emitMusic()
  }

  prevTrack() {
    this.ensureStarted()
    if (!this.deck?.prev()) return
    this.musicPaused = false
    this.syncMusic(false)
    this.emitMusic()
  }

  selectTrack(id: string) {
    this.ensureStarted()
    if (!this.deck?.selectTrack(id)) return
    this.musicPaused = false
    this.syncMusic(false)
    this.emitMusic()
  }

  toggleMusicPause() {
    const wasStarted = this.started
    this.ensureStarted()
    if (!wasStarted || this.unlockedByMusicToggle) {
      this.unlockedByMusicToggle = false
      this.musicPaused = false
      if (this.muted) { this.muted = false; this.applyGains() }
      this.emitMusic()
      return
    }
    if (this.muted && !this.musicPaused) {
      this.muted = false
      this.applyGains()
      this.emitMusic()
      return
    }
    this.musicPaused = !this.musicPaused
    if (this.musicPaused) {
      this.bgm?.pause()
    } else if (this.bgm) {
      if (!this.activeFile) this.syncMusic(false)
      else {
        void this.context?.resume()
        this.applyGains()
        void this.bgm.play().then(() => this.emitMusic()).catch(() => this.emitMusic())
      }
    }
    this.emitMusic()
  }

  private targetMusicGain(): number {
    if (this.musicPaused) return 0
    const mode = this.deck?.mode ?? 'menu'
    const base = this.musicDucked ? MUSIC_GAIN_DUCK : mode === 'menu' ? MUSIC_GAIN_MENU : MUSIC_GAIN_TRACK
    return base * this._volumes.music
  }

  private applyGains() {
    if (!this.context || !this.master) return
    const now = this.context.currentTime
    this.master.gain.setTargetAtTime(this.muted ? 0 : this._volumes.master, now, 0.025)
    if (this.musicGain) this.musicGain.gain.setTargetAtTime(this.targetMusicGain(), now, 0.09)
  }

  private syncMusic(softFade: boolean) {
    const track = this.deck?.current ?? null
    if (!track || !this.started) return
    const a = this.ensureAudioElement()
    const token = ++this.switchToken
    const sameFile = this.activeFile === track.file
    a.loop = this.deck?.mode === 'menu'

    const startTrack = () => {
      if (token !== this.switchToken) return
      if (!sameFile) {
        this.activeFile = track.file
        a.src = url(track.file)
        a.currentTime = 0
      }
      if (this.musicPaused || document.hidden) {
        a.pause()
        this.emitMusic()
        return
      }
      if (this.context && this.musicGain) {
        const now = this.context.currentTime
        if (!sameFile) {
          this.musicGain.gain.cancelScheduledValues(now)
          this.musicGain.gain.setValueAtTime(0.0001, now)
        }
        this.musicGain.gain.setTargetAtTime(this.targetMusicGain(), now, 0.14)
      }
      void this.context?.resume()
      void a.play().then(() => this.emitMusic()).catch(() => this.emitMusic())
    }

    if (softFade && !sameFile && this.activeFile && this.context && this.musicGain && !a.paused) {
      const now = this.context.currentTime
      this.musicGain.gain.setTargetAtTime(0, now, 0.045)
      setTimeout(startTrack, 130)
    } else {
      startTrack()
    }
  }

  private emitMusic() {
    const snap = this.musicSnapshot()
    for (const listener of this.musicListeners) listener(snap)
  }

  toggle() {
    this.muted = !this.muted
    this.applyGains()
    this.emitMusic()
    return this.muted
  }

  play(name: Effect, volume = 1) {
    const buffer = this.effects.get(name)
    if (!this.context || !this.master || !buffer) return
    const source = new AudioBufferSourceNode(this.context, { buffer }), gain = new GainNode(this.context, { gain: volume * this._volumes.effects })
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
    this.master.gain.setTargetAtTime(this.muted ? 0 : this._volumes.master, now, 0.02)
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
      v.engineGain.gain.setTargetAtTime((0.34 + gas * 0.14) * near * this._volumes.engine, now, 0.05)
      v.skidGain.gain.setTargetAtTime(k.grounded ? 0.5 * clamp((Math.abs(k.slide) - 2.6) / 7, 0, 1) * near * this._volumes.effects : 0, now, 0.04)
    }
  }
}
