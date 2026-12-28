import * as THREE from 'three'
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

export async function loadRoom(sharpness: number) {
  const [room, { surfaces }] = await Promise.all([model('models/room.glb'), json<{ surfaces: Record<string, Surface> }>('data/surfaces.json')])
  const done = new Set<THREE.Material>(), floor = oakFloor(sharpness)
  room.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return
    o.castShadow = o.receiveShadow = true
    const m = o.material as THREE.MeshStandardMaterial
    if (m.name === 'R_Oak' && (o.name.startsWith('SM_Floor') || o.parent?.name.startsWith('SM_Floor'))) {
      o.material = floor
      o.castShadow = false
    } else if (!done.has(m)) {
      done.add(m)
      if (surfaces[m.name]) dress(m, surfaces[m.name], sharpness)
    }
    o.matrixAutoUpdate = false
    o.updateMatrix()
  })
  return room
}

/**
 * Afternoon sun through the windows, from the same side as in Unreal's level. Its shadows cover the whole room:
 * walls outside a smaller area would count as sunlit and flicker dark as the kart comes near.
 */
export function sunlight(room: THREE.Object3D, shadowSize: number) {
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
