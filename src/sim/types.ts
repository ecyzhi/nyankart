export interface Vec3 { x: number; y: number; z: number }

/** What a driver asks for in one step. This is all a player will need to send to a server. */
export interface KartInput { gas: number; steer: number; drift: boolean }

/** Everything that changes about a kart while it drives. Plain data, so it can be copied, compared and sent. */
export interface KartState {
  x: number; y: number; z: number
  /** Radians. 0 faces +X and it grows when turning right. */
  heading: number
  speed: number; slide: number; fallSpeed: number
  steer: number; turnRate: number
  driftSide: number; driftTime: number; boostTime: number
  grounded: boolean; groundPitch: number; groundRoll: number
  /** 0-1, how hard it was just shaken by a landing or a bump. */
  bounce: number
  trappedTime: number
  freeX: number; freeY: number; freeZ: number
}

export type RivalLevel = 'easy' | 'normal' | 'hard'

export interface KartTuning {
  topSpeed: number; acceleration: number; brakePower: number; turnSpeed: number; grip: number; driftGrip: number; gravity: number
  reverseSpeed: number; reverseAcceleration: number; coastDeceleration: number
  drift: { minSpeed: number; minSteer: number; turn: number; steerShare: number; chargeTime: number; boostPerSecond: number; maxBoostTime: number }
  boost: { speedFactor: number; extraAcceleration: number }
  hull: { radius: number; centreHeight: number }
  bumpDiscs: { offset: number; touchDistance: number; bounce: number }
  rivals: { paceByLevel: Record<RivalLevel, number>; rubberBandPerMetre: number; rubberBandRange: [number, number] }
  camera: { distance: number; height: number; pitch: number; fov: number; fovAtTopSpeed: number; boostFov: number; positionLag: number; rotationLag: number; maxLag: number }
}

export interface TrackData {
  halfWidth: number; laps: number; offTrackDistance: number; gateReach: number
  start: { position: [number, number, number]; yawDegrees: number }
  grid: { slots: [number, number][] }
  gates: [number, number][]; centre: [number, number][]
  map: { image: string; centre: [number, number]; scalePerMetre: number }
}

/** The solid room, as the driving code sees it. */
export interface World {
  /** Height of the floor below a point, or null. */
  groundBelow(x: number, y: number, z: number, reach: number): number | null
  /** Moves a ball until it touches something. `share` is how much of the move it made. */
  sweep(from: Vec3, move: Vec3, radius: number): { share: number; normal: Vec3; overlap: boolean } | null
  /** Distance to the first thing along a direction, or null. */
  ray(from: Vec3, direction: Vec3, reach: number): number | null
}
