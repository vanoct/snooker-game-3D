import { describe, expect, it, vi } from "vitest";
import {
  CUE_BASE_ELEVATION_RAD,
  CUE_BASE_GAP_METERS,
  CUE_MAX_PULLBACK_METERS,
  CUE_TIP_RADIUS_METERS,
} from "../src/renderer3d/cueClearance";
import {
  CueStrikeAnimController,
  FADE_OUT_DURATION_SEC,
  FOLLOW_THROUGH_DURATION_SEC,
  FOLLOW_THROUGH_MAX_METERS,
  FOLLOW_THROUGH_MIN_METERS,
  THRUST_DURATION_MAX_SEC,
  THRUST_DURATION_MIN_SEC,
  UNLOCKED_PULLBACK_RATIO,
  computeFollowThroughMeters,
  computePullbackMeters,
  computeThrustDurationSeconds,
  type CueStrikePose,
} from "../src/renderer3d/cueRenderer";

function makePose(overrides?: Partial<CueStrikePose>): CueStrikePose {
  return {
    cueBallX: 0.737,
    cueBallY: 0.889,
    aimAngleRad: 0,
    power: 0.6,
    tipOffset: { x: 0, y: 0 },
    lockState: "locked",
    elevationRad: CUE_BASE_ELEVATION_RAD,
    yTipMeters: 0.02625,
    ...overrides,
  };
}

describe("cueStrikeAnim pure-math strike state machine", () => {
  it("clamps thrust duration strictly within [55ms, 85ms] inversely with power", () => {
    expect(computeThrustDurationSeconds(0)).toBeCloseTo(THRUST_DURATION_MAX_SEC, 9);
    expect(computeThrustDurationSeconds(1)).toBeCloseTo(THRUST_DURATION_MIN_SEC, 9);
    expect(computeThrustDurationSeconds(-0.5)).toBeCloseTo(THRUST_DURATION_MAX_SEC, 9);
    expect(computeThrustDurationSeconds(2.0)).toBeCloseTo(THRUST_DURATION_MIN_SEC, 9);

    const mid = computeThrustDurationSeconds(0.5);
    expect(mid).toBeGreaterThanOrEqual(THRUST_DURATION_MIN_SEC);
    expect(mid).toBeLessThanOrEqual(THRUST_DURATION_MAX_SEC);
    expect(mid).toBeCloseTo(0.07, 9);
  });

  it("scales pullback meters properly by lockState and power", () => {
    expect(computePullbackMeters(0, "locked")).toBeCloseTo(CUE_BASE_GAP_METERS, 9);
    expect(computePullbackMeters(1, "locked")).toBeCloseTo(
      CUE_BASE_GAP_METERS + CUE_MAX_PULLBACK_METERS,
      9,
    );
    expect(computePullbackMeters(1, "unlocked")).toBeCloseTo(
      CUE_BASE_GAP_METERS + CUE_MAX_PULLBACK_METERS * UNLOCKED_PULLBACK_RATIO,
      9,
    );
    expect(computePullbackMeters(0.5, "unlocked")).toBeLessThan(
      computePullbackMeters(0.5, "locked"),
    );
  });

  it("computes follow-through distance and prevents high-elevation tip clipping below cloth Y=0", () => {
    expect(computeFollowThroughMeters(0, 0, 0.02625)).toBeCloseTo(FOLLOW_THROUGH_MIN_METERS, 9);
    expect(computeFollowThroughMeters(1, 0, 0.02625)).toBeCloseTo(FOLLOW_THROUGH_MAX_METERS, 9);

    const highElev = (40 * Math.PI) / 180;
    const yTip = 0.032;
    const clampedFollow = computeFollowThroughMeters(1, highElev, yTip);
    const tipYAfterFollow = yTip - clampedFollow * Math.sin(highElev);

    expect(clampedFollow).toBeLessThan(FOLLOW_THROUGH_MAX_METERS);
    expect(tipYAfterFollow).toBeGreaterThanOrEqual(CUE_TIP_RADIUS_METERS - 1e-9);
  });

  it("transitions idle -> pullback when aiming and ignores aim updates while animating strike", () => {
    const ctrl = new CueStrikeAnimController();
    expect(ctrl.getPhase()).toBe("idle");
    expect(ctrl.getState().visible).toBe(false);

    const pose = makePose({ power: 0.4, lockState: "locked" });
    ctrl.setAimPose(pose);
    expect(ctrl.getPhase()).toBe("pullback");
    expect(ctrl.getState().visible).toBe(true);
    expect(ctrl.getState().opacity).toBe(1);
    expect(ctrl.getState().axialOffsetMeters).toBeCloseTo(computePullbackMeters(0.4, "locked"), 9);

    const onImpact = vi.fn();
    expect(ctrl.startStrike(pose, onImpact)).toBe(true);
    // Attempt to mutate aim pose mid-strike -> must remain frozen
    ctrl.setAimPose(makePose({ aimAngleRad: 1.5, power: 0.9 }));
    expect(ctrl.getPhase()).toBe("thrust");
    expect(ctrl.getState().pose?.aimAngleRad).toBe(0);
  });

  it("fires onImpact strictly once on small steps and pauses at exact axialOffset = 0", () => {
    const ctrl = new CueStrikeAnimController();
    const onImpact = vi.fn();
    const pose = makePose({ power: 0.5 }); // 70ms thrust

    expect(ctrl.startStrike(pose, onImpact)).toBe(true);
    expect(ctrl.isThrusting()).toBe(true);

    // Reject duplicate startStrike during thrust
    const dupImpact = vi.fn();
    expect(ctrl.startStrike(pose, dupImpact)).toBe(false);

    // Step in 16ms increments (~60fps)
    for (let i = 0; i < 4; i++) {
      const s = ctrl.step(0.016); // total 64ms < 70ms
      expect(s.phase).toBe("thrust");
      expect(s.axialOffsetMeters).toBeGreaterThan(0);
      expect(onImpact).not.toHaveBeenCalled();
    }

    const impactFrame = ctrl.step(0.016); // 80ms >= 70ms (regular frame < 30ms pauses at 0)
    expect(impactFrame.phase).toBe("follow-through");
    expect(impactFrame.axialOffsetMeters).toBe(0);
    expect(onImpact).toHaveBeenCalledTimes(1);
    expect(dupImpact).not.toHaveBeenCalled();

    // Reject duplicate startStrike during follow-through
    expect(ctrl.startStrike(pose, dupImpact)).toBe(false);

    // Advance further through follow-through -> fade-out -> idle; callback must never fire again
    ctrl.step(FOLLOW_THROUGH_DURATION_SEC * 0.5);
    expect(ctrl.getPhase()).toBe("follow-through");
    expect(ctrl.getState().axialOffsetMeters).toBeLessThan(0);
    expect(onImpact).toHaveBeenCalledTimes(1);

    ctrl.step(FOLLOW_THROUGH_DURATION_SEC * 0.6);
    expect(ctrl.getPhase()).toBe("fade-out");
    expect(ctrl.startStrike(pose, dupImpact)).toBe(false);
    expect(onImpact).toHaveBeenCalledTimes(1);

    const midFade = ctrl.step(FADE_OUT_DURATION_SEC * 0.5);
    expect(midFade.phase).toBe("fade-out");
    expect(midFade.opacity).toBeGreaterThan(0);
    expect(midFade.opacity).toBeLessThan(1);

    const done = ctrl.step(FADE_OUT_DURATION_SEC * 0.6);
    expect(done.phase).toBe("idle");
    expect(done.opacity).toBe(0);
    expect(done.visible).toBe(false);
    expect(done.castShadow).toBe(false);
    expect(onImpact).toHaveBeenCalledTimes(1);
  });

  it("advances cleanly across phases on large dt (>= 30ms) and still fires onImpact strictly once", () => {
    const ctrl = new CueStrikeAnimController();
    const onImpact = vi.fn();
    ctrl.startStrike(makePose({ power: 1 }), onImpact); // 55ms thrust

    const afterLargeStep = ctrl.step(0.12); // crosses 55ms thrust into follow-through (65ms in)
    expect(onImpact).toHaveBeenCalledTimes(1);
    expect(afterLargeStep.phase).toBe("follow-through");
    expect(afterLargeStep.axialOffsetMeters).toBeLessThan(0);

    // Jump straight past follow-through and fade-out
    const afterAll = ctrl.step(0.5);
    expect(afterAll.phase).toBe("idle");
    expect(afterAll.opacity).toBe(0);
    expect(afterAll.visible).toBe(false);
    expect(onImpact).toHaveBeenCalledTimes(1);
  });

  it("cancel() immediately clears pending onImpact and hides the cue", () => {
    const ctrl = new CueStrikeAnimController();
    const onImpact = vi.fn();
    ctrl.startStrike(makePose({ power: 0.3 }), onImpact);
    ctrl.step(0.02);
    expect(ctrl.isThrusting()).toBe(true);

    ctrl.cancel();
    expect(ctrl.getPhase()).toBe("idle");
    expect(ctrl.isThrusting()).toBe(false);
    expect(ctrl.isAnimatingStrike()).toBe(false);
    expect(ctrl.getState().visible).toBe(false);
    expect(ctrl.getState().opacity).toBe(0);

    ctrl.step(1.0);
    expect(onImpact).not.toHaveBeenCalled();
  });

  it("stops cleanly if onImpact calls cancel() during a large dt step", () => {
    const ctrl = new CueStrikeAnimController();
    const onImpact = vi.fn(() => {
      ctrl.cancel();
    });
    ctrl.startStrike(makePose({ power: 1 }), onImpact); // 55ms thrust

    const afterCancel = ctrl.step(0.25);
    expect(onImpact).toHaveBeenCalledTimes(1);
    expect(afterCancel.phase).toBe("idle");
    expect(afterCancel.visible).toBe(false);
    expect(afterCancel.opacity).toBe(0);
    expect(afterCancel.axialOffsetMeters).toBe(0);
  });

  it("updates castShadow flag to false once opacity falls to <= 0.35 during fade-out", () => {
    const ctrl = new CueStrikeAnimController();
    ctrl.startStrike(makePose({ power: 1 }), () => {});
    ctrl.step(0.055);
    ctrl.step(FOLLOW_THROUGH_DURATION_SEC);
    expect(ctrl.getPhase()).toBe("fade-out");
    expect(ctrl.getState().castShadow).toBe(true);

    // opacity = (1 - u)^2 <= 0.35 when u >= 0.41 -> step 55% of fade duration
    const faded = ctrl.step(FADE_OUT_DURATION_SEC * 0.55);
    expect(faded.opacity).toBeCloseTo(0.2025, 4);
    expect(faded.castShadow).toBe(false);
  });
});
