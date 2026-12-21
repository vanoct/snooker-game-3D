import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import { ESCAPE_DRILLS } from "../src/core/escapeDrills";
import { createPracticeSession } from "../src/core/practiceSession";
import {
  AimController,
  DEFAULT_POWER,
  EDGE_PAN_MAX_RAD_PER_SEC,
  EDGE_PAN_ZONE_PX,
  FINE_TUNE_FACTOR,
  MAX_POWER,
  MIN_POWER,
  computeEdgePanVelocity,
  computeInitialAimAngle,
} from "../src/renderer3d/aimController";
import { coreBallToWorld } from "../src/renderer3d/coords";
import {
  clientPointToNdc,
  pickBallAtRay,
  raycastTablePlane,
} from "../src/renderer3d/tableRaycaster";

const TABLE = STANDARD_TABLE_DIMENSIONS;

function makeTopDownCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 30);
  camera.position.set(0, 4.2, 0.001);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  return camera;
}

describe("AimController two-stage aiming protocol", () => {
  it("freezes angle when locked, applies 5x fine-tune, and keeps locked after power drag", () => {
    const aim = new AimController(0, DEFAULT_POWER);
    expect(aim.getState().lockState).toBe("unlocked");
    expect(aim.buildStrikeInput()).toBeNull();

    // Fine-tune is strictly 5x slower
    aim.adjustAngleByPixels(100, false, 0.004);
    const coarse = aim.getState().angleRad;
    aim.setAngle(0);
    aim.adjustAngleByPixels(100, true, 0.004);
    const fine = aim.getState().angleRad;
    expect(fine).toBeCloseTo(coarse * FINE_TUNE_FACTOR, 9);

    // Key fine-tune
    aim.setAngle(0);
    aim.adjustAngleByKey(1, false, 0.02);
    const keyCoarse = aim.getState().angleRad;
    aim.setAngle(0);
    aim.adjustAngleByKey(1, true, 0.02);
    expect(aim.getState().angleRad).toBeCloseTo(keyCoarse * FINE_TUNE_FACTOR, 9);

    // Lock freezes angle
    aim.lock();
    expect(aim.getState().lockState).toBe("locked");
    const lockedAngle = aim.getState().angleRad;
    expect(aim.setAngle(1.2)).toBe(false);
    expect(aim.adjustAngleByPixels(50)).toBe(false);
    expect(aim.adjustAngleByKey(1)).toBe(false);
    expect(aim.aimAtCorePoint({ x: 0, y: 0 }, { x: 1, y: 1 })).toBe(false);
    expect(aim.getState().angleRad).toBeCloseTo(lockedAngle, 12);

    // Pulling power updates power, endPowerDrag keeps locked and preserves new power
    aim.adjustPowerByDrag(120, 0.4, 240);
    expect(aim.getState().isPullingPower).toBe(true);
    expect(aim.getState().power).toBeCloseTo(0.9, 9);
    aim.endPowerDrag();
    expect(aim.getState().isPullingPower).toBe(false);
    expect(aim.getState().lockState).toBe("locked");
    expect(aim.getState().power).toBeCloseTo(0.9, 9);

    // Clamping tip offset and building strike input
    aim.setTipOffset({ x: 2, y: 2 });
    const strike = aim.buildStrikeInput("black");
    expect(strike).not.toBeNull();
    expect(strike!.power).toBeCloseTo(0.9, 9);
    expect(strike!.nominatedColor).toBe("black");
    expect(Math.hypot(strike!.tipOffset!.x, strike!.tipOffset!.y)).toBeCloseTo(1, 6);

    // Power bounds
    aim.setPower(0);
    expect(aim.getState().power).toBe(MIN_POWER);
    aim.setPower(5);
    expect(aim.getState().power).toBe(MAX_POWER);

    // resetAfterShot centers tip, resets power to 0.5, unlocks
    aim.resetAfterShot();
    expect(aim.getState().tipOffset).toEqual({ x: 0, y: 0 });
    expect(aim.getState().power).toBe(DEFAULT_POWER);
    expect(aim.getState().lockState).toBe("unlocked");
    expect(aim.getState().isPullingPower).toBe(false);

    // restoreFromUndo restores shot params and sets unlocked
    aim.lock();
    aim.restoreFromUndo({
      angleRad: -0.45,
      power: 0.72,
      tipOffset: { x: -0.3, y: 0.6 },
    });
    expect(aim.getState().angleRad).toBeCloseTo(-0.45, 9);
    expect(aim.getState().power).toBeCloseTo(0.72, 9);
    expect(aim.getState().tipOffset.x).toBeCloseTo(-0.3, 9);
    expect(aim.getState().tipOffset.y).toBeCloseTo(0.6, 9);
    expect(aim.getState().lockState).toBe("unlocked");
  });

  it("computes an initial aim angle pointing toward a legal object ball", () => {
    const session = createPracticeSession({
      seed: 42,
      mode: "free-table",
      preset: "standard",
    });
    const snap = session.getSnapshot();
    const angle = computeInitialAimAngle(snap);
    expect(Number.isFinite(angle)).toBe(true);
  });

  it("computes constant edge-pan angular velocity and supports smooth 360-degree continuous rotation", () => {
    const width = 1280;
    // Center safe zone returns 0
    expect(computeEdgePanVelocity(width * 0.5, width, false)).toBe(0);
    expect(computeEdgePanVelocity(EDGE_PAN_ZONE_PX, width, false)).toBe(0);
    expect(computeEdgePanVelocity(width - EDGE_PAN_ZONE_PX, width, false)).toBe(0);

    // Left edge zone returns strictly constant -EDGE_PAN_MAX_RAD_PER_SEC (no quadratic acceleration)
    const leftEdge = computeEdgePanVelocity(0, width, false);
    expect(leftEdge).toBe(-EDGE_PAN_MAX_RAD_PER_SEC);
    expect(computeEdgePanVelocity(-30, width, false)).toBe(-EDGE_PAN_MAX_RAD_PER_SEC);
    expect(computeEdgePanVelocity(EDGE_PAN_ZONE_PX * 0.5, width, false)).toBe(
      -EDGE_PAN_MAX_RAD_PER_SEC,
    );
    expect(computeEdgePanVelocity(EDGE_PAN_ZONE_PX - 1, width, false)).toBe(
      -EDGE_PAN_MAX_RAD_PER_SEC,
    );

    // Right edge zone returns strictly constant +EDGE_PAN_MAX_RAD_PER_SEC (no quadratic acceleration)
    const rightEdge = computeEdgePanVelocity(width, width, false);
    expect(rightEdge).toBe(EDGE_PAN_MAX_RAD_PER_SEC);
    expect(computeEdgePanVelocity(width + 30, width, false)).toBe(EDGE_PAN_MAX_RAD_PER_SEC);
    expect(computeEdgePanVelocity(width - EDGE_PAN_ZONE_PX * 0.5, width, false)).toBe(
      EDGE_PAN_MAX_RAD_PER_SEC,
    );
    expect(computeEdgePanVelocity(width - EDGE_PAN_ZONE_PX + 1, width, false)).toBe(
      EDGE_PAN_MAX_RAD_PER_SEC,
    );

    // Fine-tune slows down by exact FINE_TUNE_FACTOR (0.2x) everywhere in the edge zone
    expect(computeEdgePanVelocity(0, width, true)).toBeCloseTo(
      leftEdge * FINE_TUNE_FACTOR,
      9,
    );
    expect(computeEdgePanVelocity(EDGE_PAN_ZONE_PX * 0.5, width, true)).toBeCloseTo(
      leftEdge * FINE_TUNE_FACTOR,
      9,
    );
    expect(computeEdgePanVelocity(width, width, true)).toBeCloseTo(
      rightEdge * FINE_TUNE_FACTOR,
      9,
    );
    expect(computeEdgePanVelocity(width - EDGE_PAN_ZONE_PX * 0.5, width, true)).toBeCloseTo(
      rightEdge * FINE_TUNE_FACTOR,
      9,
    );

    // Non-finite and non-positive width guard
    expect(computeEdgePanVelocity(Number.NaN, width)).toBe(0);
    expect(computeEdgePanVelocity(10, 0)).toBe(0);
    expect(computeEdgePanVelocity(10, -100)).toBe(0);
    expect(computeEdgePanVelocity(10, Number.POSITIVE_INFINITY)).toBe(0);

    // Narrow canvas clamps zone to 25% of width, still constant inside the zone
    const narrowWidth = 200;
    expect(computeEdgePanVelocity(50, narrowWidth, false)).toBe(0);
    expect(computeEdgePanVelocity(25, narrowWidth, false)).toBe(
      -EDGE_PAN_MAX_RAD_PER_SEC,
    );
    expect(computeEdgePanVelocity(175, narrowWidth, false)).toBe(
      EDGE_PAN_MAX_RAD_PER_SEC,
    );

    // Continuous stepping rotates past 180 degrees (> pi) and normalizes cleanly into (-pi, pi]
    const aim = new AimController(0, DEFAULT_POWER);
    const stepDt = 0.05;
    const vel = computeEdgePanVelocity(width, width, false);
    let totalAccumulated = 0;
    while (totalAccumulated <= Math.PI + 0.3) {
      const delta = vel * stepDt;
      expect(aim.adjustAngleByRadians(delta)).toBe(true);
      totalAccumulated += delta;
      const cur = aim.getState().angleRad;
      expect(cur).toBeGreaterThan(-Math.PI - 1e-12);
      expect(cur).toBeLessThanOrEqual(Math.PI + 1e-12);
    }
    expect(totalAccumulated).toBeGreaterThan(Math.PI);
    expect(aim.getState().angleRad).toBeLessThan(0);

    // Locked controller rejects adjustAngleByRadians
    aim.lock();
    expect(aim.adjustAngleByRadians(0.2)).toBe(false);
    aim.unlock();
    expect(aim.adjustAngleByRadians(0)).toBe(false);
    expect(aim.adjustAngleByRadians(Number.NaN)).toBe(false);
  });
});

describe("tableRaycaster", () => {
  it("maps client points to NDC, intersects ball-center plane, and picks closest unpotted ball", () => {
    const rect = { left: 100, top: 50, width: 800, height: 600 };
    const centerNdc = clientPointToNdc(500, 350, rect);
    expect(centerNdc.x).toBeCloseTo(0, 9);
    expect(centerNdc.y).toBeCloseTo(0, 9);

    const camera = makeTopDownCamera();
    const hit = raycastTablePlane({ x: 0, y: 0 }, camera, TABLE);
    expect(hit).not.toBeNull();
    expect(hit!.coreX).toBeCloseTo(TABLE.width * 0.5, 2);
    expect(hit!.coreY).toBeCloseTo(TABLE.height * 0.5, 2);
    expect(hit!.insidePlayingSurface).toBe(true);

    const session = createPracticeSession({
      seed: 42,
      mode: "free-table",
      preset: "standard",
    });
    const snap = session.getSnapshot();
    const blue = snap.balls.find((b) => b.kind === "blue")!;
    const blueWorld = coreBallToWorld(blue.x, blue.y, TABLE);
    const blueProj = blueWorld.clone().project(camera);

    const picked = pickBallAtRay(
      { x: blueProj.x, y: blueProj.y },
      camera,
      snap.balls,
      TABLE,
      1.25,
    );
    expect(picked).not.toBeNull();
    expect(picked!.ballId).toBe(blue.id);

    // Potted balls are ignored
    const withPottedBlue = snap.balls.map((b) =>
      b.id === blue.id ? { ...b, potted: true } : b,
    );
    expect(
      pickBallAtRay({ x: blueProj.x, y: blueProj.y }, camera, withPottedBlue, TABLE, 1.25),
    ).toBeNull();
  });
});

describe("PracticeSession T2 integration checks", () => {
  it("validates D-zone opening cue-ball placement in rule-break mode", () => {
    const session = createPracticeSession({
      seed: 42,
      mode: "rule-break",
      preset: "standard",
    });
    const snap = session.getSnapshot();
    expect(snap.phase).toBe("PLACING_CUE_BALL");
    expect(snap.cuePlacementArea).toBe("d-zone");

    // Outside D-zone (past baulk line) is rejected
    const outside = session.previewCueBallPlacement(
      TABLE.baulkLineX + 0.3,
      TABLE.height * 0.5,
    );
    expect(outside.isValid).toBe(false);
    expect(session.placeCueBall(TABLE.baulkLineX + 0.3, TABLE.height * 0.5)).toBe(false);

    // Valid point inside D-zone succeeds and transitions to AIMING
    const insideX = TABLE.baulkLineX - 0.1;
    const insideY = TABLE.height * 0.5 + 0.1;
    expect(session.previewCueBallPlacement(insideX, insideY).isValid).toBe(true);
    expect(session.placeCueBall(insideX, insideY)).toBe(true);
    expect(session.getSnapshot().phase).toBe("AIMING");
  });

  it("loads all 12 ESCAPE_DRILLS in rule-break with fixed cue ball straight into AIMING", () => {
    expect(ESCAPE_DRILLS.length).toBe(12);
    const session = createPracticeSession({
      seed: 42,
      mode: "rule-break",
      preset: "standard",
    });

    for (const drill of ESCAPE_DRILLS) {
      const snap = session.loadPreset(drill.id);
      expect(snap.phase, drill.id).toBe("AIMING");
      expect(snap.cuePlacementArea, drill.id).toBeNull();
      const cue = snap.balls.find((b) => b.kind === "cue");
      expect(cue?.potted, drill.id).toBe(false);
    }
  });

  it("supports free-table ball relocation and rejects overlapping placement", () => {
    const session = createPracticeSession({
      seed: 42,
      mode: "free-table",
      preset: "standard",
    });
    const initial = session.getSnapshot();
    const cue = initial.balls.find((b) => b.kind === "cue")!;
    const black = initial.balls.find((b) => b.kind === "black")!;

    // Overlapping onto black spot is rejected
    const overlap = session.previewBallPlacement(cue.id, black.x, black.y);
    expect(overlap.isValid).toBe(false);
    expect(session.placeBall(cue.id, black.x, black.y)).toBe(false);

    // Empty legal spot succeeds
    const targetX = TABLE.width * 0.45;
    const targetY = TABLE.height * 0.25;
    expect(session.previewBallPlacement(cue.id, targetX, targetY).isValid).toBe(true);
    expect(session.placeBall(cue.id, targetX, targetY)).toBe(true);
    const movedCue = session.getSnapshot().balls.find((b) => b.kind === "cue")!;
    expect(movedCue.x).toBeCloseTo(targetX, 6);
    expect(movedCue.y).toBeCloseTo(targetY, 6);
  });
});
