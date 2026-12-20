import { describe, expect, it } from "vitest";
import { STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import { buildTableGeometry } from "../src/core/pockets";
import { createRestingBall } from "../src/core/rack";
import {
  BALL_DROP_DEPTH_METERS,
  BALL_DROP_DURATION_SECONDS,
  BallDropController,
} from "../src/renderer3d/ballDropState";
import { evaluateProCupDotCoverage } from "../src/renderer3d/ballRenderer";

const table = STANDARD_TABLE_DIMENSIONS;
const geometry = buildTableGeometry(table);

describe("renderer3d/ballDropState", () => {
  it("hides balls that are already potted on first observation without playing a drop animation", () => {
    const controller = new BallDropController(geometry.pockets);
    const pottedRed = createRestingBall(1, "red", 1, 1.5, 0.5);
    pottedRed.potted = true;

    const transforms = controller.sync([pottedRed], 0, table);
    const t = transforms.get(1);
    expect(t).toBeDefined();
    expect(t?.visible).toBe(false);
    expect(t?.coreZ).toBeCloseTo(-table.ballRadius + BALL_DROP_DEPTH_METERS, 12);
  });

  it("carries entry inertia past pocket center, bounces off the rear wall, never tunnels at 5.8 m/s, and keeps rolling", () => {
    const controller = new BallDropController(geometry.pockets);
    const middlePocket = geometry.pockets.find((p) => p.id === "top-middle");
    expect(middlePocket).toBeDefined();
    if (!middlePocket) return;

    const rWellMax = middlePocket.visualRadius - table.ballRadius;
    const cue = createRestingBall(0, "cue", 0, middlePocket.x, middlePocket.y + 0.015);
    cue.vy = -5.8; // full break shot speed heading straight into pocket rear wall
    cue.omegaX = cue.vy / table.ballRadius;
    cue.omegaZ = -45;

    // Cache pre-pot velocity & spin while on table
    controller.sync([cue], 0, table);

    // Core zeroes velocity upon potting
    cue.potted = true;
    cue.vx = 0;
    cue.vy = 0;
    cue.omegaX = 0;
    cue.omegaY = 0;
    cue.omegaZ = 0;

    let minY = cue.y;
    let reboundedTowardCloth = false;
    let prevY = cue.y;
    let prevQuatW = cue.quat.w;
    let quatChangedCount = 0;
    let visibleCount = 0;

    for (let step = 0; step < 60; step++) {
      const t = controller.sync([cue], 1 / 120, table).get(0);
      expect(t).toBeDefined();
      if (!t) break;

      // Quaternion always unit-length
      const qLen = Math.hypot(t.quat.w, t.quat.x, t.quat.y, t.quat.z);
      expect(qLen).toBeCloseTo(1, 6);

      if (t.visible) {
        visibleCount += 1;
        // Must never tunnel outside the pocket well cylinder wall
        const distFromCenter = Math.hypot(t.x - middlePocket.x, t.y - middlePocket.y);
        expect(distFromCenter).toBeLessThanOrEqual(rWellMax + 1e-6);

        if (t.y < minY) minY = t.y;
        if (t.y > prevY + 1e-5 && minY < middlePocket.y) {
          reboundedTowardCloth = true;
        }
        if (Math.abs(t.quat.w - prevQuatW) > 1e-4) {
          quatChangedCount += 1;
        }
        prevY = t.y;
        prevQuatW = t.quat.w;
      }
    }

    expect(visibleCount).toBeGreaterThan(5);
    // Carried inertia past pocket center toward rear wall (-y)
    expect(minY).toBeLessThan(middlePocket.y);
    // Bounced back inward after colliding with the rear pocket wall
    expect(reboundedTowardCloth).toBe(true);
    // Kept rolling smoothly throughout the drop
    expect(quatChangedCount).toBeGreaterThan(5);

    // Must settle and hide cleanly by BALL_DROP_DURATION_SECONDS
    const done = controller.sync([cue], BALL_DROP_DURATION_SECONDS, table).get(0);
    expect(done?.visible).toBe(false);
  });

  it("supports direct velocity supplied on the same frame potted flips false -> true", () => {
    const controller = new BallDropController(geometry.pockets);
    const middlePocket = geometry.pockets.find((p) => p.id === "top-middle");
    expect(middlePocket).toBeDefined();
    if (!middlePocket) return;

    const red = createRestingBall(1, "red", 1, middlePocket.x, middlePocket.y + 0.01);
    controller.sync([red], 0, table);

    // Transition with non-zero velocity directly on the pot frame
    red.potted = true;
    red.vx = 0.2;
    red.vy = -1.6;
    red.omegaX = red.vy / table.ballRadius;

    const t1 = controller.sync([red], 1 / 60, table).get(1);
    expect(t1?.visible).toBe(true);
    expect(t1?.y).toBeLessThan(middlePocket.y);
    expect(t1?.x).toBeGreaterThan(middlePocket.x);
  });

  it("keeps the ball outer edge inside the corner pocket rim when crossing coreZ = 0 from dropRadius at zero entry speed", () => {
    const controller = new BallDropController(geometry.pockets);
    const cornerPocket = geometry.pockets.find((p) => p.id === "top-right");
    expect(cornerPocket).toBeDefined();
    if (!cornerPocket) return;

    const diag = Math.SQRT1_2;
    const red = createRestingBall(
      2,
      "red",
      1,
      cornerPocket.x - cornerPocket.dropRadius * diag,
      cornerPocket.y + cornerPocket.dropRadius * diag,
    );

    controller.sync([red], 0, table);
    red.potted = true;

    let checkedCrossing = false;
    for (let step = 0; step < 80; step++) {
      const t = controller.sync([red], 1 / 240, table).get(2);
      if (!t || !t.visible) break;
      if (t.coreZ >= 0) {
        const centerDist = Math.hypot(t.x - cornerPocket.x, t.y - cornerPocket.y);
        const outerEdgeDist = centerDist + table.ballRadius;
        expect(outerEdgeDist).toBeLessThanOrEqual(cornerPocket.visualRadius + 1e-6);
        checkedCrossing = true;
        break;
      }
    }
    expect(checkedCrossing).toBe(true);
  });

  it("funnels high-speed rail-hugging and 225-degree grazing corner shots into top-left without escaping", () => {
    const corner = geometry.pockets.find((p) => p.id === "top-left");
    expect(corner).toBeDefined();
    if (!corner) return;

    const rWellMax = corner.visualRadius - table.ballRadius;
    const cases: readonly {
      label: string;
      x: number;
      y: number;
      vx: number;
      vy: number;
    }[] = [
      {
        label: "rail-hugging",
        x: 0.002,
        y: table.ballRadius,
        vx: -3.2,
        vy: 0,
      },
      {
        label: "225deg-grazing",
        x: corner.x + 0.052 * Math.SQRT1_2,
        y: corner.y + 0.052 * Math.SQRT1_2,
        vx: -3.2 * Math.SQRT1_2,
        vy: -3.2 * Math.SQRT1_2,
      },
    ];

    for (const c of cases) {
      const controller = new BallDropController(geometry.pockets);
      const ball = createRestingBall(5, "red", 1, c.x, c.y);
      ball.vx = c.vx;
      ball.vy = c.vy;
      ball.omegaX = c.vy / table.ballRadius;
      ball.omegaY = -c.vx / table.ballRadius;
      const d0 = Math.hypot(c.x - corner.x, c.y - corner.y);

      controller.sync([ball], 0, table);
      ball.potted = true;
      ball.vx = 0;
      ball.vy = 0;

      let enteredWell = false;
      let checkedBelowRim = false;
      let finishedHidden = false;

      for (let step = 0; step < 180; step++) {
        const t = controller.sync([ball], 1 / 240, table).get(5);
        expect(t, c.label).toBeDefined();
        if (!t) break;

        if (!t.visible) {
          finishedHidden = true;
          break;
        }

        const dist = Math.hypot(t.x - corner.x, t.y - corner.y);
        expect(dist, `${c.label} step ${step}`).toBeLessThanOrEqual(d0 + 1e-5);
        if (dist <= rWellMax + 1e-6) {
          enteredWell = true;
        }
        if (t.coreZ >= 0) {
          checkedBelowRim = true;
          expect(dist + table.ballRadius, `${c.label} rim clearance`).toBeLessThanOrEqual(
            corner.visualRadius + 1e-6,
          );
        }
      }

      expect(enteredWell, `${c.label} enteredWell`).toBe(true);
      expect(checkedBelowRim, `${c.label} checkedBelowRim`).toBe(true);
      expect(finishedHidden, `${c.label} finishedHidden`).toBe(true);
    }
  });

  it("cancels an active drop immediately when a ball is respotted or reset", () => {
    const controller = new BallDropController(geometry.pockets);
    const black = createRestingBall(21, "black", 7, table.width + 0.02, -0.02);

    controller.sync([black], 0, table);
    black.potted = true;
    controller.sync([black], 0.1, table);

    // Respot
    black.potted = false;
    black.x = table.width - table.blackSpotOffsetFromTop;
    black.y = table.height * 0.5;
    const t = controller.sync([black], 0.016, table).get(21);
    expect(t?.visible).toBe(true);
    expect(t?.coreZ).toBeCloseTo(-table.ballRadius, 12);
    expect(t?.x).toBeCloseTo(black.x, 12);
    expect(t?.y).toBeCloseTo(black.y, 12);
  });
});

describe("renderer3d/ballRenderer Pro-Cup dot math", () => {
  it("places 6 mutually orthogonal symmetric dots on (+/-X, +/-Y, +/-Z) axes", () => {
    const axes: readonly [number, number, number][] = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    for (const [x, y, z] of axes) {
      expect(evaluateProCupDotCoverage(x, y, z)).toBeCloseTo(1, 6);
    }

    const diagonals: readonly [number, number, number][] = [
      [1, 1, 0],
      [1, -1, 0],
      [1, 0, 1],
      [0, 1, 1],
      [1, 1, 1],
      [-1, 1, -1],
    ];
    for (const [x, y, z] of diagonals) {
      expect(evaluateProCupDotCoverage(x, y, z)).toBeCloseTo(0, 6);
    }

    const ref = evaluateProCupDotCoverage(0.988, 0.145, 0.052);
    expect(ref).toBeGreaterThan(0);
    expect(ref).toBeLessThan(1);
    expect(evaluateProCupDotCoverage(-0.052, 0.988, -0.145)).toBeCloseTo(ref, 12);
    expect(evaluateProCupDotCoverage(0.145, -0.052, -0.988)).toBeCloseTo(ref, 12);
  });
});
