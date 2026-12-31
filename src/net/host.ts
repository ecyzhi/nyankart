import { STEP } from '../sim/kart.ts'
import { createRace, type Course, type Entry, type Race, type RaceEvent, stepRace } from '../sim/race.ts'
import type { KartInput, RivalLevel } from '../sim/types.ts'
import {
  type CtrlMsg, decodeCtrl, decodeInputs, encodeCtrl, encodeSnapshot,
  type LobbyPlayer, type LobbyState, type RacerSnap, type RaceSlotInfo,
  sanitizeInput, SNAPSHOT_EVERY, type Standing,
} from './protocol.ts'
import type { Channel, HostTransport, PeerLink } from './transport.ts'

export interface CatEntry { id: string; name: string; skill: number; lane: number }

export interface HostRoomOptions {
  trackId: string
  /** Max player slots (1..6). Defaults to 6. */
  maxPlayers?: number
  /** Bot difficulty that fills empty slots on race start, or 'none' (default). */
  bots?: 'none' | RivalLevel
  /** Whether off-track / wrong-way / missed-checkpoint drivers auto-reset after 3 s. Defaults to true. */
  autoReset?: boolean
  /** For ?auto dev testing: let the solo host's cat drive itself. */
  autoHost?: boolean
}

export interface HostCallbacks {
  /** Concrete track IDs eligible when the lobby track is set to 'random'. */
  trackIds?: string[]
  onLobby?: (lobby: LobbyState) => void
  onLoad?: (trackId: string, level: RivalLevel, entries: RaceSlotInfo[], seed: number, hostIndex: number) => void
  onStart?: (race: Race, hostIndex: number) => void
  onEvents?: (events: RaceEvent[]) => void
  onDnf?: (secondsLeft: number) => void
  onResults?: (standings: Standing[]) => void
}

interface GuestSeat {
  peer: PeerLink | null
  id: string
  token: string
  racerIndex: number
  buffer: Map<number, KartInput>
  lastAckTick: number
  lastInput: KartInput
  starvedTicks: number
  loadedRaceId: number
}

const IDLE: KartInput = { gas: 0, steer: 0, drift: false }
const MAX_PLAYERS = 6
/** Hold the previous input for up to 200 ms on packet starvation before coasting to idle. */
const MAX_STARVE_TICKS = 12
/** Seconds remaining for unfinished drivers after the first human crosses the finish line. */
const DNF_SECONDS = 25

/**
 * Authoritative P2P listen-server room: owns the lobby, unique cat picks, asset-load ready barrier,
 * 60 Hz race simulation, per-guest input jitter buffers, 30 Hz snapshots, and bot takeover on disconnect.
 */
export class RaceHost {
  readonly transport: HostTransport
  readonly lobby: LobbyState
  private readonly cats: CatEntry[]
  private readonly trackIds: string[]
  private readonly autoHost: boolean
  private readonly cb: HostCallbacks
  private readonly guests = new Map<string, GuestSeat>()
  private readonly peerToGuest = new Map<string, GuestSeat>()
  private readonly hostId = 'host'
  private raceId = 0
  private activeTrackId: string
  private lastResolvedTrack = ''
  private entries: RaceSlotInfo[] = []
  private course: Course | null = null
  private hostLoadedRaceId = 0
  private hostRacerIndex = 0
  private seed = 1
  private race: Race | null = null
  private tick = 0
  private dnfTicks = 0
  private lastDnfSecond = -1
  private closed = false

  constructor(
    transport: HostTransport,
    cats: CatEntry[],
    hostName: string,
    hostCat: string,
    options: HostRoomOptions,
    cb: HostCallbacks = {},
  ) {
    this.transport = transport
    this.cats = cats
    this.autoHost = !!options.autoHost
    this.cb = cb
    const trackId = options.trackId
    this.trackIds = cb.trackIds?.length ? cb.trackIds.slice() : [trackId === 'random' ? 'living' : trackId]
    this.activeTrackId = trackId === 'random' ? this.trackIds[0] : trackId
    const chosenCat = cats.some(c => c.id === hostCat) ? hostCat : cats[0].id
    const maxPlayers = Math.max(1, Math.min(MAX_PLAYERS, Math.trunc(options.maxPlayers ?? MAX_PLAYERS)))
    this.lobby = {
      roomCode: transport.roomCode,
      phase: 'lobby',
      trackId,
      maxPlayers,
      bots: options.bots ?? 'none',
      autoReset: options.autoReset ?? true,
      players: [{ id: this.hostId, name: hostName || 'Host', cat: chosenCat, host: true, ready: true, connected: true }],
    }

    transport.onJoin(peer => this.handleJoin(peer))
    transport.onMessage((peerId, channel, data) => this.handleMessage(peerId, channel, data))
    transport.onDrop(peerId => this.handleDrop(peerId))
    transport.onCodeChange?.(code => this.setRoomCode(code))
  }

  get currentRace() { return this.race }
  get currentTick() { return this.tick }
  get myIndex() { return this.hostRacerIndex }
  get raceEntries() { return this.entries }
  get dnfSecondsLeft() { return this.dnfTicks > 0 ? Math.ceil(this.dnfTicks * STEP) : 0 }
  /** True when every connected non-host player in the lobby has pressed Ready. */
  get allReady() { return this.lobby.players.every(p => p.host || !p.connected || p.ready) }

  private freeCat(preferred?: string): string {
    const taken = new Set(this.lobby.players.map(p => p.cat))
    if (preferred && this.cats.some(c => c.id === preferred) && !taken.has(preferred)) return preferred
    return this.cats.find(c => !taken.has(c.id))?.id ?? this.cats[0].id
  }

  private sendCtrl(peer: PeerLink | null, msg: CtrlMsg) {
    if (!peer) return
    peer.send('ctrl', encodeCtrl(msg))
  }

  private broadcastCtrl(msg: CtrlMsg) {
    const bytes = encodeCtrl(msg)
    for (const g of this.guests.values()) g.peer?.send('ctrl', bytes)
  }

  private notifyLobby() {
    this.broadcastCtrl({ type: 'lobby', lobby: this.lobby })
    this.cb.onLobby?.(this.lobby)
  }

  private handleJoin(peer: PeerLink) {
    if (this.closed) { peer.close(); return }
    // Seat assignment happens once the guest introduces itself with hello (cat preference + reconnect token).
    const seat: GuestSeat = {
      peer, id: peer.id, token: '', racerIndex: -1, buffer: new Map(),
      lastAckTick: 0, lastInput: IDLE, starvedTicks: 0, loadedRaceId: 0,
    }
    this.peerToGuest.set(peer.id, seat)
  }

  private handleMessage(peerId: string, channel: Channel, data: Uint8Array) {
    if (this.closed) return
    const seat = this.peerToGuest.get(peerId)
    if (!seat) return

    if (channel === 'sim') {
      if (this.lobby.phase !== 'racing' || seat.racerIndex < 0) return
      const pkt = decodeInputs(data)
      if (!pkt) return
      const startTick = pkt.latestTick - pkt.inputs.length + 1
      for (let i = 0; i < pkt.inputs.length; i++) {
        const t = startTick + i
        // Ignore inputs already simulated or unreasonably far in the future.
        if (t < this.tick || t > this.tick + 45) continue
        seat.buffer.set(t, sanitizeInput(pkt.inputs[i]))
      }
      return
    }

    const msg = decodeCtrl(data)
    if (!msg) return

    if (msg.type === 'ping') {
      this.sendCtrl(seat.peer, { type: 'pong', sentAt: msg.sentAt, serverTick: this.tick, serverNow: Date.now() })
      return
    }

    if (msg.type === 'hello') {
      this.handleHello(seat, msg.name, msg.cat, msg.token)
      return
    }

    if (msg.type === 'rename' && this.lobby.phase === 'lobby') {
      const player = this.lobby.players.find(p => p.id === seat.id)
      if (!player || player.ready) return
      const clean = msg.name.trim().slice(0, 30)
      if (!clean || clean === player.name) return
      player.name = clean
      this.notifyLobby()
      return
    }

    if (msg.type === 'pick' && this.lobby.phase === 'lobby') {
      const player = this.lobby.players.find(p => p.id === seat.id)
      if (!player) return
      if (!this.cats.some(c => c.id === msg.cat)) return
      if (this.lobby.players.some(p => p.id !== player.id && p.cat === msg.cat)) return
      player.cat = msg.cat
      this.notifyLobby()
      return
    }

    if (msg.type === 'ready' && this.lobby.phase === 'lobby') {
      const player = this.lobby.players.find(p => p.id === seat.id)
      if (!player) return
      player.ready = !!msg.ready
      this.notifyLobby()
      return
    }

    if (msg.type === 'loaded' && msg.raceId === this.raceId) {
      seat.loadedRaceId = msg.raceId
      if (this.lobby.phase === 'loading') this.tryLaunch()
      else if (this.lobby.phase === 'racing') {
        // Reconnected mid-race: let them jump straight into the live race.
        this.sendCtrl(seat.peer, { type: 'start', raceId: this.raceId, serverTick: this.tick })
      }
    }
  }

  private handleHello(seat: GuestSeat, rawName: string, preferredCat: string, token: string) {
    const cleanName = rawName.trim().slice(0, 30) || `Cat ${this.lobby.players.length + 1}`

    // Reclaim an existing disconnected seat if the token matches.
    if (token) {
      const existing = [...this.guests.values()].find(g => g.token === token && g.peer === null)
      if (existing) {
        this.peerToGuest.delete(seat.id)
        existing.peer = seat.peer
        existing.buffer.clear()
        existing.lastAckTick = this.tick
        existing.starvedTicks = 0
        this.peerToGuest.set(seat.peer!.id, existing)
        const player = this.lobby.players.find(p => p.id === existing.id)
        if (player) player.connected = true
        if (this.race && existing.racerIndex >= 0) {
          const racer = this.race.racers[existing.racerIndex]
          if (racer && !racer.finished) racer.bot = false
        }
        this.sendCtrl(existing.peer, { type: 'welcome', peerId: existing.id, roomCode: this.lobby.roomCode, lobby: this.lobby })
        this.notifyLobby()
        if ((this.lobby.phase === 'loading' || this.lobby.phase === 'racing') && existing.racerIndex >= 0) {
          const level = this.lobby.bots === 'none' ? 'normal' : this.lobby.bots
          this.sendCtrl(existing.peer, {
            type: 'load', raceId: this.raceId, trackId: this.activeTrackId, level, autoReset: this.lobby.autoReset, seed: this.seed,
            myIndex: existing.racerIndex, entries: this.entries,
          })
        }
        return
      }
    }

    if (this.lobby.phase !== 'lobby') {
      this.sendCtrl(seat.peer, { type: 'error', message: 'A race is already underway in this room.' })
      seat.peer?.close()
      this.peerToGuest.delete(seat.id)
      return
    }

    if (this.lobby.players.length >= this.lobby.maxPlayers) {
      this.sendCtrl(seat.peer, { type: 'error', message: `This room is full (${this.lobby.maxPlayers} / ${this.lobby.maxPlayers} players).` })
      seat.peer?.close()
      this.peerToGuest.delete(seat.id)
      return
    }

    seat.token = token || seat.id
    this.guests.set(seat.id, seat)
    const cat = this.freeCat(preferredCat)
    const player: LobbyPlayer = { id: seat.id, name: cleanName, cat, host: false, ready: false, connected: true }
    this.lobby.players.push(player)
    this.sendCtrl(seat.peer, { type: 'welcome', peerId: seat.id, roomCode: this.lobby.roomCode, lobby: this.lobby })
    this.notifyLobby()
  }

  private handleDrop(peerId: string) {
    const seat = this.peerToGuest.get(peerId)
    if (!seat) return
    this.peerToGuest.delete(peerId)
    seat.peer = null
    seat.buffer.clear()

    if (this.lobby.phase === 'lobby') {
      this.guests.delete(seat.id)
      const idx = this.lobby.players.findIndex(p => p.id === seat.id)
      if (idx >= 0) this.lobby.players.splice(idx, 1)
      this.notifyLobby()
      return
    }

    // Mid-race disconnect: hold the seat for reconnection and hand the kart to a bot so the race never stalls.
    const player = this.lobby.players.find(p => p.id === seat.id)
    if (player) player.connected = false
    if (this.race && seat.racerIndex >= 0) this.race.racers[seat.racerIndex].bot = true
    this.notifyLobby()
    if (this.lobby.phase === 'loading') this.tryLaunch()
  }

  // --- Host lobby controls -------------------------------------------------------------------------------
  setRoomCode(code: string) {
    if (!code || code === this.lobby.roomCode) return
    this.lobby.roomCode = code
    this.notifyLobby()
  }

  setTrack(trackId: string) {
    if (this.lobby.phase !== 'lobby') return
    this.lobby.trackId = trackId
    this.notifyLobby()
  }

  /** Sets max player slots (1..6), never below the number of players currently in the room. */
  setMaxPlayers(count: number): boolean {
    if (this.lobby.phase !== 'lobby') return false
    const target = Math.trunc(count)
    if (!Number.isFinite(target)) return false
    const minAllowed = Math.max(1, this.lobby.players.length)
    const clamped = Math.max(minAllowed, Math.min(MAX_PLAYERS, target))
    if (clamped !== this.lobby.maxPlayers) {
      this.lobby.maxPlayers = clamped
      this.notifyLobby()
    }
    return clamped === target
  }

  setBots(bots: 'none' | RivalLevel) {
    if (this.lobby.phase !== 'lobby') return
    this.lobby.bots = bots
    this.notifyLobby()
  }

  setAutoReset(autoReset: boolean) {
    if (this.lobby.phase !== 'lobby') return
    this.lobby.autoReset = !!autoReset
    this.notifyLobby()
  }

  pickHostCat(catId: string): boolean {
    if (this.lobby.phase !== 'lobby') return false
    if (!this.cats.some(c => c.id === catId)) return false
    if (this.lobby.players.some(p => !p.host && p.cat === catId)) return false
    this.lobby.players[0].cat = catId
    this.notifyLobby()
    return true
  }

  renameHost(rawName: string) {
    if (this.lobby.phase !== 'lobby') return
    const clean = rawName.trim().slice(0, 30)
    if (!clean || clean === this.lobby.players[0].name) return
    this.lobby.players[0].name = clean
    this.notifyLobby()
  }

  /** Kicks an unready guest from the lobby, freeing their cat and unblocking Start race. */
  kickPlayer(playerId: string): boolean {
    if (this.lobby.phase !== 'lobby') return false
    const idx = this.lobby.players.findIndex(p => p.id === playerId)
    if (idx < 0) return false
    const player = this.lobby.players[idx]
    if (player.host || player.ready) return false

    const seat = this.guests.get(playerId)
    const peer = seat?.peer ?? null
    this.guests.delete(playerId)
    if (seat) {
      seat.peer = null
      seat.buffer.clear()
      for (const [peerId, s] of this.peerToGuest) {
        if (s === seat) this.peerToGuest.delete(peerId)
      }
    }
    this.lobby.players.splice(idx, 1)
    if (peer) {
      this.sendCtrl(peer, { type: 'error', message: 'You were kicked from the room by the host.' })
      peer.close()
    }
    this.notifyLobby()
    return true
  }

  /**
   * Moves the room into the asset-load barrier: computes fair seeded grid slots, tells every browser
   * to load the track, and waits for all connected browsers before starting the 3-2-1 countdown.
   */
  beginLoad(seed = Date.now()) {
    if (this.lobby.phase !== 'lobby' && this.lobby.phase !== 'results') return
    if (this.lobby.phase === 'lobby' && !this.allReady) return
    // Prune guests that dropped in a previous race and never came back.
    for (const [id, g] of this.guests) {
      if (g.peer) continue
      this.guests.delete(id)
      const idx = this.lobby.players.findIndex(p => p.id === id)
      if (idx >= 0) this.lobby.players.splice(idx, 1)
    }

    this.raceId++
    this.seed = (Math.abs(Math.trunc(seed)) % 2147483646) + 1
    this.lobby.phase = 'loading'
    this.race = null
    this.course = null
    this.hostLoadedRaceId = 0
    this.tick = 0
    this.dnfTicks = 0
    this.lastDnfSecond = -1

    const humans = this.lobby.players.slice()
    const takenCats = new Set(humans.map(p => p.cat))
    const emptySlots = Math.max(0, this.lobby.maxPlayers - humans.length)
    const botBudget = this.lobby.bots === 'none' ? 0 : emptySlots
    const botCats = this.cats.filter(c => !takenCats.has(c.id))
    // Seeded deterministic shuffle for bots and human grid slots so no player gets permanent pole position.
    let s = this.seed
    const rand = () => { s = (s * 48271) % 2147483647; return s / 2147483647 }
    const shuffle = <T>(arr: T[]) => {
      const a = arr.slice()
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
      }
      return a
    }
    const chosenBots = shuffle(botCats).slice(0, botBudget)
    const botSlots = chosenBots.map((_, i) => i)
    const humanSlots = shuffle(humans.map((_, i) => chosenBots.length + i))

    const entries: RaceSlotInfo[] = []
    humans.forEach((p, idx) => {
      const look = this.cats.find(c => c.id === p.cat)!
      const autoDrive = this.autoHost && humans.length === 1 && p.host
      entries.push({
        cat: look.id, name: p.name, skill: look.skill, lane: look.lane,
        bot: autoDrive, human: true, slot: humanSlots[idx], peerId: p.id,
      })
    })
    chosenBots.forEach((c, idx) => {
      entries.push({
        cat: c.id, name: c.name, skill: c.skill, lane: c.lane,
        bot: true, human: false, slot: botSlots[idx], peerId: null,
      })
    })
    this.entries = entries
    this.hostRacerIndex = 0
    for (const g of this.guests.values()) {
      g.racerIndex = entries.findIndex(e => e.peerId === g.id)
      g.buffer.clear()
      g.lastAckTick = 0
      g.lastInput = IDLE
      g.starvedTicks = 0
      g.loadedRaceId = 0
    }

    const level = this.lobby.bots === 'none' ? 'normal' : this.lobby.bots
    if (this.lobby.trackId === 'random') {
      const pool = this.trackIds.length > 1 ? this.trackIds.filter(id => id !== this.lastResolvedTrack) : this.trackIds
      this.activeTrackId = pool[Math.floor(rand() * pool.length)] ?? this.trackIds[0]
    } else {
      this.activeTrackId = this.lobby.trackId
    }
    this.lastResolvedTrack = this.activeTrackId
    this.notifyLobby()
    for (const g of this.guests.values()) {
      this.sendCtrl(g.peer, {
        type: 'load', raceId: this.raceId, trackId: this.activeTrackId, level, autoReset: this.lobby.autoReset, seed: this.seed,
        myIndex: g.racerIndex, entries,
      })
    }
    this.cb.onLoad?.(this.activeTrackId, level, entries, this.seed, this.hostRacerIndex)
  }

  /** Marks the host's track geometry ready and launches once every connected guest is ready too. */
  setHostCourse(course: Course) {
    this.course = course
    this.hostLoadedRaceId = this.raceId
    if (this.lobby.phase === 'loading') this.tryLaunch()
  }

  /** Forces launch after a loading timeout even if a slow guest hasn't replied yet. */
  forceLaunch() {
    if (this.lobby.phase === 'loading' && this.course && this.hostLoadedRaceId === this.raceId) this.launch()
  }

  private tryLaunch() {
    if (!this.course || this.hostLoadedRaceId !== this.raceId) return
    for (const g of this.guests.values()) {
      if (g.peer && g.loadedRaceId !== this.raceId) return
    }
    this.launch()
  }

  private launch() {
    if (!this.course) return
    const level = this.lobby.bots === 'none' ? 'normal' : this.lobby.bots
    const simEntries: Entry[] = this.entries.map(e => ({
      cat: e.cat, skill: e.skill, lane: e.lane, bot: e.bot, human: e.human, slot: e.slot,
    }))
    this.race = createRace(this.course, simEntries, 'race', level, this.seed, this.lobby.autoReset)
    // Any guest that dropped while loading starts as a bot.
    for (const g of this.guests.values()) {
      if (!g.peer && g.racerIndex >= 0) this.race.racers[g.racerIndex].bot = true
    }
    this.tick = 0
    this.lobby.phase = 'racing'
    this.notifyLobby()
    this.broadcastCtrl({ type: 'start', raceId: this.raceId, serverTick: 0 })
    this.cb.onStart?.(this.race, this.hostRacerIndex)
  }

  /** Advances the authoritative race by one 60 Hz step and broadcasts snapshots at 30 Hz. */
  stepTick(hostInput: KartInput): RaceEvent[] {
    if (this.lobby.phase !== 'racing' || !this.race || !this.course) return []
    const race = this.race
    const inputs: (KartInput | undefined)[] = new Array(race.racers.length)
    inputs[this.hostRacerIndex] = sanitizeInput(hostInput)

    for (const g of this.guests.values()) {
      if (g.racerIndex < 0) continue
      const racer = race.racers[g.racerIndex]
      if (racer.bot) continue
      const buffered = g.buffer.get(this.tick)
      if (buffered) {
        g.buffer.delete(this.tick)
        g.lastInput = { gas: buffered.gas, steer: buffered.steer, drift: buffered.drift }
        g.starvedTicks = 0
        g.lastAckTick = this.tick
        inputs[g.racerIndex] = buffered
      } else {
        g.starvedTicks++
        inputs[g.racerIndex] = g.starvedTicks <= MAX_STARVE_TICKS ? g.lastInput : IDLE
      }
      // Drop any late packets for ticks we already moved past.
      for (const t of g.buffer.keys()) if (t < this.tick) g.buffer.delete(t)
    }

    const events = stepRace(race, inputs, this.course)
    this.tick++

    if (events.length) {
      this.broadcastCtrl({ type: 'event', tick: this.tick, events })
      this.cb.onEvents?.(events)
    }

    // Track DNF countdown once the first human finishes, ending early as soon as all connected humans cross.
    const anyHumanFinished = race.racers.some(r => r.human && r.finished)
    const connectedHumanIndices = [this.hostRacerIndex]
    for (const g of this.guests.values()) if (g.peer && g.racerIndex >= 0) connectedHumanIndices.push(g.racerIndex)
    const allHumansFinished = connectedHumanIndices.every(i => race.racers[i].finished)

    if (anyHumanFinished && !allHumansFinished && this.dnfTicks === 0) {
      this.dnfTicks = Math.round(DNF_SECONDS / STEP)
      this.lastDnfSecond = DNF_SECONDS
      this.broadcastCtrl({ type: 'dnf', secondsLeft: DNF_SECONDS })
      this.cb.onDnf?.(DNF_SECONDS)
    } else if (this.dnfTicks > 0) {
      this.dnfTicks--
      const sec = Math.ceil(this.dnfTicks * STEP)
      if (sec !== this.lastDnfSecond && sec > 0) {
        this.lastDnfSecond = sec
        this.broadcastCtrl({ type: 'dnf', secondsLeft: sec })
        this.cb.onDnf?.(sec)
      }
    }

    if (allHumansFinished || (anyHumanFinished && this.dnfTicks === 0)) {
      this.finishRace()
      return events
    }

    if (this.tick % SNAPSHOT_EVERY === 0) this.sendSnapshots()
    return events
  }

  private sendSnapshots() {
    if (!this.race) return
    const race = this.race
    const racers: RacerSnap[] = race.racers.map(r => ({
      x: r.kart.x, y: r.kart.y, z: r.kart.z,
      heading: r.kart.heading, speed: r.kart.speed, slide: r.kart.slide,
      steer: r.kart.steer, turnRate: r.kart.turnRate, driftSide: r.kart.driftSide,
      grounded: r.kart.grounded, bot: r.bot, finished: r.finished,
      offTrack: r.offTrack, missed: r.missed, wrongWay: r.wrongWayTime > 0.8,
      boostTime: r.kart.boostTime, bounce: r.kart.bounce,
      groundPitch: r.kart.groundPitch, groundRoll: r.kart.groundRoll,
      lap: r.lap, nextGate: r.nextGate, place: r.place, raceTime: r.raceTime, autoReset: r.autoReset,
    }))
    const countdownTicks = Math.round(race.countdown / STEP)
    for (const g of this.guests.values()) {
      if (!g.peer || g.racerIndex < 0) continue
      const bytes = encodeSnapshot({
        serverTick: this.tick,
        lastAckTick: g.lastAckTick,
        countdownTicks,
        dnfTicks: this.dnfTicks,
        myIndex: g.racerIndex,
        owner: race.racers[g.racerIndex].kart,
        racers,
      })
      g.peer.send('sim', bytes)
    }
  }

  private finishRace() {
    if (!this.race) return
    this.sendSnapshots()
    const standings: Standing[] = this.race.racers
      .map((r, i) => ({
        racer: i, cat: r.cat, name: this.entries[i]?.name ?? r.cat,
        place: r.place, finished: r.finished, finishTime: r.finishTime, bestLap: r.bestLap,
        bot: r.bot, human: r.human,
      }))
      .sort((a, b) => a.place - b.place)
    this.lobby.phase = 'results'
    for (const p of this.lobby.players) p.ready = p.host
    this.broadcastCtrl({ type: 'results', raceId: this.raceId, standings })
    this.notifyLobby()
    this.cb.onResults?.(standings)
  }

  /** Lets bots finish and the player cat roll on in the background during solo results. */
  stepPostFinish() {
    if (this.lobby.phase !== 'results' || this.guests.size > 0 || !this.race || !this.course) return
    stepRace(this.race, [], this.course)
  }

  returnToLobby() {
    this.race = null
    this.lobby.phase = 'lobby'
    this.dnfTicks = 0
    for (const p of this.lobby.players) p.ready = p.host
    this.notifyLobby()
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.transport.close()
  }
}
