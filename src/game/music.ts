export interface MusicTrack {
  id: string
  title: string
  file: string
  duration: number
}

export interface MusicCatalog {
  menu: MusicTrack | null
  tracks: MusicTrack[]
}

export type MusicMode = 'menu' | 'track'

export interface MusicSnapshot {
  mode: MusicMode
  track: MusicTrack | null
  /** 1-based position in the racing playlist, or 0 while playing menu BGM. */
  index: number
  total: number
  /** True while music is actively audible (unlocked, unpaused, and volume above zero). */
  playing: boolean
  /** True when the player explicitly paused music playback. */
  paused: boolean
  /** True when global mute or a zero volume slider silences music. */
  muted: boolean
  /** True before the first user interaction allows the browser to play audio. */
  locked: boolean
  /** Increments on every song change so the UI can briefly highlight the new song name. */
  changeId: number
}

/** Fisher-Yates shuffle that avoids starting with `avoidId` when more than one song exists. */
function shuffleTracks(tracks: readonly MusicTrack[], rng: () => number, avoidId?: string): MusicTrack[] {
  const order = tracks.slice()
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  if (order.length > 1 && avoidId && order[0].id === avoidId) {
    const swap = 1 + Math.floor(rng() * (order.length - 1))
    ;[order[0], order[swap]] = [order[swap], order[0]]
  }
  return order
}

/**
 * Pure playlist controller for menu BGM vs racing track music.
 * Shuffles through every racing song without repeats before reshuffling, while keeping menu music dedicated to menus.
 */
export class MusicDeck {
  private readonly menu: MusicTrack | null
  private readonly tracks: readonly MusicTrack[]
  private readonly rng: () => number
  private queue: MusicTrack[] = []
  private cursor = -1
  private _mode: MusicMode = 'menu'
  private _changeId = 0

  constructor(catalog: MusicCatalog, rng: () => number = Math.random) {
    this.menu = catalog.menu
    this.tracks = catalog.tracks.slice()
    this.rng = rng
    if (this.tracks.length > 0) this.queue = shuffleTracks(this.tracks, this.rng)
  }

  get mode(): MusicMode { return this._mode }
  get changeId(): number { return this._changeId }
  get allTracks(): readonly MusicTrack[] { return this.tracks }

  get current(): MusicTrack | null {
    if (this._mode === 'menu') return this.menu ?? this.tracks[0] ?? null
    if (this.queue.length === 0) return this.menu
    if (this.cursor < 0) this.cursor = 0
    return this.queue[this.cursor] ?? null
  }

  /** 1-based position within the current track playlist (0 when on menu BGM). */
  get index(): number {
    if (this._mode !== 'track' || this.queue.length === 0) return 0
    return Math.max(0, this.cursor) + 1
  }

  get total(): number {
    return this._mode === 'track' ? this.queue.length : this.menu ? 1 : 0
  }

  /**
   * Switches between menu music and racing track music.
   * Returns true if the active song changed.
   */
  setMode(mode: MusicMode, { fresh = false } = {}): boolean {
    const before = this.current?.id ?? null
    const wasMode = this._mode
    this._mode = mode
    if (mode === 'track' && this.queue.length > 0) {
      if (this.cursor < 0) {
        this.cursor = 0
      } else if (fresh || wasMode !== 'track') {
        this.advance(1)
      }
    }
    const after = this.current?.id ?? null
    if (after !== before || (fresh && mode === 'track')) {
      this._changeId++
      return true
    }
    return false
  }

  /** Skips to the next racing song (reshuffling cleanly after the last one). */
  next(): boolean {
    if (this._mode !== 'track' || this.queue.length === 0) return false
    const before = this.current?.id ?? null
    this.advance(1)
    if (this.current?.id !== before || this.queue.length === 1) {
      this._changeId++
      return true
    }
    return false
  }

  /** Steps back to the previous song in the current track order. */
  prev(): boolean {
    if (this._mode !== 'track' || this.queue.length === 0) return false
    const before = this.current?.id ?? null
    this.advance(-1)
    if (this.current?.id !== before || this.queue.length === 1) {
      this._changeId++
      return true
    }
    return false
  }

  /** Jumps directly to a specific racing song by id. */
  selectTrack(id: string): boolean {
    const idx = this.queue.findIndex(t => t.id === id)
    if (idx < 0) return false
    const before = this.current?.id ?? null
    this._mode = 'track'
    this.cursor = idx
    if (this.current?.id !== before) {
      this._changeId++
      return true
    }
    return false
  }

  /** Called when the active song finishes playing; menu loops, track songs auto-advance. */
  onEnded(): boolean {
    if (this._mode !== 'track' || this.queue.length <= 1) return false
    return this.next()
  }

  private advance(step: 1 | -1) {
    if (this.queue.length === 0) return
    if (this.cursor < 0) {
      this.cursor = 0
      return
    }
    const nextIdx = this.cursor + step
    if (nextIdx >= this.queue.length) {
      const lastId = this.queue[this.cursor]?.id
      this.queue = shuffleTracks(this.tracks, this.rng, lastId)
      this.cursor = 0
    } else if (nextIdx < 0) {
      this.cursor = this.queue.length - 1
    } else {
      this.cursor = nextIdx
    }
  }
}
