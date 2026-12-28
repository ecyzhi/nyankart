import RAPIER from '@dimforge/rapier3d-compat'
import { readTriangles } from './glb.ts'
import type { Vec3, World } from './types.ts'

const DOWN = { x: 0, y: -1, z: 0 }, UPRIGHT = { x: 0, y: 0, z: 0, w: 1 }
const SKIN = 0.002 // stop this far short of a surface, so the next move doesn't start inside it

/** Loads the collision mesh into Rapier. Works in a browser and in Node.js. */
export async function createWorld(collisionGlb: ArrayBuffer): Promise<World> {
  await RAPIER.init()
  const { vertices, indices } = await readTriangles(collisionGlb)
  const physics = new RAPIER.World({ x: 0, y: 0, z: 0 })
  physics.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices))
  physics.step() // queries see the mesh only after one step
  const balls = new Map<number, InstanceType<typeof RAPIER.Ball>>()

  /** Which way is out of the nearest surface, and how far away it is. */
  const nearest = (p: Vec3) => {
    const q = physics.projectPoint(p, false)
    if (!q) return null
    const x = p.x - q.point.x, y = p.y - q.point.y, z = p.z - q.point.z, distance = Math.hypot(x, y, z)
    return { distance, normal: distance > 1e-6 ? { x: x / distance, y: y / distance, z: z / distance } : { x: 0, y: 1, z: 0 } }
  }

  return {
    groundBelow(x, y, z, reach) {
      const hit = physics.castRay(new RAPIER.Ray({ x, y, z }, DOWN), reach, true)
      return hit ? y - hit.timeOfImpact : null
    },
    ray(from, direction, reach) {
      return physics.castRay(new RAPIER.Ray(from, direction), reach, true)?.timeOfImpact ?? null
    },
    sweep(from, move, radius) {
      const length = Math.hypot(move.x, move.y, move.z)
      const start = nearest(from)
      if (start && start.distance < radius) return { share: 0, normal: start.normal, overlap: true }
      if (length < 1e-7) return null
      let ball = balls.get(radius)
      if (!ball) balls.set(radius, (ball = new RAPIER.Ball(radius)))
      const hit = physics.castShape(from, UPRIGHT, move, ball, 0, 1, true)
      if (!hit) return null
      const t = hit.time_of_impact
      const normal = nearest({ x: from.x + move.x * t, y: from.y + move.y * t, z: from.z + move.z * t })?.normal ?? { x: 0, y: 1, z: 0 }
      if (normal.x * move.x + normal.y * move.y + normal.z * move.z > 0) return null // already leaving it
      return { share: Math.max(0, t - SKIN / length), normal, overlap: false }
    },
  }
}
