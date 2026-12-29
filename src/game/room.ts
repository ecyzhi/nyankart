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

/** Dark wood laid in a herringbone. */
const herringbone = () => drawnFloor('herringbone', 0.38, /* glsl */ `
  const float W = 2.2;                                                  // width of a block; its length is four times that
  vec2 q = vec2(vFloor.x + vFloor.y, vFloor.y - vFloor.x) * 0.70711 / W;
  float row = floor(q.y), k = mod(floor(q.x) - row, 8.0);
  bool along = k < 4.0;
  vec2 cell = along ? vec2(floor((q.x - row) / 8.0), row) : vec2(floor(q.x), floor((q.y - floor(q.x) + 4.0) / 8.0) + 40.0);
  vec2 f = along ? vec2(mod(q.x - row, 8.0), fract(q.y)) : vec2(mod(q.y - floor(q.x) + 4.0, 8.0), fract(q.x));
  vec2 size = vec2(4.0, 1.0), e = min(f, size - f) * W;
  float tone = noise1(cell + (along ? 0.0 : 17.0)), soft = max(fwidth(vFloor.x), fwidth(vFloor.y));
  float grain = 0.93 + 0.07 * sin(f.y * 38.0 + sin(f.x * 2.3 + tone * 40.0) * 2.5);
  diffuseColor.rgb = mix(vec3(0.20, 0.085, 0.036), vec3(0.33, 0.155, 0.070), tone) * grain * mix(0.35, 1.0, smoothstep(0.02, 0.07 + soft, min(e.x, e.y)));`)

/** How each kind of cloth or wood is textured in the rooms made for this game: picture, tiling, bump, roughness, strength. */
const STUFF: Record<string, [string, number, number, number, number]> = {
  wood: ['wood', 0.2, 0.5, 0.42, 0.9], wool: ['wool', 0.55, 1.4, 0.95, 0.9], carpet: ['carpet', 0.3, 1.5, 0.96, 0.9],
  linen: ['linen', 0.22, 0.8, 0.9, 0.8], plaster: ['plaster', 0.05, 0.6, 0.92, 0.5], paint: ['paint', 0.1, 0.4, 0.42, 0.35],
}

/** The light of a room. */
interface Look {
  sky: number; sun: [number, number]; from: [number, number, number]; above: number; below: number; fill: number; mirror: number; cats: number
  floor?: () => THREE.Material
  /** Lit at night: these lamps, the mushrooms and the player's headlights. */
  lamps?: [number, number, number][]
}
const LOOKS: Record<string, Look> = {
  living: { sky: 0xa9cdea, sun: [0xffdcae, 5.2], from: [0.675, 0.515, 0.528], above: 0xffe8c8, below: 0xc08a55, fill: 1.7, mirror: 0.3, cats: 0.34 },
  bedroom: { sky: 0x0b1434, sun: [0x86a4ff, 2.0], from: [-0.36, 0.52, 0.77], above: 0x93a2e6, below: 0x5a4a66, fill: 0.8, mirror: 0.08, cats: 0.17, floor: herringbone, lamps: [[-28, 19, -66], [28, 19, -66]] },
  kitchen: { sky: 0xb9def2, sun: [0xfff0d2, 4.6], from: [-0.42, 0.55, 0.72], above: 0xfff8ea, below: 0xb9b4a4, fill: 1.8, mirror: 0.36, cats: 0.32, floor: tiles },
  attic: { sky: 0xa4dcf5, sun: [0xffe9c4, 4.8], from: [0.34, 0.80, 0.50], above: 0xfff4e4, below: 0xc9a98c, fill: 1.8, mirror: 0.28, cats: 0.34, floor: mats },
}

interface Shell { root: THREE.Group; named: Map<string, { object: THREE.Object3D; position: THREE.Vector3; rotation: THREE.Euler }>; box: THREE.Box3 }

/** The rooms and everything in them. A room is fetched when a track first needs it. */
export class Rooms {
  readonly root = new THREE.Group()
  private readonly shells = new Map<string, Promise<Shell>>()
  private readonly props: THREE.Group[]
  private readonly surfaces: Record<string, Surface>
  private readonly sharpness: number
  private readonly sky = new THREE.Color()
  private readonly fill = new THREE.HemisphereLight()
  private readonly lamps = [0, 1].map(() => new THREE.PointLight(0xffb46a, 900, 95, 1.6))
  private readonly mushrooms = [0, 1, 2, 3].map(() => new THREE.PointLight(0xffa552, 260, 38, 1.8))
  private extras = new THREE.Group()
  readonly sun = new THREE.DirectionalLight()
  /** Shines from the player's kart at night. */
  readonly headlight = new THREE.SpotLight(0xfff0cf, 75, 70, 0.6, 0.8, 1)

  constructor(props: THREE.Group[], surfaces: Record<string, Surface>, sharpness: number) {
    this.props = props
    this.surfaces = surfaces
    this.sharpness = sharpness
    for (const group of props) group.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return
      o.castShadow = o.receiveShadow = true
      const m = o.material as THREE.MeshStandardMaterial
      if (surfaces[m.name] && !m.map) dress(m, surfaces[m.name], sharpness)
    })
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(4096, 4096)
    this.sun.shadow.bias = -0.0005
    this.sun.shadow.normalBias = 0.08
    this.headlight.position.set(1.0, 0.75, 0)
    this.headlight.target.position.set(12, -0.6, 0)
    this.root.add(this.extras, this.sun, this.sun.target, this.fill, ...this.lamps, ...this.mushrooms)
  }

  private fetch(file: string) {
    let shell = this.shells.get(file)
    if (!shell) {
      shell = this.build(file)
      shell.catch(() => this.shells.delete(file)) // a lost connection may be back next time
      this.shells.set(file, shell)
    }
    return shell
  }

  private async build(file: string): Promise<Shell> {
    const root = await model(file === 'living' ? 'models/room.glb' : `models/room_${file}.glb`), named: Shell['named'] = new Map(), done = new Set<THREE.Material>()
    const floor = file === 'living' ? oakFloor(this.sharpness) : (LOOKS[file]?.floor ?? mats)()
    for (const object of file === 'living' ? root.children.flatMap(g => g.children) : root.children) named.set(object.name, { object, position: object.position.clone(), rotation: object.rotation.clone() })
    root.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return
      o.castShadow = o.receiveShadow = true
      const m = o.material as THREE.MeshStandardMaterial, stuff = /^S_([a-z]+)_/.exec(m.name)
      if (m.name === 'Floor' || (m.name === 'R_Oak' && o.name.startsWith('SM_Floor'))) {
        o.material = floor
        o.castShadow = false
      } else {
        if (o.name.startsWith('SM_Rug') || o.name === 'Rug' || o.parent?.name === 'Rug') o.castShadow = false // flat rugs lie flush on the floor and cost 73k shadow tris
        if (m.name === 'S_carpet_RugDark') {
          stripFlatBottom(o.geometry, 0.095) // removes the accidental coplanar y=0.09 ring cap that Z-fought with RugLight
          m.polygonOffset = true
          m.polygonOffsetFactor = -1
          m.polygonOffsetUnits = -1
        }
        if (!done.has(m)) {
          done.add(m)
          if (this.surfaces[m.name]) dress(m, this.surfaces[m.name], this.sharpness)
          else if (stuff && STUFF[stuff[1]]) {
            const [picture, tiling, bump, roughness, detailStrength] = STUFF[stuff[1]]
            dress(m, { tint: [m.color.r, m.color.g, m.color.b], detail: `textures/surfaces/${picture}_detail.webp`, normal: `textures/surfaces/${picture}_normal.webp`, tiling, bump, roughness, detailStrength }, this.sharpness)
          }
        }
      }
      o.matrixAutoUpdate = false
      o.updateMatrix()
    })
    return { root, named, box: new THREE.Box3().setFromObject(root) }
  }

  /** Shows the track's room and puts everything where it belongs. Returns how brightly the cats are lit from the camera. */
  async arrange(track: TrackPlan, scene: THREE.Scene) {
    const shell = await this.fetch(track.room.file), look = LOOKS[track.room.file] ?? LOOKS.living, night = !!look.lamps
    for (const other of [...this.root.children]) if (other.userData.shell) this.root.remove(other)
    shell.root.userData.shell = true
    this.root.add(shell.root)
    for (const [name, { object, position, rotation }] of shell.named) {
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
    }
    shell.root.updateMatrixWorld(true)
    scene.background = this.sky.set(look.sky)
    scene.environmentIntensity = look.mirror
    this.sun.color.set(look.sun[0])
    this.sun.intensity = look.sun[1]
    aim(this.sun, shell.box, new THREE.Vector3(...look.from).normalize())
    this.fill.color.set(look.above)
    this.fill.groundColor.set(look.below)
    this.fill.intensity = look.fill
    this.headlight.visible = night
    this.lamps.forEach((l, i) => { l.visible = night; if (look.lamps?.[i]) l.position.set(...look.lamps[i]) })

    // furniture and toys of this track only
    for (const o of this.extras.children) if (o.userData.own) o.traverse(p => { if (p instanceof THREE.Mesh) p.geometry.dispose() })
    this.extras.clear()
    const painted = new Map<string, THREE.Material>(), glowing: THREE.Vector3[] = []
    for (const p of track.props) {
      const from = this.props.map(g => g.getObjectByName(p.model)).find(o => o)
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
    // Track props and kerbs never move during a race, so freeze their transforms once placed.
    for (const child of this.extras.children) child.traverse(o => { o.updateMatrix(); o.matrixAutoUpdate = false })
    this.extras.updateMatrixWorld(true)
    return look.cats
  }
}

export async function loadRooms(sharpness: number) {
  const [props, common, { surfaces }] = await Promise.all([model('models/props.glb'), model('models/common.glb'), json<{ surfaces: Record<string, Surface> }>('data/surfaces.json')])
  return new Rooms([props, common], surfaces, sharpness)
}

/**
 * Sunlight through the windows. Its shadows cover the whole room: walls outside a smaller area would count as sunlit and
 * flicker dark as the kart comes near.
 */
function aim(light: THREE.DirectionalLight, box: THREE.Box3, from: THREE.Vector3) {
  const c = light.shadow.camera
  box.getCenter(light.target.position)
  light.position.copy(light.target.position).addScaledVector(from, 150)
  light.updateMatrixWorld()
  light.target.updateMatrixWorld()
  c.position.copy(light.position)
  c.lookAt(light.target.position)
  c.updateMatrixWorld()
  const seen = box.clone().applyMatrix4(c.matrixWorld.clone().invert())
  ;[c.left, c.right, c.bottom, c.top, c.near, c.far] = [seen.min.x, seen.max.x, seen.min.y, seen.max.y, -seen.max.z - 1, -seen.min.z + 1]
  c.updateProjectionMatrix()
}

/** Drops flat bottom-cap triangles below `maxY` that sit coplanar with the surface underneath (prevents carpet Z-fighting). */
function stripFlatBottom(geometry: THREE.BufferGeometry, maxY: number) {
  const pos = geometry.getAttribute('position'), index = geometry.getIndex()
  if (!pos || !index) return
  const kept: number[] = []
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2)
    if (pos.getY(a) < maxY && pos.getY(b) < maxY && pos.getY(c) < maxY) continue
    kept.push(a, b, c)
  }
  if (kept.length !== index.count) geometry.setIndex(kept)
}
