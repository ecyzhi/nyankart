import * as THREE from 'three'
import { approach, clamp, DEG, lerp, wrapAngle } from '../sim/math.ts'
import type { KartState, KartTuning, World } from '../sim/types.ts'
import type { Look } from './input.ts'

/** Follows the kart on a springy arm and swings round it on request (BP_Kart.LookAround and the spring arm's settings). */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.08, 400)
  private yaw = 0; private pitch = 0; private idle = 101; private front = false
  private zoom: number; private arm: number; private fov: number
  private heading: number | null = null
  /** 0-1 from the settings. */
  speed = 0.5; viewWidth = 0.5
  private readonly pivot = new THREE.Vector3()
  private readonly targetVec = new THREE.Vector3()
  private readonly behindVec = new THREE.Vector3()
  private readonly viewVec = new THREE.Vector3()
  private readonly awayVec = new THREE.Vector3()
  private readonly lookVec = new THREE.Vector3()
  private readonly tuning: KartTuning
  /** What the camera must not go through. */
  world: World | null = null
  constructor(tuning: KartTuning) {
    this.tuning = tuning
    this.zoom = this.arm = tuning.camera.distance
    this.fov = tuning.camera.fov
  }

  /** Jumps straight behind the kart, after a start or a reset. */
  snap() { this.heading = null; this.yaw = this.pitch = 0; this.idle = 101; this.front = false }

  update(k: KartState, look: Look, dt: number) {
    const c = this.tuning.camera
    if (look.flip) { this.front = !this.front; this.idle = 101 }
    this.zoom = clamp(this.zoom + look.zoom * 0.35, 1.5, 5.6)
    if (Math.abs(look.yaw) + Math.abs(look.pitch) > 1e-4) {
      this.idle = 0
      this.front = false
      this.yaw += look.yaw * (0.4 + 1.2 * this.speed)
      this.pitch = clamp(this.pitch + look.pitch * (0.4 + 1.2 * this.speed), -42, 20)
    } else {
      this.idle += dt
      const back = this.idle > 100 || (this.idle > 1.4 && Math.abs(k.speed) > 2.5)
      if (this.front) {
        this.yaw = approach(((this.yaw % 360) + 360) % 360, 180, dt, 6)
        this.pitch = approach(this.pitch, 6, dt, 6)
      } else if (back) {
        // Parked, the camera stays where it was left. Driving, it drifts back behind the kart
        this.yaw = approach(wrapAngle(this.yaw * DEG) / DEG, 0, dt, 3.2)
        this.pitch = approach(this.pitch, 0, dt, 3.2)
      }
    }
    // Seen from the side or front the cat is the subject: look lower and come closer
    const round = Math.min(1, Math.abs(wrapAngle(this.yaw * DEG) / DEG) / 80)
    this.arm = approach(this.arm, this.zoom * lerp(1, 0.82, round), dt, 7)

    const target = this.targetVec.set(k.x, k.y + lerp(c.height, 0.12, round), k.z)
    if (this.heading === null) { this.heading = k.heading; this.pivot.copy(target) }
    this.heading += wrapAngle(k.heading - this.heading) * clamp(dt * c.rotationLag, 0, 1)
    this.pivot.lerp(target, clamp(dt * c.positionLag, 0, 1))
    const behind = this.behindVec.copy(this.pivot).sub(target)
    if (behind.length() > c.maxLag) this.pivot.copy(target).add(behind.setLength(c.maxLag))

    const yaw = this.heading + this.yaw * DEG, pitch = (c.pitch + this.pitch) * DEG
    const view = this.viewVec.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch))
    const away = this.awayVec.copy(view).negate()
    const free = this.world?.ray(this.pivot, away, this.arm + 0.2) ?? null
    this.camera.position.copy(this.pivot).addScaledVector(away, free === null ? this.arm : Math.max(0.4, Math.min(this.arm, free - 0.2)))
    this.camera.lookAt(this.lookVec.copy(this.camera.position).add(view))

    // Opens up with speed. The angle is across the screen, as in Unreal; three.js wants it from top to bottom
    const ratio = Math.min(1, Math.abs(k.speed) / this.tuning.topSpeed)
    this.fov = approach(this.fov, 68 + 20 * this.viewWidth + (c.fovAtTopSpeed - c.fov) * ratio + (k.boostTime > 0 ? c.boostFov : 0), dt, 4)
    this.applyView()
  }

  private applyView() {
    this.camera.fov = (2 * Math.atan(Math.tan((this.fov * DEG) / 2) / Math.max(1.2, this.camera.aspect))) / DEG
    this.camera.updateProjectionMatrix()
  }

  /** Behind the menus the camera floats in front of the cat, and goes closer while one is being chosen. */
  showcase(k: KartState, near: boolean, now: number, dt: number) {
    const portrait = this.camera.aspect < 0.95
    const targetArm = portrait ? (near ? 3.2 : 3.9) : (near ? 2.62 : 3.3)
    if (this.heading !== null || this.arm > targetArm + 0.5) this.arm = targetArm
    this.heading = null // driving starts behind the kart again
    this.arm = approach(this.arm, targetArm, dt, 5)
    const yaw = k.heading + (158 + 16 * Math.sin(now * 0.22)) * DEG, pitch = (portrait ? -10 : -5) * DEG
    const view = this.viewVec.set(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch))
    const aside = 0.78 * clamp(this.camera.aspect - 0.8, 0, 1) // in landscape the menu is on the left, so the cat goes to the right
    // In portrait the menu anchors to the bottom, so shift the framing down to lift the cat into the top half.
    const yOffset = portrait ? (near ? -0.18 : -0.42) : 0.14
    this.camera.position.set(k.x, k.y + yOffset, k.z).addScaledVector(view, -this.arm)
    this.camera.position.x += Math.sin(yaw) * aside
    this.camera.position.z -= Math.cos(yaw) * aside
    this.camera.lookAt(this.lookVec.copy(this.camera.position).add(view))
    this.fov = portrait ? 54 : 50
    this.applyView()
  }
}
