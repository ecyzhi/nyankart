import * as THREE from 'three'
import { approach, clamp } from '../sim/math.ts'
import type { KartState, KartTuning } from '../sim/types.ts'

const between = (low: number, high: number) => low + (high - low) * Math.random()

/** What a cat's eyes, ears and fur are doing. Its materials read the values straight from here. */
export class Face {
  readonly uniforms = {
    /** Radians each eye looks to the right: left eye, right eye. */
    gaze: { value: new THREE.Vector2() },
    /** 0 open, 1 shut. */
    lids: { value: 0 },
    /** Share of the eye the pupil fills. */
    pupil: { value: 0.7 },
    /** Ear angles in radians: back and outwards, for the left and the right ear. */
    ears: { value: new THREE.Vector4() },
    /** How far the wind pushes the hair tips, metres. */
    wind: { value: new THREE.Vector3() },
  }
  private look = 0; private shut = 0; private back = 0; private side = 0
  private nextBlink = between(1, 4); private blink = 1
  private nextTwitch = between(2, 6); private twitch = 1; private twitchEar = 0
  private squeeze = 0; private bounce = 0

  update(k: KartState, tuning: KartTuning, now: number, dt: number) {
    const u = this.uniforms, speed = clamp(k.speed / tuning.topSpeed, 0, 1.35), boosting = k.boostTime > 0
    // The eyes lead the head into the corner. The one on the outside turns less, or its iris would vanish behind the cheek.
    // Standing about, the cat glances round
    const idle = Math.abs(k.speed) < 0.5 ? 0.55 * Math.sin(now * 0.9) * Math.max(0, Math.sin(now * 0.37)) : 0
    this.look = approach(this.look, clamp(k.steer * 1.15 + idle, -1, 1), dt, 11)
    u.gaze.value.set(this.look * (this.look < 0 ? 0.17 : 0.33), this.look * (this.look < 0 ? 0.33 : 0.17))

    // Blinks now and then, sometimes twice, and squeezes its eyes shut at a hard knock or landing
    this.nextBlink -= dt
    if (this.nextBlink <= 0) {
      this.blink = 0
      this.nextBlink = Math.random() < 0.2 ? 0.28 : between(2.2, 6)
    }
    this.blink = Math.min(1, this.blink + dt / 0.2)
    if (k.bounce > 0.45 && k.bounce > this.bounce + 0.05 && k.driftSide === 0) this.squeeze = 0.3
    this.bounce = k.bounce
    this.squeeze = Math.max(0, this.squeeze - dt)
    this.shut = approach(this.shut, this.squeeze > 0 ? 1 : boosting ? 0.16 : 0, dt, 22) // narrowed against the wind of a boost
    u.lids.value = Math.max(this.shut, Math.sin(this.blink * Math.PI))
    u.pupil.value = approach(u.pupil.value, boosting ? 0.62 : k.driftSide !== 0 ? 0.78 : 0.7, dt, 6)

    // Ears lie back with speed and flat at a knock. Now and then one flicks twice
    this.back = approach(this.back, 0.42 * speed * speed + (this.squeeze > 0 ? 0.5 : 0), dt, 7)
    this.side = approach(this.side, 0.10 * speed + (this.squeeze > 0 ? 0.35 : 0), dt, 7)
    this.nextTwitch -= dt
    if (this.nextTwitch <= 0) {
      this.twitch = 0
      this.twitchEar = Math.random() < 0.5 ? 0 : 1
      this.nextTwitch = between(2.5, 8)
    }
    this.twitch = Math.min(1, this.twitch + dt / 0.38)
    const flick = Math.abs(Math.sin(this.twitch * Math.PI * 2)) * (1 - this.twitch) * 0.55, left = this.twitchEar === 0 ? flick : 0, right = flick - left
    const flutter = speed * speed * 0.035 * Math.sin(now * 31)
    u.ears.value.set(this.back + flutter + left * 0.6, this.side + left, this.back - flutter + right * 0.6, this.side + right)

    // Fur streams backwards and to the outside of a corner, in gusts
    const gust = 0.8 + 0.2 * Math.sin(now * 13) * Math.sin(now * 7.3)
    u.wind.value.set(-0.014 * speed * gust, Math.sin(now * 23) * 0.002 * speed - k.bounce * 0.006, clamp(-k.slide * 0.0009, -0.008, 0.008) + Math.sin(now * 17) * 0.002 * speed)
  }
}

/** Bends the ears of anything that grows on the head. Skin, layers and loose hairs use the same bend, so they stay together. */
export const EARS = /* glsl */ `
  uniform vec4 ears;
  vec3 bendEars(vec3 p) {
    float right = step(0.0, p.z), way = right * 2.0 - 1.0, w = smoothstep(0.33, 0.45, p.y) * smoothstep(0.09, 0.17, abs(p.z));
    vec2 angle = mix(ears.xy, ears.zw, right) * w;
    vec3 base = vec3(0.02, 0.33, 0.20 * way), q = p - base;
    float s = sin(angle.x), c = cos(angle.x);
    q.xy = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
    s = sin(angle.y * way); c = cos(angle.y);
    q.yz = vec2(c * q.y - s * q.z, s * q.y + c * q.z);
    return base + q;
  }
`

/** Unreal's M_CatEye2, plus eyelids: a glossy ball whose iris can wander, with a window and a spark reflected in it. */
export function eyeMaterial(iris: string, lid: string, left: boolean, face: Face) {
  const m = new THREE.MeshPhysicalMaterial({ name: 'CatEye', roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 })
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { gaze: face.uniforms.gaze, lids: face.uniforms.lids, pupil: face.uniforms.pupil, irisColor: { value: new THREE.Color(iris) }, lidColor: { value: new THREE.Color(lid) }, leftEye: { value: left ? 1 : 0 } })
    shader.vertexShader = 'varying vec3 vBall;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBall = position;')
    shader.fragmentShader = /* glsl */ `
      varying vec3 vBall; uniform vec2 gaze; uniform float lids, pupil, leftEye; uniform vec3 irisColor, lidColor;
      float lidShare;
    ` + shader.fragmentShader
      .replace('#include <map_fragment>', /* glsl */ `
        vec3 o = normalize(vBall);                                       // forward, up, right
        float turn = mix(gaze.y, gaze.x, leftEye), sn = sin(turn), cs = cos(turn);
        vec3 n = vec3(o.x * cs + o.z * sn, o.y, o.z * cs - o.x * sn);
        vec2 q = vec2(n.z * (1.0 - 2.0 * leftEye) + 0.018, n.y);         // the iris sits a little towards the nose
        float r = n.x > 0.0 ? length(q) : 2.0 - length(q), w = fwidth(r) + 0.006;
        const float IRIS = 0.915;
        vec3 white = vec3(0.80, 0.78, 0.76) * mix(1.0, 0.45, smoothstep(0.80, 1.0, length(o.yz))), dark = vec3(0.0035, 0.004, 0.006);
        float t = clamp((r - pupil) / (IRIS - pupil), 0.0, 1.0), a = atan(q.y, q.x);
        float fibre = 0.90 + 0.10 * sin(a * 41.0 + 1.7 * sin(a * 9.0)) * (1.0 - t);
        vec3 iris = irisColor * mix(1.55, 0.55, t * t) * fibre * mix(1.45, 0.70, clamp(n.y * 0.8 + 0.5, 0.0, 1.0));
        iris = mix(iris, dark, smoothstep(0.80, 1.0, t) * 0.92);
        vec3 ball = mix(dark, mix(iris, white, smoothstep(IRIS - w, IRIS + w, r)), smoothstep(pupil - w, pupil + w, r));
        // the lids meet a little below the middle, in a gentle curve
        float curve = 0.26 * (1.0 - o.z * o.z) * lids, meet = -0.18 - curve, e = fwidth(o.y) + 0.01;
        float upper = mix(1.15, meet - 0.04, lids), lower = mix(-1.15, meet + 0.04, lids), gap = max(o.y - upper, lower - o.y), seam = min(abs(o.y - upper), abs(o.y - lower));
        lidShare = smoothstep(-e, e, gap);
        float hair = 0.86 + 0.14 * sin(o.z * 95.0 + sin(o.y * 40.0) * 2.0);
        vec3 skin = lidColor * hair * 1.15 * mix(0.12, 1.0, smoothstep(0.02, 0.12, seam));      // darker along the lashes
        diffuseColor.rgb = mix(ball, skin, lidShare);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.9, lidShare);')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= 1.0 - lidShare;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        vec3 V = normalize(vViewPosition), rightWay = normalize(cross((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, V)), upWay = cross(V, rightWay);
        vec3 h = normalize(V + rightWay * -0.30 + upWay * 0.42), h2 = normalize(V + rightWay * 0.26 - upWay * 0.30);
        vec2 d = vec2(dot(normal, rightWay) - dot(h, rightWay), dot(normal, upWay) - dot(h, upWay));
        float window = smoothstep(0.075, 0.050, length(max(abs(d) - vec2(0.055, 0.075), 0.0))), spark = smoothstep(0.075, 0.045, length(normal - h2)) * 0.40;
        totalEmissiveRadiance += diffuseColor.rgb * mix(0.35, 0.45, lidShare) + clamp(window + spark, 0.0, 1.0) * (1.0 - lidShare) * vec3(1.0, 0.98, 0.95);`)
  }
  m.customProgramCacheKey = () => 'eye'
  return m
}
