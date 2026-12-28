# Nyankart

A cat kart racer for the browser, based on the Unreal game in `D:\repos\catcart`. You race up to five other cats over three laps, or drive around freely, on four tracks: a living room, a bedroom at night, a kitchen and an attic playroom. The cats have layered fur. Multiplayer comes later.

Built with TypeScript, three.js (drawing), Rapier (collisions) and Vite.

```powershell
npm install
```

```powershell
npm run dev
```

Then open the address it prints. `npm test` checks the driving and whole races, `npm run build` makes the files to upload in `dist`. Add `?cat=ginger`, `ragdoll`, `calico`, `tuxedo` or `snow` to the address for another cat, and `?auto` to let the cat drive itself. **F3** shows a line of diagnostics along the top.

## Code

| Folder | What is in it |
|---|---|
| `src/sim` | The driving (`kart.ts`) and the race: laps, checkpoints, rivals, bumps (`race.ts`). No drawing, clock or randomness, and always 60 steps a second, so a multiplayer server can run the same code. Keep it that way |
| `src/game` | Everything you see and hear: room, karts, camera, gates, menus, controls, sound, saved settings |
| `tests` | Driving and race tests, run in Node.js without a browser |

## Assets

| Folder | What is in it |
|---|---|
| `assets/models` | `kart`, `cat`, `cat_wear`, `cat_fur`, `room` and `room_collision` (living room), `room_kitchen`, `room_bedroom`, `room_attic`, `props`, `common` (GLB) |
| `assets/textures` | Painted coats and eyes for the four cats, coat masks for a fur shader, tiling room surfaces |
| `assets/data` | `tracks` (all tracks), `track` (the first one, from Cat Cart), `kart` (driving values), `cats` (colours, skill), `surfaces` (room material recipes) |
| `assets/ui`, `assets/sounds` | Logo, portraits, track map; engine, skid, race and menu sounds |
| `reference` | The Unreal Blueprint graphs as text, setup scripts and screenshots. Read-only notes, not used by the game |
| `tools` | The scripts that made `assets` from catcart. Blender writes full-size models to `raw`, which git ignores |

## Using the models

- Units are metres, +Y is up, and the kart and cats face **+X**.
- `kart.glb`: `WheelFL/FR/RL/RR` and `SteeringWheel` are separate nodes. Add the cat to `CatSeat`. `ExhaustL/R` mark the boost flames.
- `cat.glb`: `Body > Head > EyeL, EyeR, Whiskers` and `Body > TailA > TailB > TailC`, all separate for animation. It wears the grey coat; swap in the others from `cats.json`. The coat uses the **second** UV set (in three.js, `texture.channel = 1` and `flipY = false`).
- `cat_fur.glb` holds the skin the fur grows on and the path of its hairs. The graphics card repeats it in 20 layers close by and 8 further away, plus loose hairs and ear tufts. `src/game/fur.ts` draws it, `src/game/face.ts` moves the eyes, ears and wind, and `tools/pack_models.mjs` explains the format.
- The shapes are compressed (EXT_meshopt_compression), so a viewer needs meshopt support to open them.
- `room.glb` is the whole placed room. Its materials are plain colours; `surfaces.json` says how to add the textures. The floor boards are a shader in `reference/unreal/world_materials.py`.
- `room_collision.glb` holds only the solid things, plus invisible walls, for a physics mesh.

## Adding a track

Tracks are written down in `tools/make_tracks.mjs`: the room, a handful of points for the route, and the furniture and toys to add. Rooms are modelled in `tools/build_rooms.py`, and the game fetches one only when its track is chosen. Run it with `--plot folder` to get a plan of all tracks from above (run `node tools/footprints.mjs` first; needs `raw`, see below). `npm test` then checks that the road is free and that six cats can finish. New furniture and toys go into `tools/build_props.py`; floors, colours and lights are the `LOOKS` in `src/game/room.ts`. Add `?track=night`, `kitchen` or `playroom` to the address to start on one.

## Adding a cat

Add it to `tools/extra_cats.json`, then run the converter below for `cat`, both `node` scripts, and make a portrait `assets/ui/face_<name>.webp`. A race holds as many cats as `grid.slots` in `track.json` has places: six.

## Making the assets again

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --factory-startup -P tools\convert_assets.py -- kart cat fur tips room common textures
```

```powershell
node tools\pack_models.mjs
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --factory-startup -P tools\build_props.py
```

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --factory-startup -P tools\build_rooms.py
```

```powershell
node tools\convert_data.mjs
```

```powershell
node tools\make_tracks.mjs
```

The sofa and cat tower come from the ComfyUI output folder (`CATCART_FURNITURE`), because catcart only holds them as `.uasset`.
