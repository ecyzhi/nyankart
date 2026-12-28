import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { ChaseCamera } from './game/camera.ts'
import { bytes, json } from './game/files.ts'
import { Controls } from './game/input.ts'
import { type CatLook, loadKart } from './game/kartView.ts'
import { loadRoom, sunlight } from './game/room.ts'
import { Sound } from './game/sound.ts'
import { STEP, stepKart } from './sim/kart.ts'
import { lerp } from './sim/math.ts'
import { autopilot, putBack, startKart, wrongWay } from './sim/track.ts'
import type { KartInput, KartState, KartTuning, TrackData } from './sim/types.ts'
import { createWorld } from './sim/world.ts'

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const options = new URLSearchParams(location.search) // ?cat=ginger, ragdoll or calico; ?auto lets the cat drive itself

async function main() {
  const canvas = el<HTMLCanvasElement>('view')
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1
  const sharpness = Math.min(8, renderer.capabilities.getMaxAnisotropy())

  let loaded = 0
  const jobs = 6, step = <T>(p: Promise<T>) => p.then(v => { el('loading-bar').style.transform = `scaleX(${++loaded / jobs})`; return v })
  const tuningJob = step(json<KartTuning>('data/kart.json')), catsJob = step(json<{ cats: CatLook[] }>('data/cats.json'))
  const [tuning, track, world, room, view] = await Promise.all([
    tuningJob, step(json<TrackData>('data/track.json')), step(bytes('models/room_collision.glb').then(createWorld)), step(loadRoom(sharpness)),
    step(Promise.all([tuningJob, catsJob]).then(([t, { cats }]) => loadKart(cats.find(c => c.id === options.get('cat')) ?? cats[0], t, sharpness))),
    catsJob,
  ])

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0xa9cdea)
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.3
  scene.add(room, view.root, new THREE.HemisphereLight(0xffe8c8, 0xc08a55, 1.7))
  const sun = sunlight(room, Math.min(4096, renderer.capabilities.maxTextureSize))
  scene.add(sun, sun.target)
  const chase = new ChaseCamera(tuning, world), controls = new Controls(canvas), sound = new Sound()

  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
    renderer.setSize(innerWidth, innerHeight, false)
    chase.camera.aspect = innerWidth / innerHeight
  }
  addEventListener('resize', resize)
  resize()

  let kart = startKart(track, tuning), before = { ...kart }, input: KartInput = { gas: 0, steer: 0, drift: false }
  let clock = 0, wrongFor = 0, last = performance.now()

  /** The drive runs in fixed steps; the picture shows the moment between the last two. */
  const between = (a: KartState, b: KartState, t: number): KartState => ({
    ...b, x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), heading: lerp(a.heading, b.heading, t),
    groundPitch: lerp(a.groundPitch, b.groundPitch, t), groundRoll: lerp(a.groundRoll, b.groundRoll, t),
  })

  const frame = (now: number) => {
    const dt = Math.min(0.1, Math.max(0.0001, (now - last) / 1000))
    last = now
    const { look, reset, mute } = controls.frame(dt)
    if (mute) sound.toggle()
    if (reset || kart.y < -5) {
      before = { ...(kart = putBack(track, kart, tuning)) }
      chase.snap()
    }
    for (clock += dt; clock >= STEP; clock -= STEP) {
      before = { ...kart }
      input = options.has('auto') ? autopilot(track, kart) : controls.drive()
      stepKart(kart, input, tuning, world)
    }
    const shown = between(before, kart, clock / STEP)
    const { lit, gas, ratio } = view.update(shown, input, now / 1000, dt)
    sound.update(kart, gas, ratio, lit)
    chase.update(shown, look, dt)
    view.shade(world.groundBelow(shown.x, shown.y + 0.4, shown.z, 9))

    const boosting = kart.boostTime > 0, charge = boosting ? kart.boostTime / tuning.drift.maxBoostTime : Math.min(1, kart.driftTime / tuning.drift.chargeTime)
    el('kmh').textContent = String(Math.round(Math.abs(kart.speed) * 3.6))
    el('boost-bar').style.transform = `scaleX(${charge})`
    el('boost-text').textContent = boosting ? 'boost!' : charge >= 1 ? 'let go to boost' : charge > 0 ? 'charging…' : 'drift to charge a boost'
    wrongFor = wrongWay(track, kart) ? wrongFor + dt : 0
    el('notice').hidden = wrongFor < 1
    el('notice').textContent = 'Wrong way!'
    renderer.render(scene, chase.camera)
  }

  if (import.meta.env.DEV) Object.assign(window, { nyankart: { get kart() { return kart }, renderer, scene, camera: chase.camera } }) // for looking inside while developing
  view.update(kart, input, 0, STEP)
  chase.update(kart, { yaw: 0, pitch: 0, zoom: 0, flip: false }, STEP)
  await renderer.compileAsync(scene, chase.camera)
  el('loading').hidden = true
  el('hud').hidden = false
  last = performance.now()
  renderer.setAnimationLoop(frame)
}

main().catch(error => {
  console.error(error)
  el('loading').hidden = false
  el('loading-text').textContent = 'The game could not start. Reload the page, or try another browser with hardware acceleration switched on.'
})
