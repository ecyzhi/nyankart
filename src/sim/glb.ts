import { MeshoptDecoder } from 'meshoptimizer/decoder'

// Reads just the triangles of a GLB file. Used for collisions, so a server can load them without three.js.
interface Gltf {
  scene?: number
  scenes: { nodes: number[] }[]
  nodes: { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[]
  meshes: { primitives: { attributes: Record<string, number>; indices?: number }[] }[]
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[]
  bufferViews: { byteOffset?: number; byteStride?: number; byteLength: number; extensions?: { EXT_meshopt_compression?: Packed } }[]
}
interface Packed { byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string }
export type Matrix = number[] // 16 numbers, column by column

const multiply = (a: Matrix, b: Matrix): Matrix =>
  Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)] * b[Math.floor(i / 4) * 4 + k], 0))

function local(n: Gltf['nodes'][number]): Matrix {
  if (n.matrix) return n.matrix
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [a, b, c] = n.scale ?? [1, 1, 1], [u, v, t] = n.translation ?? [0, 0, 0]
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0,
    u, v, t, 1,
  ]
}

/** One named thing in a model file, in its own space. */
export interface Part { name: string; vertices: number[]; indices: number[]; matrix: Matrix }

export async function readParts(file: ArrayBuffer): Promise<Part[]> {
  const view = new DataView(file)
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file')
  const jsonLength = view.getUint32(12, true), bin = 20 + jsonLength + 8
  const g: Gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, jsonLength)))
  const parts: Part[] = []
  await MeshoptDecoder.ready
  /** The bytes of a buffer view, unpacked if need be. */
  const data = g.bufferViews.map(v => {
    const p = v.extensions?.EXT_meshopt_compression
    if (!p) return new DataView(file, bin + (v.byteOffset ?? 0), v.byteLength)
    const bytes = new Uint8Array(p.count * p.byteStride)
    MeshoptDecoder.decodeGltfBuffer(bytes, p.count, p.byteStride, new Uint8Array(file, bin + (p.byteOffset ?? 0), p.byteLength), p.mode, p.filter)
    return new DataView(bytes.buffer)
  })

  const visit = (id: number, parent: Matrix) => {
    const n = g.nodes[id], m = multiply(parent, local(n)), vertices: number[] = [], indices: number[] = []
    for (const p of n.mesh === undefined ? [] : g.meshes[n.mesh].primitives) {
      const base = vertices.length / 3, a = g.accessors[p.attributes.POSITION], from = data[a.bufferView]
      const start = a.byteOffset ?? 0, stride = g.bufferViews[a.bufferView].byteStride ?? 12
      if (a.componentType !== 5126) throw new Error('Collision positions must be plain floats')
      for (let i = 0; i < a.count; i++) {
        const [x, y, z] = [0, 4, 8].map(o => from.getFloat32(start + i * stride + o, true))
        vertices.push(x, y, z)
      }
      if (p.indices === undefined) throw new Error('Collision meshes need indices')
      const t = g.accessors[p.indices], of = data[t.bufferView], at = t.byteOffset ?? 0
      for (let i = 0; i < t.count; i++)
        indices.push(base + (t.componentType === 5125 ? of.getUint32(at + i * 4, true) : t.componentType === 5123 ? of.getUint16(at + i * 2, true) : of.getUint8(at + i)))
    }
    if (indices.length) parts.push({ name: (n.name ?? '').replaceAll('.', ''), vertices, indices, matrix: m })
    for (const c of n.children ?? []) visit(c, m)
  }
  for (const id of g.scenes[g.scene ?? 0].nodes) visit(id, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  return parts
}

/** Upright at a place, turned by degrees, and scaled. */
export function stand(x: number, y: number, z: number, yaw: number, scale: [number, number, number]): Matrix {
  const a = (yaw * Math.PI) / 360
  return local({ translation: [x, y, z], rotation: [0, Math.sin(a), 0, Math.cos(a)], scale })
}
