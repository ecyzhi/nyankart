# Notes for porting the Unreal logic

`kart_graphs/*.bp` are the Blueprints as text. The ones that matter most:

| File | What it does |
|---|---|
| `BP_Kart.Drive` | Speed, steering, drift, boost, slide |
| `BP_Kart.Move`, `FollowGround`, `ProbeGround` | Sliding along walls, ground height, ramps and falling |
| `BP_Kart.Race`, `CrossLine`, `PutBack` | Laps, checkpoints, progress, wrong way, back on track |
| `BP_Kart.Think`, `BP_Player.RunRivals` | Rival steering, overtaking, rubber band |
| `BP_Player.Bumps`, `Knock`, `Rank` | Kart against kart, places |
| `BP_Kart.Animate`, `LookAround` | Wheels, lean, cat movement, camera |

- The graphs work in centimetres; `assets/data` is in metres.
- Unreal is left-handed: a positive yaw turns right. With +Y up in glTF, a positive yaw turns left. Unreal `(x, y, z)` in cm is `(x, z, y) / 100` here.
- `FInterpTo(a, b, dt, speed)` is `a + (b - a) * clamp(dt * speed, 0, 1)`.
- The step is clamped to 0.001 to 0.05 s and follows the frame rate. For multiplayer use a fixed step instead.
- Values set in class defaults are in `unreal/kart_blueprint.py` and `unreal/build_ui.py`.
