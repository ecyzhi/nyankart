# Nyankart

A cat kart racer for the browser. You race up to five other cats over three laps—solo against AI rivals or online with friends via invite link—or drive around freely on four tracks: a living room, a bedroom at night, a kitchen and an attic playroom. The cats have layered fur.

Built with TypeScript, three.js (drawing), Rapier (collisions), PeerJS (peer-to-peer multiplayer) and Vite.

```bash
npm install
npm run dev
```

Then open the address it prints. `npm test` checks the driving, tracks, races, touch controls and multiplayer netcode, and `npm run build` writes the static site to `dist`. Add `?cat=ginger`, `ragdoll`, `calico`, `tuxedo` or `snow` to the address for another cat, `?track=night`, `kitchen` or `playroom` for another track, `?room=<CODE>` to join a friend's lobby directly, `?touch` to show the mobile controls on desktop, and `?auto` to let the cat drive itself. **F3** shows a line of diagnostics along the top.

## Code

| Folder | What is in it |
|---|---|
| `src/sim` | The driving (`kart.ts`) and the race: laps, checkpoints, rivals, bumps (`race.ts`). No drawing, clock or randomness, and always 60 steps a second, so every peer runs the same physics |
| `src/net` | Peer-to-peer listen-server multiplayer over WebRTC: lobby, binary protocol, client-side prediction, reconciliation and snapshot interpolation |
| `src/game` | Everything you see and hear: room, karts, camera, gates, menus, controls, sound, saved settings |
| `tests` | Driving, race, track and multiplayer tests, run in Node.js without a browser |

## Assets

| Folder | What is in it |
|---|---|
| `assets/models` | `kart`, `cat`, `cat_wear`, `cat_fur`, `room` and `room_collision` (living room), `room_kitchen`, `room_bedroom`, `room_attic`, `props`, `common` (GLB) |
| `assets/textures` | Painted coats and eyes for the cats, coat masks for a fur shader, tiling room surfaces |
| `assets/data` | `tracks` (all tracks), `track` (living room route), `kart` (driving values), `cats` (colours, skill), `surfaces` (room material recipes), `music` (menu & track playlist) |
| `assets/ui`, `assets/sounds`, `assets/music` | Logo, portraits, track map; engine, skid, race and menu sounds; compressed menu & racing music (packed from `raw/music` by `node tools/pack_music.mjs`) |
| `tools` | Scripts that build and pack rooms, props and track data. Blender writes full-size models to `raw`, which git ignores |

## Using the models

- Units are metres, +Y is up, and the kart and cats face **+X**.
- `kart.glb`: `WheelFL/FR/RL/RR` and `SteeringWheel` are separate nodes. Add the cat to `CatSeat`. `ExhaustL/R` mark the boost flames.
- `cat.glb`: `Body > Head > EyeL, EyeR, Whiskers` and `Body > TailA > TailB > TailC`, all separate for animation. It wears the grey coat; swap in the others from `cats.json`. The coat uses the **second** UV set (in three.js, `texture.channel = 1` and `flipY = false`).
- `cat_fur.glb` holds the skin the fur grows on and the path of its hairs. The graphics card repeats it in 20 layers close by and 8 further away, plus loose hairs and ear tufts. `src/game/fur.ts` draws it, `src/game/face.ts` moves the eyes, ears and wind, and `tools/pack_models.mjs` explains the format.
- The shapes are compressed (`EXT_meshopt_compression`), so a viewer needs meshopt support to open them.
- `room.glb` is the whole placed room. Its materials are plain colours; `surfaces.json` says how to add the textures.
- `room_collision.glb` holds only the solid things, plus invisible walls, for a physics mesh.

## Adding a track

Tracks are written down in `tools/make_tracks.mjs`: the room, a handful of points for the route, and the furniture and toys to add. Rooms are modelled in `tools/build_rooms.py`, and the game fetches one only when its track is chosen. Run it with `--plot folder` to get a plan of all tracks from above (run `node tools/footprints.mjs` first; needs `raw`). `npm test` then checks that the road is free and that six cats can finish. New furniture and toys go into `tools/build_props.py`; floors, colours and lights are the `LOOKS` in `src/game/room.ts`. Add `?track=night`, `kitchen` or `playroom` to the address to start on one.

## Adding a cat

Add it to `tools/extra_cats.json`, pack the updated data, and add a portrait at `assets/ui/face_<name>.webp`. A race holds as many cats as `grid.slots` in `track.json` has places: six.

## Rebuilding rooms and tracks

```bash
blender -b --factory-startup -P tools/build_props.py
blender -b --factory-startup -P tools/build_rooms.py
node tools/pack_models.mjs
node tools/make_tracks.mjs
```
