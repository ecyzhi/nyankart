// Turns the models Blender wrote to raw/models into the small ones the game loads, in assets/models:
//   node tools/pack_models.mjs [names]
// Shapes are compressed with meshoptimizer (EXT_meshopt_compression). The fur is stored as one skin with the path its hairs
// take, and the loose hairs as four points each; src/game/fur.ts repeats them on the graphics card.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { MeshoptEncoder } from 'meshoptimizer/encoder'

const RAW = new URL('../raw/models/', import.meta.url), OUT = new URL('../assets/models/', import.meta.url)
await MeshoptEncoder.ready
mkdirSync(OUT, { recursive: true })
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }, TYPE = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }

function open(name) {
  const glb = readFileSync(new URL(name, RAW)), length = glb.readUInt32LE(12), json = JSON.parse(glb.subarray(20, 20 + length)), bin = glb.byteOffset + 28 + length
  const view = v => new Uint8Array(glb.buffer.slice(bin + (v.byteOffset ?? 0), bin + (v.byteOffset ?? 0) + v.byteLength))
  const read = id => {
    const a = json.accessors[id], v = json.bufferViews[a.bufferView], T = TYPE[a.componentType], from = bin + (v.byteOffset ?? 0) + (a.byteOffset ?? 0)
    if (v.byteStride && v.byteStride !== SIZE[a.type] * T.BYTES_PER_ELEMENT) throw new Error(`${name}: did not expect interleaved data`)
    return new T(glb.buffer.slice(from, from + a.count * SIZE[a.type] * T.BYTES_PER_ELEMENT))
  }
  return { json, read, view, bytes: glb.length }
}

/** Collects compressed data and writes it as a GLB. */
class Writer {
  parts = []; views = []; accessors = []; packed = 0; loose = 0
  #store(bytes) {
    const at = this.packed, pad = (4 - (bytes.length % 4)) % 4
    this.parts.push(Buffer.from(bytes), Buffer.alloc(pad))
    this.packed += bytes.length + pad
    return at
  }
  plain(bytes) { return this.views.push({ buffer: 0, byteOffset: this.#store(bytes), byteLength: bytes.length }) - 1 }
  add(bytes, count, accessor, filter = 'NONE', index = false) {
    const stride = bytes.length / count, coded = MeshoptEncoder.encodeGltfBuffer(bytes, count, stride, index ? 'TRIANGLES' : 'ATTRIBUTES', 0)
    this.views.push({
      buffer: 1, byteOffset: this.loose, byteLength: bytes.length, ...(index ? { target: 34963 } : { target: 34962, byteStride: stride }),
      extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: this.#store(coded), byteLength: coded.length, byteStride: stride, count, mode: index ? 'TRIANGLES' : 'ATTRIBUTES', ...(filter === 'NONE' ? {} : { filter }) } },
    })
    this.loose += Math.ceil(bytes.length / 4) * 4
    return this.accessors.push({ bufferView: this.views.length - 1, count, ...accessor }) - 1
  }
  index(I, vertices) {
    const small = vertices <= 65535 ? new Uint16Array(I) : new Uint32Array(I)
    return this.add(new Uint8Array(small.buffer), small.length, { componentType: vertices <= 65535 ? 5123 : 5125, type: 'SCALAR' }, 'NONE', true)
  }
  save(name, json, before) {
    const used = ['EXT_meshopt_compression', 'KHR_mesh_quantization']
    const all = { ...json, accessors: this.accessors, bufferViews: this.views, buffers: [{ byteLength: this.packed }, { byteLength: this.loose, extensions: { EXT_meshopt_compression: { fallback: true } } }],
      extensionsUsed: [...new Set([...(json.extensionsUsed ?? []), ...used])], extensionsRequired: [...new Set([...(json.extensionsRequired ?? []), ...used])] }
    let text = Buffer.from(JSON.stringify(all))
    text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)])
    const head = Buffer.alloc(20), tail = Buffer.alloc(8), total = 28 + text.length + this.packed
    head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8); head.writeUInt32LE(text.length, 12); head.write('JSON', 16)
    tail.writeUInt32LE(this.packed, 0); tail.write('BIN\0', 4)
    writeFileSync(new URL(name, OUT), Buffer.concat([head, text, tail, ...this.parts]))
    console.log(name.padEnd(20), `${(before / 1e6).toFixed(2)} -> ${(total / 1e6).toFixed(2)} MB`)
  }
}

/** Puts triangles and points in the order that packs best. Returns the new triangles and a function that moves point data along. */
function reorder(index, points) {
  const I = new Uint32Array(index), [remap, unique] = MeshoptEncoder.reorderMesh(I, true, true)
  return { index: I, count: unique, move: (data, size) => {
    const out = new data.constructor(unique * size)
    for (let i = 0; i < points; i++) if (remap[i] !== 0xffffffff) for (let k = 0; k < size; k++) out[remap[i] * size + k] = data[i * size + k]
    return out
  } }
}

const bounds = (P, size = 3) => {
  const min = Array(3).fill(Infinity), max = Array(3).fill(-Infinity)
  for (let i = 0; i < P.length; i++) if (i % size < 3) { min[i % size] = Math.min(min[i % size], P[i]); max[i % size] = Math.max(max[i % size], P[i]) }
  return { min: min.map(v => v - 1e-3), max: max.map(v => v + 1e-3) }
}

/** An ordinary model. `exact` keeps every position to the last digit, for the collision mesh. */
function ordinary(name, { exact = false, tolerance = 0.0002, uvBits = 15 } = {}) {
  const { json, read, view, bytes } = open(name), w = new Writer()
  const images = json.images?.map(i => ({ ...i, bufferView: w.plain(view(json.bufferViews[i.bufferView])) }))
  const meshes = json.meshes.map(m => ({ ...m, primitives: m.primitives.map(p => {
    const place = read(p.attributes.POSITION), n = place.length / 3, r = reorder(read(p.indices), n), attributes = {}
    for (const [key, id] of Object.entries(p.attributes)) {
      const size = SIZE[json.accessors[id].type], data = r.move(read(id), size), biggest = data.reduce((a, v) => Math.max(a, Math.abs(v)), 1e-6)
      if (key === 'POSITION' && exact) attributes[key] = w.add(new Uint8Array(data.buffer), r.count, { componentType: 5126, type: 'VEC3', ...bounds(data) })
      else if (key === 'POSITION') attributes[key] = w.add(MeshoptEncoder.encodeFilterExp(data, r.count, 12, Math.min(24, Math.max(12, Math.ceil(Math.log2(biggest / tolerance)) + 1)), 'SharedComponent'), r.count, { componentType: 5126, type: 'VEC3', ...bounds(data) }, 'EXPONENTIAL')
      else if (key === 'NORMAL') {
        const four = new Float32Array(r.count * 4)
        for (let i = 0; i < r.count; i++) four.set(data.subarray(i * 3, i * 3 + 3), i * 4)
        attributes[key] = w.add(MeshoptEncoder.encodeFilterOct(four, r.count, 8, 11), r.count, { componentType: 5122, normalized: true, type: 'VEC3' }, 'OCTAHEDRAL')
      } else if (/^TEXCOORD/.test(key)) attributes[key] = w.add(MeshoptEncoder.encodeFilterExp(data, r.count, 8, uvBits, 'SharedComponent'), r.count, { componentType: 5126, type: 'VEC2' }, 'EXPONENTIAL')
      else throw new Error(`${name}: what is ${key}?`)
    }
    return { ...p, attributes, indices: w.index(r.index, r.count) }
  }) }))
  w.save(name, { ...json, meshes, ...(images ? { images } : {}) }, bytes)
}

const REACH = 0.8 // metres; positions are stored as shares of this
const unit = (v, most) => Math.round(Math.min(1, Math.max(0, v)) * most), short = v => Math.max(-32767, Math.min(32767, Math.round(v * 32767)))
/** How much each of the four stored points (at 0, 1/3, 2/3 and 1 along the hair) counts at t. */
const weights = t => [(1 - 3 * t) * (2 - 3 * t) * (1 - t) / 2, 9 * t * (2 - 3 * t) * (1 - t) / 2, 9 * t * (3 * t - 1) * (1 - t) / 2, t * (3 * t - 1) * (3 * t - 2) / 2]

/** The matrix that finds the four points which come closest to the layers. */
function fit(times) {
  const W = times.map(weights), A = [0, 1, 2, 3].map(i => [0, 1, 2, 3].map(j => W.reduce((s, w) => s + w[i] * w[j], 0)).concat(times.map((_, k) => W[k][i])))
  for (let i = 0; i < 4; i++) {
    const best = [i, i + 1, i + 2, i + 3].filter(r => r < 4).sort((a, b) => Math.abs(A[b][i]) - Math.abs(A[a][i]))[0]
    ;[A[i], A[best]] = [A[best], A[i]]
    A[i] = A[i].map(v => v / A[i][i])
    for (let r = 0; r < 4; r++) if (r !== i) { const f = A[r][i]; A[r] = A[r].map((v, c) => v - f * A[i][c]) }
  }
  return A.map(row => row.slice(4))
}

function fur() {
  const w = new Writer(), meshes = []
  let bytes = 0, worst = 0, sum = 0, checked = 0
  for (const level of ['near', 'far']) {
    const g = open(`cat_fur_${level}.glb`)
    bytes += g.bytes
    for (const m of g.json.meshes) {
      const a = m.primitives[0].attributes, P = g.read(a.POSITION), N = g.read(a.NORMAL), [coat, hair, thin, dots] = [0, 1, 2, 3].map(i => g.read(a[`TEXCOORD_${i}`])), I = g.read(m.primitives[0].indices)
      const height = t => hair[I[t * 3] * 2], heights = [...new Set(Array.from({ length: I.length / 3 }, (_, t) => height(t)))].sort((x, y) => x - y), layers = heights.length
      const faces = heights.map(h => Array.from({ length: I.length / 3 }, (_, t) => t).filter(t => height(t) === h)), each = faces[0].length
      if (faces.some(f => f.length !== each)) throw new Error(`${m.name}: the layers differ`)
      const F = fit(heights), seen = new Map(), index = [], S = [], n8 = [], f8 = []
      for (let c = 0; c < each * 3; c++) { // the same corner in every layer is one hair root
        const at = faces.map(f => I[f[Math.floor(c / 3)] * 3 + (c % 3)]), v = at[0]
        if (at.some(q => Math.abs(coat[q * 2] - coat[v * 2]) + Math.abs(coat[q * 2 + 1] - coat[v * 2 + 1]) > 1e-4)) throw new Error(`${m.name}: the layers are not in the same order`)
        const four = F.map(row => [0, 1, 2].map(k => row.reduce((s, f, l) => s + f * P[at[l] * 3 + k], 0)))
        heights.forEach((h, l) => { const q = weights(h), d = Math.hypot(...[0, 1, 2].map(k => q.reduce((s, x, i) => s + x * four[i][k], 0) - P[at[l] * 3 + k])); worst = Math.max(worst, d); sum += d; checked++ })
        const uv = [coat[v * 2], coat[v * 2 + 1], dots[v * 2], dots[v * 2 + 1]], row = four.flatMap((p, i) => [...p.map(x => short(x / REACH)), short(uv[i])])
        const normal = [0, 1, 2].map(k => Math.round(N[v * 3 + k] * 127)), extra = [unit(hair[v * 2 + 1], 255), unit(thin[v * 2], 255), unit((2 - thin[v * 2 + 1]) / 3, 255)] // the file holds 1 - stretch, as glTF turns the second number of a UV over
        const key = [row, normal, extra].join()
        let to = seen.get(key)
        if (to === undefined) { seen.set(key, (to = seen.size)); S.push(...row); n8.push(...normal, 0); f8.push(...extra, 0) }
        index.push(to)
      }
      const r = reorder(index, seen.size), all = r.move(new Int16Array(S), 16), attributes = {}
      for (let i = 0; i < 4; i++) {
        const four = new Int16Array(r.count * 4)
        for (let v = 0; v < r.count; v++) four.set(all.subarray(v * 16 + i * 4, v * 16 + i * 4 + 4), v * 4)
        attributes[`_HAIR${i}`] = w.add(new Uint8Array(four.buffer), r.count, { componentType: 5122, normalized: true, type: 'VEC4' })
      }
      attributes.NORMAL = w.add(new Uint8Array(r.move(new Int8Array(n8), 4).buffer), r.count, { componentType: 5120, normalized: true, type: 'VEC3' })
      attributes._FUR = w.add(r.move(new Uint8Array(f8), 4), r.count, { componentType: 5121, normalized: true, type: 'VEC4' })
      meshes.push({ name: `${m.name}_${level}`, extras: { layers }, primitives: [{ attributes, indices: w.index(r.index, r.count) }] })
    }
  }
  console.log(`fur: layers are off by ${((sum / checked) * 1000).toFixed(3)} mm on average, ${(worst * 1000).toFixed(2)} mm at most`)

  const t = open('cat_tips.glb') // eight ribbon corners a hair; four points are enough
  bytes += t.bytes
  for (const m of t.json.meshes) {
    const a = m.primitives[0].attributes, P = t.read(a.POSITION), N = t.read(a.NORMAL), U = t.read(a.TEXCOORD_0), way = t.read(a._WAY), n = P.length / 24, attributes = {}
    const order = MeshoptEncoder.reorderPoints(new Float32Array(Array.from({ length: n }, (_, h) => [...P.subarray(h * 24, h * 24 + 3)]).flat()), 3), from = new Uint32Array(n)
    order.forEach((to, h) => (from[to] = h))
    for (let i = 0; i < 4; i++) {
      const four = new Int16Array(n * 4)
      for (let h = 0; h < n; h++) four.set([0, 1, 2].map(k => short(P[from[h] * 24 + i * 6 + k] / REACH)).concat(i < 2 ? short(U[from[h] * 16 + i]) : 0), h * 4)
      attributes[`_HAIR${i}`] = w.add(new Uint8Array(four.buffer), n, { componentType: 5122, normalized: true, type: 'VEC4' })
    }
    const out = new Int8Array(n * 4)
    for (let h = 0; h < n; h++) out.set([0, 1, 2].map(k => Math.round(N[from[h] * 24 + k] * 127)).concat(way[from[h] * 32 + 3] > 0.0013 ? 127 : 0), h * 4) // the last number: is it one of the thicker ear tufts?
    attributes._OUT = w.add(new Uint8Array(out.buffer), n, { componentType: 5120, normalized: true, type: 'VEC4' })
    meshes.push({ name: m.name, primitives: [{ attributes, mode: 0 }] })
  }
  w.save('cat_fur.glb', { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: meshes.map((_, i) => i) }], nodes: meshes.map((m, i) => ({ name: m.name, mesh: i })), meshes }, bytes)
}

const JOBS = { common: () => ordinary('common.glb', { tolerance: 0.0005, uvBits: 13 }), ...Object.fromEntries(['kitchen', 'bedroom', 'attic'].map(n => [`room_${n}`, () => ordinary(`room_${n}.glb`, { tolerance: 0.0005, uvBits: 13 })])), props: () => ordinary('props.glb', { uvBits: 13 }), kart: () => ordinary('kart.glb'), cat: () => ordinary('cat.glb'), cat_wear: () => ordinary('cat_wear.glb'), room: () => ordinary('room.glb', { tolerance: 0.001, uvBits: 13 }), room_collision: () => ordinary('room_collision.glb', { exact: true }), cat_fur: fur }
for (const [name, run] of Object.entries(JOBS))
  if (process.argv.length < 3 || process.argv.includes(name)) existsSync(new URL(name === 'cat_fur' ? 'cat_fur_near.glb' : `${name}.glb`, RAW)) ? run() : console.log(`${name}: not in raw/models, run convert_assets.py first`)
