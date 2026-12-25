import { clampCueTipOffset } from "../core/physics";
import type { BallSnapshot, CueTipOffset, TableDimensions } from "../core/types";

export const CUE_BASE_ELEVATION_RAD = (1.8 * Math.PI) / 180;
export const CUE_MAX_PLAYABLE_ELEVATION_RAD = (32 * Math.PI) / 180;
export const CUE_MAX_VISUAL_ELEVATION_RAD = (36 * Math.PI) / 180;
export const CUE_LENGTH_METERS = 1.45;
export const CUE_TIP_RADIUS_METERS = 0.0048;
export const CUE_BUTT_RADIUS_METERS = 0.0145;
export const CUE_TIP_SURFACE_GAP_METERS = 0.002;
export const CUE_BASE_GAP_METERS = 0.048;
export const CUE_MAX_PULLBACK_METERS = 0.28;
export const CUE_OBSTACLE_CLEARANCE_MARGIN = 0.003;
export const RAIL_CLEAR_HEIGHT_METERS = 0.048;
export const RAIL_SLOPE_OFFSET_METERS = 0.022;
export const RAIL_SLOPE_HEIGHT_METERS = 0.039;
export const RAIL_WOOD_OFFSET_METERS = 0.062;
export const RAIL_WOOD_HEIGHT_METERS = 0.0445;

const RAIL_NEAR_ZONE_METERS = 0.45;
const RAIL_MIN_LEVER_METERS = 0.002;

const RAIL_PROFILE_POINTS: readonly {
  readonly offsetMeters: number;
  readonly heightMeters: number;
}[] = [
  { offsetMeters: RAIL_SLOPE_OFFSET_METERS, heightMeters: RAIL_SLOPE_HEIGHT_METERS },
  { offsetMeters: RAIL_WOOD_OFFSET_METERS, heightMeters: RAIL_WOOD_HEIGHT_METERS },
];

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
      readonly heightMeters: number;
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
 * Horizontal distance from the cue ball center to the true leather tip contact anchor
 * on the sphere surface at local offset (latMeters, vertMeters), plus physical tip gap.
 */
export function computeTipSurfaceAnchorDist(
  ballRadius: number,
  latMeters: number,
  vertMeters: number,
): number {
  return (
    Math.sqrt(
      Math.max(0, ballRadius * ballRadius - latMeters * latMeters - vertMeters * vertMeters),
    ) + CUE_TIP_SURFACE_GAP_METERS
  );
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
 * Computes exact closed-form 3D cue stick clearance matching CueRenderer's shaft axis:
 * anchor at (sAnchor = computeTipSurfaceAnchorDist(R, latTip, vertTip), yTip), direction (cos(e), sin(e)).
 *
 * Prevents clipping against both blocking object balls (behind-cue snookers) and the
 * real 2-point cushion-slope + wood-frame rail profile, returning the clamped legal tip offset.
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
  const maxRailScanDist = CUE_LENGTH_METERS + pullback + R + CUE_TIP_SURFACE_GAP_METERS;

  const collectObstacles = (latTip: number, vertTip: number): ClearanceObstacle[] => {
    const list: ClearanceObstacle[] = [];
    const sAnchor = computeTipSurfaceAnchorDist(R, latTip, vertTip);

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

    // 2. Scan real 2-point cushion-slope & wood-frame rail profile along the shifted cue axis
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
      for (const pt of RAIL_PROFILE_POINTS) {
        const sObstacle = sRailInner + pt.offsetMeters;
        const rawLeverA = sObstacle - sAnchor;
        const isAtOrPastRail = rawLeverA <= RAIL_MIN_LEVER_METERS;
        const leverA = Math.max(RAIL_MIN_LEVER_METERS, rawLeverA);
        const rCue = cueRadiusAt(Math.max(0, rawLeverA));
        const rRail = rCue + CUE_OBSTACLE_CLEARANCE_MARGIN;
        const baseElevReq = solveTangentElevation(leverA, R - pt.heightMeters, rRail);
        if (sRailInner < RAIL_NEAR_ZONE_METERS || baseElevReq > CUE_BASE_ELEVATION_RAD) {
          list.push({
            source: "rail",
            leverA,
            sRailInner,
            heightMeters: pt.heightMeters,
            rRail,
            isAtOrPastRail,
          });
        }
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
        candidate = o.heightMeters + o.rRail;
      } else {
        candidate = o.heightMeters + (o.rRail - o.leverA * sinMax) / cosMax;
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

  // Pass 1: evaluate at requested tip offset
  let obstacles = collectObstacles(baseTip.x * maxOffsetMeters, baseTip.y * maxOffsetMeters);
  let minTipY = computeMinTipY(obstacles);
  let clampedTipOffset = clampWithMinY(baseTip, minTipY);

  // Pass 2: if clamping moved tip offset (x or y), rescan obstacles so sAnchor matches the clamped point
  if (
    Math.abs(clampedTipOffset.x - baseTip.x) > 1e-6 ||
    Math.abs(clampedTipOffset.y - baseTip.y) > 1e-6
  ) {
    obstacles = collectObstacles(
      clampedTipOffset.x * maxOffsetMeters,
      clampedTipOffset.y * maxOffsetMeters,
    );
    minTipY = computeMinTipY(obstacles);
    clampedTipOffset = clampWithMinY(clampedTipOffset, minTipY);
  }

  // Final closed-form tangent elevation using exact sAnchor at the final clamped tip offset
  const finalLat = clampedTipOffset.x * maxOffsetMeters;
  const finalVert = clampedTipOffset.y * maxOffsetMeters;
  const finalObstacles = collectObstacles(finalLat, finalVert);
  const yTip = R + finalVert;
  let elevationRad = CUE_BASE_ELEVATION_RAD;
  let railBlocked = false;
  let ballBlocked = false;
  let nearestObstacleDist: number | null = null;

  for (const o of finalObstacles) {
    let reqElev: number;
    let obsTipMinY: number;
    let distMetric: number;

    if (o.source === "ball") {
      reqElev = solveTangentElevation(o.leverA, yTip - R, o.rCross);
      const yMin = R + (o.rCross - o.leverA * sinMax) / cosMax;
      obsTipMinY = (yMin - R) / maxOffsetMeters;
      distMetric = o.sCenter;
    } else {
      reqElev = solveTangentElevation(o.leverA, yTip - o.heightMeters, o.rRail);
      const yMin = o.isAtOrPastRail
        ? o.heightMeters + o.rRail
        : o.heightMeters + (o.rRail - o.leverA * sinMax) / cosMax;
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
