# AGENTS.md

Guide for coding agents working on Nyankart, a cat kart racer for the browser. [README.md](README.md) covers playing, the asset formats, and adding cats and tracks. This file covers how to change the code safely.

## Stack

| Job | Tool | Notes |
|---|---|---|
| Language | TypeScript 7 | Strict. Imports keep the `.ts` ending, and only erasable syntax is allowed, because Node.js runs the tests without compiling |
| Drawing | three.js 0.188 | `WebGLRenderer`, with custom shaders added through `onBeforeCompile`. `WebGPURenderer` does not support those, so don't switch casually |
| Collisions | Rapier 0.21 (`rapier3d-compat`) | Used only for ray casts, ball sweeps and nearest points. The driving is our own code, not a physics body |
| Model compression | meshoptimizer 1.3 | Models use `EXT_meshopt_compression` |
| Build | Vite 8 | `assets/` is the public folder |
| Menus and race display | Plain HTML and CSS | No UI framework |
| Models | Blender 5.3, run without a window | Scripts in `tools/` |
| Multiplayer, planned | Colyseus 0.18 | Not installed yet, see the roadmap |

Discuss a new dependency with the owner before adding it.

## Commands

```powershell
npm install
npm run dev      # http://localhost:5173
npm test         # driving, race and track tests, about 15 seconds
npm run build    # type check, then dist/
```

The owner often has `npm run dev` open on port 5173. Leave it running and use another port for your own checks:

```powershell
npx vite --port 5183 --bypass-lock
```

Handy address options: `?auto` (the player's cat drives itself and sets no records), `?cat=snow`, `?track=kitchen`. While developing, `window.nyankart` gives access to the race, scene and camera.

## Where things are

| Path | What it does |
|---|---|
| `src/sim/kart.ts` | Driving, drift, boost, walls and ground |
| `src/sim/race.ts` | Countdown, checkpoints, laps, places, rivals, karts bumping |
| `src/sim/course.ts`, `world.ts`, `glb.ts` | Build the solid room for a track, without three.js |
| `src/main.ts` | Loads everything and runs the game loop |
| `src/game/room.ts` | Rooms, floors and light (`LOOKS`) |
| `src/game/kartView.ts`, `fur.ts`, `face.ts` | Kart, fur, and moving eyes and ears |
| `src/game/ui.ts`, `index.html`, `src/style.css` | Menus and race display |
| `assets/data/kart.json` | Driving values |
| `tools/` | Scripts that make the assets |
| `reference/` | Notes from the original Unreal game. Not used by the game |

## Rules

- **Keep `src/sim` free of drawing.** No three.js, DOM, clock or `Math.random` there. It runs in fixed steps of 1/60 second, and the same inputs must always give the same race. A multiplayer server will run this code.
- **`src/sim` must run in the browser and in Node.js.** The tests run it in Node.js; check the browser yourself.
- **Units** are metres and seconds, with +Y up. Karts face +X at heading 0, and headings grow when turning right. In three.js that is `rotation.y = -heading`.
- **The world is 17 times life size.** Speeds and distances shown to players are divided by `TOY` in `src/game/ui.ts`. Don't scale the driving values for this.
- **Don't edit generated files by hand.** Models, `cats.json`, `surfaces.json`, `track.json` and `tracks.json` come from the scripts in `tools/`. `kart.json` does too, from `convert_data.mjs`.
- **Every track gets a room of its own.** Don't reuse a room for a new track.
- **Race times depend on the driving values and routes.** If you change either, best times no longer compare. Say so, and give the saved records a new key in `src/game/store.ts`.
- **Comments and names** are plain English that explains why, not what.

## Before you finish

1. Run `npm test` and `npm run build`.
2. For anything visible, look at it in a browser and check the console for shader errors.
3. For drawing changes, press **F3** and check the frame time with six cats. The target is 60 frames a second on an ordinary laptop, which has not been measured yet.
4. Watch the download size. The first load is about 16 MB, and other rooms load only when their track is chosen.

## Asset pipeline

Blender writes full-size models to `raw/`, which git ignores, and `tools/pack_models.mjs` makes the small ones in `assets/models`. README.md lists the commands.

- `convert_assets.py` and `convert_data.mjs` need the original Unreal project, set with `CATCART_ART`. **Treat that project as read-only.**
- `build_props.py`, `build_rooms.py` and `make_tracks.mjs` need nothing outside this repository.
- In rooms, objects whose name starts with `Air` have no collision, and materials called `S_<stuff>_<name>` get that texture.

## Roadmap

Planned, not started. Agree on the approach with the owner before beginning either one.

### Multiplayer

Online races for up to six players, with rival cats filling the empty places.

- Colyseus server in Node.js that runs `src/sim` and decides the result. Players send only `KartInput` (gas, steer, drift).
- Each browser predicts its own kart with the same `stepKart`, then corrects itself from the server. Other karts are shown slightly in the past and smoothed.
- Already in place: fixed steps, plain-data race state, seeded random numbers, a grid for six, and collision loading without three.js.
- Still needed: a lobby or invite link, several human players in `Race` (racer 0 is treated as the player, for example in the rivals' rubber band), handling lost connections, and somewhere to host the server.
- Test that a race gives the same result in the browser and in Node.js, and try it with added network delay.

### Touch controls on phones

- Steering on the left; gas, brake and drift on the right. `Controls.drive()` in `src/game/input.ts` should return the same `KartInput` as the keyboard and gamepad.
- Buttons for pause, back on track and looking at the cat, shown only on touch screens. Hide the key hints there.
- Fit the menus and race display to small and rotated screens, including notches.
- Choose a lower picture quality by default on phones, and test on real devices. Graphics memory and heat are the likely limits.

### Later ideas

- Light baked into textures for softer rooms.
- A smaller living room model, the largest file at 5 MB.
