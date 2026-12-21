import { describe, expect, it } from "vitest";
import { DEFAULT_PHYSICS_CONFIG, STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import type { BallSnapshot } from "../src/core/types";
import {
  CUE_BASE_ELEVATION_RAD,
  CUE_MAX_VISUAL_ELEVATION_RAD,
  CUE_TIP_SURFACE_GAP_METERS,
  RAIL_CLEAR_HEIGHT_METERS,
  computeCueClearance,
  cueRadiusAt,
  solveTangentElevation,
} from "../src/renderer3d/cueClearance";

const TABLE = STANDARD_TABLE_DIMENSIONS;
const R = TABLE.ballRadius;
const S_ANCHOR = R + CUE_TIP_SURFACE_GAP_METERS;
const MAX_RATIO = DEFAULT_PHYSICS_CONFIG.maxTipOffsetRatio;

function makeBall(
  id: number,
  kind: BallSnapshot["kind"],
  x: number,
  y: number,
  potted = false,
): BallSnapshot {
  return {
    id,
    kind,
    points: kind === "red" ? 1 : kind === "cue" ? 0 : 2,
    x,
    y,
    vx: 0,
    vy: 0,
    omegaX: 0,
    omegaY: 0,
    omegaZ: 0,
    quat: { w: 1, x: 0, y: 0, z: 0 },
    potted,
  };
}

describe("cueClearance exact closed-form 3D solver", () => {
  it("leaves open-table shots completely unrestricted at base elevation", () => {
    const cue = makeBall(0, "cue", TABLE.width * 0.5, TABLE.height * 0.5);
    const result = computeCueClearance({
      cueBall: cue,
      aimAngleRad: 0,
      balls: [cue],
      table: TABLE,
      tipOffset: { x: 0, y: -0.9 },
      maxTipOffsetRatio: MAX_RATIO,
    });

    expect(result.blockedBy).toBe("none");
    expect(result.minTipY).toBe(-1);
    expect(result.clampedTipOffset.x).toBeCloseTo(0, 9);
    expect(result.clampedTipOffset.y).toBeCloseTo(-0.9, 9);
    expect(result.elevationRad).toBe(CUE_BASE_ELEVATION_RAD);
    expect(result.nearestObstacleDist).toBeNull();
  });

  it("clears the rail edge with zero clipping along the true 3D shaft axis for sRail = 0.08m and 0.10m", () => {
    for (const sRail of [0.08, 0.1]) {
      const cue = makeBall(0, "cue", sRail, TABLE.height * 0.5);
      const result = computeCueClearance({
        cueBall: cue,
        aimAngleRad: 0,
        balls: [cue],
        table: TABLE,
        tipOffset: { x: 0, y: -0.9 },
        maxTipOffsetRatio: MAX_RATIO,
      });

      expect(result.blockedBy).toBe("rail");
      expect(result.clampedTipOffset.y).toBeGreaterThanOrEqual(result.minTipY - 1e-9);
      const A = sRail - S_ANCHOR;
      const yTip = R + result.clampedTipOffset.y * R * MAX_RATIO;
      const rCue = cueRadiusAt(Math.max(0, A));
      const e = result.elevationRad;
      const shaftBottomAtRail = yTip + A * Math.tan(e) - rCue / Math.cos(e);
      expect(shaftBottomAtRail).toBeGreaterThanOrEqual(RAIL_CLEAR_HEIGHT_METERS);
    }
  });

  it("restricts deep screw and clamps elevation safely when cue ball is frozen to baulk cushion (x = R)", () => {
    const cue = makeBall(0, "cue", R, TABLE.height * 0.5);
    const result = computeCueClearance({
      cueBall: cue,
      aimAngleRad: 0,
      balls: [cue],
      table: TABLE,
      tipOffset: { x: 0, y: -0.9 },
      maxTipOffsetRatio: MAX_RATIO,
    });

    expect(result.blockedBy).toBe("rail");
    expect(result.minTipY).toBe(0.82);
    expect(result.clampedTipOffset.y).toBe(0.82);
    expect(result.elevationRad).toBe(CUE_MAX_VISUAL_ELEVATION_RAD);
    expect(Number.isFinite(result.elevationDeg)).toBe(true);
  });

  it("keeps true 3D perpendicular distance from blocking ball center strictly >= R + rCue", () => {
    for (const sCenter of [2 * R + 0.015, 0.1, 0.12]) {
      const cue = makeBall(0, "cue", TABLE.width * 0.5, TABLE.height * 0.5);
      const red = makeBall(1, "red", cue.x - sCenter, cue.y);
      const result = computeCueClearance({
        cueBall: cue,
        aimAngleRad: 0,
        balls: [cue, red],
        table: TABLE,
        tipOffset: { x: 0, y: -0.9 },
        maxTipOffsetRatio: MAX_RATIO,
      });

      expect(result.blockedBy).toBe("ball");
      expect(result.clampedTipOffset.y).toBeGreaterThanOrEqual(result.minTipY - 1e-9);
      const A = sCenter - S_ANCHOR;
      const yTip = R + result.clampedTipOffset.y * R * MAX_RATIO;
      const rCue = cueRadiusAt(Math.max(0, A));
      const e = result.elevationRad;
      const perpDist = Math.abs(A * Math.sin(e) + (yTip - R) * Math.cos(e));
      expect(perpDist).toBeGreaterThanOrEqual(R + rCue);
    }
  });

  it("lowers required elevation when side spin shifts the cue away from an off-center blocking ball", () => {
    const cue = makeBall(0, "cue", TABLE.width * 0.5, TABLE.height * 0.5);
    // Aiming +X, core -Y is to the player's LEFT
    const redLeft = makeBall(1, "red", cue.x - 0.14, cue.y - R * 0.9);

    const rightSide = computeCueClearance({
      cueBall: cue,
      aimAngleRad: 0,
      balls: [cue, redLeft],
      table: TABLE,
      tipOffset: { x: 0.8, y: 0 },
      maxTipOffsetRatio: MAX_RATIO,
    });
    const leftSide = computeCueClearance({
      cueBall: cue,
      aimAngleRad: 0,
      balls: [cue, redLeft],
      table: TABLE,
      tipOffset: { x: -0.8, y: 0 },
      maxTipOffsetRatio: MAX_RATIO,
    });

    expect(rightSide.elevationRad).toBeLessThan(leftSide.elevationRad);
  });

  it("preserves unit-disk and minTipY invariants under combined rail + ball blockage", () => {
    const cue = makeBall(0, "cue", R + 0.14, TABLE.height * 0.5);
    const red = makeBall(1, "red", R + 0.06, TABLE.height * 0.5);
    const result = computeCueClearance({
      cueBall: cue,
      aimAngleRad: 0,
      balls: [cue, red],
      table: TABLE,
      tipOffset: { x: 0.9, y: -0.9 },
      maxTipOffsetRatio: MAX_RATIO,
    });

    expect(result.blockedBy).toBe("both");
    expect(Math.hypot(result.clampedTipOffset.x, result.clampedTipOffset.y)).toBeLessThanOrEqual(
      1 + 1e-9,
    );
    expect(result.clampedTipOffset.y).toBeGreaterThanOrEqual(result.minTipY - 1e-9);
  });

  it("handles out-of-bounds laterally shifted ray origins and invalid table/ratio inputs without NaN", () => {
    // Cue near baulk rail aiming slightly diagonally (+X/+Y) with right side spin so rayX < 0 while bx < 0
    const nearCorner = makeBall(0, "cue", 0.005, TABLE.height * 0.5);
    const outOfBounds = computeCueClearance({
      cueBall: nearCorner,
      aimAngleRad: Math.PI * 0.15,
      balls: [nearCorner],
      table: TABLE,
      tipOffset: { x: 0.95, y: -0.5 },
      maxTipOffsetRatio: MAX_RATIO,
    });
    expect(outOfBounds.blockedBy).toBe("rail");
    expect(Number.isFinite(outOfBounds.elevationRad)).toBe(true);
    expect(Number.isFinite(outOfBounds.minTipY)).toBe(true);

    // Non-positive ballRadius guard
    const invalidTable = { ...TABLE, ballRadius: 0 };
    const safeInvalid = computeCueClearance({
      cueBall: nearCorner,
      aimAngleRad: 0,
      balls: [nearCorner],
      table: invalidTable,
      tipOffset: { x: 0.3, y: -0.4 },
      maxTipOffsetRatio: MAX_RATIO,
    });
    expect(safeInvalid.blockedBy).toBe("none");
    expect(safeInvalid.elevationRad).toBe(CUE_BASE_ELEVATION_RAD);
    expect(Number.isFinite(safeInvalid.elevationDeg)).toBe(true);

    // Non-positive maxTipOffsetRatio guard
    const safeRatio = computeCueClearance({
      cueBall: nearCorner,
      aimAngleRad: 0,
      balls: [nearCorner],
      table: TABLE,
      tipOffset: { x: 0.3, y: -0.4 },
      maxTipOffsetRatio: 0,
    });
    expect(safeRatio.blockedBy).toBe("none");
    expect(safeRatio.minTipY).toBe(-1);

    // Direct tangent solver sanity check for D <= r
    expect(solveTangentElevation(0.01, 0, 0.05)).toBe(CUE_MAX_VISUAL_ELEVATION_RAD);
  });
});
