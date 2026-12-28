# Nyankart

A cat kart racer for the browser, based on the Unreal game in `D:\repos\catcart`. You race three other cats over three laps of the living room, or drive around freely. The cats have layered fur. Multiplayer comes later.

Built with TypeScript, three.js (drawing), Rapier (collisions) and Vite.

```powershell
npm install
```

```powershell
npm run dev
```

Then open the address it prints. `npm test` checks the driving and whole races, `npm run build` makes the files to upload in `dist`. Add `?cat=ginger`, `ragdoll` or `calico` to the address for another cat, and `?auto` to let the cat drive itself.

## Code

| Folder | What is in it |
|---|---|
| `src/sim` | The driving (`kart.ts`) and the race: laps, checkpoints, rivals, bumps (`race.ts`). No drawing, clock or randomness, and always 60 steps a second, so a multiplayer server can run the same code. Keep it that way |
| `src/game` | Everything you see and hear: room, karts, camera, gates, menus, controls, sound, saved settings |
| `tests` | Driving and race tests, run in Node.js without a browser |

## Assets

| Folder | What is in it |
|---|---|
| `assets/models` | `kart`, `cat`, `cat_wear`, `cat_fur_near`, `cat_fur_far`, `cat_tips`, `room`, `room_collision` (GLB) |
| `assets/textures` | Painted coats and eyes for the four cats, coat masks for a fur shader, tiling room surfaces |
| `assets/data` | `track`, `kart` (driving values), `cats` (colours, skill), `surfaces` (room material recipes) |
| `assets/ui`, `assets/sounds` | Logo, portraits, track map; engine, skid, race and menu sounds |
| `reference` | The Unreal Blueprint graphs as text, setup scripts and screenshots. Read-only notes, not used by the game |
| `tools` | The scripts that made `assets` from catcart |

## Using the models

- Units are metres, +Y is up, and the kart and cats face **+X**.
- `kart.glb`: `WheelFL/FR/RL/RR` and `SteeringWheel` are separate nodes. Add the cat to `CatSeat`. `ExhaustL/R` mark the boost flames.
- `cat.glb`: `Body > Head > EyeL, EyeR, Whiskers` and `Body > TailA > TailB > TailC`, all separate for animation. It wears the grey coat; swap in the others from `cats.json`. The coat uses the **second** UV set (in three.js, `texture.channel = 1` and `flipY = false`).
- `cat_fur_near.glb` (20 layers) and `cat_fur_far.glb` (8 layers) are the coat, and `cat_tips.glb` the ear tufts and loose hairs. All hang on the same nodes as the cat. `src/game/fur.ts` draws them, `src/game/face.ts` moves the eyes, ears and wind, and `tools/pack_fur.mjs` explains what is stored in them.
- `room.glb` is the whole placed room. Its materials are plain colours; `surfaces.json` says how to add the textures. The floor boards are a shader in `reference/unreal/world_materials.py`.
- `room_collision.glb` holds only the solid things, plus invisible walls, for a physics mesh.

## Making the assets again

```powershell
& "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" -b --factory-startup -P tools\convert_assets.py -- kart cat fur tips room textures
```

```powershell
node tools\pack_fur.mjs
```

```powershell
node tools\convert_data.mjs
```

The sofa and cat tower come from the ComfyUI output folder (`CATCART_FURNITURE`), because catcart only holds them as `.uasset`.
