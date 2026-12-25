import * as THREE from "three";
import type { MatchPhase, SessionPhase, TableDimensions } from "../core/types";
import {
  aimAngleToWorldForward,
  coreBallToWorld,
} from "./coords";

export type CameraMode = "cue-line" | "orbit" | "top-down";
export type PostShotCameraPolicy = "follow-rise" | "keep-eye";
export type OrbitFocusMode = "table" | "cue-ball";
export type PostShotOverheadOrientation =
  | "vertical-pos-x"
  | "vertical-neg-x"
  | "horizontal-pos-z"
  | "horizontal-neg-z";

export interface CameraPose {
  readonly position: THREE.Vector3;
  readonly target: THREE.Vector3;
  readonly up: THREE.Vector3;
}

export interface CameraUpdateContext {
  readonly cueBallCore: {
    readonly x: number;
    readonly y: number;
    readonly potted?: boolean;
  } | null;
  readonly aimAngleRad: number;
  readonly table: TableDimensions;
  readonly phase: SessionPhase | MatchPhase;
}

export interface CueLineSolveResult {
  readonly pose: CameraPose;
  readonly backDistance: number;
  readonly eyeHeight: number;
  readonly sightlineMinEyeHeight: number;
  readonly railClearanceActive: boolean;
  readonly railExitDistance: number;
}

export interface CameraControllerOptions {
  readonly initialMode?: CameraMode;
  readonly initialPostShotPolicy?: PostShotCameraPolicy;
  readonly initialOrbitFocus?: OrbitFocusMode;
  readonly initialEyeHeight?: number;
  readonly initialOrbitDistance?: number;
  readonly initialOrbitPolar?: number;
  readonly initialOrbitAzimuth?: number;
  readonly initialTopDownHeight?: number;
}

export interface CameraControllerState {
  readonly mode: CameraMode;
  readonly postShotPolicy: PostShotCameraPolicy;
  readonly orbitFocus: OrbitFocusMode;
  readonly eyeHeight: number;
  readonly orbitDistance: number;
  readonly orbitPolar: number;
  readonly orbitAzimuth: number;
  readonly topDownHeight: number;
  readonly topDownOrientation: PostShotOverheadOrientation;
  readonly postShotOverheadHeight: number;
  readonly postShotVerticalHeight: number;
  readonly postShotHorizontalHeight: number;
  readonly postShotOrientation: PostShotOverheadOrientation;
  readonly followRiseActive: boolean;
  readonly railClearanceActive: boolean;
}

export const CUE_LINE_MIN_EYE_HEIGHT = 0.1;
export const CUE_LINE_MAX_EYE_HEIGHT = 0.65;
export const CUE_LINE_DEFAULT_EYE_HEIGHT = 0.24;
export const CUE_LINE_PLACING_MIN_EYE_HEIGHT = 0.52;
export const CUE_LINE_BASE_BACK_DIST = 0.92;
export const CUE_LINE_MIN_BACK_DIST = 0.42;
export const CUE_LINE_LOOK_AHEAD = 0.85;
export const CUE_LINE_RAIL_INFLUENCE_DIST = 0.45;

export const ORBIT_MIN_DISTANCE = 0.55;
export const ORBIT_MAX_DISTANCE = 6.0;
export const ORBIT_DEFAULT_DISTANCE = 3.2;
export const ORBIT_MIN_POLAR = 0.08;
export const ORBIT_MAX_POLAR = Math.PI * 0.47;
export const ORBIT_DEFAULT_POLAR = 0.92;
export const ORBIT_DEFAULT_AZIMUTH = -Math.PI * 0.5;

export const TOP_DOWN_MIN_HEIGHT = 2.6;
export const TOP_DOWN_MAX_HEIGHT = 6.8;
export const TOP_DOWN_DEFAULT_HEIGHT = 4.25;
export const POST_SHOT_VERTICAL_OVERHEAD_HEIGHT = 5.55;
export const POST_SHOT_OVERHEAD_HEIGHT = POST_SHOT_VERTICAL_OVERHEAD_HEIGHT;
export const POST_SHOT_HORIZONTAL_OVERHEAD_HEIGHT = TOP_DOWN_DEFAULT_HEIGHT;
export const TOP_DOWN_Z_EPSILON = 0.01;

export const CAMERA_DAMPING_LAMBDA = 10.0;
export const FOLLOW_RISE_LAMBDA = 4.5;

export const SHOT_RISE_TRANSITION_SECONDS = 0.72;
export const SHOT_RETURN_TRANSITION_SECONDS = 0.85;
export const MODE_SWITCH_TRANSITION_SECONDS = 0.55;

export const RAIL_TOP_HEIGHT_METERS = 0.048;
export const RAIL_SIGHTLINE_CLEARANCE_METERS = 0.018;
export const RAIL_CAMERA_BODY_CLEARANCE_METERS = 0.085;

const RAIL_BODY_MIN_EYE_HEIGHT =
  RAIL_TOP_HEIGHT_METERS + RAIL_CAMERA_BODY_CLEARANCE_METERS;
const RAIL_SIGHTLINE_TOP_Y =
  RAIL_TOP_HEIGHT_METERS + RAIL_SIGHTLINE_CLEARANCE_METERS;
const MIN_EFFECTIVE_RAIL_DENOM = 0.06;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Quintic S-curve (Ken Perlin's Smootherstep) in [0, 1].
 * Satisfies f(0)=0, f'(0)=0, f''(0)=0, f(1)=1, f'(1)=0, f''(1)=0.
 */
export function computeSmootherstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * u * (u * (u * 6 - 15) + 10);
}

/**
 * Selects the closest cardinal overhead orientation matching a horizontal shot/view direction
 * so post-shot overhead transitions avoid jarring 90-degree twists.
 */
export function resolvePostShotOverheadOrientation(
  forwardX: number,
  forwardZ: number,
): PostShotOverheadOrientation {
  if (
    !Number.isFinite(forwardX) ||
    !Number.isFinite(forwardZ) ||
    Math.hypot(forwardX, forwardZ) < 1e-6
  ) {
    return "vertical-pos-x";
  }
  if (Math.abs(forwardX) >= Math.abs(forwardZ)) {
    return forwardX >= 0 ? "vertical-pos-x" : "vertical-neg-x";
  }
  return forwardZ >= 0 ? "horizontal-pos-z" : "horizontal-neg-z";
}

function isVerticalOrientation(orientation: PostShotOverheadOrientation): boolean {
  return orientation === "vertical-pos-x" || orientation === "vertical-neg-x";
}

interface ActiveCameraTransition {
  readonly startPosition: THREE.Vector3;
  readonly startTarget: THREE.Vector3;
  readonly startUp: THREE.Vector3;
  readonly duration: number;
  elapsed: number;
}

/**
 * Frame-rate-independent exponential damping factor in [0, 1).
 * Returns 0 for non-finite or non-positive inputs.
 */
export function computeDampingAlpha(lambda: number, dtSeconds: number): number {
  if (
    !Number.isFinite(lambda) ||
    !Number.isFinite(dtSeconds) ||
    lambda <= 0 ||
    dtSeconds <= 0
  ) {
    return 0;
  }
  return 1 - Math.exp(-lambda * dtSeconds);
}

/**
 * Computes the non-negative distance along horizontal direction (dirX, dirZ) from (originX, originZ)
 * to the exit boundary of the axis-aligned rectangle [-halfW, halfW] x [-halfH, halfH].
 */
export function computeRayBoxExitDistance(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  halfW: number,
  halfH: number,
): number {
  const len = Math.hypot(dirX, dirZ);
  if (!Number.isFinite(len) || len <= 1e-12) {
    return Infinity;
  }
  const dx = dirX / len;
  const dz = dirZ / len;
  let tMin = Infinity;

  if (Math.abs(dx) > 1e-12) {
    const boundX = dx > 0 ? halfW : -halfW;
    const tX = (boundX - originX) / dx;
    if (tX >= 0) {
      tMin = Math.min(tMin, tX);
    }
  }
  if (Math.abs(dz) > 1e-12) {
    const boundZ = dz > 0 ? halfH : -halfH;
    const tZ = (boundZ - originZ) / dz;
    if (tZ >= 0) {
      tMin = Math.min(tMin, tZ);
    }
  }
  return tMin === Infinity ? 0 : tMin;
}

/**
 * Solves the behind-the-cue-ball camera pose with smooth rail pull-in and
 * automatic sightline/body clearance lift over the cushions and mahogany rail.
 */
export function computeCueLinePose(
  cueBallCore: { readonly x: number; readonly y: number },
  aimAngleRad: number,
  userEyeHeight: number,
  table: TableDimensions,
): CueLineSolveResult {
  const safeAngle = Number.isFinite(aimAngleRad) ? aimAngleRad : 0;
  const clampedUserEye = clamp(
    Number.isFinite(userEyeHeight) ? userEyeHeight : CUE_LINE_DEFAULT_EYE_HEIGHT,
    CUE_LINE_MIN_EYE_HEIGHT,
    CUE_LINE_MAX_EYE_HEIGHT,
  );

  const cueWorld = coreBallToWorld(cueBallCore.x, cueBallCore.y, table);
  const fwd = aimAngleToWorldForward(safeAngle);
  const backX = -fwd.x;
  const backZ = -fwd.z;

  const railExitDistance = computeRayBoxExitDistance(
    cueWorld.x,
    cueWorld.z,
    backX,
    backZ,
    table.width * 0.5,
    table.height * 0.5,
  );

  const pullFactor = smoothstep01(railExitDistance / CUE_LINE_RAIL_INFLUENCE_DIST);
  const backDistance =
    CUE_LINE_MIN_BACK_DIST +
    (CUE_LINE_BASE_BACK_DIST - CUE_LINE_MIN_BACK_DIST) * pullFactor;

  const ballY = cueWorld.y;
  const cameraPastCushion = backDistance > railExitDistance;
  const cameraOverRail =
    backDistance > Math.max(0, railExitDistance - 0.02);

  const effectiveRailDist = Math.max(railExitDistance, MIN_EFFECTIVE_RAIL_DENOM);
  const sightlineMinEyeHeight = cameraPastCushion
    ? ballY + (RAIL_SIGHTLINE_TOP_Y - ballY) * (backDistance / effectiveRailDist)
    : CUE_LINE_MIN_EYE_HEIGHT;

  const bodyMinEyeHeight = cameraOverRail
    ? RAIL_BODY_MIN_EYE_HEIGHT
    : CUE_LINE_MIN_EYE_HEIGHT;

  const clearanceHeight = Math.max(sightlineMinEyeHeight, bodyMinEyeHeight);
  const eyeHeight = clamp(
    Math.max(clampedUserEye, clearanceHeight),
    CUE_LINE_MIN_EYE_HEIGHT,
    CUE_LINE_MAX_EYE_HEIGHT,
  );

  const railClearanceActive =
    railExitDistance < CUE_LINE_RAIL_INFLUENCE_DIST ||
    cameraPastCushion ||
    eyeHeight > clampedUserEye + 1e-4;

  const position = new THREE.Vector3(
    cueWorld.x + backX * backDistance,
    eyeHeight,
    cueWorld.z + backZ * backDistance,
  );
  const target = new THREE.Vector3(
    cueWorld.x + fwd.x * CUE_LINE_LOOK_AHEAD,
    ballY,
    cueWorld.z + fwd.z * CUE_LINE_LOOK_AHEAD,
  );
  const up = new THREE.Vector3(0, 1, 0);

  return {
    pose: { position, target, up },
    backDistance,
    eyeHeight,
    sightlineMinEyeHeight,
    railClearanceActive,
    railExitDistance,
  };
}

function clonePose(pose: CameraPose): CameraPose {
  return {
    position: pose.position.clone(),
    target: pose.target.clone(),
    up: pose.up.clone(),
  };
}

function resolveFallbackCueCore(table: TableDimensions): { x: number; y: number } {
  return {
    x: table.baulkLineX - table.dZoneRadius * 0.2,
    y: table.height * 0.5,
  };
}

/**
 * Pure-math, DOM-free three-mode snooker camera controller.
 */
export class CameraController {
  private mode: CameraMode;
  private postShotPolicy: PostShotCameraPolicy;
  private orbitFocus: OrbitFocusMode;
  private eyeHeight: number;
  private orbitDistance: number;
  private orbitPolar: number;
  private orbitAzimuth: number;
  private topDownHeight: number;
  private topDownOrientation: PostShotOverheadOrientation = "horizontal-neg-z";
  private postShotVerticalHeight = POST_SHOT_VERTICAL_OVERHEAD_HEIGHT;
  private postShotHorizontalHeight = POST_SHOT_HORIZONTAL_OVERHEAD_HEIGHT;
  private postShotOrientation: PostShotOverheadOrientation = "vertical-pos-x";

  private followRiseActive = false;
  private railClearanceActive = false;
  private lastEffectiveEyeHeight = CUE_LINE_DEFAULT_EYE_HEIGHT;
  private transition: ActiveCameraTransition | null = null;

  private readonly currentPosition = new THREE.Vector3(-2.6, 0.72, 0);
  private readonly currentTarget = new THREE.Vector3(0.2, 0.026, 0);
  private readonly currentUp = new THREE.Vector3(0, 1, 0);
  private hasInitializedPose = false;

  constructor(options: CameraControllerOptions = {}) {
    this.mode = options.initialMode ?? "cue-line";
    this.postShotPolicy = options.initialPostShotPolicy ?? "keep-eye";
    this.orbitFocus = options.initialOrbitFocus ?? "table";
    this.eyeHeight = clamp(
      options.initialEyeHeight ?? CUE_LINE_DEFAULT_EYE_HEIGHT,
      CUE_LINE_MIN_EYE_HEIGHT,
      CUE_LINE_MAX_EYE_HEIGHT,
    );
    this.lastEffectiveEyeHeight = this.eyeHeight;
    this.orbitDistance = clamp(
      options.initialOrbitDistance ?? ORBIT_DEFAULT_DISTANCE,
      ORBIT_MIN_DISTANCE,
      ORBIT_MAX_DISTANCE,
    );
    this.orbitPolar = clamp(
      options.initialOrbitPolar ?? ORBIT_DEFAULT_POLAR,
      ORBIT_MIN_POLAR,
      ORBIT_MAX_POLAR,
    );
    this.orbitAzimuth = Number.isFinite(options.initialOrbitAzimuth)
      ? (options.initialOrbitAzimuth as number)
      : ORBIT_DEFAULT_AZIMUTH;
    this.topDownHeight = clamp(
      options.initialTopDownHeight ?? TOP_DOWN_DEFAULT_HEIGHT,
      TOP_DOWN_MIN_HEIGHT,
      TOP_DOWN_MAX_HEIGHT,
    );
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public setMode(nextMode: CameraMode): void {
    if (nextMode === "top-down" && this.mode !== "top-down") {
      if (this.followRiseActive) {
        this.topDownOrientation = this.postShotOrientation;
      } else if (this.hasInitializedPose) {
        const fx = this.currentTarget.x - this.currentPosition.x;
        const fz = this.currentTarget.z - this.currentPosition.z;
        this.topDownOrientation = resolvePostShotOverheadOrientation(fx, fz);
      }
    }
    const changed = this.mode !== nextMode || this.followRiseActive;
    this.mode = nextMode;
    // Manual camera switch immediately exits follow-rise and never pulls the user back
    this.followRiseActive = false;
    if (changed) {
      this.startTransition(MODE_SWITCH_TRANSITION_SECONDS);
    }
  }

  public getPostShotPolicy(): PostShotCameraPolicy {
    return this.postShotPolicy;
  }

  public setPostShotPolicy(policy: PostShotCameraPolicy): void {
    const wasFollowing = this.followRiseActive;
    this.postShotPolicy = policy;
    if (policy === "keep-eye") {
      this.followRiseActive = false;
      if (wasFollowing) {
        this.startTransition(SHOT_RETURN_TRANSITION_SECONDS);
      }
    }
  }

  public getOrbitFocus(): OrbitFocusMode {
    return this.orbitFocus;
  }

  public setOrbitFocus(focus: OrbitFocusMode): void {
    this.orbitFocus = focus;
  }

  public getEyeHeight(): number {
    return this.eyeHeight;
  }

  public setEyeHeight(heightMeters: number): number {
    if (!Number.isFinite(heightMeters)) {
      return this.eyeHeight;
    }
    this.eyeHeight = clamp(
      heightMeters,
      CUE_LINE_MIN_EYE_HEIGHT,
      CUE_LINE_MAX_EYE_HEIGHT,
    );
    return this.eyeHeight;
  }

  public adjustEyeHeight(deltaMeters: number): number {
    if (!Number.isFinite(deltaMeters)) {
      return this.eyeHeight;
    }
    return this.setEyeHeight(this.eyeHeight + deltaMeters);
  }

  public setOrbitAngles(azimuthRad: number, polarRad: number): void {
    if (Number.isFinite(azimuthRad)) {
      this.orbitAzimuth = azimuthRad;
    }
    if (Number.isFinite(polarRad)) {
      this.orbitPolar = clamp(polarRad, ORBIT_MIN_POLAR, ORBIT_MAX_POLAR);
    }
  }

  public adjustOrbitByPixels(
    deltaX: number,
    deltaY: number,
    sensitivityAzimuth = 0.006,
    sensitivityPolar = 0.005,
  ): void {
    if (
      !Number.isFinite(deltaX) ||
      !Number.isFinite(deltaY) ||
      !Number.isFinite(sensitivityAzimuth) ||
      !Number.isFinite(sensitivityPolar)
    ) {
      return;
    }
    this.orbitAzimuth -= deltaX * sensitivityAzimuth;
    this.orbitPolar = clamp(
      this.orbitPolar - deltaY * sensitivityPolar,
      ORBIT_MIN_POLAR,
      ORBIT_MAX_POLAR,
    );
  }

  public setOrbitDistance(distanceMeters: number): number {
    if (!Number.isFinite(distanceMeters)) {
      return this.orbitDistance;
    }
    this.orbitDistance = clamp(
      distanceMeters,
      ORBIT_MIN_DISTANCE,
      ORBIT_MAX_DISTANCE,
    );
    return this.orbitDistance;
  }

  public setTopDownHeight(heightMeters: number): number {
    if (!Number.isFinite(heightMeters)) {
      return this.topDownHeight;
    }
    this.topDownHeight = clamp(
      heightMeters,
      TOP_DOWN_MIN_HEIGHT,
      TOP_DOWN_MAX_HEIGHT,
    );
    return this.topDownHeight;
  }

  public setPostShotOverheadHeight(heightMeters: number): number {
    if (!Number.isFinite(heightMeters)) {
      return isVerticalOrientation(this.postShotOrientation)
        ? this.postShotVerticalHeight
        : this.postShotHorizontalHeight;
    }
    const clamped = clamp(heightMeters, TOP_DOWN_MIN_HEIGHT, TOP_DOWN_MAX_HEIGHT);
    if (isVerticalOrientation(this.postShotOrientation)) {
      this.postShotVerticalHeight = clamped;
    } else {
      this.postShotHorizontalHeight = clamped;
    }
    return clamped;
  }

  /**
   * Handles mouse wheel input according to the active camera mode.
   */
  public handleWheel(deltaY: number): void {
    if (!Number.isFinite(deltaY) || deltaY === 0) {
      return;
    }
    if (this.followRiseActive) {
      const scale = Math.exp(deltaY * 0.0009);
      const currentHeight = isVerticalOrientation(this.postShotOrientation)
        ? this.postShotVerticalHeight
        : this.postShotHorizontalHeight;
      this.setPostShotOverheadHeight(currentHeight * scale);
    } else if (this.mode === "top-down") {
      const scale = Math.exp(deltaY * 0.0009);
      if (isVerticalOrientation(this.topDownOrientation)) {
        this.postShotVerticalHeight = clamp(
          this.postShotVerticalHeight * scale,
          TOP_DOWN_MIN_HEIGHT,
          TOP_DOWN_MAX_HEIGHT,
        );
      } else {
        this.setTopDownHeight(this.topDownHeight * scale);
      }
    } else if (this.mode === "cue-line") {
      if (deltaY > 0 && this.eyeHeight < this.lastEffectiveEyeHeight) {
        this.eyeHeight = Math.min(
          CUE_LINE_MAX_EYE_HEIGHT,
          this.lastEffectiveEyeHeight,
        );
      }
      this.adjustEyeHeight(deltaY * 0.0008);
    } else {
      const scale = Math.exp(deltaY * 0.0012);
      this.setOrbitDistance(this.orbitDistance * scale);
    }
  }

  /**
   * Notifies the controller that a shot has just been struck.
   * Picks the closest cardinal overhead orientation and transitions smoothly when policy is "follow-rise".
   */
  public notifyShotStarted(aimAngleRad = 0): void {
    const shouldRise =
      this.postShotPolicy === "follow-rise" && this.mode !== "top-down";
    const wasFollowing = this.followRiseActive;
    if (shouldRise) {
      const safeAngle = Number.isFinite(aimAngleRad) ? aimAngleRad : 0;
      const aimFwd = aimAngleToWorldForward(safeAngle);
      let fx = aimFwd.x;
      let fz = aimFwd.z;
      if (this.mode === "orbit" && this.hasInitializedPose) {
        const viewX = this.currentTarget.x - this.currentPosition.x;
        const viewZ = this.currentTarget.z - this.currentPosition.z;
        if (Math.hypot(viewX, viewZ) >= 1e-6) {
          fx = viewX;
          fz = viewZ;
        }
      }
      this.postShotOrientation = resolvePostShotOverheadOrientation(fx, fz);
    }
    this.followRiseActive = shouldRise;
    if (shouldRise && !wasFollowing) {
      this.startTransition(SHOT_RISE_TRANSITION_SECONDS);
    } else if (!shouldRise && wasFollowing) {
      this.startTransition(SHOT_RETURN_TRANSITION_SECONDS);
    }
  }

  /**
   * Notifies the controller that all balls have settled after a shot.
   * Exits follow-rise without overriding any manual camera switch performed mid-shot.
   */
  public notifyShotSettled(): void {
    const wasFollowing = this.followRiseActive;
    this.followRiseActive = false;
    if (wasFollowing) {
      this.startTransition(SHOT_RETURN_TRANSITION_SECONDS);
    }
  }

  private startTransition(durationSeconds: number): void {
    if (
      !this.hasInitializedPose ||
      !Number.isFinite(durationSeconds) ||
      durationSeconds <= 0
    ) {
      this.transition = null;
      return;
    }
    this.transition = {
      startPosition: this.currentPosition.clone(),
      startTarget: this.currentTarget.clone(),
      startUp: this.currentUp.clone(),
      duration: durationSeconds,
      elapsed: 0,
    };
  }

  private buildOverheadPose(
    table: TableDimensions,
    orientation: PostShotOverheadOrientation,
    verticalHeight: number,
    horizontalHeight: number,
  ): CameraPose {
    const target = new THREE.Vector3(0, table.ballRadius, 0);
    const up = new THREE.Vector3(0, 1, 0);
    switch (orientation) {
      case "vertical-neg-x":
        return {
          position: new THREE.Vector3(TOP_DOWN_Z_EPSILON, verticalHeight, 0),
          target,
          up,
        };
      case "horizontal-pos-z":
        return {
          position: new THREE.Vector3(0, horizontalHeight, -TOP_DOWN_Z_EPSILON),
          target,
          up,
        };
      case "horizontal-neg-z":
        return {
          position: new THREE.Vector3(0, horizontalHeight, TOP_DOWN_Z_EPSILON),
          target,
          up,
        };
      case "vertical-pos-x":
      default:
        return {
          position: new THREE.Vector3(-TOP_DOWN_Z_EPSILON, verticalHeight, 0),
          target,
          up,
        };
    }
  }

  public computeDesiredPose(context: CameraUpdateContext): CameraPose {
    const { table, phase } = context;
    const safeAngle = Number.isFinite(context.aimAngleRad) ? context.aimAngleRad : 0;
    const hasCue =
      context.cueBallCore !== null && context.cueBallCore.potted !== true;
    const effectiveCue = hasCue
      ? context.cueBallCore!
      : resolveFallbackCueCore(table);

    if (this.followRiseActive) {
      this.railClearanceActive = false;
      return this.buildOverheadPose(
        table,
        this.postShotOrientation,
        this.postShotVerticalHeight,
        this.postShotHorizontalHeight,
      );
    }

    if (this.mode === "cue-line") {
      const shouldLiftEye =
        phase === "PLACING_CUE_BALL" ||
        ((phase === "FOUL_DECISION" || phase === "FRAME_OVER" || phase === "MATCH_OVER") &&
          !hasCue);
      const placingMinEye = shouldLiftEye
        ? Math.max(this.eyeHeight, CUE_LINE_PLACING_MIN_EYE_HEIGHT)
        : this.eyeHeight;

      const solve = computeCueLinePose(
        effectiveCue,
        hasCue ? safeAngle : 0,
        placingMinEye,
        table,
      );
      this.lastEffectiveEyeHeight = solve.pose.position.y;
      this.railClearanceActive = solve.railClearanceActive;
      return solve.pose;
    }

    this.railClearanceActive = false;

    if (this.mode === "orbit") {
      const target =
        this.orbitFocus === "cue-ball" && hasCue
          ? coreBallToWorld(effectiveCue.x, effectiveCue.y, table)
          : new THREE.Vector3(0, table.ballRadius, 0);

      const spherical = new THREE.Spherical(
        this.orbitDistance,
        this.orbitPolar,
        this.orbitAzimuth,
      );
      const offset = new THREE.Vector3().setFromSpherical(spherical);
      return {
        position: target.clone().add(offset),
        target,
        up: new THREE.Vector3(0, 1, 0),
      };
    }

    // top-down
    return this.buildOverheadPose(
      table,
      this.topDownOrientation,
      this.postShotVerticalHeight,
      this.topDownHeight,
    );
  }

  public isTransitioning(): boolean {
    return this.transition !== null;
  }

  public syncImmediateIfIdle(context: CameraUpdateContext): CameraPose {
    if (this.transition === null) {
      return this.snap(context);
    }
    return this.getCurrentPose();
  }

  public snap(context: CameraUpdateContext): CameraPose {
    const desired = this.computeDesiredPose(context);
    this.currentPosition.copy(desired.position);
    this.currentTarget.copy(desired.target);
    this.currentUp.copy(desired.up);
    this.hasInitializedPose = true;
    this.transition = null;
    return this.getCurrentPose();
  }

  public update(dtSeconds: number, context: CameraUpdateContext): CameraPose {
    const desired = this.computeDesiredPose(context);
    if (!this.hasInitializedPose) {
      this.currentPosition.copy(desired.position);
      this.currentTarget.copy(desired.target);
      this.currentUp.copy(desired.up);
      this.hasInitializedPose = true;
      this.transition = null;
      return this.getCurrentPose();
    }

    if (this.transition) {
      if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
        return this.getCurrentPose();
      }
      this.transition.elapsed += dtSeconds;
      const s = computeSmootherstep(
        this.transition.elapsed / this.transition.duration,
      );
      this.currentPosition.lerpVectors(
        this.transition.startPosition,
        desired.position,
        s,
      );
      this.currentTarget.lerpVectors(
        this.transition.startTarget,
        desired.target,
        s,
      );
      this.currentUp.lerpVectors(this.transition.startUp, desired.up, s);
      if (this.currentUp.lengthSq() > 1e-12) {
        this.currentUp.normalize();
      } else {
        this.currentUp.set(0, 1, 0);
      }
      if (this.transition.elapsed >= this.transition.duration) {
        this.transition = null;
      }
      return this.getCurrentPose();
    }

    const alpha = computeDampingAlpha(CAMERA_DAMPING_LAMBDA, dtSeconds);
    if (alpha > 0) {
      this.currentPosition.lerp(desired.position, alpha);
      this.currentTarget.lerp(desired.target, alpha);
      this.currentUp.lerp(desired.up, alpha);
      if (this.currentUp.lengthSq() > 1e-12) {
        this.currentUp.normalize();
      } else {
        this.currentUp.set(0, 1, 0);
      }
    }

    return this.getCurrentPose();
  }

  public applyToCamera(camera: THREE.PerspectiveCamera): void {
    camera.position.copy(this.currentPosition);
    camera.up.copy(this.currentUp);
    camera.lookAt(this.currentTarget);
  }

  public getCurrentPose(): CameraPose {
    return clonePose({
      position: this.currentPosition,
      target: this.currentTarget,
      up: this.currentUp,
    });
  }

  public getState(): CameraControllerState {
    return {
      mode: this.mode,
      postShotPolicy: this.postShotPolicy,
      orbitFocus: this.orbitFocus,
      eyeHeight: this.eyeHeight,
      orbitDistance: this.orbitDistance,
      orbitPolar: this.orbitPolar,
      orbitAzimuth: this.orbitAzimuth,
      topDownHeight: this.topDownHeight,
      topDownOrientation: this.topDownOrientation,
      postShotOverheadHeight: isVerticalOrientation(this.postShotOrientation)
        ? this.postShotVerticalHeight
        : this.postShotHorizontalHeight,
      postShotVerticalHeight: this.postShotVerticalHeight,
      postShotHorizontalHeight: this.postShotHorizontalHeight,
      postShotOrientation: this.postShotOrientation,
      followRiseActive: this.followRiseActive,
      railClearanceActive: this.railClearanceActive,
    };
  }
}
