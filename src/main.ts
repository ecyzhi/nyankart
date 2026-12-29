import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { ChaseCamera } from './game/camera.ts'
import { bytes, json } from './game/files.ts'
import { catGlow } from './game/fur.ts'
import { Gates } from './game/gates.ts'
import { Controls } from './game/input.ts'
import { type CatLook, type KartView, loadKarts } from './game/kartView.ts'
import type { MusicCatalog } from './game/music.ts'
import { loadRooms } from './game/room.ts'
import { Sound } from './game/sound.ts'
import { Stats } from './game/stats.ts'
import { isTouchDevice, loadRecords, loadSettings, saveRecords, saveSettings, type Settings, touchConfigOf } from './game/store.ts'
import { TouchController } from './game/touch.ts'
import { el, type HudState, UI } from './game/ui.ts'
import { RaceGuest } from './net/guest.ts'
import { RaceHost } from './net/host.ts'
import { cleanRoomCode, connectPeerGuest, createPeerHost } from './net/peer.ts'
import type { RaceSlotInfo, Standing } from './net/protocol.ts'
import { HostTicker } from './net/ticker.ts'
import { buildCourse } from './sim/course.ts'
import { readParts } from './sim/glb.ts'
import { createKart, STEP } from './sim/kart.ts'
import { clamp, lerp } from './sim/math.ts'
import { type Course, createRace, type Entry, putBack, type Race, type RaceEvent, stepRace } from './sim/race.ts'
import { gridPlace } from './sim/track.ts'
import type { KartInput, KartState, KartTuning, TrackPlan } from './sim/types.ts'

const options = new URLSearchParams(location.search) // ?auto lets the player's cat drive itself; ?room=CODE joins a friend; ?touch shows touch HUD
const IDLE: KartInput = { gas: 0, steer: 0, drift: false }

interface QualityProfile {
  shadow: number
  pixels: number
  /** Re-render sun shadows every frame; when false, room shadows bake once per track while karts use contact shadows. */
  dynamicShadows: boolean
  nearLayers: number
  farLayers: number
  tips: boolean
  playerFur: 'near' | 'far'
  /** Distance in metres within which rivals show full near fur (0 = never). */
  rivalNear: number
  /** Distance in metres within which rivals show far fur (0 = never). */
  rivalFar: number
}

const QUALITY_DESKTOP: Record<Settings['quality'], QualityProfile> = {
  low: { shadow: 1024, pixels: 0.75, dynamicShadows: false, nearLayers: 10, farLayers: 6, tips: false, playerFur: 'far', rivalNear: 0, rivalFar: 12 },
  medium: { shadow: 2048, pixels: 1, dynamicShadows: false, nearLayers: 14, farLayers: 6, tips: true, playerFur: 'near', rivalNear: 0, rivalFar: 20 },
  high: { shadow: 4096, pixels: 1.5, dynamicShadows: true, nearLayers: 20, farLayers: 8, tips: true, playerFur: 'near', rivalNear: 6, rivalFar: 28 },
}

// Phones stay smooth and cool by baking static room shadows once per track and keeping fur shell overdraw tight.
const QUALITY_MOBILE: Record<Settings['quality'], QualityProfile> = {
  low: { shadow: 1024, pixels: 0.85, dynamicShadows: false, nearLayers: 8, farLayers: 5, tips: false, playerFur: 'far', rivalNear: 0, rivalFar: 0 },
  medium: { shadow: 2048, pixels: 1.15, dynamicShadows: false, nearLayers: 10, farLayers: 5, tips: false, playerFur: 'near', rivalNear: 0, rivalFar: 14 },
  high: { shadow: 2048, pixels: 1.5, dynamicShadows: false, nearLayers: 14, farLayers: 6, tips: true, playerFur: 'near', rivalNear: 0, rivalFar: 18 },
}

function sessionToken(): string {
  try {
    let token = sessionStorage.getItem('nyankart.token')
    if (!token) {
      token = Math.random().toString(36).slice(2) + Date.now().toString(36)
      sessionStorage.setItem('nyankart.token', token)
    }
    return token
  } catch {
    return Math.random().toString(36).slice(2)
  }
}

type OnlinePose = { kart: KartState; place: number; lap: number }

type OnlineSession =
  | {
    role: 'host'
    host: RaceHost
    ticker: HostTicker
    before: KartState[]
    lastInputs: KartInput[]
    clock: number
    lastStepAt: number
    loadTimer: number | null
    pendingReset: boolean
    loading: boolean
    holdPose: OnlinePose | null
  }
  | {
    role: 'guest'
    guest: RaceGuest
    myLastLap: number
    pendingReset: boolean
    loading: boolean
    holdPose: OnlinePose | null
  }

async function main() {
  const canvas = el<HTMLCanvasElement>('view')
  const mobile = isTouchDevice()
  // High-DPI mobile displays rely on pixel density rather than expensive 4x MSAA tile resolves.
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !(mobile && devicePixelRatio >= 2), powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.toneMapping = THREE.NeutralToneMapping
  const sharpness = Math.min(mobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy())

  let loaded = 0
  const jobs = 8, step = <T>(p: Promise<T>) => p.then(v => { el('loading-bar').style.transform = `scaleX(${++loaded / jobs})`; return v })
  const tuningJob = step(json<KartTuning>('data/kart.json')), catsJob = step(json<{ cats: CatLook[] }>('data/cats.json'))
  const musicJob = step(json<MusicCatalog>('data/music.json').catch((): MusicCatalog => ({ menu: null, tracks: [] })))
  const [tuning, { cats }, { tracks }, musicCatalog, solidProps, room, { views, furs }] = await Promise.all([
    tuningJob, catsJob, step(json<{ tracks: TrackPlan[] }>('data/tracks.json')), musicJob, step(Promise.all(['props', 'common'].map(n => bytes(`models/${n}.glb`).then(readParts))).then(a => a.flat())), step(loadRooms(sharpness)),
    step(Promise.all([tuningJob, catsJob]).then(([t, c]) => loadKarts(c.cats, t, sharpness, mobile))),
  ])

  let settings = loadSettings()
  const presets = mobile ? QUALITY_MOBILE : QUALITY_DESKTOP
  let profile = presets[settings.quality] ?? presets.medium
  const scene = new THREE.Scene()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const envScene = new RoomEnvironment()
  scene.environment = pmrem.fromScene(envScene, 0.04).texture
  envScene.dispose()
  pmrem.dispose()
  const sun = room.sun, glow = new THREE.PointLight(0xff7a20, 0, 5), gates = new Gates()
  scene.add(room.root, gates.root, ...[...views.values()].map(v => v.root))
  const chase = new ChaseCamera(tuning)
  const touch = new TouchController(el('touch-hud'), el('layout-toolbar'), touchConfigOf(settings))
  const controls = new Controls(canvas, touch), sound = new Sound(), stats = new Stats()

  const keepRecords = () => { if (!options.has('auto')) saveRecords(track.id, records) } // a cat driving itself sets no records
  settings.cat = options.get('cat') ?? settings.cat
  settings.track = options.get('track') ?? settings.track

  const bakeStaticShadows = () => {
    if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = true
  }

  // --- the track -------------------------------------------------------------------------------------------
  const courses = new Map<string, Course>()
  let lastRandomTrackId = ''
  const pickRandomTrack = (excludeId = ''): TrackPlan => {
    const pool = tracks.length > 1 && excludeId ? tracks.filter(t => t.id !== excludeId) : tracks
    return pool[Math.floor(Math.random() * pool.length)] ?? tracks[0]
  }
  let track = settings.track === 'random' ? pickRandomTrack() : (tracks.find(t => t.id === settings.track) ?? tracks[0])
  let course: Course, records = loadRecords(track.id)
  async function useTrack(next: TrackPlan) {
    const { file } = next.room, [ready, glowOfCats] = await Promise.all([
      courses.get(next.id) ?? bytes(file === 'living' ? 'models/room_collision.glb' : `models/room_${file}.glb`).then(readParts).then(parts => buildCourse(next, tuning, parts, solidProps)),
      room.arrange(next, scene),
    ])
    courses.set(next.id, ready)
    course = ready
    track = next
    records = loadRecords(next.id)
    chase.world = course.world
    catGlow.value = glowOfCats
    gates.use(next)
    bakeStaticShadows()
  }
  await step(useTrack(track))

  if (!cats.some(c => c.id === settings.cat)) settings.cat = cats[0].id

  let uiRef: UI | null = null
  let wakeLock: WakeLockSentinel | null = null
  type WebkitDoc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void }
  type WebkitEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }
  const doc = document as WebkitDoc
  const rootEl = document.documentElement as WebkitEl
  const fullscreenElement = () => doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null
  const hasNativeFullscreen = () => Boolean(
    (doc.fullscreenEnabled && typeof rootEl.requestFullscreen === 'function')
    || (doc.webkitFullscreenEnabled && typeof rootEl.webkitRequestFullscreen === 'function'),
  )
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches
    || matchMedia('(display-mode: fullscreen)').matches
    || Boolean((navigator as Navigator & { standalone?: boolean }).standalone)

  const wantsTouch = () => options.has('touch') || settings.touchMode === 'on' || (settings.touchMode === 'auto' && isTouchDevice())
  const isPortraitBlocked = () => (isTouchDevice() || wantsTouch()) && innerHeight > innerWidth && (uiRef?.screen === 'drive' || touch.isEditing)
  const canLockLandscape = () => {
    const orient = screen.orientation as (ScreenOrientation & { lock?: (mode: string) => Promise<void> }) | undefined
    return Boolean(hasNativeFullscreen() && typeof orient?.lock === 'function')
  }

  // Stop accidental text selection, callouts, pinch-page zoom, and double-tap zoom on phones (especially iOS Safari).
  const isEditable = (target: EventTarget | null) =>
    (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'range')
    || target instanceof HTMLTextAreaElement
  document.addEventListener('selectstart', e => { if (!isEditable(e.target)) e.preventDefault() })
  document.addEventListener('contextmenu', e => { if (!isEditable(e.target)) e.preventDefault() })
  document.addEventListener('dragstart', e => e.preventDefault())
  document.addEventListener('dblclick', e => { if (!isEditable(e.target)) e.preventDefault() })
  for (const type of ['gesturestart', 'gesturechange', 'gestureend'] as const) {
    document.addEventListener(type, e => e.preventDefault(), { passive: false })
  }
  let lastTouchEnd = 0
  document.addEventListener('touchend', e => {
    const target = e.target as Element | null
    if (isEditable(target) || target?.closest('select, input, button:not(.touch-btn)')) return
    const now = performance.now()
    if (now - lastTouchEnd <= 320) e.preventDefault()
    lastTouchEnd = now
  }, { passive: false })

  async function updateWakeLock(keepAwake: boolean) {
    const api = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinel> } }).wakeLock
    if (!api) return
    if (keepAwake && !wakeLock && !document.hidden) {
      try {
        wakeLock = await api.request('screen')
        wakeLock.addEventListener('release', () => { wakeLock = null })
      } catch { /* unsupported or low battery */ }
    } else if (!keepAwake && wakeLock) {
      try { await wakeLock.release() } catch { /* already released */ }
      wakeLock = null
    }
  }

  const syncMobileState = () => {
    const touchActive = wantsTouch()
    const blocked = isPortraitBlocked()
    document.body.classList.toggle('touch-on', touchActive)
    touch.configure(touchConfigOf(settings), touchActive)
    const drivingNow = uiRef?.screen === 'drive' && !blocked && !touch.isEditing && !uiRef.controlsOpen && !uiRef.settingsOpen && !uiRef.fsHelpOpen
    controls.driving = drivingNow
    if (blocked) controls.release()
    if (uiRef) {
      const note = touch.isEditing
        ? 'Turn your phone sideways to arrange your landscape controls.'
        : session
          ? 'Turn your phone sideways to race (online race keeps running).'
          : 'Turn your phone sideways to race with two-thumb controls.'
      uiRef.setRotateOverlay(blocked, note, canLockLandscape())
      const showFs = !isStandalone() && (hasNativeFullscreen() || isTouchDevice() || touchActive)
      uiRef.setFullscreenButton(showFs, Boolean(fullscreenElement()))
    }
    // Keep the phone screen awake while driving or hosting/waiting in a lobby so mobile OS doesn't drop the room socket.
    void updateWakeLock(drivingNow || uiRef?.screen === 'lobby')
  }

  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, profile.pixels))
    renderer.setSize(innerWidth, innerHeight, false)
    chase.camera.aspect = innerWidth / innerHeight
    syncMobileState()
  }
  const apply = (s: Settings) => {
    settings = s
    profile = presets[s.quality] ?? presets.medium
    furs.setDetail(profile.nearLayers, profile.farLayers, profile.tips)
    stats.setPosition(s.diagnosticsPos)
    const size = Math.min(profile.shadow, renderer.capabilities.maxTextureSize)
    let shadowChanged = false
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size)
      sun.shadow.map?.dispose()
      sun.shadow.map = null
      shadowChanged = true
    }
    if (renderer.shadowMap.autoUpdate !== profile.dynamicShadows) {
      renderer.shadowMap.autoUpdate = profile.dynamicShadows
      shadowChanged = true
    }
    for (const v of views.values()) v.setCastShadow(profile.dynamicShadows)
    if (!profile.dynamicShadows && (shadowChanged || !sun.shadow.map)) renderer.shadowMap.needsUpdate = true
    chase.speed = s.cameraSpeed
    chase.viewWidth = s.viewWidth
    sound.volumes = { master: s.master, music: s.music, engine: s.engine, effects: s.effects }
    resize()
  }
  apply(settings)
  addEventListener('resize', resize)
  addEventListener('orientationchange', () => setTimeout(resize, 60))
  document.addEventListener('fullscreenchange', syncMobileState)
  document.addEventListener('webkitfullscreenchange', syncMobileState)

  // --- solo & online race state ----------------------------------------------------------------------------
  let race: Race, raceTrackId = '', before: KartState[] = [], inputs: KartInput[] = [], clock = 0, driveTime = 0, note = '', noteTime = 0
  let lastMeKart: KartState | undefined
  let session: OnlineSession | null = null
  const say = (words: string, seconds: number) => { note = words; noteTime = seconds }

  /** The player gets the chosen cat. The rivals are drawn from the others, so with fewer than five they differ from race to race. */
  function setUp(mode: Race['mode'], rivals: boolean, catId = settings.cat) {
    const mine = cats.find(c => c.id === catId) ?? cats[0]
    const entries: Entry[] = [{ cat: mine.id, skill: mine.skill, lane: 0, bot: options.has('auto') }]
    if (rivals) {
      const others = cats.filter(c => c !== mine).map(c => ({ c, order: Math.random() })).sort((a, b) => a.order - b.order)
      const count = Math.min(Number(settings.rivalCount) || 5, track.grid.slots.length - 1)
      for (const { c } of others.slice(0, count)) entries.push({ cat: c.id, skill: c.skill, lane: c.lane, bot: true })
    }
    race = createRace(course, entries, mode, settings.rivals === 'none' ? 'normal' : settings.rivals, Date.now())
    raceTrackId = track.id
    before = race.racers.map(r => ({ ...r.kart }))
    inputs = race.racers.map(() => IDLE)
    clock = driveTime = noteTime = 0
    for (const [id, v] of views) {
      v.root.visible = entries.some(e => e.cat === id)
      v.carry(null, null)
    }
    views.get(mine.id)!.carry(glow, room.headlight)
    chase.snap()
  }

  function prepareOnlineViews(entries: RaceSlotInfo[], myIndex: number) {
    const now = performance.now() / 1000
    for (const [id, v] of views) {
      v.root.visible = entries.some(e => e.cat === id)
      v.carry(null, null)
    }
    const mine = entries[myIndex]
    if (mine) views.get(mine.cat)?.carry(glow, room.headlight)
    entries.forEach((e, i) => {
      const view = views.get(e.cat)
      if (!view) return
      const gp = gridPlace(course.track, e.slot)
      const k = createKart(gp.x, gp.z, gp.heading, tuning)
      view.update(k, now, STEP)
      view.shade(k.y - tuning.hull.centreHeight)
      if (i === myIndex && session) session.holdPose = { kart: k, place: e.slot + 1, lap: 0 }
    })
    chase.snap()
  }

  function setRoomQuery(code: string | null) {
    try {
      const u = new URL(location.href)
      if (code) u.searchParams.set('room', code)
      else u.searchParams.delete('room')
      history.replaceState(null, '', u.toString())
    } catch { /* file:// or restricted history */ }
  }

  function leaveOnline(notice = '') {
    if (session?.role === 'host') {
      session.ticker.stop()
      if (session.loadTimer !== null) clearTimeout(session.loadTimer)
      session.host.close()
    } else if (session?.role === 'guest') {
      session.guest.close()
    }
    ui.setLobbyBrokerNote('')
    session = null
    el('busy').hidden = true
    ui.setPauseOnline(false)
    setRoomQuery(null)
    if (notice) {
      setUp('free', false)
      ui.setMultiStatus(notice)
      go('multi-screen')
    } else {
      toMenu()
    }
  }

  function handleOnlineEvents(events: RaceEvent[], myIndex: number, getNextGate: () => number, getLap: () => number, onLap?: (time: number) => void) {
    for (const e of events) {
      if (e.type === 'beep') sound.play('race_beep')
      else if (e.type === 'go') { sound.play('race_go'); say('Go!', 1.3) }
      else if (e.type === 'bump') { if (e.racers.includes(myIndex)) sound.play('race_bump', Math.min(1, e.strength / 5)) }
      else if (e.racer !== myIndex) continue
      else if (e.type === 'reset') chase.snap()
      else if (e.type === 'gate') { if (getNextGate() !== 1) sound.play('race_gate') }
      else if (e.type === 'lap') {
        onLap?.(e.time)
        if (getLap() <= track.laps) {
          sound.play('race_lap')
          say(getLap() === track.laps ? 'Last lap!' : 'Next lap', 2.2)
        }
      } else if (e.type === 'finish') {
        sound.play('race_win')
        say('Finished!', 2.2)
      }
    }
  }

  async function ensureTrack(trackId: string) {
    const next = tracks.find(t => t.id === trackId)
    if (!next || next === track) return
    el('busy').hidden = false
    await new Promise(done => setTimeout(done, 25))
    try {
      await useTrack(next)
      ui.useTrack(next, settings.track === 'random' ? 'random' : next.id)
    } finally {
      el('busy').hidden = true
    }
  }

  /** Steps the host's authoritative 60 Hz race; called from both rAF (foreground) and the Web Worker (background tabs). */
  function stepHost() {
    if (session?.role !== 'host') return
    const h = session.host
    if (h.lobby.phase !== 'racing' || !h.currentRace) return
    const now = performance.now()
    const elapsed = Math.min(0.1, Math.max(0, (now - session.lastStepAt) / 1000))
    session.lastStepAt = now
    session.clock += elapsed
    let ran = 0
    while (session.clock >= STEP && ran < 6 && h.lobby.phase === 'racing') {
      session.clock -= STEP
      ran++
      const r = h.currentRace!
      session.before = r.racers.map(x => ({ ...x.kart }))
      const localDrive: KartInput = ui.screen === 'drive' && !isPortraitBlocked() && !options.has('auto')
        ? { ...controls.drive(), reset: session.pendingReset }
        : IDLE
      session.pendingReset = false
      session.lastInputs = r.racers.map((x, i) => (i === h.myIndex ? localDrive : { gas: x.kart.speed > 0.5 ? 1 : 0, steer: x.kart.steer, drift: x.kart.driftSide !== 0 }))
      h.stepTick(localDrive)
      if (h.currentRace) {
        h.currentRace.racers.forEach((x, i) => {
          if (session?.role === 'host' && Math.hypot(x.kart.x - session.before[i].x, x.kart.z - session.before[i].z) > 2) {
            session.before[i] = { ...x.kart }
          }
        })
      }
    }
    if (session.clock > STEP * 2) session.clock = 0
  }

  async function hostRoom(rawName: string) {
    if (session) return
    const playerName = rawName.trim().slice(0, 16) || cats.find(c => c.id === settings.cat)?.name || 'Host'
    ui.setMultiStatus('Opening room…', true)
    try {
      const transport = await createPeerHost()
      transport.onBrokerStatus?.(status => {
        ui.setLobbyBrokerNote(status === 'reconnecting' ? 'Reconnecting room…' : '')
      })
      const ticker = new HostTicker()
      const host = new RaceHost(
        transport, cats, playerName, settings.cat, settings.track === 'random' ? 'random' : track.id, settings.rivals, Number(settings.rivalCount) || 5,
        {
          trackIds: tracks.map(t => t.id),
          onLobby: lobby => {
            ui.showLobby(lobby, 'host', true)
            if (lobby.phase === 'lobby') {
              if (session?.role === 'host') { session.loading = false; session.holdPose = null }
              const myCat = lobby.players[0]?.cat ?? settings.cat
              if (race.racers[0]?.cat !== myCat || raceTrackId !== track.id) setUp('free', false, myCat)
            }
          },
          onLoad: (trackId, _level, entries, _seed, hostIndex) => {
            if (session?.role === 'host') session.loading = true
            el('busy').hidden = false
            void ensureTrack(trackId).then(() => {
              if (session?.role !== 'host') return
              prepareOnlineViews(entries, hostIndex)
              host.setHostCourse(course)
              session.loadTimer = setTimeout(() => host.forceLaunch(), 15000) as unknown as number
            })
          },
          onStart: (liveRace, hostIndex) => {
            if (session?.role !== 'host') return
            if (session.loadTimer !== null) { clearTimeout(session.loadTimer); session.loadTimer = null }
            el('busy').hidden = true
            session.loading = false
            session.before = liveRace.racers.map(r => ({ ...r.kart }))
            session.lastInputs = liveRace.racers.map(() => IDLE)
            session.clock = 0
            session.lastStepAt = performance.now()
            session.pendingReset = false
            driveTime = noteTime = 0
            prepareOnlineViews(host.raceEntries, hostIndex)
            ui.setPauseOnline(true)
            sound.setMusicMode('track', { fresh: true, duck: false })
            go('drive')
            if (host.lobby.trackId === 'random') say(track.name, 2.0)
            sound.play('race_beep')
            ticker.start(stepHost, 16)
          },
          onEvents: events => {
            const live = host.currentRace
            if (!live) return
            handleOnlineEvents(events, host.myIndex, () => live.racers[host.myIndex].nextGate, () => live.racers[host.myIndex].lap)
          },
          onDnf: sec => say(`Finish in ${sec}s`, 1.4),
          onResults: (standings: Standing[]) => {
            ticker.stop()
            const me = host.currentRace?.racers[host.myIndex]
            if (session?.role === 'host' && me) {
              session.holdPose = { kart: { ...me.kart, speed: 0, slide: 0, boostTime: 0 }, place: me.place, lap: me.lap }
            }
            ui.onlineResults(standings, host.myIndex, true)
            go('results')
          },
        },
      )
      session = { role: 'host', host, ticker, before: [], lastInputs: [], clock: 0, lastStepAt: performance.now(), loadTimer: null, pendingReset: false, loading: false, holdPose: null }
      ui.setMultiStatus('')
      setRoomQuery(transport.roomCode)
      ui.showLobby(host.lobby, 'host', true)
      go('lobby')
    } catch (err) {
      ui.setMultiStatus(err instanceof Error ? err.message : 'Could not open room.')
    }
  }

  async function joinRoom(rawCode: string, rawName: string) {
    if (session) return
    const code = cleanRoomCode(rawCode)
    if (!code) { ui.setMultiStatus('Enter the 6-letter room code from your friend.'); return }
    const playerName = rawName.trim().slice(0, 16) || cats.find(c => c.id === settings.cat)?.name || 'Guest'
    ui.setMultiStatus(`Connecting to ${code}…`, true)
    try {
      const transport = await connectPeerGuest(code, {
        onProgress: msg => ui.setMultiStatus(msg, true),
      })
      const guest = new RaceGuest(transport, playerName, settings.cat, sessionToken(), {
        onWelcome: (peerId, lobby) => {
          ui.setMultiStatus('')
          setRoomQuery(lobby.roomCode)
          const myCat = lobby.players.find(p => p.id === peerId)?.cat ?? settings.cat
          setUp('free', false, myCat)
          ui.showLobby(lobby, peerId, false)
          go('lobby')
        },
        onLobby: lobby => {
          ui.showLobby(lobby, guest.peerId, false)
          if (lobby.phase === 'lobby') {
            if (session?.role === 'guest') { session.loading = false; session.holdPose = null }
            const myCat = lobby.players.find(p => p.id === guest.peerId)?.cat ?? settings.cat
            const leavingRace = ui.screen === 'results' || ui.screen === 'drive' || ui.screen === 'pause'
            if (leavingRace || race.racers[0]?.cat !== myCat || raceTrackId !== track.id) setUp('free', false, myCat)
            if (leavingRace) go('lobby')
          }
        },
        onLoad: (raceId, trackId, _level, entries, myIndex) => {
          if (session?.role === 'guest') session.loading = true
          el('busy').hidden = false
          void ensureTrack(trackId).then(() => {
            if (session?.role !== 'guest') return
            session.myLastLap = 0
            session.pendingReset = false
            prepareOnlineViews(entries, myIndex)
            guest.notifyLoaded(raceId, course)
          })
        },
        onStart: (_raceId, myIndex) => {
          if (session?.role === 'guest') session.loading = false
          el('busy').hidden = true
          driveTime = noteTime = 0
          prepareOnlineViews(guest.entries, myIndex)
          ui.setPauseOnline(true)
          sound.setMusicMode('track', { fresh: true, duck: false })
          go('drive')
          if (guest.lobby?.trackId === 'random') say(track.name, 2.0)
          sound.play('race_beep')
        },
        onEvents: events => {
          handleOnlineEvents(
            events,
            guest.myIndex,
            () => guest.currentSnaps[guest.myIndex]?.nextGate ?? 0,
            () => guest.currentSnaps[guest.myIndex]?.lap ?? 0,
            time => { if (session?.role === 'guest') session.myLastLap = time },
          )
        },
        onDnf: sec => say(`Finish in ${sec}s`, 1.4),
        onResults: standings => {
          ui.onlineResults(standings, guest.myIndex, false)
          go('results')
        },
        onError: message => leaveOnline(message),
        onClose: reason => { if (session?.role === 'guest') leaveOnline(reason) },
      })
      session = { role: 'guest', guest, myLastLap: 0, pendingReset: false, loading: false, holdPose: null }
    } catch (err) {
      ui.setMultiStatus(err instanceof Error ? err.message : 'Could not join room.')
    }
  }

  async function start(mode: Race['mode']) {
    if (session?.role === 'host') {
      session.host.beginLoad()
      return
    }
    if (busy) return
    const rolledRandom = settings.track === 'random'
    if (rolledRandom) {
      busy = true
      try {
        const picked = pickRandomTrack(lastRandomTrackId)
        lastRandomTrackId = picked.id
        await ensureTrack(picked.id)
      } finally {
        busy = false
      }
    }
    ui.setPauseOnline(false)
    setUp(mode, mode === 'race' && settings.rivals !== 'none')
    sound.setMusicMode('track', { fresh: true, duck: false })
    go('drive')
    if (rolledRandom) say(track.name, 2.0)
    if (mode === 'race') sound.play('race_beep')
  }
  function go(screen: UI['screen']) {
    if (screen === 'drive') {
      if (touch.isEditing) touch.closeEditor(false)
      if (ui.fsHelpOpen) ui.closeFsHelp()
      if (ui.controlsOpen) ui.closeControls()
      if (ui.settingsOpen) ui.closeSettings()
    }
    ui.go(screen)
    controls.release()
    syncMobileState()
    if (screen === 'menu' || screen === 'choose' || screen === 'tracks' || screen === 'multi-screen' || screen === 'lobby') {
      sound.setMusicMode('menu', { duck: false })
    } else if (screen === 'pause') {
      sound.setMusicDuck(true)
    } else if (screen === 'drive' || screen === 'results') {
      sound.setMusicDuck(false)
    }
  }
  function toMenu() {
    if (touch.isEditing) touch.closeEditor(false)
    if (session) { leaveOnline(); return }
    setUp('free', false)
    ui.showRecords(records, settings.track === 'random')
    go('menu')
  }
  function back() {
    if (touch.isEditing) touch.closeEditor(false)
    else if (ui.isMusicListOpen) ui.closeMusicList()
    else if (ui.fsHelpOpen) ui.closeFsHelp()
    else if (ui.controlsOpen) ui.closeControls()
    else if (ui.settingsOpen) ui.closeSettings()
    else if (ui.screen === 'drive') go('pause')
    else if (ui.screen === 'pause') go('drive')
    else if ((ui.screen === 'choose' || ui.screen === 'tracks' || ui.screen === 'multi-screen') && !busy) toMenu()
  }

  async function requestLandscapeFullscreen() {
    try {
      if (!fullscreenElement()) {
        if (doc.fullscreenEnabled && typeof rootEl.requestFullscreen === 'function') await rootEl.requestFullscreen()
        else if (doc.webkitFullscreenEnabled && typeof rootEl.webkitRequestFullscreen === 'function') await rootEl.webkitRequestFullscreen()
      }
    } catch { /* browser denied fullscreen */ }
    try {
      const orient = screen.orientation as (ScreenOrientation & { lock?: (mode: string) => Promise<void> }) | undefined
      await orient?.lock?.('landscape')
    } catch { /* orientation lock unsupported */ }
    syncMobileState()
  }

  async function toggleFullscreen() {
    if (!hasNativeFullscreen()) {
      ui.openFsHelp()
      return
    }
    try {
      if (fullscreenElement()) {
        if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen()
        else if (typeof doc.webkitExitFullscreen === 'function') await doc.webkitExitFullscreen()
      } else {
        await requestLandscapeFullscreen()
      }
    } catch {
      ui.openFsHelp()
    }
    syncMobileState()
  }

  let busy = false
  async function pickTrack(id: string) {
    if (busy) return
    if (id === 'random') {
      settings.track = 'random'
      saveSettings(settings)
      ui.useTrack(track, 'random')
      ui.showRecords(records, true)
      return
    }
    const next = tracks.find(t => t.id === id)
    if (!next) return
    if (next === track) {
      settings.track = next.id
      saveSettings(settings)
      ui.useTrack(next, next.id)
      ui.showRecords(records, false)
      return
    }
    busy = true
    el('busy').hidden = false
    await new Promise(done => setTimeout(done, 30)) // let the message show: building a track holds everything up for a moment
    try {
      await useTrack(next)
      settings.track = next.id
      saveSettings(settings)
      ui.useTrack(next, next.id)
      setUp('free', false)
      ui.showRecords(records, false)
    } finally {
      busy = false
      el('busy').hidden = true
    }
  }

  const ui = new UI(cats, tracks, track, settings, {
    race: () => void start('race'),
    roam: () => void start('free'),
    multi: () => { ui.setMultiStatus(''); go('multi-screen') },
    restart: () => void start(race.mode),
    choose: () => go('choose'),
    tracks: () => go('tracks'),
    pickTrack,
    resume: () => go('drive'),
    menu: toMenu,
    back,
    pickCat: id => { settings.cat = id; saveSettings(settings); setUp('free', false) },
    settings: s => { apply(s); saveSettings(s) },
    sound: name => sound.play(name),
    hostRoom: name => void hostRoom(name),
    joinRoom: (code, name) => void joinRoom(code, name),
    lobbyName: name => {
      if (session?.role === 'host') session.host.renameHost(name)
      else if (session?.role === 'guest') session.guest.rename(name)
    },
    lobbyPickCat: id => {
      if (session?.role === 'host') session.host.pickHostCat(id)
      else if (session?.role === 'guest') session.guest.pickCat(id)
    },
    lobbyTrack: id => {
      if (session?.role === 'host') {
        session.host.setTrack(id)
        if (id !== 'random') {
          void ensureTrack(id).then(() => {
            if (session?.role === 'host' && session.host.lobby.phase === 'lobby') setUp('free', false, session.host.lobby.players[0]?.cat)
          })
        }
      }
    },
    lobbyRivals: (rivals, count) => { if (session?.role === 'host') session.host.setRivals(rivals, count) },
    lobbyAction: () => {
      if (session?.role === 'host') session.host.beginLoad()
      else if (session?.role === 'guest') {
        const id = session.guest.peerId
        const me = session.guest.lobby?.players.find(p => p.id === id)
        session.guest.setReady(!(me?.ready ?? false))
      }
    },
    lobbyKick: playerId => { if (session?.role === 'host') session.host.kickPlayer(playerId) },
    lobbyLeave: () => leaveOnline(),
    backToLobby: () => {
      if (session?.role === 'host') {
        session.loading = false
        session.holdPose = null
        session.host.returnToLobby()
        setUp('free', false, session.host.lobby.players[0]?.cat)
        go('lobby')
      }
    },
    copyInvite: () => {
      const code = session?.role === 'host' ? session.host.lobby.roomCode : session?.role === 'guest' ? session.guest.lobby?.roomCode : ''
      if (!code) return
      const link = `${location.origin}${location.pathname}?room=${code}`
      const fallbackCopy = () => {
        void navigator.clipboard?.writeText(link).then(() => {
          ui.setLobbyCopyText('Link copied!')
          setTimeout(() => ui.setLobbyCopyText('Copy invite link'), 1800)
        }).catch(() => {
          prompt('Copy this invite link:', link)
        })
      }
      // On phones, the native share sheet stays inside the browser so the host tab isn't frozen while sending the invite.
      if (isTouchDevice() && typeof navigator.share === 'function') {
        void navigator.share({ title: 'Nyankart', text: `Join my Nyankart room (${code})!`, url: link })
          .then(() => {
            ui.setLobbyCopyText('Invite shared!')
            setTimeout(() => ui.setLobbyCopyText('Copy invite link'), 1800)
          })
          .catch(err => {
            if (err instanceof Error && err.name === 'AbortError') return
            fallbackCopy()
          })
        return
      }
      fallbackCopy()
    },
    pickScheme: scheme => {
      if (scheme === 'tilt') void touch.requestTiltPermission()
    },
    customizeLayout: () => {
      ui.setLayoutEditing(true)
      touch.openEditor(
        result => {
          settings = { ...settings, touchLayout: result.layout, flipControls: result.flip, touchOpacity: result.opacity }
          ui.syncSettings(settings)
          ui.setLayoutEditing(false)
          apply(settings)
          saveSettings(settings)
        },
        () => {
          ui.setLayoutEditing(false)
          syncMobileState()
        },
      )
      syncMobileState()
    },
    toggleFullscreen: () => void toggleFullscreen(),
    rotateFullscreen: () => void requestLandscapeFullscreen(),
    rotateExit: () => {
      if (touch.isEditing) touch.closeEditor(false)
      else toMenu()
    },
    musicToggle: () => sound.toggleMusicPause(),
    musicPrev: () => sound.prevTrack(),
    musicNext: () => sound.nextTrack(),
    musicSelect: id => sound.selectTrack(id),
  })
  uiRef = ui
  ui.setMusicTracks(musicCatalog.tracks)
  sound.setMusicCatalog(musicCatalog)
  sound.onMusicChange(snap => ui.showMusic(snap))
  touch.onTiltStatus(status => ui.setTiltStatus(status))
  syncMobileState()

  // Only pause single-player races on blur; an online race must keep running.
  const pauseIfDriving = () => { if (!session && ui.screen === 'drive' && !options.has('auto') && !isPortraitBlocked()) go('pause') }
  addEventListener('blur', pauseIfDriving)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseIfDriving()
      void updateWakeLock(false)
    } else {
      syncMobileState()
    }
  })

  function tickSolo() {
    before = race.racers.map(r => ({ ...r.kart }))
    inputs = race.racers.map((r, i) => (i === 0 && !r.bot ? controls.drive() : { gas: 1, steer: r.kart.steer, drift: false }))
    if (ui.screen === 'results' || ui.screen === 'drive') for (const e of stepRace(race, inputs, course)) {
      if (e.type === 'beep') sound.play('race_beep')
      else if (e.type === 'go') { sound.play('race_go'); say('Go!', 1.3) }
      else if (e.type === 'bump') { if (e.racers.includes(0)) sound.play('race_bump', Math.min(1, e.strength / 5)) }
      else if (e.racer !== 0) continue
      else if (e.type === 'reset') { before[0] = { ...race.racers[0].kart }; chase.snap() }
      else if (e.type === 'gate') { if (race.racers[0].nextGate !== 1) sound.play('race_gate') }
      else if (e.type === 'lap') {
        const record = records.bestLap === 0 || e.time < records.bestLap
        if (record) { records.bestLap = e.time; keepRecords() }
        if (race.racers[0].lap <= track.laps) {
          sound.play('race_lap')
          say(record ? 'New best lap!' : race.racers[0].lap === track.laps ? 'Last lap!' : 'Next lap', 2.2)
        }
      } else if (e.type === 'finish') {
        const time = race.racers[0].finishTime, record = records.bestRace === 0 || time < records.bestRace
        if (record) { records.bestRace = time; keepRecords() }
        sound.play('race_win')
        ui.results(race, race.racers[0], records, record)
        go('results')
      }
    }
    race.racers.forEach((r, i) => { if (Math.hypot(r.kart.x - before[i].x, r.kart.z - before[i].z) > 2) before[i] = { ...r.kart } }) // put back on the track: no gliding there
  }

  /** The race runs in fixed steps; the picture shows the moment between the last two. */
  const between = (a: KartState, b: KartState, t: number): KartState => ({
    ...b, x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), heading: lerp(a.heading, b.heading, t),
    groundPitch: lerp(a.groundPitch, b.groundPitch, t), groundRoll: lerp(a.groundRoll, b.groundRoll, t),
  })

  function raceToHud(r: Race, meIndex: number, kart: KartState, online: boolean): HudState {
    return {
      mode: r.mode, countdown: r.countdown, meIndex, kart, online,
      racers: r.racers.map(x => ({
        cat: x.cat, x: x.kart.x, z: x.kart.z, place: x.place, lap: x.lap, nextGate: x.nextGate,
        raceTime: x.raceTime, lastLap: x.lastLap, finished: x.finished, offTrack: x.offTrack,
        missed: x.missed, wrongWay: x.wrongWayTime > 0.8, autoReset: x.autoReset,
      })),
    }
  }

  const furLevel = (isPlayer: boolean, view: KartView): 'near' | 'far' | 'none' => {
    if (isPlayer) return profile.playerFur
    if (profile.rivalFar <= 0) return 'none'
    const d2 = view.root.position.distanceToSquared(chase.camera.position)
    if (profile.rivalNear > 0 && d2 < profile.rivalNear * profile.rivalNear) return 'near'
    return d2 < profile.rivalFar * profile.rivalFar ? 'far' : 'none'
  }

  // Only raycast for ground height when airborne; grounded karts already sit at centreHeight above the floor.
  const shadeKart = (view: KartView, k: KartState) => {
    view.shade(k.grounded ? k.y - tuning.hull.centreHeight : course.world.groundBelow(k.x, k.y + 0.4, k.z, 9))
  }

  let last = performance.now()
  function frame(ms: number) {
    const elapsed = ms - last, begun = performance.now()
    const dt = Math.min(0.1, Math.max(0.0001, (ms - last) / 1000)), now = ms / 1000
    last = ms
    const blocked = isPortraitBlocked()
    const touchActive = wantsTouch()
    const pressed = controls.frame(dt, lastMeKart, tuning)
    if (pressed.mute) sound.toggle()
    if (pressed.nextMusic) sound.nextTrack()
    if (pressed.back) back()
    if (pressed.stats) ui.toggleDiagnostics()
    if (ui.menuOpen && !touch.isEditing) {
      if (pressed.menuStep) ui.moveFocus(pressed.menuStep)
      if (pressed.menuPress) ui.press()
    }

    const showcase = ui.screen === 'menu' || ui.screen === 'choose' || ui.screen === 'tracks' || ui.screen === 'multi-screen' || ui.screen === 'lobby'
    let statsMe: { kart: KartState; place: number; lap: number } = race.racers[0]

    const holdOnline = (pose: OnlinePose | null) => {
      if (pose) {
        statsMe = pose
        lastMeKart = pose.kart
        chase.update(pose.kart, pressed.look, dt)
      }
      gates.update(null, now, dt)
      chase.camera.updateMatrixWorld()
      sound.update([], tuning.topSpeed, chase.camera, true, 0)
    }

    if (session?.role === 'host' && session.host.lobby.phase === 'racing' && session.host.currentRace) {
      const hs = session
      if (pressed.reset && ui.screen === 'drive' && !blocked && (hs.host.currentRace?.countdown ?? 1) <= 0) hs.pendingReset = true
      stepHost()
      const live = hs.host.currentRace
      if (live && hs.host.lobby.phase === 'racing') {
        if (ui.screen === 'drive') { driveTime += dt; noteTime -= dt }
        const alpha = clamp(hs.clock / STEP, 0, 1), myIndex = hs.host.myIndex
        const shown = live.racers.map((r, i) => between(hs.before[i] ?? r.kart, r.kart, alpha))
        const me = live.racers[myIndex]
        statsMe = me
        lastMeKart = shown[myIndex]
        hs.holdPose = { kart: { ...shown[myIndex], speed: 0, slide: 0, boostTime: 0 }, place: me.place, lap: me.lap }
        live.racers.forEach((r, i) => {
          const view = views.get(r.cat)!, { lit } = view.update(shown[i], now, dt)
          view.showFur(furLevel(i === myIndex, view))
          shadeKart(view, shown[i])
          if (lit && i === myIndex) sound.play('race_boost')
        })
        chase.update(shown[myIndex], pressed.look, dt)
        gates.update(live.countdown <= 0 && !me.finished ? me.nextGate : null, now, dt)
        chase.camera.updateMatrixWorld()
        sound.update(live.racers.map((r, i) => ({ kart: r.kart, gas: Math.abs(hs.lastInputs[i]?.gas ?? 0) })), tuning.topSpeed, chase.camera, false, myIndex)
        const dnfNote = hs.host.dnfSecondsLeft > 0 ? `Finish in ${hs.host.dnfSecondsLeft}s` : ''
        ui.hud(raceToHud(live, myIndex, shown[myIndex], true), tuning, records, noteTime > 0 ? note : dnfNote, driveTime, touchActive)
      } else {
        holdOnline(hs.holdPose)
      }
    } else if (session?.role === 'guest' && session.guest.racing) {
      const gs = session, g = gs.guest
      if (pressed.reset && ui.screen === 'drive' && !blocked && g.countdown <= 0) gs.pendingReset = true
      const driveInput: KartInput = ui.screen === 'drive' && !blocked ? { ...controls.drive(), reset: gs.pendingReset } : IDLE
      gs.pendingReset = false
      if (ui.screen === 'drive') { driveTime += dt; noteTime -= dt }
      const shown = g.frame(dt, driveInput, now * 1000)
      const myIndex = g.myIndex, snaps = g.currentSnaps, meSnap = snaps[myIndex]
      if (g.cameraSnapPending) { chase.snap(); g.cameraSnapPending = false }
      if (shown.length && meSnap) {
        statsMe = { kart: shown[myIndex], place: meSnap.place, lap: meSnap.lap }
        lastMeKart = shown[myIndex]
        gs.holdPose = { kart: { ...shown[myIndex], speed: 0, slide: 0, boostTime: 0 }, place: meSnap.place, lap: meSnap.lap }
        g.entries.forEach((e, i) => {
          const view = views.get(e.cat), k = shown[i]
          if (!view || !k) return
          const { lit } = view.update(k, now, dt)
          view.showFur(furLevel(i === myIndex, view))
          shadeKart(view, k)
          if (lit && i === myIndex) sound.play('race_boost')
        })
        chase.update(shown[myIndex], pressed.look, dt)
        gates.update(g.countdown <= 0 && !meSnap.finished ? meSnap.nextGate : null, now, dt)
        chase.camera.updateMatrixWorld()
        sound.update(shown.map((k, i) => ({ kart: k, gas: i === myIndex ? Math.abs(driveInput.gas) : k.speed > 0.5 ? 1 : 0 })), tuning.topSpeed, chase.camera, false, myIndex)
        const hudState: HudState = {
          mode: 'race', countdown: g.countdown, meIndex: myIndex, kart: shown[myIndex], online: true,
          racers: snaps.map((s, i) => ({
            cat: g.entries[i]?.cat ?? cats[0].id, x: shown[i]?.x ?? s.x, z: shown[i]?.z ?? s.z,
            place: s.place, lap: s.lap, nextGate: s.nextGate, raceTime: s.raceTime,
            lastLap: i === myIndex ? gs.myLastLap : 0,
            finished: s.finished, offTrack: s.offTrack, missed: s.missed, wrongWay: s.wrongWay, autoReset: s.autoReset,
          })),
        }
        const dnfNote = g.dnfSeconds > 0 ? `Finish in ${g.dnfSeconds}s` : ''
        ui.hud(hudState, tuning, records, noteTime > 0 ? note : dnfNote, driveTime, touchActive)
      }
    } else if (session && (session.loading || !showcase)) {
      // Online results or track-load barrier: keep the finish/grid view instead of falling back to the stale solo race.
      holdOnline(session.holdPose)
    } else {
      const running = ui.screen !== 'pause' && !blocked
      if (pressed.reset && ui.screen === 'drive' && !blocked && race.countdown <= 0) {
        putBack(race, 0, course)
        before[0] = { ...race.racers[0].kart }
        chase.snap()
      }
      if (running) for (clock += dt; clock >= STEP; clock -= STEP) tickSolo()
      if (ui.screen === 'drive' && running) { driveTime += dt; noteTime -= dt }

      const shown = race.racers.map((r, i) => between(before[i], r.kart, Math.min(1, clock / STEP))), me = race.racers[0]
      statsMe = me
      lastMeKart = shown[0]
      if (running) race.racers.forEach((r, i) => {
        const view = views.get(r.cat)!, { lit } = view.update(shown[i], now, dt)
        view.showFur(furLevel(i === 0, view))
        shadeKart(view, shown[i])
        if (lit && i === 0) sound.play('race_boost')
      })
      if (showcase) chase.showcase(shown[0], ui.screen === 'choose', now, dt)
      else if (running) chase.update(shown[0], pressed.look, dt)
      gates.update(race.mode === 'race' && race.countdown <= 0 && !me.finished && !showcase ? me.nextGate : null, now, dt)
      chase.camera.updateMatrixWorld()
      sound.update(race.racers.map((r, i) => ({ kart: r.kart, gas: Math.abs(inputs[i].gas) })), tuning.topSpeed, chase.camera, showcase || !running, 0)
      if (ui.screen === 'drive') ui.hud(raceToHud(race, 0, shown[0], false), tuning, records, noteTime > 0 ? note : '', driveTime, touchActive)
      else if (ui.screen === 'results' && !session) ui.standings(race, me)
    }

    renderer.render(scene, chase.camera)
    const { triangles, calls } = renderer.info.render
    if (session?.role === 'guest' && !session.guest.racing) session.guest.ping(now * 1000)
    const pingMs = session?.role === 'host' ? 0 : session?.role === 'guest' ? (session.guest.rttMs > 0 ? session.guest.rttMs : -1) : null
    stats.update(settings.diagnostics, elapsed, performance.now() - begun, { width: canvas.width, height: canvas.height, quality: settings.quality, triangles, calls }, statsMe, pingMs)
  }

  if (import.meta.env.DEV) Object.assign(window, { nyankart: { get race() { return session?.role === 'host' ? session.host.currentRace : race }, get session() { return session }, renderer, scene, camera: chase.camera, ui, views, touch, controls, sound } })
  toMenu()
  for (const v of views.values()) v.root.visible = true // so that all their materials are ready before the first race
  chase.showcase(race!.racers[0].kart, false, 0, STEP)
  await renderer.compileAsync(scene, chase.camera)
  toMenu()
  bakeStaticShadows()
  el('loading').hidden = true

  // Auto-join when opened from a friend's invite link (?room=CODE).
  const inviteCode = cleanRoomCode(options.get('room') ?? '')
  if (inviteCode) {
    ui.setJoinCode(inviteCode)
    go('multi-screen')
    void joinRoom(inviteCode, settings.playerName)
  }

  last = performance.now()
  renderer.setAnimationLoop(frame)
}

main().catch(error => {
  console.error(error)
  el('loading').hidden = false
  el('loading-text').textContent = 'The game could not start. Reload the page, or try another browser with hardware acceleration switched on.'
})
