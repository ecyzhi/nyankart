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
import { cleanRoomCode, connectPeerGuest, createRoomHostTransport } from './net/peer.ts'
import type { RaceSlotInfo, Standing } from './net/protocol.ts'
import { HostTicker } from './net/ticker.ts'
import type { HostTransport } from './net/transport.ts'
import { buildCourse } from './sim/course.ts'
import { readParts } from './sim/glb.ts'
import { createKart, STEP } from './sim/kart.ts'
import { clamp, lerp, wrapAngle } from './sim/math.ts'
import { type Course, createRace, type Entry, type Race, type RaceEvent } from './sim/race.ts'
import { gridPlace, startPlace } from './sim/track.ts'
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
    transport: HostTransport
    ticker: HostTicker
    /** True when the current race has only the host as a human (enables pausing, restart, and personal bests). */
    soloRace: boolean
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
  const pickRandomTrack = (): TrackPlan => tracks[Math.floor(Math.random() * tracks.length)] ?? tracks[0]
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
  const isPortraitBlocked = () => (isTouchDevice() || wantsTouch()) && innerHeight > innerWidth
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
    if (isEditable(target) || target?.closest('select, input, label, button:not(.touch-btn)')) return
    const now = performance.now()
    if (e.cancelable && now - lastTouchEnd <= 320) e.preventDefault()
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
    const drivingNow = uiRef?.screen === 'drive' && !blocked && !touch.isEditing && !uiRef.confirmOpen && !uiRef.controlsOpen && !uiRef.settingsOpen && !uiRef.fsHelpOpen
    controls.driving = drivingNow
    if (blocked) controls.release()
    if (uiRef) {
      const multiLive = session?.role === 'guest' || (session?.role === 'host' && !session.soloRace)
      const inMenuOrLobby = uiRef.screen === 'menu' || uiRef.screen === 'lobby'
      const note = touch.isEditing
        ? 'Turn your phone sideways to arrange your landscape controls.'
        : inMenuOrLobby
          ? 'Turn your phone sideways to play Nyankart in landscape.'
          : multiLive
            ? 'Turn your phone sideways to race (online race keeps running).'
            : 'Turn your phone sideways to race with two-thumb controls.'
      const showExit = touch.isEditing || !inMenuOrLobby
      uiRef.setRotateOverlay(blocked, note, canLockLandscape(), showExit)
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

  // --- showcase & unified room/race state ------------------------------------------------------------------
  let showcaseRace: Race, showcaseTrackId = '', driveTime = 0, note = '', noteTime = 0
  let lastMeKart: KartState | undefined
  let session: OnlineSession | null = null
  let joining = false
  const say = (words: string, seconds: number) => { note = words; noteTime = seconds }

  /** Sets up the single-cat 3D showcase behind the main menu and room page. */
  function setShowcase(catId = settings.cat) {
    const mine = cats.find(c => c.id === catId) ?? cats[0]
    const entries: Entry[] = [{ cat: mine.id, skill: mine.skill, lane: 0, bot: false }]
    showcaseRace = createRace(course, entries, 'free', 'normal', 1)
    showcaseTrackId = track.id
    for (const [id, v] of views) {
      v.root.visible = id === mine.id
      v.carry(null, null)
    }
    views.get(mine.id)!.carry(glow, room.headlight)
    chase.snap()
  }

  function prepareRaceViews(entries: RaceSlotInfo[], myIndex: number) {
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
      const gp = entries.length === 1 ? startPlace(course.track) : gridPlace(course.track, e.slot)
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

  function closeSessionOnly() {
    if (session?.role === 'host') {
      session.ticker.stop()
      if (session.loadTimer !== null) clearTimeout(session.loadTimer)
      session.host.close()
    } else if (session?.role === 'guest') {
      session.guest.close()
    }
    session = null
    el('busy').hidden = true
  }

  function leaveOnline(notice = '') {
    if (uiRef?.confirmOpen) uiRef.closeConfirm(false)
    closeSessionOnly()
    setRoomQuery(null)
    if (notice) {
      openRoom()
      ui.setJoinStatus(notice)
    } else {
      toMenu()
    }
  }

  function handleRaceEvents(
    events: RaceEvent[],
    myIndex: number,
    solo: boolean,
    getNextGate: () => number,
    getLap: () => number,
    onReset?: () => void,
    onLap?: (time: number) => void,
  ) {
    for (const e of events) {
      if (e.type === 'beep') sound.play('race_beep')
      else if (e.type === 'go') { sound.play('race_go'); say('Go!', 1.3) }
      else if (e.type === 'bump') { if (e.racers.includes(myIndex)) sound.play('race_bump', Math.min(1, e.strength / 5)) }
      else if (e.racer !== myIndex) continue
      else if (e.type === 'reset') { onReset?.(); chase.snap() }
      else if (e.type === 'gate') { if (getNextGate() !== 1) sound.play('race_gate') }
      else if (e.type === 'lap') {
        onLap?.(e.time)
        let newRecord = false
        if (solo) {
          newRecord = records.bestLap === 0 || e.time < records.bestLap
          if (newRecord) { records.bestLap = e.time; keepRecords() }
        }
        if (getLap() <= track.laps) {
          sound.play('race_lap')
          say(newRecord ? 'New best lap!' : getLap() === track.laps ? 'Last lap!' : 'Next lap', 2.2)
        }
      } else if (e.type === 'finish') {
        sound.play('race_win')
        if (!solo) say('Finished!', 2.2)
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

  /** Steps the host's authoritative 60 Hz race; called from rAF and (for multi-human races) the background worker. */
  function stepHost() {
    if (session?.role !== 'host') return
    const h = session.host
    if (h.lobby.phase !== 'racing' || !h.currentRace) return
    const now = performance.now()
    if (session.soloRace && (ui.screen === 'pause' || isPortraitBlocked())) {
      session.lastStepAt = now
      return
    }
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
      session.lastInputs = r.racers.map((x, i) => (i === h.myIndex && !x.bot ? localDrive : { gas: x.kart.speed > 0.5 ? 1 : 0, steer: x.kart.steer, drift: x.kart.driftSide !== 0 }))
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

  function showRecordsForLobby(trackId: string) {
    const rec = trackId === 'random' ? records : loadRecords(trackId)
    ui.showRoomRecords(rec, trackId)
  }

  function openRoom() {
    if (session?.role === 'host') {
      ui.showLobby(session.host.lobby, 'host', true)
      showRecordsForLobby(session.host.lobby.trackId)
      go('lobby')
      return
    }
    closeSessionOnly()
    const playerName = settings.playerName.trim().slice(0, 16) || cats.find(c => c.id === settings.cat)?.name || 'Host'
    const transport = createRoomHostTransport()
    const ticker = new HostTicker()
    const host = new RaceHost(
      transport, cats, playerName, settings.cat,
      {
        trackId: settings.track === 'random' ? 'random' : track.id,
        maxPlayers: 6,
        bots: 'none',
        autoReset: true,
        autoHost: options.has('auto'),
      },
      {
        trackIds: tracks.map(t => t.id),
        onLobby: lobby => {
          if (session?.role !== 'host' || session.host !== host) return
          setRoomQuery(lobby.roomCode)
          ui.showLobby(lobby, 'host', true)
          showRecordsForLobby(lobby.trackId)
          if (lobby.phase === 'lobby') {
            session.loading = false
            session.holdPose = null
            const myCat = lobby.players[0]?.cat ?? settings.cat
            if (showcaseRace.racers[0]?.cat !== myCat || showcaseTrackId !== track.id) setShowcase(myCat)
          }
        },
        onLoad: (trackId, _level, entries, _seed, hostIndex) => {
          if (session?.role !== 'host' || session.host !== host) return
          session.loading = true
          session.soloRace = host.lobby.players.length === 1
          el('busy').hidden = false
          void ensureTrack(trackId).then(() => {
            if (session?.role !== 'host' || session.host !== host) return
            prepareRaceViews(entries, hostIndex)
            host.setHostCourse(course)
            session.loadTimer = setTimeout(() => host.forceLaunch(), 15000) as unknown as number
          })
        },
        onStart: (liveRace, hostIndex) => {
          if (session?.role !== 'host' || session.host !== host) return
          if (session.loadTimer !== null) { clearTimeout(session.loadTimer); session.loadTimer = null }
          el('busy').hidden = true
          session.loading = false
          session.before = liveRace.racers.map(r => ({ ...r.kart }))
          session.lastInputs = liveRace.racers.map(() => IDLE)
          session.clock = 0
          session.lastStepAt = performance.now()
          session.pendingReset = false
          driveTime = noteTime = 0
          prepareRaceViews(host.raceEntries, hostIndex)
          ui.setPauseMode(!session.soloRace, true)
          sound.setMusicMode('track', { fresh: true, duck: false })
          go('drive')
          if (host.lobby.trackId === 'random') say(track.name, 2.0)
          sound.play('race_beep')
          if (!session.soloRace) ticker.start(stepHost, 16)
        },
        onEvents: events => {
          if (session?.role !== 'host' || session.host !== host) return
          const live = host.currentRace
          if (!live) return
          handleRaceEvents(
            events, host.myIndex, session.soloRace,
            () => live.racers[host.myIndex].nextGate,
            () => live.racers[host.myIndex].lap,
            () => {
              if (session?.role === 'host') session.before[host.myIndex] = { ...live.racers[host.myIndex].kart }
            },
          )
        },
        onDnf: sec => say(`Finish in ${sec}s`, 1.4),
        onResults: (standings: Standing[]) => {
          if (session?.role !== 'host' || session.host !== host) return
          ticker.stop()
          const live = host.currentRace
          const me = live?.racers[host.myIndex]
          if (me) {
            session.holdPose = { kart: { ...me.kart, speed: 0, slide: 0, boostTime: 0 }, place: me.place, lap: me.lap }
          }
          if (session.soloRace && live && me) {
            const record = records.bestRace === 0 || me.finishTime < records.bestRace
            if (record) { records.bestRace = me.finishTime; keepRecords() }
            ui.results(live, me, records, record)
          } else {
            ui.onlineResults(standings, host.myIndex, true)
          }
          go('results')
        },
      },
    )
    session = {
      role: 'host', host, transport, ticker, soloRace: true,
      before: [], lastInputs: [], clock: 0, lastStepAt: performance.now(),
      loadTimer: null, pendingReset: false, loading: false, holdPose: null,
    }
    transport.onBrokerStatus?.(status => {
      if (session?.role === 'host' && session.transport === transport) ui.setBrokerStatus(status)
    })
    ui.setJoinStatus('')
    setRoomQuery(host.lobby.roomCode)
    setShowcase(host.lobby.players[0]?.cat ?? settings.cat)
    ui.showLobby(host.lobby, 'host', true)
    showRecordsForLobby(host.lobby.trackId)
    go('lobby')
  }

  async function connectGuestToRoom(code: string, fromInvite = false) {
    if (joining) return
    joining = true
    const playerName = settings.playerName.trim().slice(0, 16) || cats.find(c => c.id === settings.cat)?.name || 'Guest'
    if (fromInvite) {
      el('busy').hidden = false
      el('busy').textContent = `Connecting to room ${code}…`
    } else {
      ui.setJoinStatus(`Connecting to ${code}…`, true)
    }
    try {
      const transport = await connectPeerGuest(code, {
        onProgress: msg => {
          if (fromInvite) el('busy').textContent = msg
          else ui.setJoinStatus(msg, true)
        },
      })
      let welcomed = false
      const guest = new RaceGuest(transport, playerName, settings.cat, sessionToken(), {
        onWelcome: (peerId, lobby) => {
          welcomed = true
          joining = false
          el('busy').hidden = true
          el('busy').textContent = 'Setting up the track…'
          closeSessionOnly()
          session = { role: 'guest', guest, myLastLap: 0, pendingReset: false, loading: false, holdPose: null }
          ui.setJoinStatus('')
          setRoomQuery(lobby.roomCode)
          const myCat = lobby.players.find(p => p.id === peerId)?.cat ?? settings.cat
          setShowcase(myCat)
          ui.showLobby(lobby, peerId, false)
          showRecordsForLobby(lobby.trackId)
          go('lobby')
        },
        onLobby: lobby => {
          if (session?.role !== 'guest' || session.guest !== guest) return
          ui.showLobby(lobby, guest.peerId, false)
          showRecordsForLobby(lobby.trackId)
          if (lobby.phase === 'lobby') {
            session.loading = false
            session.holdPose = null
            const myCat = lobby.players.find(p => p.id === guest.peerId)?.cat ?? settings.cat
            const leavingRace = ui.screen === 'results' || ui.screen === 'drive' || ui.screen === 'pause'
            if (leavingRace || showcaseRace.racers[0]?.cat !== myCat || showcaseTrackId !== track.id) setShowcase(myCat)
            if (leavingRace) go('lobby')
          }
        },
        onLoad: (raceId, trackId, _level, entries, myIndex) => {
          if (session?.role !== 'guest' || session.guest !== guest) return
          session.loading = true
          el('busy').hidden = false
          void ensureTrack(trackId).then(() => {
            if (session?.role !== 'guest' || session.guest !== guest) return
            session.myLastLap = 0
            session.pendingReset = false
            prepareRaceViews(entries, myIndex)
            guest.notifyLoaded(raceId, course)
          })
        },
        onStart: (_raceId, myIndex) => {
          if (session?.role !== 'guest' || session.guest !== guest) return
          session.loading = false
          el('busy').hidden = true
          driveTime = noteTime = 0
          prepareRaceViews(guest.entries, myIndex)
          ui.setPauseMode(true, false)
          sound.setMusicMode('track', { fresh: true, duck: false })
          go('drive')
          if (guest.lobby?.trackId === 'random') say(track.name, 2.0)
          sound.play('race_beep')
        },
        onEvents: events => {
          if (session?.role !== 'guest' || session.guest !== guest) return
          handleRaceEvents(
            events,
            guest.myIndex,
            false,
            () => guest.currentSnaps[guest.myIndex]?.nextGate ?? 0,
            () => guest.currentSnaps[guest.myIndex]?.lap ?? 0,
            undefined,
            time => { if (session?.role === 'guest') session.myLastLap = time },
          )
        },
        onDnf: sec => say(`Finish in ${sec}s`, 1.4),
        onResults: standings => {
          if (session?.role !== 'guest' || session.guest !== guest) return
          ui.onlineResults(standings, guest.myIndex, false)
          go('results')
        },
        onError: message => {
          if (!welcomed) {
            joining = false
            guest.close()
            el('busy').hidden = true
            el('busy').textContent = 'Setting up the track…'
            if (fromInvite && !session) openRoom()
            ui.setJoinCode(code)
            ui.setJoinStatus(message)
            return
          }
          if (session?.role === 'guest' && session.guest === guest) leaveOnline(message)
        },
        onClose: reason => {
          if (!welcomed) {
            joining = false
            el('busy').hidden = true
            el('busy').textContent = 'Setting up the track…'
            if (fromInvite && !session) openRoom()
            ui.setJoinCode(code)
            ui.setJoinStatus(reason)
            return
          }
          if (session?.role === 'guest' && session.guest === guest) leaveOnline(reason)
        },
      })
    } catch (err) {
      joining = false
      el('busy').hidden = true
      el('busy').textContent = 'Setting up the track…'
      const msg = err instanceof Error ? err.message : 'Could not join room.'
      if (fromInvite && !session) openRoom()
      ui.setJoinCode(code)
      ui.setJoinStatus(msg)
    }
  }

  function joinRoom(rawCode: string) {
    if (joining) return
    const code = cleanRoomCode(rawCode)
    if (!code) { ui.setJoinStatus('Enter a 6-letter room code from your friend.'); return }
    if (session?.role === 'host' && session.host.lobby.roomCode === code) {
      ui.setJoinStatus('That is already your current room.')
      return
    }
    if (session?.role === 'host' && session.host.lobby.players.length > 1) {
      const others = session.host.lobby.players.length - 1
      ui.confirm({
        title: `Join room ${code}?`,
        message: `Your current room (${others} other ${others === 1 ? 'player' : 'players'}) will be closed.`,
        okLabel: 'Join room',
        onConfirm: () => void connectGuestToRoom(code, false),
      })
      return
    }
    void connectGuestToRoom(code, false)
  }

  function returnToRoom() {
    if (session?.role !== 'host') return
    session.ticker.stop()
    if (session.loadTimer !== null) { clearTimeout(session.loadTimer); session.loadTimer = null }
    session.loading = false
    session.holdPose = null
    session.host.returnToLobby()
    setShowcase(session.host.lobby.players[0]?.cat ?? settings.cat)
    go('lobby')
  }

  function requestBackToRoom() {
    if (session?.role !== 'host') return
    if (ui.screen === 'pause' && session.soloRace) {
      ui.confirm({
        title: 'Leave race?',
        message: 'Your current race progress will be lost.',
        okLabel: 'Back to room',
        onConfirm: () => returnToRoom(),
      })
      return
    }
    returnToRoom()
  }

  function restartSoloRace() {
    if (session?.role !== 'host' || !session.soloRace) return
    session.ticker.stop()
    session.host.returnToLobby()
    session.host.beginLoad()
  }

  function go(screen: UI['screen']) {
    if (screen === 'drive') {
      if (touch.isEditing) touch.closeEditor(false)
      if (ui.confirmOpen) ui.closeConfirm(false)
      if (ui.fsHelpOpen) ui.closeFsHelp()
      if (ui.controlsOpen) ui.closeControls()
      if (ui.settingsOpen) ui.closeSettings()
    }
    ui.go(screen)
    controls.release()
    syncMobileState()
    if (screen === 'menu' || screen === 'lobby') {
      sound.setMusicMode('menu', { duck: false })
    } else if (screen === 'pause') {
      sound.setMusicDuck(true)
    } else if (screen === 'drive' || screen === 'results') {
      sound.setMusicDuck(false)
    }
  }

  function toMenu() {
    if (touch.isEditing) touch.closeEditor(false)
    if (uiRef?.confirmOpen) uiRef.closeConfirm(false)
    closeSessionOnly()
    setRoomQuery(null)
    setShowcase(settings.cat)
    go('menu')
  }

  function requestLeave() {
    if (session?.role === 'host') {
      const others = session.host.lobby.players.length - 1
      const racing = session.host.lobby.phase === 'racing'
      if (others === 0 && !racing) {
        toMenu()
        return
      }
      if (others === 0 && racing) {
        ui.confirm({
          title: 'Leave race?',
          message: 'Your current race progress will be lost.',
          okLabel: 'Leave',
          onConfirm: () => toMenu(),
        })
        return
      }
      ui.confirm({
        title: 'Close room?',
        message: racing
          ? 'Leaving ends the online race for everyone in the room.'
          : `Everyone in the room (${others} other ${others === 1 ? 'player' : 'players'}) will be disconnected.`,
        okLabel: 'Close room',
        onConfirm: () => toMenu(),
      })
      return
    }
    if (session?.role === 'guest') {
      const racing = session.guest.racing
      const code = session.guest.lobby?.roomCode
      ui.confirm({
        title: 'Leave room?',
        message: racing
          ? 'You will leave the online race and a bot will take over your kart.'
          : code
            ? `You will disconnect from room ${code}.`
            : 'You will disconnect from this room.',
        okLabel: 'Leave room',
        onConfirm: () => toMenu(),
      })
      return
    }
    toMenu()
  }

  function back() {
    if (touch.isEditing) touch.closeEditor(false)
    else if (ui.confirmOpen) ui.closeConfirm(false)
    else if (ui.isMusicListOpen) ui.closeMusicList()
    else if (ui.fsHelpOpen) ui.closeFsHelp()
    else if (ui.controlsOpen) ui.closeControls()
    else if (ui.settingsOpen) ui.closeSettings()
    else if (ui.screen === 'drive') go('pause')
    else if (ui.screen === 'pause') go('drive')
    else if (ui.screen === 'lobby') requestLeave()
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

  const ui = new UI(cats, tracks, track, settings, {
    play: () => openRoom(),
    raceAgain: () => { if (session?.role === 'host') session.host.beginLoad() },
    restart: () => restartSoloRace(),
    resume: () => go('drive'),
    menu: requestLeave,
    back,
    settings: s => { apply(s); saveSettings(s) },
    sound: name => sound.play(name),
    joinRoom: code => joinRoom(code),
    lobbyName: name => {
      if (session?.role === 'host') session.host.renameHost(name)
      else if (session?.role === 'guest') session.guest.rename(name)
    },
    lobbyPickCat: id => {
      settings.cat = id
      saveSettings(settings)
      if (session?.role === 'host') session.host.pickHostCat(id)
      else if (session?.role === 'guest') session.guest.pickCat(id)
    },
    lobbyTrack: id => {
      if (session?.role === 'host') {
        settings.track = id
        saveSettings(settings)
        session.host.setTrack(id)
        if (id !== 'random') {
          void ensureTrack(id).then(() => {
            if (session?.role === 'host' && session.host.lobby.phase === 'lobby') {
              setShowcase(session.host.lobby.players[0]?.cat ?? settings.cat)
              showRecordsForLobby(session.host.lobby.trackId)
            }
          })
        } else {
          showRecordsForLobby('random')
        }
      }
    },
    lobbyMaxPlayers: count => { if (session?.role === 'host') session.host.setMaxPlayers(count) },
    lobbyBots: bots => { if (session?.role === 'host') session.host.setBots(bots) },
    lobbyAutoReset: on => { if (session?.role === 'host') session.host.setAutoReset(on) },
    lobbyRetryBroker: () => { if (session?.role === 'host') session.transport.reconnect?.() },
    lobbyAction: () => {
      if (session?.role === 'host') session.host.beginLoad()
      else if (session?.role === 'guest') {
        const id = session.guest.peerId
        const me = session.guest.lobby?.players.find(p => p.id === id)
        session.guest.setReady(!(me?.ready ?? false))
      }
    },
    lobbyKick: playerId => {
      if (session?.role !== 'host') return
      const target = session.host.lobby.players.find(p => p.id === playerId)
      if (!target || target.host || target.ready) return
      const host = session.host
      ui.confirm({
        title: `Kick ${target.name}?`,
        message: `${target.name} will be removed from the room.`,
        okLabel: 'Kick',
        onConfirm: () => {
          if (session?.role === 'host' && session.host === host) host.kickPlayer(playerId)
        },
      })
    },
    lobbyLeave: requestLeave,
    backToRoom: requestBackToRoom,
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
      else requestLeave()
    },
    musicToggle: () => {
      if (settings.master <= 0.001 || settings.music <= 0.001) {
        settings = { ...settings, master: settings.master <= 0.001 ? 1 : settings.master, music: settings.music <= 0.001 ? 0.75 : settings.music }
        ui.syncSettings(settings)
        apply(settings)
        saveSettings(settings)
      }
      sound.toggleMusicPause()
    },
    musicPrev: () => {
      if (settings.master <= 0.001 || settings.music <= 0.001) {
        settings = { ...settings, master: settings.master <= 0.001 ? 1 : settings.master, music: settings.music <= 0.001 ? 0.75 : settings.music }
        ui.syncSettings(settings)
        apply(settings)
        saveSettings(settings)
      }
      sound.prevTrack()
    },
    musicNext: () => {
      if (settings.master <= 0.001 || settings.music <= 0.001) {
        settings = { ...settings, master: settings.master <= 0.001 ? 1 : settings.master, music: settings.music <= 0.001 ? 0.75 : settings.music }
        ui.syncSettings(settings)
        apply(settings)
        saveSettings(settings)
      }
      sound.nextTrack()
    },
    musicSelect: id => {
      if (settings.master <= 0.001 || settings.music <= 0.001) {
        settings = { ...settings, master: settings.master <= 0.001 ? 1 : settings.master, music: settings.music <= 0.001 ? 0.75 : settings.music }
        ui.syncSettings(settings)
        apply(settings)
        saveSettings(settings)
      }
      sound.selectTrack(id)
    },
  })
  uiRef = ui
  ui.setMusicTracks(musicCatalog.tracks)
  sound.setMusicCatalog(musicCatalog)
  sound.onMusicChange(snap => ui.showMusic(snap))
  touch.onTiltStatus(status => ui.setTiltStatus(status))
  syncMobileState()

  // Only pause single-human races on blur; multi-human online races must keep running.
  const pauseIfDriving = () => {
    const solo = session?.role === 'host' && session.soloRace
    if (solo && ui.screen === 'drive' && !options.has('auto') && !isPortraitBlocked()) go('pause')
  }
  addEventListener('blur', pauseIfDriving)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseIfDriving()
      void updateWakeLock(false)
    } else {
      syncMobileState()
    }
  })

  /** The race runs in fixed steps; the picture shows the moment between the last two. */
  const between = (a: KartState, b: KartState, t: number): KartState => ({
    ...b, x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t),
    heading: a.heading + wrapAngle(b.heading - a.heading) * t,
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

    const showcase = ui.screen === 'menu' || ui.screen === 'lobby'
    let statsMe: { kart: KartState; place: number; lap: number } = showcaseRace.racers[0]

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
      if (pressed.reset && ui.screen === 'drive' && !blocked && (session.host.currentRace?.countdown ?? 1) <= 0) session.pendingReset = true
      stepHost()
    }

    if (session?.role === 'host' && session.host.lobby.phase === 'racing' && session.host.currentRace) {
      const hs = session, live = hs.host.currentRace!
      const pausedSolo = hs.soloRace && (ui.screen === 'pause' || blocked)
      if (ui.screen === 'drive' && !pausedSolo) { driveTime += dt; noteTime -= dt }
      const alpha = clamp(hs.clock / STEP, 0, 1), myIndex = hs.host.myIndex
      const shown = live.racers.map((r, i) => between(hs.before[i] ?? r.kart, r.kart, alpha))
      const me = live.racers[myIndex]
      statsMe = me
      lastMeKart = shown[myIndex]
      hs.holdPose = { kart: { ...shown[myIndex], speed: 0, slide: 0, boostTime: 0 }, place: me.place, lap: me.lap }
      if (!pausedSolo) {
        live.racers.forEach((r, i) => {
          const view = views.get(r.cat)!, { lit } = view.update(shown[i], now, dt)
          view.showFur(furLevel(i === myIndex, view))
          shadeKart(view, shown[i])
          if (lit && i === myIndex) sound.play('race_boost')
        })
        chase.update(shown[myIndex], pressed.look, dt)
      }
      gates.update(live.countdown <= 0 && !me.finished ? me.nextGate : null, now, dt)
      chase.camera.updateMatrixWorld()
      sound.update(live.racers.map((r, i) => ({ kart: r.kart, gas: Math.abs(hs.lastInputs[i]?.gas ?? 0) })), tuning.topSpeed, chase.camera, pausedSolo, myIndex)
      const dnfNote = hs.host.dnfSecondsLeft > 0 ? `Finish in ${hs.host.dnfSecondsLeft}s` : ''
      ui.hud(raceToHud(live, myIndex, shown[myIndex], !hs.soloRace), tuning, records, noteTime > 0 ? note : dnfNote, driveTime, touchActive)
    } else if (session?.role === 'host' && session.soloRace && session.host.lobby.phase === 'results' && session.host.currentRace) {
      // Solo finish: keep bots crossing the line and the player cat cruising in the background while results are up.
      const hs = session, live = hs.host.currentRace!
      for (hs.clock += dt; hs.clock >= STEP; hs.clock -= STEP) {
        hs.before = live.racers.map(r => ({ ...r.kart }))
        hs.host.stepPostFinish()
        live.racers.forEach((r, i) => {
          if (Math.hypot(r.kart.x - hs.before[i].x, r.kart.z - hs.before[i].z) > 2) hs.before[i] = { ...r.kart }
        })
      }
      const alpha = clamp(hs.clock / STEP, 0, 1), myIndex = hs.host.myIndex
      const shown = live.racers.map((r, i) => between(hs.before[i] ?? r.kart, r.kart, alpha))
      const me = live.racers[myIndex]
      statsMe = me
      lastMeKart = shown[myIndex]
      live.racers.forEach((r, i) => {
        const view = views.get(r.cat)!
        view.update(shown[i], now, dt)
        view.showFur(furLevel(i === myIndex, view))
        shadeKart(view, shown[i])
      })
      chase.update(shown[myIndex], pressed.look, dt)
      gates.update(null, now, dt)
      chase.camera.updateMatrixWorld()
      sound.update(live.racers.map(r => ({ kart: r.kart, gas: 1 })), tuning.topSpeed, chase.camera, false, myIndex)
      ui.standings(live, me)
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
      // Online results or track-load barrier: keep the finish/grid view instead of falling back to the showcase.
      holdOnline(session.holdPose)
    } else {
      const me = showcaseRace.racers[0]
      statsMe = me
      lastMeKart = me.kart
      const view = views.get(me.cat)!
      view.update(me.kart, now, dt)
      view.showFur(furLevel(true, view))
      shadeKart(view, me.kart)
      chase.showcase(me.kart, ui.screen === 'lobby', now, dt)
      gates.update(null, now, dt)
      chase.camera.updateMatrixWorld()
      sound.update([], tuning.topSpeed, chase.camera, true, 0)
    }

    renderer.render(scene, chase.camera)
    const { triangles, calls } = renderer.info.render
    if (session?.role === 'guest' && !session.guest.racing) session.guest.ping(now * 1000)
    const multiLive = session?.role === 'guest' || (session?.role === 'host' && session.host.lobby.players.length > 1)
    const pingMs = !multiLive ? null : session?.role === 'host' ? 0 : (session?.guest.rttMs ?? 0) > 0 ? session!.guest.rttMs : -1
    stats.update(settings.diagnostics, elapsed, performance.now() - begun, { width: canvas.width, height: canvas.height, quality: settings.quality, triangles, calls }, statsMe, pingMs)
  }

  if (import.meta.env.DEV) Object.assign(window, { nyankart: { get race() { return session?.role === 'host' ? session.host.currentRace : showcaseRace }, get session() { return session }, renderer, scene, camera: chase.camera, ui, views, touch, controls, sound } })
  toMenu()
  for (const v of views.values()) v.root.visible = true // so that all their materials are ready before the first race
  chase.showcase(showcaseRace!.racers[0].kart, false, 0, STEP)
  await renderer.compileAsync(scene, chase.camera)
  toMenu()
  bakeStaticShadows()
  el('loading').hidden = true

  // Auto-join when opened from a friend's invite link (?room=CODE).
  const inviteCode = cleanRoomCode(options.get('room') ?? '')
  if (inviteCode) {
    ui.setJoinCode(inviteCode)
    void connectGuestToRoom(inviteCode, true)
  }

  last = performance.now()
  renderer.setAnimationLoop(frame)
}

main().catch(error => {
  console.error(error)
  el('loading').hidden = false
  el('loading-text').textContent = 'The game could not start. Reload the page, or try another browser with hardware acceleration switched on.'
})
