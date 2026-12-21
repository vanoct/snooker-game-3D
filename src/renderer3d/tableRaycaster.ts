import * as THREE from "three";
import type { BallSnapshot, TableDimensions } from "../core/types";
import { coreBallToWorld, worldToCore } from "./coords";

export interface NdcPoint {
  readonly x: number;
  readonly y: number;
}

export interface ClientRectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface TablePlaneHit {
  readonly worldPoint: THREE.Vector3;
  readonly coreX: number;
  readonly coreY: number;
  readonly insidePlayingSurface: boolean;
}

export interface BallPickHit {
  readonly ballId: number;
  readonly ball: BallSnapshot;
  readonly distance: number;
  readonly hitPoint: THREE.Vector3;
}

const _raycaster = new THREE.Raycaster();
const _ndcVec = new THREE.Vector2();
const _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();
const _ballCenter = new THREE.Vector3();
const _oc = new THREE.Vector3();

/**
 * Converts a client-space pointer coordinate to normalized device coordinates [-1, 1].
 */
export function clientPointToNdc(
  clientX: number,
  clientY: number,
  rect: ClientRectLike,
): NdcPoint {
  const safeWidth = rect.width > 0 ? rect.width : 1;
  const safeHeight = rect.height > 0 ? rect.height : 1;
  return {
    x: ((clientX - rect.left) / safeWidth) * 2 - 1,
    y: -(((clientY - rect.top) / safeHeight) * 2 - 1),
  };
}

/**
 * Intersects a camera ray with the horizontal ball-center plane (Y = table.ballRadius)
 * and maps the intersection point strictly through coords.worldToCore.
 */
export function raycastTablePlane(
  ndc: NdcPoint,
  camera: THREE.Camera,
  table: TableDimensions,
): TablePlaneHit | null {
  if (!Number.isFinite(ndc.x) || !Number.isFinite(ndc.y)) {
    return null;
  }

  _ndcVec.set(ndc.x, ndc.y);
  _raycaster.setFromCamera(_ndcVec, camera);
  _plane.setComponents(0, 1, 0, -table.ballRadius);

  const hit = _raycaster.ray.intersectPlane(_plane, _hitPoint);
  if (!hit) {
    return null;
  }

  const worldPoint = hit.clone();
  const core = worldToCore(worldPoint, table);
  const r = table.ballRadius;
  const insidePlayingSurface =
    core.x >= r &&
    core.x <= table.width - r &&
    core.y >= r &&
    core.y <= table.height - r;

  return {
    worldPoint,
    coreX: core.x,
    coreY: core.y,
    insidePlayingSurface,
  };
}

/**
 * Analytic ray-sphere picking across all unpotted balls mapped via coords.coreBallToWorld.
 * Returns the closest hit ball or null when the ray misses every ball.
 */
export function pickBallAtRay(
  ndc: NdcPoint,
  camera: THREE.Camera,
  balls: readonly BallSnapshot[],
  table: TableDimensions,
  pickRadiusMultiplier = 1.25,
): BallPickHit | null {
  if (!Number.isFinite(ndc.x) || !Number.isFinite(ndc.y)) {
    return null;
  }

  _ndcVec.set(ndc.x, ndc.y);
  _raycaster.setFromCamera(_ndcVec, camera);

  const rayOrigin = _raycaster.ray.origin;
  const rayDir = _raycaster.ray.direction;
  const safeMultiplier = Number.isFinite(pickRadiusMultiplier)
    ? pickRadiusMultiplier
    : 1.25;
  const radius = table.ballRadius * Math.max(0.5, safeMultiplier);
  const radiusSq = radius * radius;

  let bestBall: BallSnapshot | null = null;
  let bestDist = Infinity;

  for (const ball of balls) {
    if (ball.potted) {
      continue;
    }
    coreBallToWorld(ball.x, ball.y, table, _ballCenter);
    _oc.subVectors(rayOrigin, _ballCenter);

    const b = _oc.dot(rayDir);
    const c = _oc.lengthSq() - radiusSq;
    const discriminant = b * b - c;
    if (discriminant < 0) {
      continue;
    }

    const sqrtDisc = Math.sqrt(discriminant);
    let t = -b - sqrtDisc;
    if (t < 0) {
      t = -b + sqrtDisc;
    }
    if (t >= 0 && t < bestDist) {
      bestDist = t;
      bestBall = ball;
    }
  }

  if (!bestBall) {
    return null;
  }

  const hitPoint = new THREE.Vector3()
    .copy(rayDir)
    .multiplyScalar(bestDist)
    .add(rayOrigin);

  return {
    ballId: bestBall.id,
    ball: bestBall,
    distance: bestDist,
    hitPoint,
  };
}
