import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import {
  CAMERA_DAMPING_LAMBDA,
  CameraController,
  CUE_LINE_BASE_BACK_DIST,
  CUE_LINE_DEFAULT_EYE_HEIGHT,
  CUE_LINE_MAX_EYE_HEIGHT,
  CUE_LINE_MIN_BACK_DIST,
  CUE_LINE_MIN_EYE_HEIGHT,
  CUE_LINE_PLACING_MIN_EYE_HEIGHT,
  FOLLOW_RISE_LAMBDA,
  MODE_SWITCH_TRANSITION_SECONDS,
  ORBIT_MAX_DISTANCE,
  ORBIT_MAX_POLAR,
  ORBIT_MIN_DISTANCE,
  ORBIT_MIN_POLAR,
  POST_SHOT_HORIZONTAL_OVERHEAD_HEIGHT,
  POST_SHOT_OVERHEAD_HEIGHT,
  POST_SHOT_VERTICAL_OVERHEAD_HEIGHT,
  RAIL_CAMERA_BODY_CLEARANCE_METERS,
  RAIL_SIGHTLINE_CLEARANCE_METERS,
  RAIL_TOP_HEIGHT_METERS,
  SHOT_RETURN_TRANSITION_SECONDS,
  SHOT_RISE_TRANSITION_SECONDS,
  TOP_DOWN_MAX_HEIGHT,
  TOP_DOWN_MIN_HEIGHT,
  TOP_DOWN_Z_EPSILON,
  computeCueLinePose,
  computeDampingAlpha,
  computeRayBoxExitDistance,
  computeSmootherstep,
  resolvePostShotOverheadOrientation,
} from "../src/renderer3d/cameraController";
import { coreBallToWorld } from "../src/renderer3d/coords";

const TABLE = STANDARD_TABLE_DIMENSIONS;

describe("CameraController", () => {
  it("switches cleanly across cue-line, orbit, and top-down modes", () => {
    const controller = new CameraController();
    const cue = { x: TABLE.width * 0.5, y: TABLE.height * 0.5 };
    const ctx = {
      cueBallCore: cue,
      aimAngleRad: 0,
      table: TABLE,
      phase: "AIMING" as const,
    };

    expect(controller.getMode()).toBe("cue-line");
    expect(controller.getPostShotPolicy()).toBe("keep-eye");
    const cuePose = controller.snap(ctx);
    expect(cuePose.position.x).toBeLessThan(0);
    expect(cuePose.target.x).toBeGreaterThan(0);

    controller.setMode("orbit");
    const orbitPose = controller.snap(ctx);
    expect(controller.getMode()).toBe("orbit");
    expect(orbitPose.target.x).toBeCloseTo(0, 6);
    expect(orbitPose.target.z).toBeCloseTo(0, 6);

    controller.setOrbitFocus("cue-ball");
    const cueFocusCtx = { ...ctx, cueBallCore: { x: 1.0, y: 0.4 } };
    const expectedCueWorld = coreBallToWorld(1.0, 0.4, TABLE);
    const orbitCuePose = controller.snap(cueFocusCtx);
    expect(orbitCuePose.target.x).toBeCloseTo(expectedCueWorld.x, 6);
    expect(orbitCuePose.target.z).toBeCloseTo(expectedCueWorld.z, 6);

    controller.setMode("top-down");
    const topPose = controller.snap(ctx);
    expect(controller.getMode()).toBe("top-down");
    expect(controller.getState().topDownOrientation).toBe("vertical-pos-x");
    expect(topPose.position.x).toBeCloseTo(-TOP_DOWN_Z_EPSILON, 6);
    expect(topPose.position.z).toBeCloseTo(0, 6);
    expect(topPose.position.y).toBeCloseTo(POST_SHOT_VERTICAL_OVERHEAD_HEIGHT, 6);
  });

  it("clamps eye height, orbit distance/polar, and top-down height strictly within bounds", () => {
    const controller = new CameraController();

    controller.setEyeHeight(-10);
    expect(controller.getEyeHeight()).toBe(CUE_LINE_MIN_EYE_HEIGHT);
    controller.setEyeHeight(99);
    expect(controller.getEyeHeight()).toBe(CUE_LINE_MAX_EYE_HEIGHT);
    controller.setEyeHeight(Number.NaN);
    expect(controller.getEyeHeight()).toBe(CUE_LINE_MAX_EYE_HEIGHT);

    controller.setOrbitDistance(0.01);
    expect(controller.getState().orbitDistance).toBe(ORBIT_MIN_DISTANCE);
    controller.setOrbitDistance(999);
    expect(controller.getState().orbitDistance).toBe(ORBIT_MAX_DISTANCE);

    controller.setOrbitAngles(0, -1);
    expect(controller.getState().orbitPolar).toBe(ORBIT_MIN_POLAR);
    controller.setOrbitAngles(0, Math.PI);
    expect(controller.getState().orbitPolar).toBe(ORBIT_MAX_POLAR);

    controller.setTopDownHeight(0.1);
    expect(controller.getState().topDownHeight).toBe(TOP_DOWN_MIN_HEIGHT);
    controller.setTopDownHeight(50);
    expect(controller.getState().topDownHeight).toBe(TOP_DOWN_MAX_HEIGHT);
  });

  it("pulls in and raises cue-line camera over all four rails and corners", () => {
    const r = TABLE.ballRadius;
    const minBodyY = RAIL_TOP_HEIGHT_METERS + RAIL_CAMERA_BODY_CLEARANCE_METERS;
    const sightTopY = RAIL_TOP_HEIGHT_METERS + RAIL_SIGHTLINE_CLEARANCE_METERS;

    // Open center shot: full base back distance, no rail clearance lift needed
    const center = computeCueLinePose(
      { x: TABLE.width * 0.5, y: TABLE.height * 0.5 },
      0,
      CUE_LINE_MIN_EYE_HEIGHT,
      TABLE,
    );
    expect(center.backDistance).toBeCloseTo(CUE_LINE_BASE_BACK_DIST, 6);
    expect(center.eyeHeight).toBeCloseTo(CUE_LINE_MIN_EYE_HEIGHT, 6);
    expect(center.railClearanceActive).toBe(false);

    // 4 rails + 4 corners with camera sitting right behind the cushion/jaw
    const cases: { name: string; x: number; y: number; aimAngle: number }[] = [
      { name: "left baulk rail", x: r + 0.01, y: TABLE.height * 0.5, aimAngle: 0 },
      { name: "right top rail", x: TABLE.width - r - 0.01, y: TABLE.height * 0.5, aimAngle: Math.PI },
      { name: "top long rail", x: TABLE.width * 0.5, y: r + 0.01, aimAngle: Math.PI * 0.5 },
      { name: "bottom long rail", x: TABLE.width * 0.5, y: TABLE.height - r - 0.01, aimAngle: -Math.PI * 0.5 },
      { name: "top-left corner", x: 0.09, y: 0.09, aimAngle: Math.PI * 0.25 },
      { name: "top-right corner", x: TABLE.width - 0.09, y: 0.09, aimAngle: Math.PI * 0.75 },
      { name: "bottom-left corner", x: 0.09, y: TABLE.height - 0.09, aimAngle: -Math.PI * 0.25 },
      { name: "bottom-right corner", x: TABLE.width - 0.09, y: TABLE.height - 0.09, aimAngle: -Math.PI * 0.75 },
    ];

    for (const testCase of cases) {
      const result = computeCueLinePose(
        { x: testCase.x, y: testCase.y },
        testCase.aimAngle,
        CUE_LINE_MIN_EYE_HEIGHT,
        TABLE,
      );
      expect(result.railClearanceActive, testCase.name).toBe(true);
      expect(result.backDistance, testCase.name).toBeGreaterThanOrEqual(CUE_LINE_MIN_BACK_DIST - 1e-9);
      expect(result.backDistance, testCase.name).toBeLessThan(CUE_LINE_BASE_BACK_DIST);
      expect(result.eyeHeight, testCase.name).toBeGreaterThanOrEqual(minBodyY - 1e-6);
      expect(result.eyeHeight, testCase.name).toBeLessThanOrEqual(CUE_LINE_MAX_EYE_HEIGHT);

      // Verify sightline at the cushion exit plane clears rail top + sightline clearance
      const tExit = Math.min(1, result.railExitDistance / result.backDistance);
      const sightYAtRail =
        TABLE.ballRadius + (result.eyeHeight - TABLE.ballRadius) * tExit;
      if (result.railExitDistance >= 0.06 && result.eyeHeight < CUE_LINE_MAX_EYE_HEIGHT - 1e-6) {
        expect(sightYAtRail, testCase.name).toBeGreaterThanOrEqual(sightTopY - 1e-5);
      }
    }
  });

  it("raises minimum eye height during PLACING_CUE_BALL in cue-line mode", () => {
    const controller = new CameraController({
      initialMode: "cue-line",
      initialEyeHeight: CUE_LINE_DEFAULT_EYE_HEIGHT,
    });
    const pose = controller.snap({
      cueBallCore: null,
      aimAngleRad: 0,
      table: TABLE,
      phase: "PLACING_CUE_BALL",
    });
    expect(pose.position.y).toBeGreaterThanOrEqual(CUE_LINE_PLACING_MIN_EYE_HEIGHT - 1e-6);
  });

  it("switches to vertical overhead on follow-rise for cue-line/orbit, restores on settle, respects keep-eye and mid-shot switches", () => {
    const cue = { x: TABLE.baulkLineX, y: TABLE.height * 0.5 };
    const ctxAim = { cueBallCore: cue, aimAngleRad: 0, table: TABLE, phase: "AIMING" as const };
    const ctxSim = { cueBallCore: cue, aimAngleRad: 0, table: TABLE, phase: "SIMULATING" as const };

    // cue-line + follow-rise switches smoothly to exact vertical overhead pose and restores on settle
    const cueFollow = new CameraController({
      initialMode: "cue-line",
      initialPostShotPolicy: "follow-rise",
    });
    const cueAimPose = cueFollow.snap(ctxAim);
    cueFollow.notifyShotStarted(0);
    expect(cueFollow.getState().followRiseActive).toBe(true);
    const cueRiseDesired = cueFollow.computeDesiredPose(ctxSim);
    expect(cueRiseDesired.position.x).toBe(-TOP_DOWN_Z_EPSILON);
    expect(cueRiseDesired.position.y).toBe(POST_SHOT_OVERHEAD_HEIGHT);
    expect(cueRiseDesired.position.z).toBe(0);
    expect(cueRiseDesired.target.x).toBe(0);
    expect(cueRiseDesired.target.y).toBe(TABLE.ballRadius);
    expect(cueRiseDesired.target.z).toBe(0);
    expect(cueRiseDesired.up.x).toBe(0);
    expect(cueRiseDesired.up.y).toBe(1);
    expect(cueRiseDesired.up.z).toBe(0);
    expect(cueFollow.getState().railClearanceActive).toBe(false);

    // Verify orientation with a real Three.js camera: right = +Z (yellow right, green left), screenUp = +X (black top, baulk bottom)
    const cam = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 30);
    const snappedFollow = new CameraController({
      initialMode: "cue-line",
      initialPostShotPolicy: "follow-rise",
    });
    snappedFollow.notifyShotStarted(0);
    snappedFollow.snap(ctxSim);
    snappedFollow.applyToCamera(cam);
    cam.updateMatrixWorld(true);
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const screenUpVec = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    expect(rightVec.z).toBeGreaterThan(0.999);
    expect(Math.abs(rightVec.x)).toBeLessThan(1e-3);
    expect(screenUpVec.x).toBeGreaterThan(0.999);
    expect(Math.abs(screenUpVec.z)).toBeLessThan(1e-3);

    cueFollow.notifyShotSettled();
    expect(cueFollow.getState().followRiseActive).toBe(false);
    expect(cueFollow.getMode()).toBe("cue-line");
    const cueRestoredDesired = cueFollow.computeDesiredPose(ctxAim);
    expect(cueRestoredDesired.position.distanceTo(cueAimPose.position)).toBeLessThan(1e-6);

    // Mid-shot manual switch cancels follow-rise and does not revert on settle
    cueFollow.notifyShotStarted(0);
    expect(cueFollow.getState().followRiseActive).toBe(true);
    cueFollow.setMode("orbit");
    expect(cueFollow.getState().followRiseActive).toBe(false);
    cueFollow.notifyShotSettled();
    expect(cueFollow.getMode()).toBe("orbit");

    // orbit + follow-rise also switches to exact vertical overhead pose and restores orbit on settle
    const orbitFollow = new CameraController({
      initialMode: "orbit",
      initialPostShotPolicy: "follow-rise",
    });
    const orbitAimPose = orbitFollow.snap(ctxAim);
    orbitFollow.notifyShotStarted(0);
    expect(orbitFollow.getState().followRiseActive).toBe(true);
    const orbitRiseDesired = orbitFollow.computeDesiredPose(ctxSim);
    expect(orbitRiseDesired.position.x).toBe(-TOP_DOWN_Z_EPSILON);
    expect(orbitRiseDesired.position.y).toBe(POST_SHOT_OVERHEAD_HEIGHT);
    expect(orbitRiseDesired.position.z).toBe(0);
    expect(orbitRiseDesired.target.x).toBe(0);
    expect(orbitRiseDesired.target.y).toBe(TABLE.ballRadius);
    expect(orbitRiseDesired.target.z).toBe(0);
    expect(orbitRiseDesired.up.x).toBe(0);
    expect(orbitRiseDesired.up.y).toBe(1);
    expect(orbitRiseDesired.up.z).toBe(0);

    orbitFollow.notifyShotSettled();
    expect(orbitFollow.getState().followRiseActive).toBe(false);
    expect(orbitFollow.getMode()).toBe("orbit");
    const orbitRestoredDesired = orbitFollow.computeDesiredPose(ctxAim);
    expect(orbitRestoredDesired.position.distanceTo(orbitAimPose.position)).toBeLessThan(1e-6);

    // keep-eye never activates follow-rise
    const keepCue = new CameraController({
      initialMode: "cue-line",
      initialPostShotPolicy: "keep-eye",
    });
    const keepCueAimPose = keepCue.snap(ctxAim);
    keepCue.notifyShotStarted(0);
    expect(keepCue.getState().followRiseActive).toBe(false);
    expect(keepCue.computeDesiredPose(ctxSim).position.distanceTo(keepCueAimPose.position)).toBeLessThan(1e-6);

    const keepOrbit = new CameraController({
      initialMode: "orbit",
      initialPostShotPolicy: "keep-eye",
    });
    const keepOrbitAimPose = keepOrbit.snap(ctxAim);
    keepOrbit.notifyShotStarted(0);
    expect(keepOrbit.getState().followRiseActive).toBe(false);
    expect(keepOrbit.computeDesiredPose(ctxSim).position.distanceTo(keepOrbitAimPose.position)).toBeLessThan(1e-6);

    // top-down shot stays horizontal top-down and does not activate follow-rise
    const topFollow = new CameraController({
      initialMode: "top-down",
      initialPostShotPolicy: "follow-rise",
    });
    topFollow.snap(ctxAim);
    topFollow.notifyShotStarted(0);
    expect(topFollow.getState().followRiseActive).toBe(false);
    const topPose = topFollow.computeDesiredPose(ctxSim);
    expect(topPose.position.x).toBe(0);
    expect(topPose.position.z).toBe(TOP_DOWN_Z_EPSILON);
  });

  it("uses quintic Smootherstep transitions for shot rise, shot return, mode switch, and adjusts postShotOverheadHeight on wheel while risen", () => {
    expect(computeSmootherstep(-0.5)).toBe(0);
    expect(computeSmootherstep(0)).toBe(0);
    expect(computeSmootherstep(0.5)).toBeCloseTo(0.5, 12);
    expect(computeSmootherstep(1)).toBe(1);
    expect(computeSmootherstep(1.5)).toBe(1);
    expect(computeSmootherstep(Number.NaN)).toBe(0);

    const cue = { x: TABLE.baulkLineX, y: TABLE.height * 0.5 };
    const ctxAim = { cueBallCore: cue, aimAngleRad: 0, table: TABLE, phase: "AIMING" as const };
    const ctxSim = { cueBallCore: cue, aimAngleRad: 0, table: TABLE, phase: "SIMULATING" as const };

    const ctrl = new CameraController({
      initialMode: "cue-line",
      initialPostShotPolicy: "follow-rise",
    });
    const startPose = ctrl.snap(ctxAim);
    const targetOverheadPose = {
      x: -TOP_DOWN_Z_EPSILON,
      y: ctrl.getState().postShotOverheadHeight,
      z: 0,
    };
    const totalRiseDist = startPose.position.distanceTo(
      startPose.position.clone().set(targetOverheadPose.x, targetOverheadPose.y, targetOverheadPose.z),
    );

    // Rise transition starts gently compared to exponential damping
    ctrl.notifyShotStarted(0);
    const dt10 = SHOT_RISE_TRANSITION_SECONDS * 0.1;
    const poseAt10 = ctrl.update(dt10, ctxSim);
    const riseFraction10 = poseAt10.position.distanceTo(startPose.position) / totalRiseDist;
    const expFraction10 = computeDampingAlpha(FOLLOW_RISE_LAMBDA, dt10);
    expect(riseFraction10).toBeCloseTo(computeSmootherstep(0.1), 6);
    expect(riseFraction10).toBeLessThan(expFraction10 * 0.1);

    // Guard against non-positive / NaN dt during active transition
    const poseFrozen = ctrl.update(0, ctxSim);
    expect(poseFrozen.position.distanceTo(poseAt10.position)).toBe(0);
    const poseNaN = ctrl.update(Number.NaN, ctxSim);
    expect(poseNaN.position.distanceTo(poseAt10.position)).toBe(0);

    // Wheel during follow-rise adjusts postShotOverheadHeight rather than eyeHeight or classic topDownHeight
    const eyeBefore = ctrl.getEyeHeight();
    const classicTopBefore = ctrl.getState().topDownHeight;
    const overheadBefore = ctrl.getState().postShotOverheadHeight;
    ctrl.handleWheel(120);
    expect(ctrl.getEyeHeight()).toBe(eyeBefore);
    expect(ctrl.getState().topDownHeight).toBe(classicTopBefore);
    expect(ctrl.getState().postShotOverheadHeight).toBeGreaterThan(overheadBefore);

    // Finish rise transition exactly at vertical overhead pose
    const poseRisen = ctrl.update(SHOT_RISE_TRANSITION_SECONDS * 0.9, ctxSim);
    expect(poseRisen.position.x).toBeCloseTo(-TOP_DOWN_Z_EPSILON, 6);
    expect(poseRisen.position.y).toBeCloseTo(ctrl.getState().postShotOverheadHeight, 6);
    expect(poseRisen.position.z).toBeCloseTo(0, 6);
    expect(poseRisen.target.y).toBeCloseTo(TABLE.ballRadius, 6);

    // Return transition eases out gently and converges to cue-line pose
    ctrl.notifyShotSettled();
    const returnDt10 = SHOT_RETURN_TRANSITION_SECONDS * 0.1;
    const returnAt10 = ctrl.update(returnDt10, ctxAim);
    const returnDist = poseRisen.position.distanceTo(startPose.position);
    const returnFrac10 = returnAt10.position.distanceTo(poseRisen.position) / returnDist;
    const returnExpFrac10 = computeDampingAlpha(CAMERA_DAMPING_LAMBDA, returnDt10);
    expect(returnFrac10).toBeCloseTo(computeSmootherstep(0.1), 6);
    expect(returnFrac10).toBeLessThan(returnExpFrac10 * 0.1);

    const poseReturned = ctrl.update(SHOT_RETURN_TRANSITION_SECONDS * 0.9, ctxAim);
    expect(poseReturned.position.distanceTo(startPose.position)).toBeLessThan(1e-6);
    expect(poseReturned.target.distanceTo(startPose.target)).toBeLessThan(1e-6);

    // Mode switch also uses smooth Smootherstep transition
    ctrl.setMode("orbit");
    const orbitDesired = ctrl.computeDesiredPose(ctxAim);
    const modeAt10 = ctrl.update(MODE_SWITCH_TRANSITION_SECONDS * 0.1, ctxAim);
    const modeDist = startPose.position.distanceTo(orbitDesired.position);
    expect(modeAt10.position.distanceTo(startPose.position) / modeDist).toBeCloseTo(
      computeSmootherstep(0.1),
      6,
    );
    const modeDone = ctrl.update(MODE_SWITCH_TRANSITION_SECONDS * 0.9, ctxAim);
    expect(modeDone.position.distanceTo(orbitDesired.position)).toBeLessThan(1e-6);
  });

  it("smartly selects all 4 cardinal post-shot overhead orientations for cue-line and orbit shots", () => {
    expect(resolvePostShotOverheadOrientation(Number.NaN, 0)).toBe("vertical-pos-x");
    expect(resolvePostShotOverheadOrientation(0, 0)).toBe("vertical-pos-x");
    expect(resolvePostShotOverheadOrientation(1, 0.2)).toBe("vertical-pos-x");
    expect(resolvePostShotOverheadOrientation(-1, 0.2)).toBe("vertical-neg-x");
    expect(resolvePostShotOverheadOrientation(0.2, 1)).toBe("horizontal-pos-z");
    expect(resolvePostShotOverheadOrientation(-0.2, -1)).toBe("horizontal-neg-z");

    const cue = { x: TABLE.width * 0.5, y: TABLE.height * 0.5 };
    const cases: {
      name: string;
      aimAngle: number;
      expectedOrientation: ReturnType<typeof resolvePostShotOverheadOrientation>;
      expectedHeight: number;
      expectedUpX: number;
      expectedUpZ: number;
      expectedRightX: number;
      expectedRightZ: number;
    }[] = [
      {
        name: "break toward +X",
        aimAngle: 0,
        expectedOrientation: "vertical-pos-x",
        expectedHeight: POST_SHOT_VERTICAL_OVERHEAD_HEIGHT,
        expectedUpX: 1,
        expectedUpZ: 0,
        expectedRightX: 0,
        expectedRightZ: 1,
      },
      {
        name: "return toward -X",
        aimAngle: Math.PI,
        expectedOrientation: "vertical-neg-x",
        expectedHeight: POST_SHOT_VERTICAL_OVERHEAD_HEIGHT,
        expectedUpX: -1,
        expectedUpZ: 0,
        expectedRightX: 0,
        expectedRightZ: -1,
      },
      {
        name: "cross-table cut toward +Z",
        aimAngle: Math.PI * 0.5,
        expectedOrientation: "horizontal-pos-z",
        expectedHeight: POST_SHOT_HORIZONTAL_OVERHEAD_HEIGHT,
        expectedUpX: 0,
        expectedUpZ: 1,
        expectedRightX: -1,
        expectedRightZ: 0,
      },
      {
        name: "cross-table cut toward -Z",
        aimAngle: -Math.PI * 0.5,
        expectedOrientation: "horizontal-neg-z",
        expectedHeight: POST_SHOT_HORIZONTAL_OVERHEAD_HEIGHT,
        expectedUpX: 0,
        expectedUpZ: -1,
        expectedRightX: 1,
        expectedRightZ: 0,
      },
    ];

    const cam = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 30);
    for (const tc of cases) {
      const ctrl = new CameraController({
        initialMode: "cue-line",
        initialPostShotPolicy: "follow-rise",
      });
      const ctx = {
        cueBallCore: cue,
        aimAngleRad: tc.aimAngle,
        table: TABLE,
        phase: "AIMING" as const,
      };
      ctrl.snap(ctx);
      ctrl.notifyShotStarted(tc.aimAngle);
      expect(ctrl.getState().postShotOrientation, tc.name).toBe(tc.expectedOrientation);
      expect(ctrl.getState().postShotOverheadHeight, tc.name).toBe(tc.expectedHeight);

      const pose = ctrl.update(SHOT_RISE_TRANSITION_SECONDS, {
        ...ctx,
        phase: "SIMULATING",
      });
      expect(pose.position.y, tc.name).toBeCloseTo(tc.expectedHeight, 6);
      ctrl.applyToCamera(cam);
      cam.updateMatrixWorld(true);
      const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
      const screenUpVec = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      expect(screenUpVec.x, tc.name).toBeCloseTo(tc.expectedUpX, 2);
      expect(screenUpVec.z, tc.name).toBeCloseTo(tc.expectedUpZ, 2);
      expect(rightVec.x, tc.name).toBeCloseTo(tc.expectedRightX, 2);
      expect(rightVec.z, tc.name).toBeCloseTo(tc.expectedRightZ, 2);
    }

    // Orbit mode selects nearest cardinal axis from current camera horizontal sightline
    const orbitCases: {
      azimuth: number;
      expected: ReturnType<typeof resolvePostShotOverheadOrientation>;
      expectedHeight: number;
    }[] = [
      { azimuth: -Math.PI * 0.5, expected: "vertical-pos-x", expectedHeight: POST_SHOT_VERTICAL_OVERHEAD_HEIGHT },
      { azimuth: Math.PI * 0.5, expected: "vertical-neg-x", expectedHeight: POST_SHOT_VERTICAL_OVERHEAD_HEIGHT },
      { azimuth: Math.PI, expected: "horizontal-pos-z", expectedHeight: POST_SHOT_HORIZONTAL_OVERHEAD_HEIGHT },
      { azimuth: 0, expected: "horizontal-neg-z", expectedHeight: POST_SHOT_HORIZONTAL_OVERHEAD_HEIGHT },
    ];
    for (const oc of orbitCases) {
      const orbitCtrl = new CameraController({
        initialMode: "orbit",
        initialPostShotPolicy: "follow-rise",
        initialOrbitAzimuth: oc.azimuth,
      });
      orbitCtrl.snap({
        cueBallCore: cue,
        aimAngleRad: 0.7,
        table: TABLE,
        phase: "AIMING",
      });
      orbitCtrl.notifyShotStarted(0.7);
      expect(orbitCtrl.getState().postShotOrientation).toBe(oc.expected);
      expect(orbitCtrl.getState().postShotOverheadHeight).toBe(oc.expectedHeight);
    }

    // Wheel adjusts vertical and horizontal heights independently
    const wheelCtrl = new CameraController({
      initialMode: "cue-line",
      initialPostShotPolicy: "follow-rise",
    });
    wheelCtrl.snap({ cueBallCore: cue, aimAngleRad: Math.PI * 0.5, table: TABLE, phase: "AIMING" });
    wheelCtrl.notifyShotStarted(Math.PI * 0.5);
    expect(wheelCtrl.getState().postShotOrientation).toBe("horizontal-pos-z");
    const vertBefore = wheelCtrl.getState().postShotVerticalHeight;
    const horizBefore = wheelCtrl.getState().postShotHorizontalHeight;
    wheelCtrl.handleWheel(120);
    expect(wheelCtrl.getState().postShotHorizontalHeight).toBeGreaterThan(horizBefore);
    expect(wheelCtrl.getState().postShotVerticalHeight).toBe(vertBefore);
  });

  it("auto-selects optimal top-down orientation from current view or follow-rise when switching to top-down", () => {
    const cue = { x: TABLE.width * 0.5, y: TABLE.height * 0.5 };
    const cam = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 30);

    // Direct initialMode: "top-down" keeps default horizontal-neg-z for backward compatibility
    const directTop = new CameraController({ initialMode: "top-down" });
    const directPose = directTop.snap({
      cueBallCore: cue,
      aimAngleRad: 0,
      table: TABLE,
      phase: "AIMING",
    });
    expect(directTop.getState().topDownOrientation).toBe("horizontal-neg-z");
    expect(directPose.position.x).toBeCloseTo(0, 6);
    expect(directPose.position.z).toBeCloseTo(TOP_DOWN_Z_EPSILON, 6);

    // cue-line (aimAngle = 0 along +X) -> top-down resolves to vertical-pos-x (5.55m, screenUp +X)
    const verticalCtrl = new CameraController({ initialMode: "cue-line" });
    const ctxPosX = {
      cueBallCore: cue,
      aimAngleRad: 0,
      table: TABLE,
      phase: "AIMING" as const,
    };
    verticalCtrl.snap(ctxPosX);
    verticalCtrl.setMode("top-down");
    expect(verticalCtrl.getState().topDownOrientation).toBe("vertical-pos-x");
    const verticalPose = verticalCtrl.snap(ctxPosX);
    expect(verticalPose.position.x).toBeCloseTo(-TOP_DOWN_Z_EPSILON, 6);
    expect(verticalPose.position.y).toBeCloseTo(POST_SHOT_VERTICAL_OVERHEAD_HEIGHT, 6);
    expect(verticalPose.position.z).toBeCloseTo(0, 6);
    verticalCtrl.applyToCamera(cam);
    cam.updateMatrixWorld(true);
    const vScreenUp = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    expect(vScreenUp.x).toBeGreaterThan(0.999);
    expect(Math.abs(vScreenUp.z)).toBeLessThan(1e-3);

    // Wheel in vertical top-down scales vertical height independently from horizontal topDownHeight
    const vHeightBefore = verticalCtrl.getState().postShotVerticalHeight;
    const hHeightBefore = verticalCtrl.getState().topDownHeight;
    verticalCtrl.handleWheel(-120);
    expect(verticalCtrl.getState().postShotVerticalHeight).toBeLessThan(vHeightBefore);
    expect(verticalCtrl.getState().topDownHeight).toBe(hHeightBefore);

    // cue-line (aimAngle = PI/2 cross-table cut along +Z) -> top-down resolves to horizontal-pos-z (4.25m, screenUp +Z)
    const horizontalCtrl = new CameraController({ initialMode: "cue-line" });
    const ctxPosZ = {
      cueBallCore: cue,
      aimAngleRad: Math.PI * 0.5,
      table: TABLE,
      phase: "AIMING" as const,
    };
    horizontalCtrl.snap(ctxPosZ);
    horizontalCtrl.setMode("top-down");
    expect(horizontalCtrl.getState().topDownOrientation).toBe("horizontal-pos-z");
    const horizontalPose = horizontalCtrl.snap(ctxPosZ);
    expect(horizontalPose.position.x).toBeCloseTo(0, 6);
    expect(horizontalPose.position.y).toBeCloseTo(POST_SHOT_HORIZONTAL_OVERHEAD_HEIGHT, 6);
    expect(horizontalPose.position.z).toBeCloseTo(-TOP_DOWN_Z_EPSILON, 6);
    horizontalCtrl.applyToCamera(cam);
    cam.updateMatrixWorld(true);
    const hScreenUp = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    expect(hScreenUp.z).toBeGreaterThan(0.999);
    expect(Math.abs(hScreenUp.x)).toBeLessThan(1e-3);

    // Wheel in horizontal top-down scales topDownHeight independently from vertical height
    const vHeightBefore2 = horizontalCtrl.getState().postShotVerticalHeight;
    const hHeightBefore2 = horizontalCtrl.getState().topDownHeight;
    horizontalCtrl.handleWheel(120);
    expect(horizontalCtrl.getState().topDownHeight).toBeGreaterThan(hHeightBefore2);
    expect(horizontalCtrl.getState().postShotVerticalHeight).toBe(vHeightBefore2);

    // Switching to top-down while follow-rise is active inherits postShotOrientation
    const inheritCtrl = new CameraController({
      initialMode: "cue-line",
      initialPostShotPolicy: "follow-rise",
    });
    const ctxNegX = {
      cueBallCore: cue,
      aimAngleRad: Math.PI,
      table: TABLE,
      phase: "AIMING" as const,
    };
    inheritCtrl.snap(ctxNegX);
    inheritCtrl.notifyShotStarted(Math.PI);
    expect(inheritCtrl.getState().followRiseActive).toBe(true);
    expect(inheritCtrl.getState().postShotOrientation).toBe("vertical-neg-x");
    inheritCtrl.setMode("top-down");
    expect(inheritCtrl.getState().followRiseActive).toBe(false);
    expect(inheritCtrl.getState().topDownOrientation).toBe("vertical-neg-x");
  });

  it("uses frame-rate-independent exponential damping (0.1s vs 10x0.01s < 1e-9)", () => {
    const ctxStart = {
      cueBallCore: { x: 0.7, y: 0.9 },
      aimAngleRad: 0,
      table: TABLE,
      phase: "AIMING" as const,
    };
    const ctxTarget = {
      cueBallCore: { x: 2.5, y: 0.6 },
      aimAngleRad: 0.35,
      table: TABLE,
      phase: "AIMING" as const,
    };

    const single = new CameraController({ initialMode: "cue-line" });
    single.snap(ctxStart);
    const poseSingle = single.update(0.1, ctxTarget);

    const multi = new CameraController({ initialMode: "cue-line" });
    multi.snap(ctxStart);
    let poseMulti = multi.getCurrentPose();
    for (let i = 0; i < 10; i++) {
      poseMulti = multi.update(0.01, ctxTarget);
    }

    expect(poseSingle.position.distanceTo(poseMulti.position)).toBeLessThan(1e-9);
    expect(poseSingle.target.distanceTo(poseMulti.target)).toBeLessThan(1e-9);
    expect(computeDampingAlpha(CAMERA_DAMPING_LAMBDA, 0.1)).toBeCloseTo(
      1 - Math.exp(-CAMERA_DAMPING_LAMBDA * 0.1),
      12,
    );
  });

  it("guards against NaN, Infinity, and non-positive dtSeconds", () => {
    const controller = new CameraController({ initialMode: "cue-line" });
    const ctx = {
      cueBallCore: { x: 1.2, y: 0.8 },
      aimAngleRad: 0.1,
      table: TABLE,
      phase: "AIMING" as const,
    };
    const initial = controller.snap(ctx);

    const movedCtx = { ...ctx, cueBallCore: { x: 2.6, y: 1.2 } };
    expect(computeDampingAlpha(CAMERA_DAMPING_LAMBDA, 0)).toBe(0);
    expect(computeDampingAlpha(CAMERA_DAMPING_LAMBDA, -0.05)).toBe(0);
    expect(computeDampingAlpha(CAMERA_DAMPING_LAMBDA, Number.NaN)).toBe(0);
    expect(computeDampingAlpha(Number.POSITIVE_INFINITY, 0.016)).toBe(0);

    const p0 = controller.update(0, movedCtx);
    const pNeg = controller.update(-1, movedCtx);
    const pNaN = controller.update(Number.NaN, movedCtx);
    expect(p0.position.distanceTo(initial.position)).toBe(0);
    expect(pNeg.position.distanceTo(initial.position)).toBe(0);
    expect(pNaN.position.distanceTo(initial.position)).toBe(0);

    expect(computeRayBoxExitDistance(0, 0, -1, 0, 1.78, 0.89)).toBeCloseTo(1.78, 6);
    expect(computeRayBoxExitDistance(0, 0, 0, 0, 1.78, 0.89)).toBe(Infinity);
  });
});
