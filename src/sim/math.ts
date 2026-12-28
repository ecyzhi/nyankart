// The same small helpers Unreal's Blueprints used, so the driving formulas can be read side by side.
export const DEG = Math.PI / 180
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** Moves part of the way to the target, more per second the higher the speed (FInterpTo). */
export const approach = (now: number, target: number, dt: number, speed: number) => now + (target - now) * clamp(dt * speed, 0, 1)
/** Moves to the target by at most rate * dt (FInterpTo_Constant). */
export const moveTo = (now: number, target: number, dt: number, rate: number) => now + clamp(target - now, -rate * dt, rate * dt)
/** An angle in radians brought into -PI..PI. */
export const wrapAngle = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))
