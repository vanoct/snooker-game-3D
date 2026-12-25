import { clampCueTipOffset } from "../core/physics";
import { isBallLegalOn } from "../core/rules";
import type {
  BallOn,
  BallSnapshot,
  ColorBallKind,
  CueTipOffset,
  LastShotInput,
  MatchSnapshot,
  SessionSnapshot,
  StrikeInput,
} from "../core/types";

export interface InitialAimContext {
  readonly balls: readonly BallSnapshot[];
  readonly ballOn: BallOn;
  readonly isFreeTable?: boolean;
  readonly isFreeBallActive?: boolean;
  readonly freeBallBallId?: number | null;
  readonly nominatedColor?: ColorBallKind | null;
}

export type InitialAimSource = SessionSnapshot | MatchSnapshot | InitialAimContext;

export type AimLockState = "unlocked" | "locked";

export interface AimState {
  readonly angleRad: number;
  readonly power: number;
  readonly tipOffset: CueTipOffset;
  readonly lockState: AimLockState;
  readonly isPullingPower: boolean;
}

export const FINE_TUNE_FACTOR = 0.2;
export const DEFAULT_POWER = 0.5;
export const MIN_POWER = 0.02;
export const MAX_POWER = 1.0;

export const DEFAULT_RADIANS_PER_PIXEL = 0.0008;
export const EDGE_PAN_ZONE_PX = 76;
export const EDGE_PAN_MAX_RAD_PER_SEC = 0.95;
const DEFAULT_KEY_ANGLE_STEP_RAD = 0.018;
const DEFAULT_KEY_POWER_STEP = 0.05;
const DEFAULT_PIXELS_FOR_FULL_POWER = 240;

function normalizeAngleRad(angleRad: number): number {
  let a = angleRad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function shortestAngleDiffRad(fromRad: number, toRad: number): number {
  return normalizeAngleRad(toRad - fromRad);
}

function clampPower(power: number): number {
  if (!Number.isFinite(power)) {
    return DEFAULT_POWER;
  }
  return Math.min(MAX_POWER, Math.max(MIN_POWER, power));
}

function normalizeInitialAimSource(source: InitialAimSource): InitialAimContext {
  if ("ballOn" in source && source.ballOn !== undefined) {
    return source;
  }
  if ("rules" in source && source.rules !== null && source.rules !== undefined) {
    return {
      balls: source.balls,
      ballOn: source.rules.ballOn,
      isFreeTable: source.rules.mode === "free-table",
      isFreeBallActive: source.rules.isFreeBallActive,
      freeBallBallId: source.rules.freeBallBallId,
      nominatedColor: source.rules.nominatedColor,
    };
  }
  if ("match" in source && source.match !== null && source.match !== undefined) {
    return {
      balls: source.balls,
      ballOn: source.match.ballOn,
      isFreeTable: false,
      isFreeBallActive: source.match.isFreeBallActive,
      freeBallBallId: source.match.freeBallBallId,
      nominatedColor: source.match.nominatedColor,
    };
  }
  return {
    balls: source.balls,
    ballOn: { kind: "red" },
  };
}

function aimAngleToBall(
  cue: BallSnapshot,
  target: BallSnapshot,
): number {
  return normalizeAngleRad(Math.atan2(target.y - cue.y, target.x - cue.x));
}

/**
 * Picks an intuitive initial aim direction from the cue ball toward the nearest legal object ball.
 * Compatible with SessionSnapshot, MatchSnapshot, and UnifiedSessionView (InitialAimContext).
 */
export function computeInitialAimAngle(source: InitialAimSource): number {
  const ctx = normalizeInitialAimSource(source);
  const cue = ctx.balls.find((b) => b.kind === "cue" && !b.potted);
  if (!cue) {
    return 0;
  }

  let candidates: BallSnapshot[];

  if (ctx.isFreeBallActive) {
    if (ctx.freeBallBallId !== null && ctx.freeBallBallId !== undefined) {
      const chosenFreeBall = ctx.balls.find(
        (b) => b.id === ctx.freeBallBallId && !b.potted && b.kind !== "cue",
      );
      if (chosenFreeBall) {
        return aimAngleToBall(cue, chosenFreeBall);
      }
    }
    candidates = ctx.balls.filter(
      (b) => !b.potted && b.kind !== "cue" && !isBallLegalOn(b, ctx.ballOn),
    );
  } else if (ctx.isFreeTable) {
    candidates = ctx.balls.filter((b) => !b.potted && b.kind !== "cue");
  } else if (ctx.ballOn.kind === "any-color") {
    if (ctx.nominatedColor !== null && ctx.nominatedColor !== undefined) {
      const nominated = ctx.balls.find(
        (b) => !b.potted && b.kind === ctx.nominatedColor,
      );
      if (nominated) {
        return aimAngleToBall(cue, nominated);
      }
    }
    candidates = ctx.balls.filter(
      (b) => !b.potted && b.kind !== "cue" && isBallLegalOn(b, ctx.ballOn),
    );
  } else {
    candidates = ctx.balls.filter(
      (b) => !b.potted && b.kind !== "cue" && isBallLegalOn(b, ctx.ballOn),
    );
  }

  const pool =
    candidates.length > 0
      ? candidates
      : ctx.balls.filter((b) => !b.potted && b.kind !== "cue");

  if (pool.length === 0) {
    return 0;
  }

  let bestBall = pool[0];
  let bestDistSq = Infinity;
  for (const ball of pool) {
    const dx = ball.x - cue.x;
    const dy = ball.y - cue.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > 1e-12 && distSq < bestDistSq) {
      bestDistSq = distSq;
      bestBall = ball;
    }
  }

  return aimAngleToBall(cue, bestBall);
}

/**
 * Computes constant edge-pan angular velocity (rad/s) for cue-line aiming when
 * the cursor rests near the left or right canvas edge (no acceleration ramp).
 */
export function computeEdgePanVelocity(
  localX: number,
  canvasWidth: number,
  fineTune = false,
): number {
  if (!Number.isFinite(localX) || !Number.isFinite(canvasWidth) || canvasWidth <= 0) {
    return 0;
  }
  const zone = Math.min(EDGE_PAN_ZONE_PX, canvasWidth * 0.25);
  let vel = 0;
  if (localX < zone) {
    vel = -EDGE_PAN_MAX_RAD_PER_SEC;
  } else if (localX > canvasWidth - zone) {
    vel = EDGE_PAN_MAX_RAD_PER_SEC;
  }
  return fineTune ? vel * FINE_TUNE_FACTOR : vel;
}

/**
 * Pure, DOM-free and Three.js-free two-stage aiming state machine.
 */
export class AimController {
  private angleRad: number;
  private power: number;
  private tipOffset: CueTipOffset;
  private lockState: AimLockState = "unlocked";
  private isPullingPower = false;

  constructor(initialAngleRad = 0, initialPower = DEFAULT_POWER) {
    this.angleRad = Number.isFinite(initialAngleRad)
      ? normalizeAngleRad(initialAngleRad)
      : 0;
    this.power = clampPower(initialPower);
    this.tipOffset = { x: 0, y: 0 };
  }

  public getState(): AimState {
    return {
      angleRad: this.angleRad,
      power: this.power,
      tipOffset: { x: this.tipOffset.x, y: this.tipOffset.y },
      lockState: this.lockState,
      isPullingPower: this.isPullingPower,
    };
  }

  public setAngle(angleRad: number): boolean {
    if (this.lockState !== "unlocked" || !Number.isFinite(angleRad)) {
      return false;
    }
    this.angleRad = normalizeAngleRad(angleRad);
    return true;
  }

  public forceSetAngle(angleRad: number): void {
    if (Number.isFinite(angleRad)) {
      this.angleRad = normalizeAngleRad(angleRad);
    }
  }

  public adjustAngleByPixels(
    deltaX: number,
    fineTune = false,
    radiansPerPixel = DEFAULT_RADIANS_PER_PIXEL,
  ): boolean {
    if (
      this.lockState !== "unlocked" ||
      !Number.isFinite(deltaX) ||
      !Number.isFinite(radiansPerPixel)
    ) {
      return false;
    }
    const factor = fineTune ? FINE_TUNE_FACTOR : 1;
    this.angleRad = normalizeAngleRad(
      this.angleRad + deltaX * radiansPerPixel * factor,
    );
    return true;
  }

  public adjustAngleByRadians(deltaRad: number): boolean {
    if (
      this.lockState !== "unlocked" ||
      !Number.isFinite(deltaRad) ||
      deltaRad === 0
    ) {
      return false;
    }
    this.angleRad = normalizeAngleRad(this.angleRad + deltaRad);
    return true;
  }

  public adjustAngleByKey(
    direction: -1 | 1,
    fineTune = false,
    stepRad = DEFAULT_KEY_ANGLE_STEP_RAD,
  ): boolean {
    if (this.lockState !== "unlocked" || !Number.isFinite(stepRad)) {
      return false;
    }
    const factor = fineTune ? FINE_TUNE_FACTOR : 1;
    this.angleRad = normalizeAngleRad(this.angleRad + direction * stepRad * factor);
    return true;
  }

  public aimAtCorePoint(
    cueCore: { readonly x: number; readonly y: number },
    targetCore: { readonly x: number; readonly y: number },
    fineTune = false,
  ): boolean {
    if (this.lockState !== "unlocked") {
      return false;
    }
    const dx = targetCore.x - cueCore.x;
    const dy = targetCore.y - cueCore.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 1e-4) {
      return false;
    }
    const desired = Math.atan2(dy, dx);
    if (fineTune) {
      const diff = shortestAngleDiffRad(this.angleRad, desired);
      this.angleRad = normalizeAngleRad(this.angleRad + diff * FINE_TUNE_FACTOR);
    } else {
      this.angleRad = normalizeAngleRad(desired);
    }
    return true;
  }

  public lock(): boolean {
    if (this.lockState === "locked") {
      return false;
    }
    this.lockState = "locked";
    this.isPullingPower = false;
    return true;
  }

  public unlock(): boolean {
    if (this.lockState === "unlocked") {
      this.isPullingPower = false;
      return false;
    }
    this.lockState = "unlocked";
    this.isPullingPower = false;
    return true;
  }

  public setPower(power: number): boolean {
    if (!Number.isFinite(power)) {
      return false;
    }
    this.power = clampPower(power);
    return true;
  }

  public adjustPowerByDrag(
    deltaY: number,
    startPower: number,
    pixelsForFullRange = DEFAULT_PIXELS_FOR_FULL_POWER,
  ): boolean {
    if (
      this.lockState !== "locked" ||
      !Number.isFinite(deltaY) ||
      !Number.isFinite(startPower) ||
      !Number.isFinite(pixelsForFullRange) ||
      pixelsForFullRange <= 0
    ) {
      return false;
    }
    this.isPullingPower = true;
    this.power = clampPower(startPower + deltaY / pixelsForFullRange);
    return true;
  }

  /**
   * Ends a power pull-back drag while preserving the updated power and keeping lockState="locked".
   * Never fires the shot automatically.
   */
  public endPowerDrag(): void {
    this.isPullingPower = false;
  }

  public adjustPowerByKey(
    direction: -1 | 1,
    fineTune = false,
    step = DEFAULT_KEY_POWER_STEP,
  ): boolean {
    if (!Number.isFinite(step)) {
      return false;
    }
    const factor = fineTune ? FINE_TUNE_FACTOR : 1;
    this.power = clampPower(this.power + direction * step * factor);
    return true;
  }

  public setTipOffset(offset: CueTipOffset): void {
    this.tipOffset = clampCueTipOffset(offset);
  }

  public resetTipOffset(): void {
    this.tipOffset = { x: 0, y: 0 };
  }

  public buildStrikeInput(nominatedColor?: ColorBallKind): StrikeInput | null {
    if (this.lockState !== "locked") {
      return null;
    }
    const input: StrikeInput = {
      angleRad: this.angleRad,
      power: this.power,
      tipOffset: { x: this.tipOffset.x, y: this.tipOffset.y },
      ...(nominatedColor ? { nominatedColor } : {}),
    };
    return input;
  }

  public resetAfterShot(): void {
    this.tipOffset = { x: 0, y: 0 };
    this.power = DEFAULT_POWER;
    this.lockState = "unlocked";
    this.isPullingPower = false;
  }

  public restoreFromUndo(shot: LastShotInput): void {
    if (Number.isFinite(shot.angleRad)) {
      this.angleRad = normalizeAngleRad(shot.angleRad);
    }
    this.power = clampPower(shot.power);
    this.tipOffset = clampCueTipOffset(shot.tipOffset);
    this.lockState = "unlocked";
    this.isPullingPower = false;
  }
}
