import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PHYSICS_CONFIG, STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import { ESCAPE_DRILLS } from "../src/core/escapeDrills";
import { buildTableGeometry } from "../src/core/pockets";
import type { BallSnapshot, CuePostImpactTrail } from "../src/core/types";
import {
  DEFAULT_GUIDELINE_LEVEL,
  NovicePostImpactTrailCache,
  STANDARD_GUIDE_MAX_METERS,
  buildNoviceTrailCacheKey,
  extractPostImpactKeyMarkers,
  getEscapeDrillHintCushions,
  normalizeGuidelineLevel,
  resolveGuidelinePolicy,
  resolveStunGuideForLevel,
} from "../src/renderer3d/guideline3d";

const TABLE = STANDARD_TABLE_DIMENSIONS;
const PHYSICS = DEFAULT_PHYSICS_CONFIG;
const GEOMETRY = buildTableGeometry(TABLE);
const R = TABLE.ballRadius;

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

describe("guideline3d pure policy, stun gating, escape hints, and cache", () => {
  it("normalizes guideline levels including legacy beginner -> novice and invalid fallback", () => {
    expect(normalizeGuidelineLevel("beginner")).toBe("novice");
    expect(normalizeGuidelineLevel("BEGINNER")).toBe("novice");
    expect(normalizeGuidelineLevel("novice")).toBe("novice");
    expect(normalizeGuidelineLevel("practice")).toBe("practice");
    expect(normalizeGuidelineLevel("standard")).toBe("standard");
    expect(normalizeGuidelineLevel("hardcore")).toBe("hardcore");
    expect(normalizeGuidelineLevel("unknown")).toBe(DEFAULT_GUIDELINE_LEVEL);
    expect(normalizeGuidelineLevel(null)).toBe(DEFAULT_GUIDELINE_LEVEL);
    expect(normalizeGuidelineLevel(42)).toBe(DEFAULT_GUIDELINE_LEVEL);
  });

  it("enforces exact visibility policies across all 4 tiers", () => {
    const novice = resolveGuidelinePolicy("novice");
    expect(novice.primaryMaxMeters).toBeNull();
    expect(novice.showGhostBall).toBe(true);
    expect(novice.showObjectLine).toBe(true);
    expect(novice.showPocketHighlight).toBe(true);
    expect(novice.showCueTangent).toBe(false);
    expect(novice.showCushionReflect).toBe(true);
    expect(novice.showPostImpactTrail).toBe(true);
    expect(novice.showStunGuide).toBe(true);
    expect(novice.showEscapeHints).toBe(true);

    const practice = resolveGuidelinePolicy("practice");
    expect(practice.primaryMaxMeters).toBeNull();
    expect(practice.showGhostBall).toBe(true);
    expect(practice.showObjectLine).toBe(true);
    expect(practice.showPocketHighlight).toBe(true);
    expect(practice.showCueTangent).toBe(true);
    expect(practice.showCushionReflect).toBe(true);
    expect(practice.showPostImpactTrail).toBe(false);
    expect(practice.showStunGuide).toBe(true);
    expect(practice.showEscapeHints).toBe(true);

    const standard = resolveGuidelinePolicy("standard");
    expect(standard.primaryMaxMeters).toBe(STANDARD_GUIDE_MAX_METERS);
    expect(standard.showGhostBall).toBe(true);
    expect(standard.showObjectLine).toBe(false);
    expect(standard.showPocketHighlight).toBe(false);
    expect(standard.showCueTangent).toBe(false);
    expect(standard.showCushionReflect).toBe(false);
    expect(standard.showPostImpactTrail).toBe(false);
    expect(standard.showStunGuide).toBe(true);
    expect(standard.showEscapeHints).toBe(true);

    const hardcore = resolveGuidelinePolicy("hardcore");
    expect(hardcore.showGhostBall).toBe(false);
    expect(hardcore.showObjectLine).toBe(false);
    expect(hardcore.showPocketHighlight).toBe(false);
    expect(hardcore.showCueTangent).toBe(false);
    expect(hardcore.showCushionReflect).toBe(false);
    expect(hardcore.showPostImpactTrail).toBe(false);
    expect(hardcore.showStunGuide).toBe(false);
    expect(hardcore.showEscapeHints).toBe(false);
  });

  it("strictly returns null stunGuide in hardcore and gates non-aiming states", () => {
    expect(
      resolveStunGuideForLevel({
        level: "hardcore",
        phase: "AIMING",
        awaitingFreeBall: false,
        isDraggingBall: false,
        isThrusting: false,
        targetDistanceMeters: 0.8,
        power: 0.6,
        table: TABLE,
        physics: PHYSICS,
      }),
    ).toBeNull();

    expect(
      resolveStunGuideForLevel({
        level: "practice",
        phase: "SIMULATING",
        awaitingFreeBall: false,
        isDraggingBall: false,
        isThrusting: false,
        targetDistanceMeters: 0.8,
        power: 0.6,
        table: TABLE,
        physics: PHYSICS,
      }),
    ).toEqual({ status: "no-target" });

    expect(
      resolveStunGuideForLevel({
        level: "practice",
        phase: "AIMING",
        awaitingFreeBall: false,
        isDraggingBall: false,
        isThrusting: true,
        targetDistanceMeters: 0.8,
        power: 0.6,
        table: TABLE,
        physics: PHYSICS,
      }),
    ).toEqual({ status: "no-target" });

    expect(
      resolveStunGuideForLevel({
        level: "standard",
        phase: "AIMING",
        awaitingFreeBall: false,
        isDraggingBall: false,
        isThrusting: false,
        targetDistanceMeters: null,
        power: 0.6,
        table: TABLE,
        physics: PHYSICS,
      }),
    ).toEqual({ status: "no-target" });

    const reachable = resolveStunGuideForLevel({
      level: "novice",
      phase: "AIMING",
      awaitingFreeBall: false,
      isDraggingBall: false,
      isThrusting: false,
      targetDistanceMeters: 0.8,
      power: 0.65,
      table: TABLE,
      physics: PHYSICS,
    });
    expect(reachable).not.toBeNull();
    expect(reachable?.status).toBe("reachable");
  });

  it("maps all 12 ESCAPE_DRILLS accurately to reference cushion edges", () => {
    expect(ESCAPE_DRILLS).toHaveLength(12);
    expect(getEscapeDrillHintCushions("snooker-escape")).toEqual(["top", "bottom"]);
    expect(getEscapeDrillHintCushions("escape-two-cushions")).toEqual(["top", "right"]);
    expect(getEscapeDrillHintCushions("escape-cushion-thin")).toEqual(["top"]);
    expect(getEscapeDrillHintCushions("escape-three-cushions")).toEqual([
      "bottom",
      "left",
      "top",
    ]);
    expect(getEscapeDrillHintCushions("escape-baulk-yellow")).toEqual(["bottom"]);
    expect(getEscapeDrillHintCushions("escape-baulk-green")).toEqual(["left", "top"]);
    expect(getEscapeDrillHintCushions("escape-black-top-cushion")).toEqual(["right"]);
    expect(getEscapeDrillHintCushions("escape-baulk-return")).toEqual(["left"]);
    expect(getEscapeDrillHintCushions("escape-z-two-cushions")).toEqual(["top", "bottom"]);
    expect(getEscapeDrillHintCushions("escape-middle-jaw-around")).toEqual(["bottom", "left"]);
    expect(getEscapeDrillHintCushions("escape-pack-cushion-thin")).toEqual(["bottom", "right"]);
    expect(getEscapeDrillHintCushions("escape-colors-yellow")).toEqual(["bottom"]);
    expect(getEscapeDrillHintCushions("standard")).toEqual([]);
  });

  it("caches, throttles, and invalidates novice post-impact trail computations", () => {
    let nowMs = 1000;
    const dummyTrail: CuePostImpactTrail = {
      firstTargetBallId: 1,
      impactPoint: { x: 1, y: 0.5 },
      points: [
        { x: 1, y: 0.5 },
        { x: 1.2, y: 0.6 },
      ],
      totalLengthMeters: 0.22,
      cushionBounces: 0,
      hitSecondaryBall: false,
      endReason: "settled",
    };
    const spy = vi.fn(() => dummyTrail);
    const cache = new NovicePostImpactTrailCache({
      minRecomputeIntervalMs: 20,
      computeFn: spy,
      nowFn: () => nowMs,
    });

    const balls = [makeBall(0, "cue", 0.5, 0.5), makeBall(1, "red", 1.0, 0.5)];
    const baseReq = {
      balls,
      angleRad: 0,
      power: 0.5,
      tipOffset: { x: 0, y: 0 },
      shotCount: 1,
      table: TABLE,
      geometry: GEOMETRY,
      physics: PHYSICS,
    };

    // First call -> miss
    expect(cache.get(baseReq)).toBe(dummyTrail);
    expect(spy).toHaveBeenCalledTimes(1);

    // Same key -> hit
    expect(cache.get(baseReq)).toBe(dummyTrail);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(cache.getStats()).toEqual({ hits: 1, misses: 1, throttledSkips: 0 });

    // Changed angle within 20ms -> throttled skip (returns previous trail)
    nowMs += 10;
    const keyA = buildNoviceTrailCacheKey(baseReq);
    const keyB = buildNoviceTrailCacheKey({ ...baseReq, angleRad: 0.1 });
    expect(keyA).not.toBe(keyB);
    expect(cache.get({ ...baseReq, angleRad: 0.1 })).toBe(dummyTrail);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(cache.getStats()).toEqual({ hits: 1, misses: 1, throttledSkips: 1 });

    // Advance past throttle window -> miss & recompute
    nowMs += 15;
    expect(cache.get({ ...baseReq, angleRad: 0.1 })).toBe(dummyTrail);
    expect(spy).toHaveBeenCalledTimes(2);

    // Invalidate forces immediate recompute on identical key
    cache.invalidate();
    expect(cache.get({ ...baseReq, angleRad: 0.1 })).toBe(dummyTrail);
    expect(spy).toHaveBeenCalledTimes(3);
    expect(cache.getStats()).toEqual({ hits: 1, misses: 3, throttledSkips: 1 });
  });

  it("extracts cushion corners and secondary ball contact markers accurately", () => {
    const cue = makeBall(0, "cue", 0.4, 0.4);
    const target = makeBall(1, "red", 0.8, 0.4);
    const secondary = makeBall(2, "blue", 1.5, 0.5);

    const trail: CuePostImpactTrail = {
      firstTargetBallId: target.id,
      impactPoint: { x: 0.74, y: 0.4 },
      points: [
        { x: 0.74, y: 0.4 },
        { x: 0.9, y: 0.2 },
        { x: 1.05, y: R }, // sharp bounce on top cushion
        { x: 1.25, y: 0.25 },
        { x: secondary.x - 2 * R, y: secondary.y }, // touches secondary blue ball
        { x: 1.55, y: 0.65 },
      ],
      totalLengthMeters: 1.25,
      cushionBounces: 1,
      hitSecondaryBall: true,
      endReason: "settled",
    };

    const markers = extractPostImpactKeyMarkers(trail, [cue, target, secondary], TABLE);
    expect(markers.cushionCorners).toHaveLength(1);
    expect(markers.cushionCorners[0]).toEqual({ x: 1.05, y: R });

    expect(markers.secondaryBallHits).toHaveLength(1);
    expect(markers.secondaryBallHits[0].ballId).toBe(secondary.id);
    expect(markers.secondaryBallHits[0].ballKind).toBe("blue");
    expect(markers.secondaryBallHits[0].point.x).toBeCloseTo(secondary.x - 2 * R, 6);
  });
});
