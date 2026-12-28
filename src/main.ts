import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { ChaseCamera } from './game/camera.ts'
import { bytes, json } from './game/files.ts'
import { Gates } from './game/gates.ts'
import { Controls } from './game/input.ts'
import { catGlow } from './game/fur.ts'
import { type CatLook, loadKarts } from './game/kartView.ts'
import { loadRooms } from './game/room.ts'
import { Sound } from './game/sound.ts'
import { Stats } from './game/stats.ts'
import { loadRecords, loadSettings, saveRecords, saveSettings, type Settings } from './game/store.ts'
import { el, UI } from './game/ui.ts'
import { buildCourse } from './sim/course.ts'
import { readParts } from './sim/glb.ts'
import { STEP } from './sim/kart.ts'
import { lerp } from './sim/math.ts'
import { type Course, createRace, type Entry, putBack, type Race, stepRace } from './sim/race.ts'
import type { KartInput, KartState, KartTuning, TrackPlan } from './sim/types.ts'

const options = new URLSearchParams(location.search) // ?auto lets the player's cat drive itself, for trying things out
const IDLE: KartInput = { gas: 0, steer: 0, drift: false }
const QUALITY = { low: { shadow: 1024, pixels: 0.75 }, medium: { shadow: 2048, pixels: 1 }, high: { shadow: 4096, pixels: 1.5 } }

async function main() {
  const canvas = el<HTMLCanvasElement>('view')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.toneMapping = THREE.NeutralToneMapping
  const sharpness = Math.min(8, renderer.capabilities.getMaxAnisotropy())

  let loaded = 0
  const jobs = 7, step = <T>(p: Promise<T>) => p.then(v => { el('loading-bar').style.transform = `scaleX(${++loaded / jobs})`; return v })
  const tuningJob = step(json<KartTuning>('data/kart.json')), catsJob = step(json<{ cats: CatLook[] }>('data/cats.json'))
  const [tuning, { cats }, { tracks }, solidProps, room, views] = await Promise.all([
    tuningJob, catsJob, step(json<{ tracks: TrackPlan[] }>('data/tracks.json')), step(Promise.all(['props', 'common'].map(n => bytes(`models/${n}.glb`).then(readParts))).then(a => a.flat())), step(loadRooms(sharpness)),
    step(Promise.all([tuningJob, catsJob]).then(([t, c]) => loadKarts(c.cats, t, sharpness))),
  ])

  const scene = new THREE.Scene()
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
  const sun = room.sun, glow = new THREE.PointLight(0xff7a20, 0, 5), gates = new Gates()
  scene.add(room.root, gates.root, ...[...views.values()].map(v => v.root))
  const chase = new ChaseCamera(tuning), controls = new Controls(canvas), sound = new Sound(), stats = new Stats()

  let settings = loadSettings()
  const keepRecords = () => { if (!options.has('auto')) saveRecords(track.id, records) } // a cat driving itself sets no records
  settings.cat = options.get('cat') ?? settings.cat
  settings.track = options.get('track') ?? settings.track
  // --- the track -------------------------------------------------------------------------------------------
  const courses = new Map<string, Course>()
  let track = tracks.find(t => t.id === settings.track) ?? tracks[0], course: Course, records = loadRecords(track.id)
  async function useTrack(next: TrackPlan) {
    const { file } = next.room, [ready, glowOfCats] = await Promise.all([
      courses.get(next.id) ?? bytes(file === 'living' ? 'models/room_collision.glb' : `models/room_${file}.glb`).then(readParts).then(parts => buildCourse(next, tuning, parts, solidProps)),
      room.arrange(next, scene),
    ])
    courses.set(next.id, ready)
    course = ready
    track = next
    settings.track = next.id
    records = loadRecords(next.id)
    chase.world = course.world
    catGlow.value = glowOfCats
    gates.use(next)
  }
  await step(useTrack(track))

  if (!cats.some(c => c.id === settings.cat)) settings.cat = cats[0].id

  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY[settings.quality]?.pixels ?? 1))
    renderer.setSize(innerWidth, innerHeight, false)
    chase.camera.aspect = innerWidth / innerHeight
  }
  const apply = (s: Settings) => {
    settings = s
    const size = Math.min(QUALITY[s.quality]?.shadow ?? 2048, renderer.capabilities.maxTextureSize)
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size)
      sun.shadow.map?.dispose()
      sun.shadow.map = null
    }
    chase.speed = s.cameraSpeed
    chase.viewWidth = s.viewWidth
    sound.volumes = { master: s.master, engine: s.engine, effects: s.effects }
    resize()
  }
  apply(settings)
  addEventListener('resize', resize)

  // --- the race -------------------------------------------------------------------------------------------
  let race: Race, before: KartState[] = [], inputs: KartInput[] = [], clock = 0, driveTime = 0, note = '', noteTime = 0
  const say = (words: string, seconds: number) => { note = words; noteTime = seconds }

  /** The player gets the chosen cat. The rivals are drawn from the others, so with fewer than five they differ from race to race. */
  function setUp(mode: Race['mode'], rivals: boolean) {
    const mine = cats.find(c => c.id === settings.cat)!
    const entries: Entry[] = [{ cat: mine.id, skill: mine.skill, lane: 0, bot: options.has('auto') }]
    if (rivals) {
      const others = cats.filter(c => c !== mine).map(c => ({ c, order: Math.random() })).sort((a, b) => a.order - b.order)
      const count = Math.min(Number(settings.rivalCount) || 5, track.grid.slots.length - 1)
      for (const { c } of others.slice(0, count)) entries.push({ cat: c.id, skill: c.skill, lane: c.lane, bot: true })
    }
    race = createRace(course, entries, mode, settings.rivals === 'none' ? 'normal' : settings.rivals, Date.now())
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

  function start(mode: Race['mode']) {
    setUp(mode, mode === 'race' && settings.rivals !== 'none')
    go('drive')
    if (mode === 'race') sound.play('race_beep')
  }
  function go(screen: UI['screen']) {
    ui.go(screen)
    controls.driving = screen === 'drive'
    controls.release()
  }
  function toMenu() {
    setUp('free', false)
    ui.showRecords(records)
    go('menu')
  }
  function back() {
    if (ui.settingsOpen) ui.closeSettings()
    else if (ui.screen === 'drive') go('pause')
    else if (ui.screen === 'pause') go('drive')
    else if ((ui.screen === 'choose' || ui.screen === 'tracks') && !busy) toMenu()
  }
  let busy = false
  async function pickTrack(id: string) {
    const next = tracks.find(t => t.id === id)
    if (!next || next === track || busy) return
    busy = true
    el('busy').hidden = false
    await new Promise(done => setTimeout(done, 30)) // let the message show: building a track holds everything up for a moment
    try {
      await useTrack(next)
      saveSettings(settings)
      ui.useTrack(next)
      setUp('free', false)
      ui.showRecords(records)
    } finally {
      busy = false
      el('busy').hidden = true
    }
  }
  const ui = new UI(cats, tracks, track, settings, {
    race: () => start('race'), roam: () => start('free'), restart: () => start(race.mode), choose: () => go('choose'), tracks: () => go('tracks'), pickTrack, resume: () => go('drive'), menu: toMenu, back,
    pickCat: id => { settings.cat = id; saveSettings(settings); setUp('free', false) },
    settings: s => { apply(s); saveSettings(s) },
    sound: name => sound.play(name),
  })
  const pauseIfDriving = () => { if (ui.screen === 'drive' && !options.has('auto')) go('pause') }
  addEventListener('blur', pauseIfDriving)
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseIfDriving() })

  function tick() {
    before = race.racers.map(r => ({ ...r.kart }))
    inputs = race.racers.map((r, i) => (i === 0 && !r.bot ? controls.drive() : { gas: 1, steer: r.kart.steer, drift: false }))
    if (ui.screen === 'results' || ui.screen === 'drive') for (const e of stepRace(race, inputs, course)) {
      if (e.type === 'beep') sound.play('race_beep')
      else if (e.type === 'go') { sound.play('race_go'); say('Go!', 1.3) }
      else if (e.type === 'bump') { if (e.racers.includes(0)) sound.play('race_bump', Math.min(1, e.strength / 5)) }
      else if (e.racer !== 0) continue
      else if (e.type === 'gate') { if (race.racers[0].nextGate !== 1) sound.play('race_gate') }
      else if (e.type === 'lap') {
        const record = records.bestLap === 0 || e.time < records.bestLap
        if (record) { records.bestLap = e.time; keepRecords() }
        if (race.racers[0].lap <= track.laps) {
          sound.play('race_lap')
          say(record ? 'New best lap!' : race.racers[0].lap === track.laps ? 'Last lap!' : 'Next lap', 2.2)
        }
      } else {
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

  let last = performance.now()
  function frame(ms: number) {
    const elapsed = ms - last, begun = performance.now()
    const dt = Math.min(0.1, Math.max(0.0001, (ms - last) / 1000)), now = ms / 1000
    last = ms
    const pressed = controls.frame(dt)
    if (pressed.mute) sound.toggle()
    if (pressed.back) back()
    if (pressed.stats) ui.toggleDiagnostics()
    if (ui.menuOpen) {
      if (pressed.menuStep) ui.moveFocus(pressed.menuStep)
      if (pressed.menuPress) ui.press()
    }
    const showcase = ui.screen === 'menu' || ui.screen === 'choose' || ui.screen === 'tracks', running = ui.screen !== 'pause'
    if (pressed.reset && ui.screen === 'drive' && race.countdown <= 0) {
      putBack(race, 0, course)
      before[0] = { ...race.racers[0].kart }
      chase.snap()
    }
    if (running) for (clock += dt; clock >= STEP; clock -= STEP) tick()
    if (ui.screen === 'drive') { driveTime += dt; noteTime -= dt }

    const shown = race.racers.map((r, i) => between(before[i], r.kart, Math.min(1, clock / STEP))), me = race.racers[0]
    if (running) race.racers.forEach((r, i) => {
      const view = views.get(r.cat)!, { lit } = view.update(shown[i], now, dt)
      view.showFur(settings.quality !== 'low' && (i === 0 || view.root.position.distanceTo(chase.camera.position) < 6) ? 'near' : 'far')
      view.shade(course.world.groundBelow(shown[i].x, shown[i].y + 0.4, shown[i].z, 9))
      if (lit && i === 0) sound.play('race_boost')
    })
    if (showcase) chase.showcase(shown[0], ui.screen === 'choose', now, dt)
    else if (running) chase.update(shown[0], pressed.look, dt)
    gates.update(race.mode === 'race' && race.countdown <= 0 && !me.finished && !showcase ? me.nextGate : null, now, dt)
    chase.camera.updateMatrixWorld()
    sound.update(race.racers.map((r, i) => ({ kart: r.kart, gas: Math.abs(inputs[i].gas) })), tuning.topSpeed, chase.camera, showcase || !running)
    if (ui.screen === 'drive') ui.hud(race, me, tuning, records, noteTime > 0 ? note : '', driveTime)
    else if (ui.screen === 'results') ui.standings(race)
    renderer.render(scene, chase.camera)
    const { triangles, calls } = renderer.info.render
    stats.update(settings.diagnostics, elapsed, performance.now() - begun, { width: canvas.width, height: canvas.height, quality: settings.quality, triangles, calls }, me)
  }

  if (import.meta.env.DEV) Object.assign(window, { nyankart: { get race() { return race }, renderer, scene, camera: chase.camera, ui, views } }) // for looking inside while developing
  toMenu()
  for (const v of views.values()) v.root.visible = true // so that all their materials are ready before the first race
  chase.showcase(race!.racers[0].kart, false, 0, STEP)
  await renderer.compileAsync(scene, chase.camera)
  toMenu()
  el('loading').hidden = true
  last = performance.now()
  renderer.setAnimationLoop(frame)
}

main().catch(error => {
  console.error(error)
  el('loading').hidden = false
  el('loading-text').textContent = 'The game could not start. Reload the page, or try another browser with hardware acceleration switched on.'
})
