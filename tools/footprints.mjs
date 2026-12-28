// Where things touch the lowest metre and a half, for the plans of make_tracks.mjs --plot. Reads raw/models, writes raw/footprints.json.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
const out = {}
for (const [key, file] of [['living', 'room_collision'], ['kitchen', 'room_kitchen'], ['bedroom', 'room_bedroom'], ['attic', 'room_attic'], ['props', 'props'], ['props', 'common']]) {
  const path = new URL(`../raw/models/${file}.glb`, import.meta.url)
  if (!existsSync(path)) continue
  const b = readFileSync(path), l = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + l)), res = (out[key] ??= {})
  const f = (acc, i, k) => { const a = j.accessors[acc], v = j.bufferViews[a.bufferView]; return b.readFloatLE(28 + l + (v.byteOffset ?? 0) + (a.byteOffset ?? 0) + i * 12 + k * 4) }
  const ix = (acc, i) => { const a = j.accessors[acc], v = j.bufferViews[a.bufferView], o = 28 + l + (v.byteOffset ?? 0) + (a.byteOffset ?? 0); return a.componentType === 5125 ? b.readUInt32LE(o + i * 4) : b.readUInt16LE(o + i * 2) }
  const visit = (n, name) => {
    if (n.mesh === undefined || /Curb|Floor|SM_Walls|Barrier_[0-3]|Rug|^Air|StartLine/.test(n.name)) return
    const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], yaw = Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z)), s = n.scale ?? [1, 1, 1], t = n.translation ?? [0, 0, 0], cells = new Set()
    for (const p of j.meshes[n.mesh].primitives) for (let i = 0; i < j.accessors[p.indices].count; i += 3) {
      const c = [0, 1, 2].map(k => [0, 1, 2].map(q => f(p.attributes.POSITION, ix(p.indices, i + k), q) * s[q] + (q === 1 ? t[1] : 0)))
      if (Math.min(...c.map(v => v[1])) > 1.6 || Math.max(...c.map(v => v[1])) < 0.25) continue
      const long = Math.max(...[0, 1, 2].map(k => Math.hypot(c[k][0] - c[(k + 1) % 3][0], c[k][2] - c[(k + 1) % 3][2], c[k][1] - c[(k + 1) % 3][1]))), steps = Math.max(1, Math.ceil(long / 0.5))
      for (let u = 0; u <= steps; u++) for (let v = 0; v <= steps - u; v++) { const q = k => c[0][k] + ((c[1][k] - c[0][k]) * u + (c[2][k] - c[0][k]) * v) / steps; if (q(1) > 0.25 && q(1) < 1.6) cells.add(`${(Math.round(q(0) * 2) / 2)},${(Math.round(q(2) * 2) / 2)}`) }
    }
    res[name.replaceAll('.', '')] = { at: [t[0], t[2]], yaw: (yaw * 180) / Math.PI, points: [...cells].map(c => c.split(',').map(Number)) }
  }
  j.nodes.forEach(n => visit(n, n.name))
}
writeFileSync(new URL('../raw/footprints.json', import.meta.url), JSON.stringify(out))
