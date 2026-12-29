import * as THREE from 'three'
import { EARS, type Face } from './face.ts'
import { model, url } from './files.ts'

/** The colours of a coat. The pattern picture says where each goes: red marking, green patch, blue white. How light the coat is comes from the shade picture. */
export interface Coat { pattern: string; shade: string; base: string; marking: string; patch: string; white: string }

type Paint = Record<'pattern' | 'shadeMap' | 'base' | 'marking' | 'patchColor' | 'whiteColor', THREE.IUniform>

const data = (path: string) => {
  const t = new THREE.TextureLoader().load(url(path)) // numbers, not a picture: no colour conversion
  t.flipY = false
  t.generateMipmaps = false
  t.minFilter = THREE.LinearFilter
  return t
}

/** A hair is a curve through four points, stored as shares of 0.8 m. Their spare numbers say where on the coat map it grows. */
const HAIR = /* glsl */ `
  attribute vec4 _hair0, _hair1, _hair2, _hair3;
  vec3 alongHair(float t) {
    float a = 1.0 - t, b = 2.0 - 3.0 * t, c = 3.0 * t - 1.0;
    return 0.8 * (_hair0.xyz * (-0.5 * c * b * a) + _hair1.xyz * (4.5 * t * b * a) + _hair2.xyz * (4.5 * t * c * a) + _hair3.xyz * (-0.5 * t * c * b));
  }
`

/** A soft white light that follows the camera and touches only the cats, as in Unreal: the side away from the windows would go dark. */
export const catGlow = { value: 0.34 }
const CAT_LIGHT = /* glsl */ `
  uniform float catGlow;
  vec3 catLight(vec3 n, vec3 toEye) { return vec3(1.0, 0.985, 0.965) * catGlow * clamp(dot(n, normalize(toEye + vec3(-0.15, 0.35, 0.0))) * 0.75 + 0.25, 0.0, 1.0); }
`

/**
 * Unreal's M_CoatLayers: the body repeated in thin layers, with hairs drawn on them as dots that line up into strands.
 * Unreal let every pixel be either hair or gap and smoothed that over several frames; here the layers blend instead.
 */
function furMaterial(paint: Paint, parts: THREE.Texture, face: Face, head: boolean, layers: THREE.IUniform) {
  const m = new THREE.MeshStandardMaterial({ name: 'CatFur', roughness: 0.9, metalness: 0, transparent: true, side: THREE.FrontSide, envMapIntensity: 0.6 })
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, paint, face.uniforms, { catGlow, parts: { value: parts }, layers })
    shader.vertexShader = `attribute vec4 _fur;\nuniform float layers;\nvarying vec2 vSpot, vDots;\nvarying vec4 vFur;\nuniform vec3 wind;\n${HAIR}${EARS}` +
      shader.vertexShader.replace('#include <begin_vertex>', /* glsl */ `
        // every copy of the skin is one layer, from the lowest to the tips
        float H = (float(gl_InstanceID) + 1.0) / layers;
        vec3 transformed = alongHair(H);
        vSpot = vec2(_hair0.w, _hair1.w); vDots = vec2(_hair2.w, _hair3.w); vFur = vec4(H, _fur.xyz);
        ${head ? 'transformed = bendEars(transformed);' : ''}
        transformed += wind * H * H * (1.0 - 0.8 * _fur.y);`)
    shader.fragmentShader = /* glsl */ `
      uniform sampler2D pattern, shadeMap, parts; uniform vec3 base, marking, patchColor, whiteColor;
      varying vec2 vSpot, vDots; varying vec4 vFur;
      ${CAT_LIGHT}
      vec4 rnd(vec2 p) { vec4 q = fract(p.xyxy * vec4(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw) * q.zywx); }
    ` + shader.fragmentShader
      .replace('#include <map_fragment>', /* glsl */ `
        vec4 bare = textureLod(parts, vSpot, 0.0);                        // nothing grows on nose, smile, pads and eyes
        float bareMask = 1.0 - smoothstep(0.22, 0.45, max(bare.r, max(bare.g, bare.b)));
        if (bareMask < 0.02) discard;
        const float CELLS = 1480.0;                                       // hairs across the coat map
        float H = vFur.x, thin = vFur.z, stretch = vFur.w * 3.0 - 1.0;
        vec2 coarseCell = floor(vDots * CELLS * 0.25);
        float dense = CELLS * (thin > rnd(coarseCell + 311.0).x ? 1.35 : 1.0)                         // short fur is fine fur; the two mix where it gets longer
          * exp2(floor(stretch + rnd(coarseCell + 97.0).x));                                          // and hairs keep their size where the coat map is stretched
        float cell = max(length(dFdx(vDots)), length(dFdy(vDots))) * dense;                           // how many hairs share a pixel
        float logCell = log2(max(cell, 1e-4) / 0.34);
        // hairs thinner than a pixel can't be seen: draw them thicker instead, up to four times. Neighbouring patches change size one by one, so nothing pops
        float thicker = exp2(floor(clamp(logCell, 0.0, 2.0) + rnd(floor(vDots * CELLS * 0.0625) + 53.0).x * 0.999));
        float haze = 0.55 * smoothstep(1.7, 2.8, logCell);                                            // and let them melt together with distance, or the coat looks like gravel
        dense /= thicker; cell /= thicker;
        float blur = max(haze, smoothstep(0.55, 1.40, cell));
        // tufts: neighbouring hairs reach the same height, so the coat has soft lumps instead of a mown lawn
        vec2 tq = vDots * 92.0, ti = floor(tq), tf = fract(tq);
        tf = tf * tf * (3.0 - 2.0 * tf);
        float tuft = mix(mix(rnd(ti).x, rnd(ti + vec2(1, 0)).x, tf.x), mix(rnd(ti + vec2(0, 1)).x, rnd(ti + 1.0).x, tf.x), tf.y);
        tuft = clamp((mix(tuft, vFur.y, 0.35) - 0.5) * mix(1.6, 0.65, blur) + 0.5, 0.0, 1.0);          // calmer from afar, or the coat looks like cotton wool
        tuft = mix(0.62, tuft, 0.15);                                    // only a hint of it: Unreal smoothed these lumps over several frames, here they made light coats blotchy
        float hit = 0.0, reach = 0.8, tone = 0.5;
        vec2 at = vSpot;
        // Skip the two crossed hair grids once distance blurs individual strands away.
        if (blur < 0.999) {
          vec2 g = vDots * dense;
          float soft = clamp(cell * 0.6, 0.10, 0.5);
          for (int k = 0; k < 2; k++) {                                   // two crossed grids of hairs
            vec2 q = k == 0 ? g : vec2(0.829 * g.x - 0.559 * g.y, 0.559 * g.x + 0.829 * g.y) * 1.13 + 17.7;
            vec2 id = floor(q);
            vec4 r = rnd(id + float(k) * 91.0);
            vec2 mid = id + 0.5 + (r.xy - 0.5) * 0.44;
            float tall = (0.55 + 0.45 * r.z) * mix(0.50, 1.0, tuft);
            float wide = 0.60 * (1.0 - pow(clamp(H / tall, 0.0, 1.0), 1.7));
            float inside = H < tall ? smoothstep(wide + soft * 0.3, wide * (1.0 - soft), length(q - mid)) : 0.0;
            if (inside > hit) {
              hit = inside; reach = tall; tone = r.w;
              vec2 back = k == 0 ? mid : vec2(0.829 * (mid.x - 17.7) + 0.559 * (mid.y - 17.7), -0.559 * (mid.x - 17.7) + 0.829 * (mid.y - 17.7)) / 1.13;
              at = vSpot + back / dense - vDots;                          // the whole hair takes the colour of its root
            }
          }
        }
        // from afar single hairs are smaller than a pixel: use how much of the skin they would cover at this height
        float cover = clamp(1.30 * pow(clamp(1.0 - H / mix(0.52, 1.0, tuft), 0.0, 1.0), 0.85), 0.0, 1.0);
        float a = mix(hit, cover, blur) * bareMask;
        if (a < 0.02) discard;
        vec2 root = mix(at, vSpot, blur);
        vec4 P = vec4(textureLod(pattern, root, 0.0).rgb, textureLod(shadeMap, root, 0.0).r);
        vec3 look = mix(mix(mix(base, patchColor, P.g), marking, P.r), whiteColor, P.b) * P.a * 1.4;
        float shade = mix(mix(0.30, 0.46, thin), 1.12, pow(clamp(H / mix(reach, 0.85, blur), 0.0, 1.0), 0.80));       // dark between the hairs, light at the tips
        shade *= mix(1.0, mix(0.86, 1.14, tone), (1.0 - 0.6 * blur) * (1.0 - 0.15 * thin)) * mix(0.84, 1.08, tuft);
        diffuseColor = vec4(look * shade * vec3(0.97, 1.0, 1.06), a);      // the floor throws brown light at it, which single hairs hardly show`)
      .replace('#include <normal_fragment_begin>', /* glsl */ `#include <normal_fragment_begin>
        vec3 toEye = normalize(vViewPosition);
        normal = normalize(normalize(vNormal) + 0.45 * (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + 0.35 * toEye);      // light goes round hair`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * catLight(normal, toEye);')
  }
  m.customProgramCacheKey = () => (head ? 'fur-head' : 'fur')
  return m
}

/** Single hairs over the layers: ear tufts and wisps. Each is a ribbon that turns to face the camera. */
function tipMaterial(paint: Paint, face: Face, head: boolean) {
  const m = new THREE.MeshStandardMaterial({ name: 'CatTips', roughness: 0.85, metalness: 0, side: THREE.DoubleSide, envMapIntensity: 0.6 })
  m.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, paint, face.uniforms, { catGlow })
    shader.vertexShader = `attribute vec4 _out;\nvarying vec2 vSpot;\nvarying float vAlong;\nuniform vec3 wind;\n${HAIR}${EARS}` + shader.vertexShader
      .replace('#include <begin_vertex>', /* glsl */ `
        // position.x is how far along the hair, position.y which edge of the ribbon
        vec3 transformed = alongHair(position.x), way = alongHair(position.x + 0.05) - alongHair(position.x - 0.05);
        float width = mix(0.0010, 0.0016, _out.w) * mix(1.0, 0.15, position.x * position.x);
        vSpot = vec2(_hair0.w, _hair1.w); vAlong = position.x;
        ${head ? 'transformed = bendEars(transformed);' : ''}
        transformed += wind * 1.5 * vAlong * vAlong;`)
      .replace('#include <project_vertex>', /* glsl */ `
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        vec3 across = cross(normalize((modelViewMatrix * vec4(way, 0.0)).xyz), normalize(mvPosition.xyz));
        mvPosition.xyz += across / max(length(across), 0.001) * position.y * width * max(1.0, -mvPosition.z * 0.35);      // a little thicker from afar, or they would flicker
        gl_Position = projectionMatrix * mvPosition;`)
    shader.fragmentShader = `uniform sampler2D pattern, shadeMap; uniform vec3 base, marking, patchColor, whiteColor; varying vec2 vSpot; varying float vAlong;\n${CAT_LIGHT}` + shader.fragmentShader
      .replace('#include <map_fragment>', /* glsl */ `
        vec4 P = vec4(textureLod(pattern, vSpot, 0.0).rgb, textureLod(shadeMap, vSpot, 0.0).r);
        diffuseColor.rgb = mix(mix(mix(base, patchColor, P.g), marking, P.r), whiteColor, P.b) * P.a * 1.4 * mix(0.62, 1.10, vAlong) * vec3(0.97, 1.0, 1.06);`)
      .replace('#include <normal_fragment_begin>', /* glsl */ `
        float faceDirection = 1.0;
        vec3 toEye = normalize(vViewPosition);
        vec3 normal = normalize(normalize(vNormal) + 0.45 * (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + 0.35 * toEye), nonPerturbedNormal = normal;`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * catLight(normal, toEye);')
  }
  m.customProgramCacheKey = () => (head ? 'tips-head' : 'tips')
  return m
}

const PARTS = ['Body', 'Head', 'TailA', 'TailB', 'TailC'] as const

type Level = 'near' | 'far'
const LEVELS: Level[] = ['near', 'far']

/** The fur shapes, shared by all cats: many layers for close by, few for rivals further away. */
export class FurCoats {
  readonly parts = data('textures/cats/masks/parts.webp')
  private readonly shapes = new Map<string, { shape: THREE.InstancedBufferGeometry; level: Level; maxLayers: number }>()
  private readonly tips = new Map<string, THREE.InstancedBufferGeometry>()
  private readonly layerUniforms: Record<Level, { value: number }> = { near: { value: 20 }, far: { value: 8 } }
  private readonly maxLayers: Record<Level, number> = { near: 20, far: 8 }
  private tipsEnabled = true
  private readonly dressed: { shells: Record<Level, THREE.Mesh[]>; tips: THREE.Mesh[]; level: Level | 'none' }[] = []

  constructor(file: THREE.Group) {
    const find = (name: string) => {
      const o = file.getObjectByName(name) as THREE.Mesh | undefined
      if (!o) throw new Error(`The fur has no part called ${name}`)
      return o
    }
    const round = new THREE.Sphere(new THREE.Vector3(), 0.8) // big enough for every part
    const ribbon = new THREE.BufferAttribute(new Float32Array([0, 1, 2, 3].flatMap(i => [i / 3, 1, 0, i / 3, -1, 0])), 3)
    for (const p of PARTS) {
      for (const level of LEVELS) {
        const mesh = find(`Fur${p}_${level}`), from = mesh.geometry, layers = Number(mesh.userData.layers)
        if (!layers) throw new Error(`Fur${p}_${level} doesn't say how many layers it has`)
        // One copy of the skin per layer, drawn from the skin outwards so that each blends over the ones below
        const shape = new THREE.InstancedBufferGeometry()
        for (const [name, a] of Object.entries(from.attributes)) shape.setAttribute(name, a as THREE.BufferAttribute)
        shape.setAttribute('position', from.attributes._hair3 as THREE.BufferAttribute) // three.js wants one; the shader works out the real place
        shape.setIndex(from.index)
        shape.instanceCount = layers
        shape.boundingSphere = round
        this.shapes.set(p + level, { shape, level, maxLayers: layers })
        this.maxLayers[level] = layers
        this.layerUniforms[level].value = layers
      }
      // One ribbon per loose hair
      const from = find('Tips' + p).geometry, shape = new THREE.InstancedBufferGeometry()
      shape.setAttribute('position', ribbon)
      shape.setIndex([0, 1, 2].flatMap(i => [0, 1, 2, 2, 1, 3].map(c => i * 2 + c)))
      for (const name of ['_hair0', '_hair1', '_hair2', '_hair3', '_out']) {
        const a = from.attributes[name] as THREE.BufferAttribute
        shape.setAttribute(name, new THREE.InstancedBufferAttribute(a.array, a.itemSize, a.normalized))
      }
      shape.setAttribute('normal', shape.attributes._out) // its first three numbers point away from the body
      shape.instanceCount = from.attributes._hair0.count
      shape.boundingSphere = round
      this.tips.set(p, shape)
    }
  }

  /** Tunes shell layer counts and loose hair ribbons on the fly without recompiling shaders. */
  setDetail(nearLayers: number, farLayers: number, tips: boolean) {
    const counts: Record<Level, number> = {
      near: Math.max(1, Math.min(this.maxLayers.near, Math.round(nearLayers))),
      far: Math.max(1, Math.min(this.maxLayers.far, Math.round(farLayers))),
    }
    this.layerUniforms.near.value = counts.near
    this.layerUniforms.far.value = counts.far
    for (const { shape, level } of this.shapes.values()) shape.instanceCount = counts[level]
    if (this.tipsEnabled !== tips) {
      this.tipsEnabled = tips
      for (const entry of this.dressed) {
        const showTips = entry.level === 'near' && tips
        for (const m of entry.tips) m.visible = showTips
      }
    }
  }

  /** Puts fur on a cat. Its parts move with the body parts they grow on. */
  dress(cat: THREE.Object3D, coat: Coat, face: Face) {
    const color = (c: string) => ({ value: new THREE.Color(c) })
    const paint: Paint = { pattern: { value: data(coat.pattern) }, shadeMap: { value: data(coat.shade) }, base: color(coat.base), marking: color(coat.marking), patchColor: color(coat.patch), whiteColor: color(coat.white) }
    const entry: { shells: Record<Level, THREE.Mesh[]>; tips: THREE.Mesh[]; level: Level | 'none' } = {
      shells: { near: [], far: [] }, tips: [], level: 'none',
    }
    for (const p of PARTS) {
      const skin = cat.getObjectByName(p), head = p === 'Head'
      if (!skin) throw new Error(`The cat has no part called ${p}`)
      for (const level of LEVELS) {
        const { shape } = this.shapes.get(p + level)!
        const mesh = new THREE.Mesh(shape, furMaterial(paint, this.parts, face, head, this.layerUniforms[level]))
        // Near fur receives room shadows; distant rival fur skips shadow sampling because the skin underneath is already shaded.
        mesh.receiveShadow = level === 'near'
        mesh.visible = false
        skin.add(mesh)
        entry.shells[level].push(mesh)
      }
      const tipMesh = new THREE.Mesh(this.tips.get(p)!, tipMaterial(paint, face, head))
      tipMesh.receiveShadow = false
      tipMesh.visible = false
      skin.add(tipMesh)
      entry.tips.push(tipMesh)
    }
    this.dressed.push(entry)
    return (level: Level | 'none') => {
      if (entry.level === level) return
      entry.level = level
      for (const l of LEVELS) for (const mesh of entry.shells[l]) mesh.visible = l === level
      const showTips = level === 'near' && this.tipsEnabled
      for (const mesh of entry.tips) mesh.visible = showTips
    }
  }
}

export const loadFur = async () => new FurCoats(await model('models/cat_fur.glb'))

/** The skin under the fur is darker, except where it is bare: nose, pads, smile and eye rims. */
export function skinUnderFur(m: THREE.MeshStandardMaterial, parts: THREE.Texture, face: Face, head: boolean) {
  m.onBeforeCompile = shader => {
    shader.uniforms.parts = { value: parts }
    shader.uniforms.catGlow = catGlow
    shader.uniforms.ears = face.uniforms.ears
    if (head) shader.vertexShader = EARS + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = bendEars(transformed);')
    shader.fragmentShader = `uniform sampler2D parts;\n${CAT_LIGHT}` + shader.fragmentShader
      .replace('#include <map_fragment>', /* glsl */ `#include <map_fragment>
        vec4 bare = texture2D(parts, vMapUv);
        diffuseColor.rgb *= mix(0.6, 1.0, smoothstep(0.2, 0.5, max(bare.r, max(bare.g, bare.b))));`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * catLight(normal, normalize(vViewPosition));')
  }
  m.customProgramCacheKey = () => (head ? 'skin-head' : 'skin')
}
