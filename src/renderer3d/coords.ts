import * as THREE from "three";
import type { Quat, TableDimensions } from "../core/types";

export interface CoreVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface WorldVec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * Maps a right-handed Core coordinate (x: baulk->top, y: top rail->bottom rail, z: down into cloth)
 * into the right-handed Three.js world frame (X: baulk->top, Y: up, Z: top rail->bottom rail),
 * centered horizontally at the playing surface midpoint (table.width/2, 0, table.height/2).
 */
export function coreToWorld(
  x: number,
  y: number,
  table: TableDimensions,
  coreZ = 0,
  target: THREE.Vector3 = new THREE.Vector3(),
): THREE.Vector3 {
  return target.set(
    x - table.width * 0.5,
    -coreZ,
    y - table.height * 0.5,
  );
}

/**
 * Maps a resting ball center on the cloth (coreZ = -ballRadius) to Three.js world coordinates.
 */
export function coreBallToWorld(
  x: number,
  y: number,
  table: TableDimensions,
  target: THREE.Vector3 = new THREE.Vector3(),
): THREE.Vector3 {
  return coreToWorld(x, y, table, -table.ballRadius, target);
}

/**
 * Converts a Core direction vector (dx, dy, dz) into the Three.js world frame without translation.
 */
export function coreDirToWorld(
  dx: number,
  dy: number,
  dz = 0,
  target: THREE.Vector3 = new THREE.Vector3(),
): THREE.Vector3 {
  return target.set(dx, -dz, dy);
}

/**
 * Inverse mapping from Three.js world coordinates back to Core coordinates.
 */
export function worldToCore(
  worldPos: WorldVec3Like,
  table: TableDimensions,
): CoreVec3 {
  return {
    x: worldPos.x + table.width * 0.5,
    y: worldPos.z + table.height * 0.5,
    z: -worldPos.y,
  };
}

/**
 * Converts a Core orientation quaternion into the Three.js world frame.
 * Since M = [[1,0,0],[0,0,-1],[0,1,0]] has det(M) = +1, rotation axes map via (x, y, z) -> (x, -z, y).
 */
export function coreQuatToThree(
  q: Quat,
  target: THREE.Quaternion = new THREE.Quaternion(),
): THREE.Quaternion {
  return target.set(q.x, -q.z, q.y, q.w);
}

/**
 * Converts a Core aiming angle (radians in XY plane) into a horizontal unit forward vector in world XZ.
 */
export function aimAngleToWorldForward(
  angleRad: number,
  target: THREE.Vector3 = new THREE.Vector3(),
): THREE.Vector3 {
  return target.set(Math.cos(angleRad), 0, Math.sin(angleRad));
}

/**
 * Converts a Core aiming angle into the horizontal unit right-hand vector when looking forward from above.
 */
export function aimAngleToWorldRight(
  angleRad: number,
  target: THREE.Vector3 = new THREE.Vector3(),
): THREE.Vector3 {
  return target.set(-Math.sin(angleRad), 0, Math.cos(angleRad));
}
