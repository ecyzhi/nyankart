import * as THREE from 'three'
import { direction, gatePoint } from '../sim/track.ts'
import type { TrackData } from '../sim/types.ts'

const WIDE = 12.4, HIGH = 4.7

function gate(tint: number) {
  // Unreal's M_Gate, in centimetres across the track and up from the floor
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { time: { value: 0 }, tint: { value: new THREE.Color(tint) }, alpha: { value: 0 }, finish: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 at; varying float depth;
      void main() { at = uv; vec4 v = modelViewMatrix * vec4(position, 1.0); depth = -v.z * 100.0; gl_Position = projectionMatrix * v; }`,
    fragmentShader: /* glsl */ `
      uniform float time, alpha, finish; uniform vec3 tint; varying vec2 at; varying float depth;
      void main() {
        vec2 p = vec2((at.x - 0.5) * 1240.0, at.y * 470.0), q = abs(p) - vec2(370.0, 235.0);
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 190.0;
        float inside = smoothstep(2.0, -2.0, d), edge = smoothstep(11.0, 7.0, abs(d + 9.0)), halo = exp(-abs(d + 9.0) / 26.0) * 0.45, up = p.y / 425.0;
        float veil = inside * (0.07 + 0.20 * exp(d / 95.0) + 0.13 * exp(-up * 5.0));
        veil += inside * 0.05 * smoothstep(0.55, 1.0, sin((up * 3.2 - time * 0.55) * 6.2832));
        vec2 o = (p - vec2(0.0, 262.0 + 5.0 * sin(time * 2.2))) / (1.0 + 0.03 * sin(time * 4.4));
        float pad = min(length((o - vec2(0.0, -20.0)) / vec2(46.0, 36.0)), length((o - vec2(0.0, -36.0)) / vec2(54.0, 24.0))) - 1.0;
        vec2 m = vec2(abs(o.x), o.y);
        float toe = min(length((m - vec2(24.0, 42.0)) / vec2(17.0, 23.0)), length((m - vec2(60.0, 14.0)) / vec2(15.0, 21.0))) - 1.0;
        float paw = smoothstep(0.10, -0.06, min(pad, toe));
        vec2 s = floor(p / 21.0);
        float rim = smoothstep(46.0, 42.0, abs(d + 22.0)) * inside * finish;
        vec3 c = mix(tint * (1.0 + 0.6 * edge), vec3(mod(abs(s.x + s.y), 2.0) > 0.5 ? 0.95 : 0.01), rim);
        float a = max(max(max(edge * 0.92, halo), veil), max(paw * 0.62, rim * 0.80));
        a *= smoothstep(140.0, 620.0, depth) * alpha * smoothstep(0.0, 6.0, p.y + 2.0);
        gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(WIDE, HIGH), material)
  mesh.visible = false
  return mesh
}

/** The see-through paw gate on the next checkpoint, a faint one on the one after, and a green flash on the one just passed. */
export class Gates {
  readonly root = new THREE.Group()
  private readonly now = gate(0xffcf40)
  private readonly next = gate(0xffcf40)
  private readonly flash = gate(0x8cff9f)
  private track!: TrackData
  private seen = -1; private rise = 0; private flashTime = 9

  constructor() {
    this.root.add(this.next, this.now, this.flash)
  }

  use(track: TrackData) {
    this.track = track
    this.seen = -1
    this.flashTime = 9
  }

  private stand(part: THREE.Mesh, number: number) {
    const [x, z] = this.track.gates[number], heading = direction(this.track, gatePoint(this.track, number))
    part.position.set(x, HIGH / 2, z)
    part.rotation.y = Math.atan2(-Math.cos(heading), -Math.sin(heading))
  }

  /** `number` is the player's next checkpoint, or null when there is no race going on. */
  update(number: number | null, time: number, dt: number) {
    const on = number !== null, count = this.track.gates.length
    this.now.visible = this.next.visible = on
    if (!on) this.seen = -1
    else if (number !== this.seen) {
      if (this.seen >= 0) {
        this.stand(this.flash, this.seen)
        this.flashTime = 0
      }
      this.seen = number
      this.rise = 0
      this.stand(this.now, number)
      this.stand(this.next, (number + 1) % count)
      this.now.material.uniforms.finish.value = number === 0 ? 1 : 0
      this.next.material.uniforms.finish.value = number === count - 1 ? 1 : 0
    }
    this.rise = Math.min(1, this.rise + dt * 3)
    this.flashTime += dt
    const t = this.flashTime / 0.45
    this.flash.visible = on && t < 1
    this.flash.scale.setScalar(1 + 0.12 * Math.min(t, 1))
    this.now.material.uniforms.alpha.value = 0.35 + 0.65 * this.rise
    this.next.material.uniforms.alpha.value = 0.35 * this.rise
    this.flash.material.uniforms.alpha.value = 1.2 * Math.max(0, 1 - t)
    for (const g of [this.now, this.next, this.flash]) g.material.uniforms.time.value = time
  }
}
