// Turns catcart's track, room and tuning data into web-friendly JSON: metres, +Y up, the same space as the GLB files.
//   node tools/convert_data.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
const ART = process.env.CATCART_ART ?? 'D:/repos/catcart/Art'
const read = p => JSON.parse(readFileSync(`${ART}/${p}`, 'utf8'))
const out = new URL('../assets/data/', import.meta.url)
mkdirSync(out, { recursive: true })
const save = (n, v) => writeFileSync(new URL(n, out), JSON.stringify(v, null, 1).replace(/\[\s+(-?[\d.e-]+),\s+(-?[\d.e-]+)(,\s+(-?[\d.e-]+))?\s+\]/g, (_, a, b, c, d) => d ? `[${a}, ${b}, ${d}]` : `[${a}, ${b}]`) + '\n')
const r = v => +v.toFixed(3)
const cm = ([x, y]) => [r(x / 100), r(y / 100)]          // Unreal cm (Y to the right) -> metres [x, z]
const bl = ([x, y, z = 0]) => [r(x), r(z), r(-y)]        // Blender metres -> [x, y, z]

const t = read('export/ui/track.json'), room = read('export/room/room.json')
save('track.json', {
  about: 'Metres. Points are [x, z] on the floor, in driving order. Gate i sits on centre point 9 + 25 * i; gate 0 is the finish line.',
  halfWidth: room.half, length: r(room.length), laps: 3,
  gateReach: 12, offTrackDistance: 13,
  start: { position: bl([room.start[0], room.start[1], 0]), yawDegrees: r(room.start[2]) },
  grid: { about: 'behind and to the right of centre point 9; the player starts in the last slot when there are rivals', slots: [[3.3, -2.1], [5.2, 2.1], [7.9, -2.1], [9.8, 2.1], [12.5, -2.1], [14.4, 2.1]] },
  gates: t.gates.map(cm), centre: t.track.map(cm),
  map: { image: 'ui/trackmap.webp', centre: cm(t.map_centre), scalePerMetre: t.map_scale * 100, source: { centre: t.map_centre, scale: t.map_scale } },
})

save('kart.json', {
  about: 'Metres, seconds, degrees. Converted from the Unreal values (cm) in unreal/kart_blueprint.py and kart_graphs/BP_Kart.*.bp. See reference/README.md.',
  topSpeed: 23.5, acceleration: 15, brakePower: 30, turnSpeed: 98, grip: 8, driftGrip: 4, gravity: 26,
  reverseSpeed: 8.5, reverseAcceleration: 12, coastDeceleration: 5.6,
  drift: { minSpeed: 7.5, minSteer: 0.25, turn: 0.64, steerShare: 0.38, chargeTime: 0.7, boostPerSecond: 0.65, maxBoostTime: 1.4 },
  boost: { speedFactor: 1.32, extraAcceleration: 26 },
  hull: { radius: 0.5, centreHeight: 0.74 },
  bumpDiscs: { offset: 0.52, touchDistance: 1.24, bounce: 0.68 },
  camera: { distance: 2.92, height: 0.66, pitch: -13, fov: 78, fovAtTopSpeed: 92, boostFov: 8, positionLag: 11, rotationLag: 6.5, maxLag: 0.9 },
  rivals: { paceByLevel: { easy: 0.86, normal: 0.92, hard: 0.985 }, rubberBandPerMetre: 0.0011, rubberBandRange: [0.9, 1.08] },
})

const looks = read('looks.json')
const extra = JSON.parse(readFileSync(new URL('./extra_cats.json', import.meta.url), 'utf8')) // cats made for the web game
const karts = { // unreal/rival_karts.py
  Grey: { paint: null, stripe: null, hub: null, rim: null, map: 'FFC61A', lane: 0, skill: 0.99 },
  Ginger: { paint: 'C4141C', stripe: null, hub: 'B9BDC6', rim: null, map: 'D8352A', lane: -1.9, skill: 1 },
  Ragdoll: { paint: '96DCC4', stripe: { color: 'FFF1D8', halfWidth: 0.085 }, hub: 'FFF1D8', rim: 'FFF1D8', map: '7FD9BC', lane: 0.6, skill: 0.985 },
  Calico: { paint: '3F9FE6', stripe: { color: 'FFFFFF', halfWidth: 0.1 }, hub: 'F4F6F8', rim: null, map: '4AA3E8', lane: 2.1, skill: 0.97 },
}
// colour of the fur round each eye, left and right, for the eyelids
const lids = { Grey: ['928A89', '928A89'], Ginger: ['EC9E50', 'EC9E50'], Ragdoll: ['C4AD9A', 'C4AD9A'], Calico: ['5E4A3C', 'EC9C48'] }
for (const [name, c] of Object.entries(extra)) { looks[name] = c.look; karts[name] = c.kart; lids[name] = c.lids }
const hex = c => c && (typeof c === 'string' ? '#' + c : { ...c, color: '#' + c.color })
save('cats.json', {
  about: 'Kart colours: paint goes on material K_Paint of the body, hub on K_Paint of the wheels, rim on K_Trim of the body. null keeps the yellow kart as it is in kart.glb.',
  cats: Object.entries(looks).map(([name, l]) => ({
    id: name.toLowerCase(), name, coat: `textures/cats/coat_${name.toLowerCase()}.webp`, eyes: [l.eyes].flat().concat(l.eyes).slice(0, 2).map(hex), lids: lids[name].map(hex), portrait: `ui/face_${name.toLowerCase()}.webp`,
    skill: karts[name].skill, lane: karts[name].lane, mapColor: hex(karts[name].map),
    kart: { paint: hex(karts[name].paint), stripe: hex(karts[name].stripe), hub: hex(karts[name].hub), rim: hex(karts[name].rim) },
    fur: { shade: `textures/cats/masks/shade_${l.pattern.toLowerCase()}.webp`, pattern: `textures/cats/masks/pattern_${l.pattern.toLowerCase()}.webp`, base: hex(l.base), marking: hex(l.marking), patch: hex(l.patch), white: hex(l.white) },
  })),
})

const L = { R_Wool: ['wool', .55, 1.4, .95, .9], R_Sisal: ['wool', .9, 1.6, .95, 1], R_Carpet: ['carpet', .3, 1.5, .96, .9], R_Linen: ['linen', .22, .8, .9, .8], R_Wall: ['plaster', .05, .6, .92, .5],
  R_Ceiling: ['plaster', .05, .5, .95, .4], R_White: ['paint', .1, .4, .42, .35], R_Paint: ['paint', .45, .8, .3, .8], R_Oak: ['wood', .2, .5, .42, .9], R_DarkOak: ['wood', .12, .5, .34, .9],
  R_Book: ['linen', .45, .6, .65, .6], R_Paper: ['wood', .4, .5, .9, .35], R_Brass: ['paint', .2, .2, .22, .3], R_Shade: ['linen', .25, .6, .9, .5], R_Clay: ['plaster', .2, .8, .8, .6], R_Ink: ['paint', .45, .8, .35, .6] }
save('surfaces.json', {
  about: 'How Unreal textured the room. Colour = tint * mix(1, detail / 0.214, detailStrength) with detail in linear light; UVs are multiplied by tiling. Keys match the material names in room.glb. The floor is special: see M_OakFloor in reference/unreal/world_materials.py.',
  surfaces: Object.fromEntries(Object.entries(room.palette).filter(([k]) => !k.startsWith('R_Pic') && k !== 'R_Col').map(([k, v]) => {
    const key = Object.keys(L).filter(q => k.startsWith(q)).sort((a, b) => b.length - a.length)[0]
    if (!key) return [k, { tint: v.color.map(r) }]
    const [tex, tiling, bump, roughness, detailStrength] = L[key]
    return [k, { tint: v.color.map(r), detail: `textures/surfaces/${tex}_detail.webp`, normal: `textures/surfaces/${tex}_normal.webp`, tiling, bump, roughness, detailStrength }]
  })),
})
