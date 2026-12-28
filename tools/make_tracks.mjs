// Makes assets/data/tracks.json: every track's route, checkpoints, starting grid, furniture and look.
//   node tools/make_tracks.mjs [--plot folder]
// A route is a handful of points [x, z] in driving order; it becomes a smooth loop with a point about every two metres.
// The finish line stands on point 9, so the first control point must lie on a straight of 40 m or more.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const DATA = new URL('../assets/data/', import.meta.url), r = v => +v.toFixed(3)
const first = JSON.parse(readFileSync(new URL('track.json', DATA)))
const SPACING = 2.03, HALF = 5.2
/** A prop on the road, `metres` past the finish line, turned the way of the race. */
const on = (model, metres, more = {}) => ({ model, along: metres, ...more })
const p = (model, x, z, yaw = 0, more = {}) => ({ model, at: [x, more.y ?? 0, z], yaw, ...(more.scale ? { scale: more.scale } : {}), ...(more.color ? { color: more.color } : {}) })

/** From wall to wall: left, right, back, front. */
const BOUNDS = { living: [-92, 92, -76, 66], bedroom: [-82, 82, -76, 78], kitchen: [-95, 95, -70, 76], attic: [-96, 96, -62, 62] }

export const DEFS = [
  {
    id: 'night', name: 'Midnight Prowl', place: 'Bedroom at night', room: 'bedroom', curbs: ['#8a6bff', '#f6eeff'],
    route: [[-36, 64], [-10, 65], [18, 65], [44, 60], [60, 44], [61, 26], [53, 13], [51, -1], [57, -16], [60, -34], [50, -50], [28, -54], [0, -54], [-28, -54], [-50, -50], [-54, -32], [-38, -20], [-14, -20], [6, -21], [19, -15], [20, -2], [8, 7], [-20, 4], [-44, 6], [-58, 20], [-64, 38], [-54, 56]],
    props: [on('Ramp', 30, { color: '#5b4bd6' }), p('Mushroom', 8, 28), p('Mushroom', 28, -24, 0, { scale: 0.9 }), p('Mushroom', -28, -36, 0, { scale: 0.8 }), p('Mushroom', 72, 6, 0, { scale: 0.8 }),
      p('Slipper', -22, 30, 25, { color: '#d9574a' }), p('Slipper', -15, 35, 48, { color: '#d9574a' }), p('Books', 34, 34, 20), p('Books', 28, 40, -30, { scale: 0.9 }), p('SM_ToyBlock', 2, 40, 20), p('Mug', -36, -8, 40, { color: '#ffc727' }), p('Ball', -70, -62, 0, { scale: 0.9 }), p('BrickStack', 70, -62, 30), p('Books', -4, -36, 80)],
  },
  {
    id: 'kitchen', name: 'Kitchen Dash', place: 'Kitchen', room: 'kitchen', curbs: ['#1f5fa8', '#ffd34d'],
    route: [[62, -48], [34, -48.5], [6, -48.5], [-22, -48], [-50, -49], [-74, -44], [-83, -26], [-82, 0], [-82, 28], [-79, 50], [-62, 62], [-38, 62], [-14, 62], [4, 57], [10, 46], [2, 35], [-12, 34], [-26, 38], [-44, 38], [-60, 32], [-64, 14], [-52, -2], [-30, -10], [-6, -8], [20, -7], [48, -7], [72, -8], [83, -22], [80, -40]],
    props: [on('Ramp', 160, { color: '#e0a868' }), on('BoxTunnel', 497, { color: '#e8493f' }),
      p('Chair', -46, 20, 180, { color: '#d9574a' }), p('Chair', -30, 20, 176, { color: '#3f9fb8' }), 
      p('CerealA', -36, -30, 20, { color: '#d8392f' }), p('CerealB', -28, -27, -12, { color: '#7a4bc8' }), p('Milk', -42, -26, 30), p('Mug', -50, -30, 60, { color: '#ffc727' }), p('Sugar', -20, -32), p('Orange', -60, -28), p('Orange', -63, -25), p('Apple', -56, -24),
      p('RollingPin', -14, 14, 14, { color: '#d8392f' }), p('Orange', -34, 5), p('Apple', -30, 8), p('Milk', 14, 70, 20), p('CerealB', -88, 70, 40, { color: '#4bae5a' }), p('Orange', 4, 10), p('Sugar', 60, 3, 30), p('Apple', 86, 4)],
  },
  {
    id: 'playroom', name: 'Toy Box Rally', place: 'Attic playroom', room: 'attic', curbs: ['#ffb400', '#22a7a0'],
    route: [[-52, 48], [-22, 48], [8, 48], [38, 48], [64, 46], [80, 34], [80, 14], [64, 8], [48, 18], [30, 26], [12, 18], [10, -2], [24, -14], [46, -14], [70, -14], [82, -28], [73, -42], [52, -45], [24, -45], [-4, -44], [-20, -34], [-19, -14], [-12, 6], [-15, 18], [-25, 24], [-36, 18], [-39, 4], [-40, -12], [-45, -32], [-62, -44], [-80, -34], [-82, -10], [-82, 16], [-74, 38]],
    props: [on('Ramp', 66, { color: '#e8493f' }), on('Arch', 275), on('Arch', 372),
      p('Tipi', -66, -10, 200, { color: '#e8604c' }), p('ToyChest', 89.5, -5, -90, { color: '#2f7fd1', scale: 0.8 }), p('Rings', 62, 28), p('Ball', -66, 22), p('BrickStack', 30, 6, 30), p('BrickStack', 46, -29, -14), p('Brick', 36, -30, 20, { color: '#4bae5a' }), p('Brick', 56, -30, 74, { color: '#ffc727' }),
      p('Crayon', 0, 32, 35, { color: '#4bae5a' }), p('Crayon', -4, 36, 8, { color: '#7a4bc8' }), p('Crayon', 6, -28, 10, { color: '#f28a1c' }), ...[0, 1, 2, 3, 4].map(i => p('Domino', -29.5 + i * 0.5, -27 + i * 4.4, 84 + i * 5)), p('SM_ToyBlock', 44, 32, 20), p('SM_ToyBlock', -30, 36, 50), p('Ball', 88, -56, 0, { scale: 0.7 }), p('BrickStack', -88, -56, 40), p('SM_ToyBlock', 88, 56, 12)],
  },
]

/** A smooth closed curve through the points (centripetal Catmull-Rom), as equally spaced points. */
function smooth(points) {
  const fine = [], n = points.length, mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [-1, 0, 1, 2].map(k => points[(i + k + n) % n]), step = (u, v) => Math.sqrt(Math.hypot(v[0] - u[0], v[1] - u[1]))
    const t1 = step(a, b), t2 = t1 + step(b, c), t3 = t2 + step(c, d)
    for (let k = 0; k < 40; k++) {
      const t = t1 + ((t2 - t1) * k) / 40, A = mix(a, b, t / t1), B = mix(b, c, (t - t1) / (t2 - t1)), C = mix(c, d, (t - t2) / (t3 - t2))
      fine.push(mix(mix(A, B, t / t2), mix(B, C, (t - t1) / (t3 - t1)), (t - t1) / (t2 - t1)))
    }
  }
  const along = [0]
  for (let i = 0; i < fine.length; i++) along.push(along[i] + Math.hypot(fine[(i + 1) % fine.length][0] - fine[i][0], fine[(i + 1) % fine.length][1] - fine[i][1]))
  const length = along.at(-1), count = Math.round(length / SPACING), out = []
  for (let i = 0, k = 0; i < count; i++) {
    const s = (i * length) / count
    while (along[k + 1] < s) k++
    out.push(mix(fine[k], fine[(k + 1) % fine.length], (s - along[k]) / (along[k + 1] - along[k])))
  }
  return { centre: out, length }
}

function track(def) {
  const { centre, length } = smooth(def.route), n = centre.length, at = i => centre[(i + n) % n]
  const heading = Math.atan2(at(10)[1] - at(8)[1], at(10)[0] - at(8)[0]), problems = []
  let tightest = Infinity, closest = Infinity
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [at(i - 2), at(i), at(i + 2)], area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2
    const radius = (Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]) * Math.hypot(c[0] - a[0], c[1] - a[1])) / Math.max(4 * area, 1e-9)
    if (radius < tightest) tightest = radius
    if (radius < 9) problems.push(`tight ${radius.toFixed(1)} m at ${b.map(Math.round)}`)
    for (let k = i + 12; k < n; k++) if (Math.min(k - i, n - k + i) >= 12) { const d = Math.hypot(at(k)[0] - b[0], at(k)[1] - b[1]); closest = Math.min(closest, d); if (d < 12.5) problems.push(`only ${d.toFixed(1)} m between ${b.map(Math.round)} and ${at(k).map(Math.round)}`) }
  }
  console.log(`${def.id.padEnd(9)} ${length.toFixed(0)} m, ${n} points, tightest corner ${tightest.toFixed(1)} m, closest neighbours ${closest.toFixed(1)} m`, [...new Set(problems)].slice(0, 6))
  const xs = centre.map(c => c[0]), zs = centre.map(c => c[1]), low = [Math.min(...xs), Math.min(...zs)], high = [Math.max(...xs), Math.max(...zs)]
  /** A place on the road, metres past the finish line. */
  const road = metres => { const i = 9 + Math.round((metres * n) / length), [a, b] = [at(i - 1), at(i + 1)]; return [r(at(i)[0]), r(at(i)[1]), r((-Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI)] }
  const bends = metres => { const i = 9 + Math.round((metres * n) / length), turn = k => Math.atan2(at(i + k + 1)[1] - at(i + k)[1], at(i + k + 1)[0] - at(i + k)[0]); return Math.abs(((turn(4) - turn(-4) + 9.42478) % 6.28319) - 3.14159) * 57.3 }
  const props = def.props.map(({ along, ...o }) => { if (along === undefined) return o; const [x, z, yaw] = road(along); console.log(`   ${o.model} at ${along} m: ${x.toFixed(0)}, ${z.toFixed(0)}; the road bends ${bends(along).toFixed(0)} degrees round it`); return { ...o, at: [x, 0, z], yaw } })
  return {
    id: def.id, name: def.name, place: def.place, room: { file: def.room, hide: [], move: {} }, bounds: BOUNDS[def.room], curbs: def.curbs, halfWidth: HALF, length: r(length), laps: 3, gateReach: 12, offTrackDistance: 13,
    start: { position: [r(at(4)[0]), 0, r(at(4)[1])], yawDegrees: r((-Math.atan2(at(5)[1] - at(3)[1], at(5)[0] - at(3)[0]) * 180) / Math.PI) },
    grid: first.grid, gates: Array.from({ length: 12 }, (_, g) => at(9 + Math.round((g * n) / 12)).map(r)), centre: centre.map(c => c.map(r)),
    map: { centre: [r((low[0] + high[0]) / 2), r((low[1] + high[1]) / 2)], scalePerMetre: r(0.86 / Math.max(high[0] - low[0], high[1] - low[1]) * 1e3) / 1e3 },
    props: [...props, ...['SM_StartGate', 'SM_StartLine'].map(model => ({ model, at: [r(at(9)[0]), model === 'SM_StartLine' ? 0.012 : 0, r(at(9)[1])], yaw: r((-heading * 180) / Math.PI) }))],
  }
}

const { about: _, ...living } = first
delete living.map.image // the game draws its maps itself
const tracks = [{ id: 'living', name: 'Sunny Side', place: 'Living room', curbs: null, ...living, room: { file: 'living', hide: [], move: {} }, bounds: BOUNDS.living, props: [] }, ...DEFS.map(track)]
writeFileSync(new URL('tracks.json', DATA), JSON.stringify({ about: 'Made by tools/make_tracks.mjs. Metres; points are [x, z] on the floor, in driving order.', tracks }))

// --- a picture of every route from above, to plan with
if (process.argv.includes('--plot')) {
  const S = 4, W = 200 * S, H = 160 * S, all = Buffer.alloc((W * 3 + 1) * H * tracks.length, 235), room = JSON.parse(readFileSync(new URL('../raw/footprints.json', import.meta.url)))
  tracks.forEach((t, q) => {
    const dot = (x, z, size, c) => { for (let a = -size; a <= size; a++) for (let b = -size; b <= size; b++) { const u = Math.round((x + 100) * S + a), v = Math.round((z + 85) * S + b); if (u >= 0 && u < W && v >= 0 && v < H) all.set(c, (q * H + v) * (W * 3 + 1) + 1 + u * 3) } }
    for (let v = 0; v < H; v++) all[(q * H + v) * (W * 3 + 1)] = 0
    t.centre.forEach((c, i) => { for (let k = 0; k < 4; k++) { const n = t.centre[(i + 1) % t.centre.length]; dot(c[0] + ((n[0] - c[0]) * k) / 4, c[1] + ((n[1] - c[1]) * k) / 4, 21, [250, 215, 150]) } })
    for (const [name, f] of Object.entries(room[t.room.file])) {
      if (t.room.hide.includes(name)) continue
      const m = t.room.move[name], a = m ? (m.yaw * Math.PI) / 180 : (f.yaw * Math.PI) / 180, [ox, oz] = m ? m.at : f.at
      for (const [x, z] of f.points) dot(ox + x * Math.cos(a) + z * Math.sin(a), oz - x * Math.sin(a) + z * Math.cos(a), 1, [90, 70, 60])
    }
    for (const o of t.props) for (const [x, z] of room.props?.[o.model]?.points ?? []) { const a = (o.yaw * Math.PI) / 180, s = o.scale ?? 1; dot(o.at[0] + s * (x * Math.cos(a) + z * Math.sin(a)), o.at[2] + s * (z * Math.cos(a) - x * Math.sin(a)), 1, [200, 40, 60]) }
    t.centre.forEach((c, i) => dot(...c, i === 9 ? 7 : i % 10 ? 1 : 2, i === 9 ? [220, 0, 0] : [20, 90, 220]))
    for (let x = -80; x <= 80; x += 20) for (let z = -80; z <= 60; z += 20) dot(x, z, 0, [0, 0, 0])
  })
  const crc = b => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0) } return ~c >>> 0 }
  const chunk = (type, d) => { const b = Buffer.concat([Buffer.from(type), d]), o = Buffer.alloc(b.length + 8); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(crc(b), b.length + 4); return o }
  const head = Buffer.alloc(13); head.writeUInt32BE(W); head.writeUInt32BE(H * tracks.length, 4); head[8] = 8; head[9] = 2
  const folder = process.argv[process.argv.indexOf('--plot') + 1]
  mkdirSync(folder, { recursive: true })
  writeFileSync(`${folder}/tracks.png`, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(all)), chunk('IEND', Buffer.alloc(0))]))
}
