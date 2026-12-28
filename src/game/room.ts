import * as THREE from 'three'
import { kerbs } from '../sim/course.ts'
import type { TrackPlan } from '../sim/types.ts'
import { json, model, url } from './files.ts'

interface Surface { tint: [number, number, number]; detail?: string; normal?: string; tiling: number; bump: number; roughness: number; detailStrength: number }

const textures = new THREE.TextureLoader()
function tiled(path: string, tiling: number, color: boolean, sharpness: number) {
  const t = textures.load(url(path))
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(tiling, tiling)
  t.flipY = false
  t.anisotropy = sharpness
  if (color) t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** Unreal's M_Surface: a grey detail picture, stored around middle grey, darkens and lightens a plain tint. */
function dress(m: THREE.MeshStandardMaterial, s: Surface, sharpness: number) {
  m.color.setRGB(...s.tint)
  if (!s.detail || !s.normal) return
  m.roughness = s.roughness
  m.map = tiled(s.detail, s.tiling, true, sharpness)
  m.normalMap = tiled(s.normal, s.tiling, false, sharpness)
  m.normalScale.set(s.bump, -s.bump)
  m.onBeforeCompile = shader => {
    shader.uniforms.detailStrength = { value: s.detailStrength }
    shader.fragmentShader = 'uniform float detailStrength;\n' + shader.fragmentShader.replace('#include <map_fragment>',
      'diffuseColor.rgb *= mix(vec3(1.0), texture2D(map, vMapUv).rgb / 0.214, detailStrength);')
  }
  m.customProgramCacheKey = () => 'surface'
}

/** Unreal's M_OakFloor: long boards laid by world position, no two alike. */
function oakFloor(sharpness: number) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.33, map: tiled('textures/surfaces/wood_detail.webp', 1, true, sharpness) })
  m.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 vFloor;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFloor = (modelMatrix * vec4(position, 1.0)).xz;')
    shader.fragmentShader = 'varying vec2 vFloor;\n' + shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
      vec2 size = vec2(24.0, 2.7), q = vFloor / size;
      float row = floor(q.y);
      q.x += fract(sin(row * 12.9898) * 43758.5453) * 7.0;
      vec2 id = vec2(floor(q.x), row);
      vec3 r = fract(sin(vec3(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)), dot(id, vec2(419.2, 371.9)))) * 43758.5453);
      vec2 f = fract(q), e = min(f, 1.0 - f) * size;
      vec2 at = vFloor / vec2(15.0, 7.6);
      vec3 grain = textureGrad(map, at + r.xy * 9.0, dFdx(at), dFdy(at)).rgb / 0.214;
      vec3 tone = mix(vec3(0.36, 0.170, 0.066), vec3(0.56, 0.300, 0.130), r.z) * mix(0.86, 1.10, r.x);
      float soft = max(fwidth(vFloor.x), fwidth(vFloor.y));
      float gap = smoothstep(0.006, 0.032 + soft, min(e.x, e.y));
      diffuseColor.rgb = tone * mix(vec3(1.0), grain, 0.9) * mix(0.16 + min(0.6, soft * 6.0), 1.0, gap);`)
  }
  return m
}

/** Floors drawn by position: glossy kitchen tiles, or soft puzzle mats. `code` sets a colour for the point vFloor. */
function drawnFloor(name: string, roughness: number, code: string) {
  const m = new THREE.MeshStandardMaterial({ roughness })
  m.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec2 vFloor;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFloor = (modelMatrix * vec4(position, 1.0)).xz;')
    shader.fragmentShader = `varying vec2 vFloor;
      float noise1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      ` + shader.fragmentShader.replace('#include <map_fragment>', code)
  }
  m.customProgramCacheKey = () => name
  return m
}
const tiles = () => drawnFloor('tiles', 0.22, /* glsl */ `
  vec2 q = vFloor / 6.0, id = floor(q), f = abs(fract(q) - 0.5) * 6.0;
  float soft = max(fwidth(vFloor.x), fwidth(vFloor.y)), joint = smoothstep(2.90 - soft, 2.94 + soft, max(f.x, f.y));
  vec3 tile = mod(id.x + id.y, 2.0) > 0.5 ? vec3(0.80, 0.77, 0.70) : vec3(0.22, 0.42, 0.50);
  diffuseColor.rgb = mix(tile * (0.93 + 0.1 * noise1(id)), vec3(0.52, 0.50, 0.46), joint * 0.8);`)
const mats = () => drawnFloor('mats', 0.85, /* glsl */ `
  // every edge carries knobs that reach into the neighbour, as on puzzle mats
  vec2 q = vFloor / 12.0;
  vec2 bend = vec2(sin(q.y * 25.1327), sin(q.x * 25.1327));
  bend *= 0.032;
  vec2 g = q + bend, id = floor(g), f = (0.5 - abs(fract(g) - 0.5)) * 12.0;
  float soft = max(fwidth(vFloor.x), fwidth(vFloor.y)), pick = mod(id.x + 2.0 * id.y, 4.0);
  vec3 mat = pick < 0.5 ? vec3(0.62, 0.78, 0.80) : pick < 1.5 ? vec3(0.86, 0.74, 0.48) : pick < 2.5 ? vec3(0.80, 0.56, 0.52) : vec3(0.60, 0.74, 0.52);
  diffuseColor.rgb = mat * mix(0.55, 1.0, smoothstep(0.03, 0.10 + soft, min(f.x, f.y))) * (0.96 + 0.06 * noise1(floor(vFloor * 9.0)));`)

/** Light and colours of a place. Colours are [red, green, blue] in linear light, or hex for lights. */
interface Look {
  sky: number; sun: [number, number]; above: number; below: number; fill: number; mirror: number; cats: number
  floor: 'oak' | 'tiles' | 'mats'; colors?: Record<string, number>
  /** Lit at night: the lamp, the mushrooms and the player's headlights. */
  lamps?: boolean
}
const LOOKS: Record<string, Look> = {
  day: { sky: 0xa9cdea, sun: [0xffdcae, 5.2], above: 0xffe8c8, below: 0xc08a55, fill: 1.7, mirror: 0.3, cats: 0.34, floor: 'oak' },
  night: { sky: 0x0a1230, sun: [0x7f9dff, 1.5], above: 0x8c9be0, below: 0x4a3a55, fill: 0.5, mirror: 0.07, cats: 0.13, floor: 'oak', lamps: true },
  kitchen: { sky: 0xb9def2, sun: [0xfff0d2, 4.4], above: 0xfff8ea, below: 0xa9b8b4, fill: 1.9, mirror: 0.38, cats: 0.32, floor: 'tiles', colors: { R_Wall: 0xe6efe2, R_Linen: 0xf4d58a, R_WoolCream: 0xd9574a } },
  playroom: { sky: 0xa4dcf5, sun: [0xffe6bd, 4.6], above: 0xfff4e4, below: 0xc9a98c, fill: 1.9, mirror: 0.28, cats: 0.34, floor: 'mats', colors: { R_Wall: 0xa9d3e8, R_Linen: 0xffc861, R_White: 0xfffaf0 } },
}

/** The room and everything in it. One set of furniture serves all tracks: it is moved, hidden and lit for each. */
export class Room {
  readonly root = new THREE.Group()
  private readonly named = new Map<string, { object: THREE.Object3D; position: THREE.Vector3; rotation: THREE.Euler }>()
  private readonly floors: Record<Look['floor'], THREE.Material>
  private readonly floor: THREE.Mesh
  private readonly materials = new Map<string, { material: THREE.MeshStandardMaterial; color: THREE.Color }>()
  private readonly props: THREE.Group
  private readonly sky = new THREE.Color()
  private readonly fill = new THREE.HemisphereLight()
  private readonly lamp = new THREE.PointLight(0xffb46a, 2600, 130, 1.7)
  private readonly mushrooms = [0, 1, 2, 3].map(() => new THREE.PointLight(0xffa552, 260, 38, 1.8))
  private extras = new THREE.Group()
  readonly sun: THREE.DirectionalLight
  /** Shines from the player's kart at night. */
  readonly headlight = new THREE.SpotLight(0xfff0cf, 75, 70, 0.6, 0.8, 1)

  constructor(room: THREE.Group, props: THREE.Group, surfaces: Record<string, Surface>, sharpness: number) {
    this.props = props
    this.floors = { oak: oakFloor(sharpness), tiles: tiles(), mats: mats() }
    let floor: THREE.Mesh | undefined
    for (const group of room.children) for (const object of group.children) this.named.set(object.name, { object, position: object.position.clone(), rotation: object.rotation.clone() })
    room.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return
      o.castShadow = o.receiveShadow = true
      const m = o.material as THREE.MeshStandardMaterial
      if (m.name === 'R_Oak' && o.name.startsWith('SM_Floor')) {
        floor = o
        o.castShadow = false
      } else if (!this.materials.has(m.name)) {
        if (surfaces[m.name]) dress(m, surfaces[m.name], sharpness)
        this.materials.set(m.name, { material: m, color: m.color.clone() })
      }
      o.matrixAutoUpdate = false
      o.updateMatrix()
    })
    if (!floor) throw new Error('The room has no floor')
    this.floor = floor
    props.traverse(o => { if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true })
    this.sun = sunlight(room, 4096)
    this.headlight.position.set(1.0, 0.75, 0)
    this.headlight.target.position.set(12, -0.6, 0)
    this.lamp.position.set(25, 24, -66)
    this.root.add(room, this.extras, this.sun, this.sun.target, this.fill, this.lamp, ...this.mushrooms)
  }

  /** Puts everything where this track wants it. Returns how brightly the cats are lit from the camera. */
  arrange(track: TrackPlan, scene: THREE.Scene) {
    const look = LOOKS[track.look] ?? LOOKS.day, night = !!look.lamps
    for (const [name, { object, position, rotation }] of this.named) {
      const to = track.room.move[name]
      object.visible = !track.room.hide.includes(name) && !(track.curbs && name.startsWith('SM_Curb'))
      object.position.copy(position)
      object.rotation.copy(rotation)
      if (to) {
        object.position.x = to.at[0]
        object.position.z = to.at[1]
        object.rotation.set(0, THREE.MathUtils.degToRad(to.yaw), 0)
      }
      object.updateMatrix()
      object.updateMatrixWorld(true)
    }
    this.floor.material = this.floors[look.floor]
    for (const [name, { material, color }] of this.materials) {
      const other = look.colors?.[name]
      if (other === undefined) material.color.copy(color)
      else material.color.set(other)
    }
    scene.background = this.sky.set(look.sky)
    scene.environmentIntensity = look.mirror
    this.sun.color.set(look.sun[0])
    this.sun.intensity = look.sun[1]
    this.fill.color.set(look.above)
    this.fill.groundColor.set(look.below)
    this.fill.intensity = look.fill
    this.lamp.visible = this.headlight.visible = night

    // furniture and toys of this track only
    for (const o of this.extras.children) if (o.userData.own) o.traverse(p => { if (p instanceof THREE.Mesh) p.geometry.dispose() })
    this.extras.clear()
    const painted = new Map<string, THREE.Material>(), glowing: THREE.Vector3[] = []
    for (const p of track.props) {
      const from = this.props.getObjectByName(p.model)
      if (!from) throw new Error(`There is no prop called ${p.model}`)
      const o = from.clone(true)
      o.position.set(...p.at)
      o.rotation.set(0, THREE.MathUtils.degToRad(p.yaw), 0)
      o.scale.setScalar(p.scale ?? 1)
      if (p.color) o.traverse(q => {
        if (!(q instanceof THREE.Mesh) || (q.material as THREE.Material).name !== 'Main') return
        const key = p.color!
        if (!painted.has(key)) painted.set(key, Object.assign((q.material as THREE.MeshStandardMaterial).clone(), { color: new THREE.Color(key) }))
        q.material = painted.get(key)!
      })
      if (p.model === 'Mushroom') glowing.push(new THREE.Vector3(p.at[0], 3.6 * (p.scale ?? 1) + 1.6, p.at[2]))
      this.extras.add(o)
    }
    this.mushrooms.forEach((l, i) => { l.visible = night; l.intensity = glowing[i] ? 260 : 0; if (glowing[i]) l.position.copy(glowing[i]) })
    if (track.curbs) {
      const k = kerbs(track), group = new THREE.Group()
      group.userData.own = true
      ;[k.first, k.second].forEach((index, i) => {
        const shape = new THREE.BufferGeometry()
        shape.setAttribute('position', new THREE.BufferAttribute(k.positions, 3))
        shape.setAttribute('normal', new THREE.BufferAttribute(k.normals, 3))
        shape.setIndex(index)
        const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color: track.curbs![i], roughness: 0.42 }))
        mesh.receiveShadow = true
        group.add(mesh)
      })
      this.extras.add(group)
    }
    return look.cats
  }
}

export async function loadRoom(sharpness: number) {
  const [room, props, { surfaces }] = await Promise.all([model('models/room.glb'), model('models/props.glb'), json<{ surfaces: Record<string, Surface> }>('data/surfaces.json')])
  return new Room(room, props, surfaces, sharpness)
}

/**
 * Afternoon sun through the windows, from the same side as in Unreal's level. Its shadows cover the whole room:
 * walls outside a smaller area would count as sunlit and flicker dark as the kart comes near.
 */
function sunlight(room: THREE.Object3D, shadowSize: number) {
  const light = new THREE.DirectionalLight(0xffdcae, 5.2), from = new THREE.Vector3(0.675, 0.515, 0.528)
  const box = new THREE.Box3().setFromObject(room), c = light.shadow.camera
  box.getCenter(light.target.position)
  light.position.copy(light.target.position).addScaledVector(from, 150)
  light.updateMatrixWorld()
  light.target.updateMatrixWorld()
  c.position.copy(light.position)
  c.lookAt(light.target.position)
  c.updateMatrixWorld()
  const seen = box.clone().applyMatrix4(c.matrixWorld.clone().invert())
  ;[c.left, c.right, c.bottom, c.top, c.near, c.far] = [seen.min.x, seen.max.x, seen.min.y, seen.max.y, -seen.max.z - 1, -seen.min.z + 1]
  light.castShadow = true
  light.shadow.mapSize.set(shadowSize, shadowSize)
  light.shadow.bias = -0.0005
  light.shadow.normalBias = 0.08
  return light
}
