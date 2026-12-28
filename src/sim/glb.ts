// Reads just the triangles of a GLB file. Used for the collision mesh, so a server can load it without three.js.
interface Gltf {
  scene?: number
  scenes: { nodes: number[] }[]
  nodes: { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[]
  meshes: { primitives: { attributes: Record<string, number>; indices?: number }[] }[]
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[]
  bufferViews: { byteOffset?: number; byteStride?: number }[]
}
type Matrix = number[] // 16 numbers, column by column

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

export function readTriangles(file: ArrayBuffer): { vertices: Float32Array; indices: Uint32Array } {
  const view = new DataView(file)
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file')
  const jsonLength = view.getUint32(12, true), bin = 20 + jsonLength + 8
  const g: Gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, jsonLength)))
  const vertices: number[] = [], indices: number[] = []

  const visit = (id: number, parent: Matrix) => {
    const n = g.nodes[id], m = multiply(parent, local(n))
    for (const p of n.mesh === undefined ? [] : g.meshes[n.mesh].primitives) {
      const base = vertices.length / 3, a = g.accessors[p.attributes.POSITION], av = g.bufferViews[a.bufferView]
      const start = bin + (av.byteOffset ?? 0) + (a.byteOffset ?? 0), stride = av.byteStride ?? 12
      if (a.componentType !== 5126) throw new Error('Collision positions must be plain floats')
      for (let i = 0; i < a.count; i++) {
        const [x, y, z] = [0, 4, 8].map(o => view.getFloat32(start + i * stride + o, true))
        vertices.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14])
      }
      if (p.indices === undefined) throw new Error('Collision meshes need indices')
      const t = g.accessors[p.indices], at = bin + (g.bufferViews[t.bufferView].byteOffset ?? 0) + (t.byteOffset ?? 0)
      for (let i = 0; i < t.count; i++)
        indices.push(base + (t.componentType === 5125 ? view.getUint32(at + i * 4, true) : t.componentType === 5123 ? view.getUint16(at + i * 2, true) : view.getUint8(at + i)))
    }
    for (const c of n.children ?? []) visit(c, m)
  }
  for (const id of g.scenes[g.scene ?? 0].nodes) visit(id, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }
}
