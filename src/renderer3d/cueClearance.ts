import { clampCueTipOffset } from "../core/physics";
import type { BallSnapshot, CueTipOffset, TableDimensions } from "../core/types";

export const CUE_BASE_ELEVATION_RAD = (1.8 * Math.PI) / 180;
export const CUE_MAX_PLAYABLE_ELEVATION_RAD = (32 * Math.PI) / 180;
export const CUE_MAX_VISUAL_ELEVATION_RAD = (60 * Math.PI) / 180;
export const CUE_LENGTH_METERS = 1.45;
export const CUE_TIP_RADIUS_METERS = 0.0048;
export const CUE_BUTT_RADIUS_METERS = 0.0145;
export const CUE_TIP_SURFACE_GAP_METERS = 0.004;
export const CUE_BASE_GAP_METERS = 0.048;
export const CUE_MAX_PULLBACK_METERS = 0.28;
export const CUE_OBSTACLE_CLEARANCE_MARGIN = 0.003;
export const RAIL_CLEAR_HEIGHT_METERS = 0.048;

const RAIL_NEAR_ZONE_METERS = 0.45;
const RAIL_MIN_LEVER_METERS = 0.002;

export type CueObstacleSource = "none" | "rail" | "ball" | "both";

export interface CueClearanceParams {
  readonly cueBall: BallSnapshot;
  readonly aimAngleRad: number;
  readonly balls: readonly BallSnapshot[];
  readonly table: TableDimensions;
  readonly tipOffset: CueTipOffset;
  readonly maxTipOffsetRatio: number;
  readonly pullbackMeters?: number;
}

export interface CueClearanceResult {
  readonly elevationRad: number;
  readonly elevationDeg: number;
  readonly minTipY: number;
  readonly clampedTipOffset: CueTipOffset;
  readonly blockedBy: CueObstacleSource;
  readonly nearestObstacleDist: number | null;
}

type ClearanceObstacle =
  | {
      readonly source: "ball";
      readonly leverA: number;
      readonly sCenter: number;
      readonly rCross: number;
    }
  | {
      readonly source: "rail";
      readonly leverA: number;
      readonly sRailInner: number;
      readonly rRail: number;
      readonly isAtOrPastRail: boolean;
    };

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

export function cueRadiusAt(distanceFromTip: number): number {
  const t = clamp(distanceFromTip / CUE_LENGTH_METERS, 0, 1);
  return CUE_TIP_RADIUS_METERS + (CUE_BUTT_RADIUS_METERS - CUE_TIP_RADIUS_METERS) * t;
}

/**
 * Closed-form smallest elevation e >= 0 solving: A * sin(e) + B * cos(e) >= r.
 */
export function solveTangentElevation(A: number, B: number, r: number): number {
  const D = Math.hypot(A, B);
  if (!Number.isFinite(D) || D <= 1e-9 || r >= D) {
    return CUE_MAX_VISUAL_ELEVATION_RAD;
  }
  return Math.max(0, Math.asin(clamp(r / D, -1, 1)) - Math.atan2(B, A));
}

function computeInnerTableExitDistance(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  width: number,
  height: number,
): number {
  if (
    (originX < 0 && dirX < 0) ||
    (originX > width && dirX > 0) ||
    (originY < 0 && dirY < 0) ||
    (originY > height && dirY > 0)
  ) {
    return 0;
  }
  let tMin = Infinity;
  if (Math.abs(dirX) > 1e-12) {
    const boundX = dirX > 0 ? width : 0;
    const tX = (boundX - originX) / dirX;
    if (tX >= 0) {
      tMin = Math.min(tMin, tX);
    }
  }
  if (Math.abs(dirY) > 1e-12) {
    const boundY = dirY > 0 ? height : 0;
    const tY = (boundY - originY) / dirY;
    if (tY >= 0) {
      tMin = Math.min(tMin, tY);
    }
  }
  return tMin === Infinity ? -1 : tMin;
}

/**
 * Computes exact closed-form 3D cue stick clearance matching AimGuide3D's shaft axis:
 * anchor at (sAnchor = R + CUE_TIP_SURFACE_GAP_METERS, yTip), direction (cos(e), sin(e)).
 *
 * Prevents clipping against both blocking object balls (behind-cue snookers) and
 * cushions/rails (frozen or near-rail shots), and returns the clamped legal tip offset.
 */
export function computeCueClearance(params: CueClearanceParams): CueClearanceResult {
  const { cueBall, balls, table } = params;
  const baseTip = clampCueTipOffset(params.tipOffset);

  if (
    !Number.isFinite(table.ballRadius) ||
    table.ballRadius <= 0 ||
    !Number.isFinite(params.maxTipOffsetRatio) ||
    params.maxTipOffsetRatio <= 0
  ) {
    return {
      elevationRad: CUE_BASE_ELEVATION_RAD,
      elevationDeg: (CUE_BASE_ELEVATION_RAD * 180) / Math.PI,
      minTipY: -1,
      clampedTipOffset: baseTip,
      blockedBy: "none",
      nearestObstacleDist: null,
    };
  }

  const safeAngle = Number.isFinite(params.aimAngleRad) ? params.aimAngleRad : 0;
  const pullback =
    params.pullbackMeters !== undefined &&
    Number.isFinite(params.pullbackMeters) &&
    params.pullbackMeters > 0
      ? params.pullbackMeters
      : 0;

  const R = table.ballRadius;
  const sAnchor = R + CUE_TIP_SURFACE_GAP_METERS;
  const maxOffsetMeters = R * params.maxTipOffsetRatio;
  const sinMax = Math.sin(CUE_MAX_PLAYABLE_ELEVATION_RAD);
  const cosMax = Math.cos(CUE_MAX_PLAYABLE_ELEVATION_RAD);

  const fx = Math.cos(safeAngle);
  const fy = Math.sin(safeAngle);
  const bx = -fx;
  const by = -fy;
  const rx = -fy;
  const ry = fx;

  const maxBallScanDist = CUE_LENGTH_METERS + pullback + R;
  const maxRailScanDist = CUE_LENGTH_METERS + pullback + sAnchor;

  const collectObstacles = (latTip: number): ClearanceObstacle[] => {
    const list: ClearanceObstacle[] = [];

    // 1. Scan blocking object balls behind the cue ball (snooker over another ball)
    for (const ball of balls) {
      if (ball.potted || ball.id === cueBall.id) {
        continue;
      }
      const dx = ball.x - cueBall.x;
      const dy = ball.y - cueBall.y;
      const sCenter = dx * bx + dy * by;
      const leverA = sCenter - sAnchor;
      if (leverA <= 0 || sCenter > maxBallScanDist) {
        continue;
      }
      const dPerp = Math.abs(dx * rx + dy * ry - latTip);
      const rCue = cueRadiusAt(Math.max(0, leverA));
      const combinedR = R + rCue + CUE_OBSTACLE_CLEARANCE_MARGIN;
      if (dPerp < combinedR) {
        const rCross = Math.sqrt(Math.max(0, combinedR * combinedR - dPerp * dPerp));
        list.push({
          source: "ball",
          leverA,
          sCenter,
          rCross,
        });
      }
    }

    // 2. Scan cushion & wooden rail exit along the laterally shifted cue axis
    const rayX = cueBall.x + latTip * rx;
    const rayY = cueBall.y + latTip * ry;
    const sRailInner = computeInnerTableExitDistance(
      rayX,
      rayY,
      bx,
      by,
      table.width,
      table.height,
    );
    if (sRailInner >= 0 && sRailInner <= maxRailScanDist) {
      const rawLeverA = sRailInner - sAnchor;
      const isAtOrPastRail = rawLeverA <= RAIL_MIN_LEVER_METERS;
      const leverA = Math.max(RAIL_MIN_LEVER_METERS, rawLeverA);
      const rCue = cueRadiusAt(Math.max(0, rawLeverA));
      const rRail = rCue + CUE_OBSTACLE_CLEARANCE_MARGIN;
      const baseElevReq = solveTangentElevation(leverA, R - RAIL_CLEAR_HEIGHT_METERS, rRail);
      if (sRailInner < RAIL_NEAR_ZONE_METERS || baseElevReq > CUE_BASE_ELEVATION_RAD) {
        list.push({
          source: "rail",
          leverA,
          sRailInner,
          rRail,
          isAtOrPastRail,
        });
      }
    }

    return list;
  };

  const computeMinTipY = (list: readonly ClearanceObstacle[]): number => {
    let yTipMin = 0;
    for (const o of list) {
      let candidate: number;
      if (o.source === "ball") {
        candidate = R + (o.rCross - o.leverA * sinMax) / cosMax;
      } else if (o.isAtOrPastRail) {
        candidate = RAIL_CLEAR_HEIGHT_METERS + o.rRail;
      } else {
        candidate = RAIL_CLEAR_HEIGHT_METERS + (o.rRail - o.leverA * sinMax) / cosMax;
      }
      if (candidate > yTipMin) {
        yTipMin = candidate;
      }
    }
    return clamp((yTipMin - R) / maxOffsetMeters, -1, 0.82);
  };

  const clampWithMinY = (offset: CueTipOffset, floorY: number): CueTipOffset => {
    if (offset.y >= floorY) {
      return offset;
    }
    const y = floorY;
    const maxX = Math.sqrt(Math.max(0, 1 - y * y));
    const x = clamp(offset.x, -maxX, maxX);
    return { x, y };
  };

  // Pass 1: evaluate at requested lateral offset
  let obstacles = collectObstacles(baseTip.x * maxOffsetMeters);
  let minTipY = computeMinTipY(obstacles);
  let clampedTipOffset = clampWithMinY(baseTip, minTipY);

  // Pass 2: if unit-disk clamping narrowed x, rescan obstacles for self-consistency
  if (Math.abs(clampedTipOffset.x - baseTip.x) > 1e-6) {
    obstacles = collectObstacles(clampedTipOffset.x * maxOffsetMeters);
    minTipY = computeMinTipY(obstacles);
    clampedTipOffset = clampWithMinY(clampedTipOffset, minTipY);
  }

  // Final closed-form tangent elevation from the actual clamped tip height
  const yTip = R + clampedTipOffset.y * maxOffsetMeters;
  let elevationRad = CUE_BASE_ELEVATION_RAD;
  let railBlocked = false;
  let ballBlocked = false;
  let nearestObstacleDist: number | null = null;

  for (const o of obstacles) {
    let reqElev: number;
    let obsTipMinY: number;
    let distMetric: number;

    if (o.source === "ball") {
      reqElev = solveTangentElevation(o.leverA, yTip - R, o.rCross);
      const yMin = R + (o.rCross - o.leverA * sinMax) / cosMax;
      obsTipMinY = (yMin - R) / maxOffsetMeters;
      distMetric = o.sCenter;
    } else {
      reqElev = solveTangentElevation(o.leverA, yTip - RAIL_CLEAR_HEIGHT_METERS, o.rRail);
      const yMin = o.isAtOrPastRail
        ? RAIL_CLEAR_HEIGHT_METERS + o.rRail
        : RAIL_CLEAR_HEIGHT_METERS + (o.rRail - o.leverA * sinMax) / cosMax;
      obsTipMinY = (yMin - R) / maxOffsetMeters;
      distMetric = o.sRailInner;
    }

    if (reqElev > elevationRad) {
      elevationRad = reqElev;
    }

    const restrictsCue = reqElev > CUE_BASE_ELEVATION_RAD + 0.005 || obsTipMinY > -0.99;
    if (restrictsCue) {
      if (o.source === "rail") {
        railBlocked = true;
      } else {
        ballBlocked = true;
      }
      if (nearestObstacleDist === null || distMetric < nearestObstacleDist) {
        nearestObstacleDist = distMetric;
      }
    }
  }

  elevationRad = Math.min(elevationRad, CUE_MAX_VISUAL_ELEVATION_RAD);

  let blockedBy: CueObstacleSource = "none";
  if (railBlocked && ballBlocked) {
    blockedBy = "both";
  } else if (railBlocked) {
    blockedBy = "rail";
  } else if (ballBlocked) {
    blockedBy = "ball";
  }

  return {
    elevationRad,
    elevationDeg: (elevationRad * 180) / Math.PI,
    minTipY,
    clampedTipOffset,
    blockedBy,
    nearestObstacleDist,
  };
}
