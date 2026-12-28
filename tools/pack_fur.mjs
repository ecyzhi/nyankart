// Makes the layered fur smaller and puts its layers in drawing order. Run after "convert_assets.py -- fur":
//   node tools/pack_fur.mjs
// Each vertex keeps its place, normal, spot on the coat map (TEXCOORD_0) and hair spot (TEXCOORD_1), and gets one packed
// attribute _FUR: how far up the hair, how tall the coat is around here, how short the fur is, and how far the coat map
// is stretched ((steps + 1) / 3).
import { readFileSync, writeFileSync } from 'node:fs'

for (const level of ['near', 'far']) {
  const file = new URL(`../assets/models/cat_fur_${level}.glb`, import.meta.url), glb = readFileSync(file), length = glb.readUInt32LE(12)
  const old = JSON.parse(glb.subarray(20, 20 + length)), bin = 28 + length
  if (old.extras?.packed) { console.log(level, 'is packed already'); continue }
  const read = id => {
    const a = old.accessors[id], v = old.bufferViews[a.bufferView], size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type], from = bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0)
    if (v.byteStride) throw new Error('did not expect interleaved data')
    const type = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array }[a.componentType]
    return new type(glb.buffer.slice(glb.byteOffset + from, glb.byteOffset + from + a.count * size * type.BYTES_PER_ELEMENT))
  }
  const parts = [], views = [], accessors = []
  let offset = 0
  const add = (data, target, accessor) => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength), pad = (4 - (bytes.length % 4)) % 4
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, target })
    parts.push(bytes, Buffer.alloc(pad))
    offset += bytes.length + pad
    return accessors.push({ bufferView: views.length - 1, ...accessor }) - 1
  }
  const unit = (v, most) => Math.round(Math.min(1, Math.max(0, v)) * most)
  let before = 0, after = 0, triangles = 0
  const meshes = old.meshes.map(m => {
    const p = m.primitives[0], [place, normal, coat, hair, short, dots] = ['POSITION', 'NORMAL', 'TEXCOORD_0', 'TEXCOORD_1', 'TEXCOORD_2', 'TEXCOORD_3'].map(k => read(p.attributes[k])), index = read(p.indices)
    const seen = new Map(), P = [], N = [], C = [], D = [], F = [], renamed = new Uint32Array(place.length / 3)
    for (let i = 0; i < renamed.length; i++) {
      const n = [0, 1, 2].map(k => Math.round(normal[i * 3 + k] * 127)), c = [0, 1].map(k => unit(coat[i * 2 + k], 65535)), d = [0, 1].map(k => unit(dots[i * 2 + k], 65535))
      const f = [unit(hair[i * 2], 255), unit(hair[i * 2 + 1], 255), unit(short[i * 2], 255), unit((2 - short[i * 2 + 1]) / 3, 255)] // the file holds 1 - stretch, as glTF turns the second number of a UV over
      const key = [place[i * 3], place[i * 3 + 1], place[i * 3 + 2], n, c, d, f].join()
      let to = seen.get(key)
      if (to === undefined) {
        seen.set(key, (to = seen.size))
        P.push(place[i * 3], place[i * 3 + 1], place[i * 3 + 2]); N.push(...n, 0); C.push(...c); D.push(...d); F.push(...f)
      }
      renamed[i] = to
    }
    // from the skin outwards, so that every layer blends over the ones below it
    const faces = Array.from({ length: index.length / 3 }, (_, t) => t).sort((a, b) => hair[index[a * 3] * 2] - hair[index[b * 3] * 2] || a - b)
    const I = new (seen.size > 65535 ? Uint32Array : Uint16Array)(faces.flatMap(t => [0, 1, 2].map(k => renamed[index[t * 3 + k]])))
    before += renamed.length; after += seen.size; triangles += faces.length
    const count = seen.size, low = [0, 1, 2].map(k => P.reduce((a, v, i) => (i % 3 === k ? Math.min(a, v) : a), Infinity)), high = [0, 1, 2].map(k => P.reduce((a, v, i) => (i % 3 === k ? Math.max(a, v) : a), -Infinity))
    const N4 = new Int8Array(N)
    const normalId = add(N4, 34962, { componentType: 5120, normalized: true, count, type: 'VEC3' })
    views.at(-1).byteStride = 4
    return { name: m.name, primitives: [{
      attributes: {
        POSITION: add(new Float32Array(P), 34962, { componentType: 5126, count, type: 'VEC3', min: low, max: high }), NORMAL: normalId,
        TEXCOORD_0: add(new Uint16Array(C), 34962, { componentType: 5123, normalized: true, count, type: 'VEC2' }),
        TEXCOORD_1: add(new Uint16Array(D), 34962, { componentType: 5123, normalized: true, count, type: 'VEC2' }),
        _FUR: add(new Uint8Array(F), 34962, { componentType: 5121, normalized: true, count, type: 'VEC4' }),
      },
      indices: add(I, 34963, { componentType: I instanceof Uint32Array ? 5125 : 5123, count: I.length, type: 'SCALAR' }), material: 0,
    }] }
  })
  const body = Buffer.concat(parts)
  const json = { asset: old.asset, extras: { packed: true }, extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'], scene: old.scene, scenes: old.scenes, nodes: old.nodes, meshes, materials: [{ name: 'CatFur', doubleSided: true }], accessors, bufferViews: views, buffers: [{ byteLength: body.length }] }
  let text = Buffer.from(JSON.stringify(json))
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)])
  const head = Buffer.alloc(20), tail = Buffer.alloc(8)
  head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + body.length, 8); head.writeUInt32LE(text.length, 12); head.write('JSON', 16)
  tail.writeUInt32LE(body.length, 0); tail.write('BIN\0', 4)
  writeFileSync(file, Buffer.concat([head, text, tail, body]))
  console.log(level, `${(glb.length / 1e6).toFixed(1)} -> ${((28 + text.length + body.length) / 1e6).toFixed(1)} MB`, `${before} -> ${after} vertices, ${triangles} triangles`)
}
