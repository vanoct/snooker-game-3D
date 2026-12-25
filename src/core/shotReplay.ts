import { applyCueStrike, stepPhysicsFixed } from "./physics";
import { buildTableGeometry } from "./pockets";
import type {
  BallSnapshot,
  BallState,
  CueTipOffset,
  PhysicsConfig,
  PhysicsEvent,
  StrikeInput,
  TableDimensions,
} from "./types";

export const REPLAY_SPEEDS = [0.25, 0.5, 1, 2] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export const DEFAULT_REPLAY_SPEED: ReplaySpeed = 0.5;
export const DEFAULT_REPLAY_MAX_SECONDS = 60;

const BOUNDARY_EPSILON = 1e-9;

export interface ShotReplayRecord {
  readonly initialBalls: readonly BallSnapshot[];
  readonly strikeInput: StrikeInput;
  readonly table: TableDimensions;
  readonly physics: PhysicsConfig;
}

export interface ShotReplayFrame {
  readonly index: number;
  readonly timeSeconds: number;
  readonly balls: readonly BallSnapshot[];
  readonly events: readonly PhysicsEvent[];
}

export interface ShotReplayState {
  readonly isPlaying: boolean;
  readonly isFinished: boolean;
  readonly speed: ReplaySpeed;
  readonly currentTime: number;
  readonly totalDuration: number;
  readonly progress: number;
  readonly frameIndex: number;
  readonly totalFrames: number;
  readonly balls: readonly BallSnapshot[];
}

export interface ShotReplayPlayerOptions {
  readonly initialSpeed?: ReplaySpeed;
  readonly autoPlay?: boolean;
  readonly maxDurationSeconds?: number;
}

function freezeBallSnapshot(ball: BallState | BallSnapshot): BallSnapshot {
  const quat = Object.freeze({
    w: ball.quat.w,
    x: ball.quat.x,
    y: ball.quat.y,
    z: ball.quat.z,
  });
  return Object.freeze({
    id: ball.id,
    kind: ball.kind,
    points: ball.points,
    x: ball.x,
    y: ball.y,
    vx: ball.vx,
    vy: ball.vy,
    omegaX: ball.omegaX,
    omegaY: ball.omegaY,
    omegaZ: ball.omegaZ,
    quat,
    potted: ball.potted,
  });
}

function cloneMutableBall(ball: BallSnapshot): BallState {
  return {
    id: ball.id,
    kind: ball.kind,
    points: ball.points,
    x: ball.x,
    y: ball.y,
    vx: ball.vx,
    vy: ball.vy,
    omegaX: ball.omegaX,
    omegaY: ball.omegaY,
    omegaZ: ball.omegaZ,
    quat: {
      w: ball.quat.w,
      x: ball.quat.x,
      y: ball.quat.y,
      z: ball.quat.z,
    },
    potted: ball.potted,
  };
}

function freezeBallList(balls: readonly (BallState | BallSnapshot)[]): readonly BallSnapshot[] {
  return Object.freeze(balls.map(freezeBallSnapshot));
}

function freezeEvent(event: PhysicsEvent): PhysicsEvent {
  if (event.kind === "cue_strike") {
    const tipOffset: CueTipOffset = Object.freeze({
      x: event.tipOffset.x,
      y: event.tipOffset.y,
    });
    return Object.freeze({
      kind: "cue_strike",
      speed: event.speed,
      tipOffset,
    });
  }
  return Object.freeze({ ...event });
}

function isValidReplaySpeed(speed: unknown): speed is ReplaySpeed {
  return (
    typeof speed === "number" &&
    (REPLAY_SPEEDS as readonly number[]).includes(speed)
  );
}

function interpolateBall(a: BallSnapshot, b: BallSnapshot, alpha: number): BallSnapshot {
  if (a.potted || b.potted) {
    return a;
  }

  const inv = 1 - alpha;
  const dot =
    a.quat.w * b.quat.w +
    a.quat.x * b.quat.x +
    a.quat.y * b.quat.y +
    a.quat.z * b.quat.z;
  const sign = dot < 0 ? -1 : 1;

  const qw = a.quat.w * inv + b.quat.w * sign * alpha;
  const qx = a.quat.x * inv + b.quat.x * sign * alpha;
  const qy = a.quat.y * inv + b.quat.y * sign * alpha;
  const qz = a.quat.z * inv + b.quat.z * sign * alpha;
  const norm = Math.hypot(qw, qx, qy, qz);

  const quat =
    norm > 1e-12
      ? Object.freeze({ w: qw / norm, x: qx / norm, y: qy / norm, z: qz / norm })
      : a.quat;

  return Object.freeze({
    id: a.id,
    kind: a.kind,
    points: a.points,
    x: a.x + (b.x - a.x) * alpha,
    y: a.y + (b.y - a.y) * alpha,
    vx: a.vx + (b.vx - a.vx) * alpha,
    vy: a.vy + (b.vy - a.vy) * alpha,
    omegaX: a.omegaX + (b.omegaX - a.omegaX) * alpha,
    omegaY: a.omegaY + (b.omegaY - a.omegaY) * alpha,
    omegaZ: a.omegaZ + (b.omegaZ - a.omegaZ) * alpha,
    quat,
    potted: false,
  });
}

/**
 * Captures an immutable deep snapshot of a shot's initial state so replay stays
 * strictly isolated from any subsequent live mutations.
 */
export function createShotReplayRecord(
  initialBalls: readonly BallSnapshot[],
  strikeInput: StrikeInput,
  table: TableDimensions,
  physics: PhysicsConfig,
): ShotReplayRecord {
  const frozenBalls = freezeBallList(initialBalls);
  const frozenTipOffset = strikeInput.tipOffset
    ? Object.freeze({ x: strikeInput.tipOffset.x, y: strikeInput.tipOffset.y })
    : undefined;
  const frozenStrikeInput: StrikeInput = Object.freeze({
    angleRad: strikeInput.angleRad,
    power: strikeInput.power,
    ...(frozenTipOffset !== undefined ? { tipOffset: frozenTipOffset } : {}),
    ...(strikeInput.nominatedColor !== undefined
      ? { nominatedColor: strikeInput.nominatedColor }
      : {}),
  });
  const frozenTable: TableDimensions = Object.freeze({ ...table });
  const frozenPhysics: PhysicsConfig = Object.freeze({ ...physics });

  return Object.freeze({
    initialBalls: frozenBalls,
    strikeInput: frozenStrikeInput,
    table: frozenTable,
    physics: frozenPhysics,
  });
}

export class ShotReplayPlayer {
  private readonly record: ShotReplayRecord;
  private readonly frames: readonly ShotReplayFrame[];
  private readonly fixedDt: number;
  private readonly totalDuration: number;

  private speed: ReplaySpeed;
  private currentTime = 0;
  private isPlaying: boolean;
  private isFinished: boolean;
  private emittedStrikeEvent: boolean;
  private lastEmittedFrameIndex = 0;

  constructor(record: ShotReplayRecord, options: ShotReplayPlayerOptions = {}) {
    this.record = record;
    this.speed = isValidReplaySpeed(options.initialSpeed)
      ? options.initialSpeed
      : DEFAULT_REPLAY_SPEED;

    const fixedDt = record.physics.fixedStepSeconds;
    const rawMaxSeconds = options.maxDurationSeconds ?? DEFAULT_REPLAY_MAX_SECONDS;
    const maxDurationSeconds =
      Number.isFinite(rawMaxSeconds) && rawMaxSeconds > 0 ? rawMaxSeconds : 0;

    // Keep exact initial ball ordering (including potted balls) for bit-for-bit parity
    const workingBalls = record.initialBalls.map(cloneMutableBall);
    const cueBall = workingBalls.find((b) => b.kind === "cue" && !b.potted);

    const isInvalidShot =
      !Number.isFinite(fixedDt) ||
      fixedDt <= 0 ||
      !Number.isFinite(record.strikeInput.angleRad) ||
      !Number.isFinite(record.strikeInput.power) ||
      record.strikeInput.power <= 0 ||
      !cueBall;

    if (isInvalidShot) {
      this.fixedDt = Number.isFinite(fixedDt) && fixedDt > 0 ? fixedDt : 0;
      this.frames = Object.freeze([
        Object.freeze({
          index: 0,
          timeSeconds: 0,
          balls: freezeBallList(workingBalls),
          events: Object.freeze([]),
        }),
      ]);
      this.totalDuration = 0;
      this.isPlaying = false;
      this.isFinished = true;
      this.emittedStrikeEvent = true;
      return;
    }

    this.fixedDt = fixedDt;
    const geometry = buildTableGeometry(record.table);
    const precomputed: ShotReplayFrame[] = [];

    const strikeEvent = applyCueStrike(
      cueBall,
      record.strikeInput.angleRad,
      record.strikeInput.power,
      record.strikeInput.tipOffset,
      record.table,
      record.physics,
    );

    precomputed.push(
      Object.freeze({
        index: 0,
        timeSeconds: 0,
        balls: freezeBallList(workingBalls),
        events: Object.freeze([freezeEvent(strikeEvent)]),
      }),
    );

    const maxSteps = Math.max(
      0,
      Math.floor(maxDurationSeconds / fixedDt + BOUNDARY_EPSILON),
    );
    let stepIndex = 0;
    while (stepIndex < maxSteps) {
      const stepEvents: PhysicsEvent[] = [];
      const stillMoving = stepPhysicsFixed(
        workingBalls,
        fixedDt,
        record.table,
        geometry,
        record.physics,
        stepEvents,
      );
      stepIndex += 1;
      precomputed.push(
        Object.freeze({
          index: stepIndex,
          timeSeconds: stepIndex * fixedDt,
          balls: freezeBallList(workingBalls),
          events: Object.freeze(stepEvents.map(freezeEvent)),
        }),
      );
      if (!stillMoving) {
        break;
      }
    }

    this.frames = Object.freeze(precomputed);
    this.totalDuration = this.frames[this.frames.length - 1].timeSeconds;
    this.isFinished = this.totalDuration <= 0;
    this.isPlaying = Boolean(options.autoPlay) && !this.isFinished;
    this.emittedStrikeEvent = this.isFinished;
  }

  private computeFloorFrameIndex(timeSeconds: number): number {
    if (this.frames.length <= 1 || this.fixedDt <= 0 || timeSeconds <= 0) {
      return 0;
    }
    if (timeSeconds >= this.totalDuration) {
      return this.frames.length - 1;
    }
    return Math.min(
      this.frames.length - 1,
      Math.max(0, Math.floor(timeSeconds / this.fixedDt + BOUNDARY_EPSILON)),
    );
  }

  private sampleBalls(): readonly BallSnapshot[] {
    if (this.frames.length <= 1 || this.totalDuration <= 0 || this.currentTime <= 0) {
      return this.frames[0].balls;
    }
    if (this.currentTime >= this.totalDuration) {
      return this.frames[this.frames.length - 1].balls;
    }

    const exactFrame = this.currentTime / this.fixedDt;
    const lo = Math.min(
      this.frames.length - 1,
      Math.max(0, Math.floor(exactFrame + BOUNDARY_EPSILON)),
    );
    const frameLo = this.frames[lo];
    if (lo >= this.frames.length - 1) {
      return frameLo.balls;
    }

    const alpha = exactFrame - lo;
    if (alpha <= BOUNDARY_EPSILON) {
      return frameLo.balls;
    }
    const frameHi = this.frames[lo + 1];
    if (alpha >= 1 - BOUNDARY_EPSILON) {
      return frameHi.balls;
    }

    return Object.freeze(
      frameLo.balls.map((ball, idx) => interpolateBall(ball, frameHi.balls[idx], alpha)),
    );
  }

  public getRecord(): ShotReplayRecord {
    return this.record;
  }

  public getFrame(index: number): ShotReplayFrame | null {
    if (!Number.isInteger(index) || index < 0 || index >= this.frames.length) {
      return null;
    }
    return this.frames[index];
  }

  public getSpeed(): ReplaySpeed {
    return this.speed;
  }

  public setSpeed(speed: ReplaySpeed): void {
    if (isValidReplaySpeed(speed)) {
      this.speed = speed;
    }
  }

  public play(): void {
    if (this.totalDuration <= 0) {
      return;
    }
    if (this.isFinished || this.currentTime >= this.totalDuration) {
      this.restart();
      return;
    }
    this.isPlaying = true;
  }

  public pause(): void {
    this.isPlaying = false;
  }

  public togglePlay(): void {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  public restart(): void {
    this.currentTime = 0;
    this.emittedStrikeEvent = this.totalDuration <= 0;
    this.lastEmittedFrameIndex = 0;
    this.isFinished = this.totalDuration <= 0;
    this.isPlaying = !this.isFinished;
  }

  public seekToTime(seconds: number): void {
    if (!Number.isFinite(seconds)) {
      return;
    }
    const clamped = Math.min(this.totalDuration, Math.max(0, seconds));
    this.currentTime = clamped;
    this.emittedStrikeEvent = clamped > 0 || this.totalDuration <= 0;
    this.lastEmittedFrameIndex = this.computeFloorFrameIndex(clamped);
    this.isFinished = this.totalDuration <= 0 || clamped >= this.totalDuration;
    if (this.isFinished) {
      this.isPlaying = false;
    }
  }

  public seekToProgress(progress01: number): void {
    if (!Number.isFinite(progress01)) {
      return;
    }
    const clamped = Math.min(1, Math.max(0, progress01));
    this.seekToTime(clamped * this.totalDuration);
  }

  public step(dtSeconds: number): readonly PhysicsEvent[] {
    if (
      !this.isPlaying ||
      this.isFinished ||
      !Number.isFinite(dtSeconds) ||
      dtSeconds <= 0
    ) {
      return [];
    }

    const events: PhysicsEvent[] = [];
    if (!this.emittedStrikeEvent) {
      this.emittedStrikeEvent = true;
      if (this.frames[0].events.length > 0) {
        events.push(...this.frames[0].events);
      }
    }

    const nextTime = Math.min(
      this.totalDuration,
      this.currentTime + dtSeconds * this.speed,
    );
    this.currentTime = nextTime;

    const targetFrameIndex =
      nextTime >= this.totalDuration
        ? this.frames.length - 1
        : this.computeFloorFrameIndex(nextTime);

    if (targetFrameIndex > this.lastEmittedFrameIndex) {
      for (let i = this.lastEmittedFrameIndex + 1; i <= targetFrameIndex; i++) {
        const frameEvents = this.frames[i].events;
        if (frameEvents.length > 0) {
          events.push(...frameEvents);
        }
      }
      this.lastEmittedFrameIndex = targetFrameIndex;
    }

    if (nextTime >= this.totalDuration) {
      this.currentTime = this.totalDuration;
      this.isPlaying = false;
      this.isFinished = true;
    }

    return events;
  }

  public getState(): ShotReplayState {
    const progress =
      this.totalDuration > 0
        ? Math.min(1, Math.max(0, this.currentTime / this.totalDuration))
        : 1;
    return {
      isPlaying: this.isPlaying,
      isFinished: this.isFinished,
      speed: this.speed,
      currentTime: this.currentTime,
      totalDuration: this.totalDuration,
      progress,
      frameIndex: this.computeFloorFrameIndex(this.currentTime),
      totalFrames: this.frames.length,
      balls: this.sampleBalls(),
    };
  }
}
