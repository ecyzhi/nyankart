import * as THREE from 'three'
import { approach, clamp, DEG } from '../sim/math.ts'
import type { KartState, KartTuning } from '../sim/types.ts'
import { eyeMaterial, Face } from './face.ts'
import { model, url } from './files.ts'
import { type Coat, type FurCoats, loadFur, skinUnderFur } from './fur.ts'

export interface CatLook {
  id: string; name: string; coat: string; eyes: [string, string]; lids: [string, string]; portrait: string; mapColor: string; skill: number; lane: number
  fur: Coat
  kart: { paint: string | null; stripe: { color: string; halfWidth: number } | null; hub: string | null; rim: string | null }
}

const FRONT_RADIUS = 0.205, REAR_SHARE = 0.7736

function lacquer(old: THREE.MeshStandardMaterial, color: string | null, stripe: CatLook['kart']['stripe'] = null, simple = false) {
  // On phones, glossy standard paint avoids the extra clearcoat lobe and second environment map lookup across 115k kart triangles per racer.
  const m = simple
    ? new THREE.MeshStandardMaterial({ name: old.name, color: old.color, roughness: 0.2, metalness: 0.08, envMapIntensity: 1.15 })
    : new THREE.MeshPhysicalMaterial({ name: old.name, color: old.color, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.05 })
  if (color) m.color.set(color)
  if (stripe) {
    m.onBeforeCompile = shader => {
      shader.uniforms.stripeColor = { value: new THREE.Color(stripe.color) }
      shader.uniforms.stripeHalf = { value: stripe.halfWidth }
      shader.vertexShader = 'varying float vAcross;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAcross = position.z;')
      shader.fragmentShader = 'varying float vAcross;\nuniform vec3 stripeColor;\nuniform float stripeHalf;\n' + shader.fragmentShader.replace('#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, stripeColor, smoothstep(stripeHalf + 0.003, stripeHalf - 0.003, abs(vAcross)));')
    }
    m.customProgramCacheKey = () => (simple ? 'stripe-std' : 'stripe')
  }
  return m
}

function flame() {
  const shape = new THREE.ConeGeometry(0.13, 0.7, 16, 6, true).translate(0, 0.35, 0)
  return new THREE.Mesh(shape, new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, power: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float time, power; varying float along; varying vec3 facing, eye;
      void main() {
        along = position.y / 0.7;
        vec3 p = position;
        p.xz *= 1.0 + 0.25 * sin(time * 31.0 + along * 9.0 + position.x * 20.0);
        p.xz += along * along * 0.07 * vec2(sin(time * 21.0), cos(time * 27.0));
        p.y *= power;
        vec4 v = modelViewMatrix * vec4(p, 1.0);
        eye = -v.xyz; facing = normalMatrix * normal;
        gl_Position = projectionMatrix * v;
      }`,
    fragmentShader: /* glsl */ `
      uniform float power; varying float along; varying vec3 facing, eye;
      void main() {
        float core = pow(abs(dot(normalize(facing), normalize(eye))), 1.5);
        vec3 c = mix(vec3(1.0, 0.75, 0.25), vec3(1.0, 0.12, 0.01), smoothstep(0.0, 0.8, along));
        gl_FragColor = vec4(c * 1.6, core * pow(1.0 - along, 0.8) * min(power, 1.0));
        #include <colorspace_fragment>
      }`,
  }))
}

/** The soft dark patch under the kart, which is all the shadow it has away from the sun. */
function contactShadow() {
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { strength: { value: 0.6 } },
    vertexShader: 'varying vec2 at; void main() { at = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 at; uniform float strength; void main() { vec2 d = max(abs(at) - 0.45, 0.0) / 0.55; gl_FragColor = vec4(0.03, 0.015, 0.0, strength * pow(max(0.0, 1.0 - length(d)), 1.6)); }',
  })
  return new THREE.Mesh(new THREE.PlaneGeometry(2.7, 2).rotateX(-Math.PI / 2), m)
}

/** One kart with its cat: follows a KartState and adds everything that is only for show (BP_Kart.Animate). */
export class KartView {
  readonly root = new THREE.Group()
  private readonly visual = new THREE.Group()
  private readonly shadowCasters: THREE.Mesh[] = []
  private castingShadow = true
  private readonly part = (name: string) => {
    const o = this.visual.getObjectByName(name)
    if (!o) throw new Error(`The kart or cat has no part called ${name}`)
    o.rotation.order = 'YZX' // turn, then nose up or down, then roll: Unreal's order
    return o
  }
  private readonly face = new Face()
  private lean = 0; private driftAngle = 0; private spin = 0; private power = 0; private seenBoost = 0
  private readonly flames: ReturnType<typeof flame>[]
  /** The light of the boost flames. Only the player's kart carries one: every light slows down all surfaces. */
  private glow: THREE.PointLight | null = null
  private readonly contact = contactShadow()
  private readonly parts

  private readonly tuning: KartTuning
  /** Many layers of fur, few, or none. */
  readonly showFur: (level: 'near' | 'far' | 'none') => void

  constructor(kart: THREE.Group, cat: THREE.Group, look: CatLook, tuning: KartTuning, sharpness: number, furs: FurCoats, simpleMaterials = false) {
    this.tuning = tuning
    this.visual.add(kart)
    kart.getObjectByName('CatSeat')!.add(cat)
    this.root.add(this.visual, this.contact)
    this.root.rotation.order = this.visual.rotation.order = 'YZX'
    const picture = (path: string, set: number) => {
      const t = new THREE.TextureLoader().load(url(path))
      t.colorSpace = THREE.SRGBColorSpace
      t.flipY = false
      t.channel = set
      t.anisotropy = sharpness
      return t
    }
    const coat = picture(look.coat, 1)
    coat.generateMipmaps = false // smaller copies would mix the many small islands of the coat map: white specks along the seams
    coat.minFilter = THREE.LinearFilter
    this.visual.traverse(o => {
      if (!(o instanceof THREE.Mesh)) return
      o.castShadow = o.receiveShadow = true
      const m = o.material as THREE.MeshStandardMaterial, wheel = /^Wheel/.test(o.name) || /^Wheel/.test(o.parent?.name ?? '')
      const body = o.name.startsWith('Body') || o.parent?.name === 'Body'
      if (m.name === 'CatCoat') {
        const skin = m.clone() // every cat is a copy of one model
        skin.map = coat
        skinUnderFur(skin, furs.parts, this.face, o.name === 'Head')
        o.material = skin
      }
      else if (m.name === 'CatEye') o.material = eyeMaterial(look.eyes[o.name === 'EyeL' ? 0 : 1], look.lids[o.name === 'EyeL' ? 0 : 1], o.name === 'EyeL', this.face)
      else if (m.name === 'K_Paint') o.material = wheel ? lacquer(m, look.kart.hub, null, simpleMaterials) : lacquer(m, look.kart.paint, body ? look.kart.stripe : null, simpleMaterials)
      else if (m.name === 'K_Cream') o.material = lacquer(m, null, null, simpleMaterials)
      else if (m.name === 'K_Trim' && body && look.kart.rim) (o.material = m.clone()).color.set(look.kart.rim)
      if (m.name === 'K_Tail' || m.name === 'K_Lamp') m.emissiveIntensity = 0.4 // brighter would bleach the red to pink
      if (m.name === 'CatWhisker') o.castShadow = false
      if (o.castShadow) this.shadowCasters.push(o)
    })
    this.showFur = furs.dress(cat, look.fur, this.face)
    const p = this.part
    // the kart and the cat both have a part called Body
    const catBody = cat.getObjectByName('Head')!.parent!
    catBody.rotation.order = 'YZX'
    this.parts = {
      front: [p('WheelFL'), p('WheelFR')], rear: [p('WheelRL'), p('WheelRR')], steering: p('SteeringWheel'),
      catBody, head: p('Head'), tail: [p('TailA'), p('TailB'), p('TailC')],
    }
    this.flames = ['ExhaustL', 'ExhaustR'].map((name, i) => {
      const f = flame(), side = i ? 1 : -1 // left is -Z
      f.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-0.265, 0.34, 0.05 * side).normalize()) // along the pipe
      p(name).add(f)
      return f
    })
  }

  /** Turns dynamic sun-shadow casting off when room shadows are baked once per track so karts don't freeze shadows on the start grid. */
  setCastShadow(cast: boolean) {
    if (this.castingShadow === cast) return
    this.castingShadow = cast
    for (const m of this.shadowCasters) m.castShadow = cast
  }

  carry(glow: THREE.PointLight | null, headlight: THREE.SpotLight | null) {
    if (headlight) this.visual.add(headlight, headlight.target)
    this.glow = glow
    if (!glow) return
    glow.position.set(-1.1, 0.8, 0)
    this.visual.add(glow)
  }

  /** Puts the soft shadow on the ground; it fades as the kart jumps. */
  shade(ground: number | null) {
    const height = ground === null ? 9 : this.root.position.y - this.tuning.hull.centreHeight - ground
    this.contact.visible = height < 1.5
    this.contact.position.y = -this.tuning.hull.centreHeight - height + 0.025
    this.contact.material.uniforms.strength.value = 0.6 * clamp(1 - height / 1.5, 0, 1)
  }

  update(k: KartState, now: number, dt: number) {
    const t = this.tuning, ratio = clamp(Math.abs(k.speed) / t.topSpeed, 0, 1.3), { front, rear, steering, catBody, head, tail } = this.parts
    this.lean = approach(this.lean, clamp(k.turnRate / t.turnSpeed, -1.2, 1.2) * Math.min(1, ratio * 1.6), dt, 6)
    this.driftAngle = approach(this.driftAngle, k.driftSide * 17, dt, 7)
    this.root.position.set(k.x, k.y, k.z)
    this.root.rotation.y = -k.heading
    this.visual.rotation.set((k.groundRoll - this.lean * 4.5) * DEG, -this.driftAngle * DEG, k.groundPitch * DEG)
    this.visual.position.y = -t.hull.centreHeight + Math.sin(now * 47) * 0.0022 - k.bounce * 0.05

    // True speed would be a smear on any screen: the visible spin levels off near 1.3 turns a second
    const roll = k.speed / FRONT_RADIUS
    this.spin = (this.spin - (roll / (1 + Math.abs(roll) / 8.6)) * dt) % (Math.PI * 2000)
    for (const w of front) w.rotation.set(0, -(k.steer * 27 - this.driftAngle * 1.5) * DEG, this.spin)
    for (const w of rear) w.rotation.z = this.spin * REAR_SHARE
    steering.rotation.set(k.steer * 65 * DEG, 0, -40 * DEG)

    // The cat looks into the corner, leans in and swings its tail
    catBody.rotation.set(this.lean * 8 * DEG, 0, (k.bounce * 5 - k.groundPitch * 0.25) * DEG)
    head.rotation.set(this.lean * 9 * DEG, -(k.steer * 25 - this.driftAngle * 0.5) * DEG, (Math.sin(now * 1.7) * 1.5 - k.bounce * 9) * DEG)
    this.face.update(k, t, now, dt)
    const wag = now * 2.4, pull = this.lean * -16
    tail[0].rotation.x = (-14 + Math.sin(wag) * 5 + pull) * DEG
    tail[1].rotation.x = (-4 + Math.sin(wag - 0.8) * 8 + pull) * DEG
    tail[2].rotation.x = (Math.sin(wag - 1.6) * 12 + pull) * DEG

    // Boost: both exhausts spit fire. It bursts when it lights, and dies down in the last moments
    const lit = k.boostTime > this.seenBoost + 0.02
    if (lit) this.power = 1.6
    this.seenBoost = k.boostTime
    this.power = approach(this.power, k.boostTime > 0 ? Math.min(1, 0.35 + k.boostTime * 2) : 0, dt, 6.5)
    for (const f of this.flames) {
      f.visible = this.power > 0.05
      f.material.uniforms.time.value = now
      f.material.uniforms.power.value = this.power
    }
    if (this.glow) this.glow.intensity = this.power > 0.05 ? this.power * (3 + Math.sin(now * 41) + Math.sin(now * 67) * 0.7) : 0
    return { lit }
  }
}

/** One kart for every cat, all sharing the same shapes. */
export async function loadKarts(looks: CatLook[], tuning: KartTuning, sharpness: number, simpleMaterials = false) {
  const [kart, cat, furs] = await Promise.all([model('models/kart.glb'), model('models/cat.glb'), loadFur()])
  const views = new Map(looks.map(look => [look.id, new KartView(kart.clone(true), cat.clone(true), look, tuning, sharpness, furs, simpleMaterials)]))
  return { views, furs }
}
