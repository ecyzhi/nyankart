// Makes assets/data/tracks.json: every track's route, checkpoints, starting grid, furniture and look.
//   node tools/make_tracks.mjs [--plot folder]
// A route is a handful of points [x, z] in driving order; it becomes a smooth loop with a point about every two metres.
// The finish line stands on point 9, so the first control point must lie on a straight of 40 m or more.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const DATA = new URL('../assets/data/', import.meta.url), r = v => +v.toFixed(3)
const first = JSON.parse(readFileSync(new URL('track.json', DATA)))
const SPACING = 2.03, HALF = 5.2
// Furniture of the living room that other tracks put away or move. Names are those of the parts in room.glb, without dots
const BLOCKS = ['SM_ToyBlock', 'SM_ToyBlock001', 'SM_ToyBlock002', 'SM_ToyBlock003', 'SM_ToyBlock004', 'SM_ToyBlock005']
/** A prop on the road, `metres` past the finish line, turned the way of the race. */
const on = (model, metres, more = {}) => ({ model, along: metres, ...more })
const p = (model, x, z, yaw = 0, more = {}) => ({ model, at: [x, more.y ?? 0, z], yaw, ...(more.scale ? { scale: more.scale } : {}), ...(more.color ? { color: more.color } : {}) })

export const DEFS = [
  {
    id: 'night', name: 'Midnight Prowl', place: 'Living room at night', look: 'night', curbs: ['#8a6bff', '#f6eeff'],
    route: [[72, 34], [72, 8], [71, -18], [64, -42], [44, -52], [24, -46], [14, -28], [16, -6], [13, 14], [-3, 22], [-18, 11], [-19, -10], [-18, -32], [-32, -47], [-54, -46], [-68, -30], [-69, -6], [-60, 12], [-66, 30], [-56, 47], [-34, 49], [-8, 44], [18, 46], [44, 51], [62, 49]],
    hide: ['SM_Ramp', 'SM_ToyBlock002'], tunnel: 441,
    move: { SM_Table: [15.5, -2, 90], cattower: [-41, 20, 160], SM_RugA: [43, 5, 0], SM_RugA_Col: [43, 5, 0], SM_ToyBlock: [43, 2, 20], SM_ToyBlock001: [47, 8, -8], SM_ToyBlock003: [-46, -8, 30], SM_ToyBlock004: [34, -34, 33], SM_ToyBlock005: [2, 6, 5] },
    props: [on('Ramp', 484, { color: '#5b4bd6' }), p('Mushroom', 58, 26), p('Mushroom', 46, -34, 0, { scale: 0.8 }), p('Mushroom', -4, 4, 0, { scale: 0.7 }), p('Mushroom', -36, -30), p('Mushroom', -80, 34, 0, { scale: 0.9 }), p('Mushroom', 0, 60, 0, { scale: 0.8 }), p('Mushroom', 0, -40),
      p('BrickStack', 82, -50, 40), p('Ball', -80, -66), p('Domino', 30, 24, 20), p('Domino', 31.4, 27, 14), p('Domino', 32.2, 30, 5)],
  },
  {
    id: 'kitchen', name: 'Kitchen Dash', place: 'Kitchen', look: 'kitchen', curbs: ['#1f5fa8', '#ffd34d'],
    route: [[-40, 48], [-14, 48], [12, 48], [40, 47], [62, 38], [66, 18], [52, 4], [32, 2], [12, 0], [-10, 0], [-28, -6], [-30, -24], [-14, -34], [8, -31], [30, -27], [50, -30], [60, -42], [52, -56], [32, -59], [8, -56], [-22, -55], [-50, -56], [-66, -44], [-67, -20], [-54, -2], [-56, 14], [-67, 27], [-68, 40], [-58, 48]],
    hide: [...BLOCKS, 'SM_Ramp', 'SM_Bookcase', 'Barrier_4', 'cattower', 'sofa', 'SM_Lamp', 'SM_RugA', 'SM_RugA_Col', 'SM_RugB', 'SM_RugB_Col', 'SM_Tunnel', 'SM_PictureA', 'SM_PictureB', 'SM_PictureC'],
    move: { SM_Table: [0, 0, 0] },
    props: [on('Ramp', 42, { color: '#e0a868' }), on('BoxTunnel', 408, { color: '#e8493f' }),
      p('Fridge', -78, -71, 0, { color: '#e9f0ee' }), ...[-58, -36, -14, 8, 30, 52, 74].map(x => p('Counter', x, -72.3)), ...[-36, -14, 8, 30, 52].map(x => p('Cupboard', x, -73.6, 0, { y: 27 })),
      p('Chair', -6, 17, 0, { color: '#d9574a' }), p('Chair', 8, 18, 12, { color: '#3f9fb8' }), p('Chair', -5, -17, 180, { color: '#3f9fb8' }), p('Chair', 8, -17, 172, { color: '#d9574a' }),
      p('CerealA', 40, 24, 20, { color: '#d8392f' }), p('CerealB', 48, 21, -12, { color: '#7a4bc8' }), p('Milk', 34, 27, 30), p('Mug', 38, 17, 60, { color: '#ffc727' }),
      p('Mug', -46, -34, 200, { color: '#2f8fd0' }), p('Sugar', -51, -27), p('Sugar', -44, -25, 40), p('Milk', -53, -36, -20), p('RollingPin', 50, -14, 14, { color: '#d8392f' }),
      p('Orange', -34, 18), p('Orange', -37, 21), p('Orange', -34.6, 22.4), p('Apple', -30, 24), p('Apple', 78, 0), p('Orange', 80, 5), p('Orange', -82, 2), p('Apple', 28, -43), p('Orange', 24, -44), p('CerealB', 80, 56, -40, { color: '#4bae5a' }), p('CerealA', -83, 58, 40, { color: '#f28a1c' }), p('Milk', 72, 58, 10)],
  },
  {
    id: 'playroom', name: 'Toy Box Rally', place: 'Playroom', look: 'playroom', curbs: ['#ffb400', '#22a7a0'],
    route: [[70, -20], [70, 4], [68, 28], [52, 44], [30, 40], [20, 22], [30, 4], [44, -10], [40, -30], [20, -38], [2, -26], [-2, -4], [-4, 20], [-16, 40], [-38, 47], [-60, 42], [-70, 24], [-60, 6], [-40, 2], [-28, -14], [-38, -30], [-56, -33], [-69, -42], [-68, -54], [-54, -61], [-28, -61], [2, -60], [34, -61], [60, -56]],
    hide: ['cattower', 'SM_Table', 'SM_RugA', 'SM_RugA_Col', 'SM_RugB', 'SM_RugB_Col', 'SM_Tunnel', 'sofa', 'SM_Lamp', 'SM_Ramp', 'SM_ToyBlock002'],
    move: { SM_ToyBlock: [54, 14, 20], SM_ToyBlock001: [57, 11, -8], SM_ToyBlock003: [-82, -62, 30], SM_ToyBlock004: [24, -22, 33], SM_ToyBlock005: [82, 48, 5] },
    props: [on('Arch', 128), on('Ramp', 498, { color: '#2f7fd1' }), on('Arch', 560),
      p('Rings', -52, 24), p('Ball', 50, 24), p('Ball', -50, -47, 0, { scale: 0.7 }), p('Rings', 82, -70, 0, { scale: 0.9 }), p('BrickStack', 12, 44, 30), p('BrickStack', 24, -48, -14), p('Brick', 33, -49, 20, { color: '#4bae5a' }), p('Brick', 15, 52, 80, { color: '#ffc727' }), p('Brick', 54, -43, 60, { color: '#e8493f' }), p('Brick', 53, -38, 74, { color: '#2f7fd1' }),
      p('Crayon', -14, -20, 35, { color: '#4bae5a' }), p('Crayon', -17, -15, 60, { color: '#7a4bc8' }), p('Crayon', -15, -5, 75, { color: '#f28a1c' }), ...[0, 1, 2, 3, 4, 5].map(i => p('Domino', -28 + i * 2.6, 10 + i * i * 0.35, -i * 9)),
      p('BrickStack', -60, -72, 0), p('BrickStack', -18, -72.5, 6), p('Ball', 30, -72, 0, { scale: 0.8 }), p('BrickStack', 56, -72, -8), p('Crayon', 4, -73, 4, { color: '#f27fa8' }), p('Brick', -80, 56, 40, { color: '#2f7fd1' }), p('Ball', 82, 60, 0, { scale: 0.7 })],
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
  const place = (part, [x, z, yaw]) => [part, { at: [x, z], yaw }]
  /** A place on the road, metres past the finish line. */
  const road = metres => { const i = 9 + Math.round((metres * n) / length), [a, b] = [at(i - 1), at(i + 1)]; return [r(at(i)[0]), r(at(i)[1]), r((-Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI)] }
  const bends = metres => { const i = 9 + Math.round((metres * n) / length), turn = k => Math.atan2(at(i + k + 1)[1] - at(i + k)[1], at(i + k + 1)[0] - at(i + k)[0]); return Math.abs(((turn(4) - turn(-4) + 9.42478) % 6.28319) - 3.14159) * 57.3 }
  const props = def.props.map(({ along, ...o }) => { if (along === undefined) return o; const [x, z, yaw] = road(along); console.log(`   ${o.model} at ${along} m: ${x.toFixed(0)}, ${z.toFixed(0)}; the road bends ${bends(along).toFixed(0)} degrees round it`); return { ...o, at: [x, 0, z], yaw } })
  return {
    id: def.id, name: def.name, place: def.place, look: def.look, curbs: def.curbs, halfWidth: HALF, length: r(length), laps: 3, gateReach: 12, offTrackDistance: 13,
    start: { position: [r(at(4)[0]), 0, r(at(4)[1])], yawDegrees: r((-Math.atan2(at(5)[1] - at(3)[1], at(5)[0] - at(3)[0]) * 180) / Math.PI) },
    grid: first.grid, gates: Array.from({ length: 12 }, (_, g) => at(9 + Math.round((g * n) / 12)).map(r)), centre: centre.map(c => c.map(r)),
    map: { centre: [r((low[0] + high[0]) / 2), r((low[1] + high[1]) / 2)], scalePerMetre: r(0.86 / Math.max(high[0] - low[0], high[1] - low[1]) * 1e3) / 1e3 },
    room: { hide: def.hide, move: Object.fromEntries([...Object.entries(def.move).map(([k, v]) => place(k, v)), ...(def.tunnel ? [place('SM_Tunnel', road(def.tunnel))] : []), ...['SM_StartGate', 'SM_StartLine'].map(k => place(k, [r(at(9)[0]), r(at(9)[1]), r((-heading * 180) / Math.PI)]))]) }, props,
  }
}

const { about: _, ...living } = first
delete living.map.image // the game draws its maps itself
const tracks = [{ id: 'living', name: 'Sunny Side', place: 'Living room', look: 'day', curbs: null, ...living, room: { hide: [], move: {} }, props: [] }, ...DEFS.map(track)]
writeFileSync(new URL('tracks.json', DATA), JSON.stringify({ about: 'Made by tools/make_tracks.mjs. Metres; points are [x, z] on the floor, in driving order.', tracks }))

// --- a picture of every route from above, to plan with
if (process.argv.includes('--plot')) {
  const S = 4, W = 200 * S, H = 160 * S, all = Buffer.alloc((W * 3 + 1) * H * tracks.length, 235), room = JSON.parse(readFileSync(new URL('../raw/footprints.json', import.meta.url)))
  tracks.forEach((t, q) => {
    const dot = (x, z, size, c) => { for (let a = -size; a <= size; a++) for (let b = -size; b <= size; b++) { const u = Math.round((x + 100) * S + a), v = Math.round((z + 85) * S + b); if (u >= 0 && u < W && v >= 0 && v < H) all.set(c, (q * H + v) * (W * 3 + 1) + 1 + u * 3) } }
    for (let v = 0; v < H; v++) all[(q * H + v) * (W * 3 + 1)] = 0
    t.centre.forEach((c, i) => { for (let k = 0; k < 4; k++) { const n = t.centre[(i + 1) % t.centre.length]; dot(c[0] + ((n[0] - c[0]) * k) / 4, c[1] + ((n[1] - c[1]) * k) / 4, 21, [250, 215, 150]) } })
    for (const [name, f] of Object.entries(room.room)) {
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
