import { describe, expect, it } from "vitest";
import { DEFAULT_PHYSICS_CONFIG, STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import { createPracticeSession } from "../src/core/practiceSession";
import { IDENTITY_QUAT } from "../src/core/quat";
import {
  createShotReplayRecord,
  DEFAULT_REPLAY_SPEED,
  REPLAY_SPEEDS,
  ShotReplayPlayer,
} from "../src/core/shotReplay";
import type {
  BallSnapshot,
  InitialBallPlacement,
  PhysicsEvent,
  StrikeInput,
} from "../src/core/types";

const EPS = 1e-12;

function expectBallsMatch(
  actual: readonly BallSnapshot[],
  expected: readonly BallSnapshot[],
  tolerance = EPS,
): void {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const a = actual[i];
    const b = expected[i];
    expect(a.id).toBe(b.id);
    expect(a.kind).toBe(b.kind);
    expect(a.points).toBe(b.points);
    expect(a.potted).toBe(b.potted);
    expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.vx - b.vx)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.vy - b.vy)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.omegaX - b.omegaX)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.omegaY - b.omegaY)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.omegaZ - b.omegaZ)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.quat.w - b.quat.w)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.quat.x - b.quat.x)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.quat.y - b.quat.y)).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(a.quat.z - b.quat.z)).toBeLessThanOrEqual(tolerance);
  }
}

function drainReplayEvents(player: ShotReplayPlayer, dtSeconds: number): PhysicsEvent[] {
  const collected: PhysicsEvent[] = [];
  let guard = 0;
  while (guard < 200_000) {
    const state = player.getState();
    if (!state.isPlaying || state.isFinished) {
      break;
    }
    collected.push(...player.step(dtSeconds));
    guard += 1;
  }
  expect(guard).toBeLessThan(200_000);
  return collected;
}

describe("ShotReplay", () => {
  it("matches free-table complex shot (low screw + right side) bit-for-bit across all 22 balls", () => {
    const session = createPracticeSession({
      seed: 42,
      mode: "free-table",
      preset: "standard",
    });

    const preStrike = session.getSnapshot();
    expect(preStrike.balls.length).toBe(22);

    const strikeInput: StrikeInput = {
      angleRad: 0.035,
      power: 0.72,
      tipOffset: { x: 0.45, y: -0.55 },
    };

    const record = createShotReplayRecord(
      preStrike.balls,
      strikeInput,
      preStrike.table,
      preStrike.physics,
    );

    session.strike(strikeInput);
    const liveFinal = session.runUntilSettled();

    const player = new ShotReplayPlayer(record, {
      initialSpeed: 1,
      autoPlay: true,
    });
    expect(player.getSpeed()).toBe(1);
    const lastFrame = player.getFrame(player.getState().totalFrames - 1);
    expect(lastFrame).not.toBeNull();
    expectBallsMatch(lastFrame!.balls, liveFinal.balls, EPS);

    drainReplayEvents(player, 1 / 60);
    const endState = player.getState();
    expect(endState.isFinished).toBe(true);
    expect(endState.isPlaying).toBe(false);
    expectBallsMatch(endState.balls, liveFinal.balls, EPS);
  });

  it("matches rule-break potted red shot bit-for-bit and produces identical dual-player results", () => {
    const initialBalls: readonly InitialBallPlacement[] = [
      { id: 0, kind: "cue", points: 0, x: 0.35, y: 0.35 },
      { id: 1, kind: "red", points: 1, x: 0.14, y: 0.14 },
      { id: 2, kind: "red", points: 1, x: 2.2, y: 1.0 },
      { id: 3, kind: "black", points: 7, x: 3.1, y: 0.88 },
    ];
    const session = createPracticeSession({
      seed: 7,
      mode: "rule-break",
      initialBalls,
    });

    const preStrike = session.getSnapshot();
    const red = preStrike.balls.find((b) => b.id === 1)!;
    const cue = preStrike.balls.find((b) => b.id === 0)!;
    const strikeInput: StrikeInput = {
      angleRad: Math.atan2(red.y - cue.y, red.x - cue.x),
      power: 0.22,
      tipOffset: { x: 0, y: -0.35 },
    };

    const record = createShotReplayRecord(
      preStrike.balls,
      strikeInput,
      preStrike.table,
      preStrike.physics,
    );

    session.strike(strikeInput);
    const liveFinal = session.runUntilSettled();
    expect(liveFinal.balls.find((b) => b.id === 1)?.potted).toBe(true);
    expect(liveFinal.balls.find((b) => b.id === 0)?.potted).toBe(false);
    expect(liveFinal.rules.frameScore).toBe(1);

    const playerA = new ShotReplayPlayer(record, { initialSpeed: 0.5, autoPlay: true });
    const playerB = new ShotReplayPlayer(record, { initialSpeed: 2, autoPlay: true });

    const eventsA = drainReplayEvents(playerA, 1 / 60);
    const eventsB = drainReplayEvents(playerB, 1 / 60);

    expectBallsMatch(playerA.getState().balls, liveFinal.balls, EPS);
    expectBallsMatch(playerB.getState().balls, liveFinal.balls, EPS);
    expect(eventsA).toEqual(eventsB);
    expect(eventsA.some((ev) => ev.kind === "pot" && ev.ballId === 1)).toBe(true);
  });

  it("advances proportionally across 0.25x, 0.5x, 1x, 2x speeds and supports dynamic setSpeed", () => {
    expect(REPLAY_SPEEDS).toEqual([0.25, 0.5, 1, 2]);
    expect(DEFAULT_REPLAY_SPEED).toBe(0.5);

    const session = createPracticeSession({
      seed: 12,
      mode: "free-table",
      preset: "standard",
    });
    const pre = session.getSnapshot();
    const record = createShotReplayRecord(
      pre.balls,
      { angleRad: 0.01, power: 0.5, tipOffset: { x: 0, y: 0 } },
      pre.table,
      pre.physics,
    );

    const dt = 0.2;
    for (const speed of REPLAY_SPEEDS) {
      const player = new ShotReplayPlayer(record, { initialSpeed: speed, autoPlay: true });
      player.step(dt);
      expect(player.getSpeed()).toBe(speed);
      expect(player.getState().currentTime).toBeCloseTo(dt * speed, 10);
    }

    const dynamicPlayer = new ShotReplayPlayer(record, { initialSpeed: 0.25, autoPlay: true });
    dynamicPlayer.step(0.1);
    expect(dynamicPlayer.getState().currentTime).toBeCloseTo(0.025, 10);
    dynamicPlayer.setSpeed(2);
    dynamicPlayer.step(0.1);
    expect(dynamicPlayer.getState().currentTime).toBeCloseTo(0.225, 10);
    dynamicPlayer.setSpeed(0.5);
    dynamicPlayer.step(0.2);
    expect(dynamicPlayer.getState().currentTime).toBeCloseTo(0.325, 10);
  });

  it("supports pause, togglePlay, and forward/backward silent seekToProgress", () => {
    const session = createPracticeSession({
      seed: 9,
      mode: "free-table",
      preset: "standard",
    });
    const pre = session.getSnapshot();
    const record = createShotReplayRecord(
      pre.balls,
      { angleRad: 0.02, power: 0.65, tipOffset: { x: -0.2, y: 0.3 } },
      pre.table,
      pre.physics,
    );

    const player = new ShotReplayPlayer(record, { initialSpeed: 1, autoPlay: true });
    player.pause();
    expect(player.getState().isPlaying).toBe(false);
    expect(player.step(0.5)).toEqual([]);
    expect(player.getState().currentTime).toBe(0);

    player.togglePlay();
    expect(player.getState().isPlaying).toBe(true);
    player.step(0.1);
    const tAfterStep = player.getState().currentTime;
    expect(tAfterStep).toBeCloseTo(0.1, 10);

    player.pause();
    const total = player.getState().totalDuration;
    player.seekToProgress(0.6);
    expect(player.getState().currentTime).toBeCloseTo(total * 0.6, 10);
    expect(player.getState().progress).toBeCloseTo(0.6, 10);
    expect(player.step(0.1)).toEqual([]);

    // Forward resume after silent seek must NOT emit cue_strike
    player.play();
    const resumedEvents = player.step(0.05);
    expect(resumedEvents.some((ev) => ev.kind === "cue_strike")).toBe(false);

    // Seeking backward to start prepares cue_strike again on next play step
    player.seekToProgress(0);
    expect(player.getState().currentTime).toBe(0);
    expect(player.getState().isFinished).toBe(false);
    expectBallsMatch(player.getState().balls, player.getFrame(0)!.balls, EPS);
    const replayedFirstEvents = player.step(0.02);
    expect(replayedFirstEvents[0]?.kind).toBe("cue_strike");
  });

  it("emits the exact same ordered event stream at 0.25x and 2x with single cue_strike", () => {
    const session = createPracticeSession({
      seed: 42,
      mode: "free-table",
      preset: "standard",
    });
    const pre = session.getSnapshot();
    const record = createShotReplayRecord(
      pre.balls,
      { angleRad: 0.015, power: 0.6, tipOffset: { x: 0.15, y: -0.25 } },
      pre.table,
      pre.physics,
    );

    const slow = new ShotReplayPlayer(record, { initialSpeed: 0.25, autoPlay: true });
    const fast = new ShotReplayPlayer(record, { initialSpeed: 2, autoPlay: true });

    const slowEvents = drainReplayEvents(slow, 1 / 60);
    const fastEvents = drainReplayEvents(fast, 1 / 60);

    expect(slowEvents.length).toBeGreaterThan(2);
    expect(slowEvents[0].kind).toBe("cue_strike");
    expect(slowEvents.filter((ev) => ev.kind === "cue_strike").length).toBe(1);
    expect(fastEvents.filter((ev) => ev.kind === "cue_strike").length).toBe(1);
    expect(slowEvents).toEqual(fastEvents);
  });

  it("auto-stops at the final frame and restarts from frame 0 with cue_strike on play()", () => {
    const session = createPracticeSession({
      seed: 21,
      mode: "free-table",
      preset: "standard",
    });
    const pre = session.getSnapshot();
    const record = createShotReplayRecord(
      pre.balls,
      { angleRad: 0.04, power: 0.35, tipOffset: { x: 0, y: 0 } },
      pre.table,
      pre.physics,
    );

    const player = new ShotReplayPlayer(record, { initialSpeed: 2, autoPlay: true });
    const firstRun = drainReplayEvents(player, 1 / 30);
    const finishedState = player.getState();
    expect(finishedState.isFinished).toBe(true);
    expect(finishedState.isPlaying).toBe(false);
    expect(finishedState.progress).toBe(1);
    expect(player.step(1)).toEqual([]);

    // Calling play() at end automatically restarts from 0
    player.play();
    const restartedState = player.getState();
    expect(restartedState.isPlaying).toBe(true);
    expect(restartedState.isFinished).toBe(false);
    expect(restartedState.currentTime).toBe(0);

    const secondRun = drainReplayEvents(player, 1 / 30);
    expect(secondRun[0]?.kind).toBe("cue_strike");
    expect(secondRun).toEqual(firstRun);
  });

  it("keeps PracticeSession and record.initialBalls strictly isolated under replay/seek/exit", () => {
    const session = createPracticeSession({
      seed: 55,
      mode: "rule-break",
      preset: "standard",
    });
    expect(session.placeCueBall(0.55, 0.885)).toBe(true);
    const pre = session.getSnapshot();
    const mutableBallsCopy = pre.balls.map((b) => ({ ...b, quat: { ...b.quat } }));
    const mutableTip = { x: 0.3, y: -0.2 };
    const record = createShotReplayRecord(
      mutableBallsCopy,
      { angleRad: 0.02, power: 0.5, tipOffset: mutableTip },
      pre.table,
      pre.physics,
    );

    // Mutate external copies after creating record
    mutableBallsCopy[0].x = 999;
    mutableBallsCopy[0].quat.w = -9;
    mutableTip.x = -1;

    const recordBaseline = record.initialBalls.map((b) => ({ ...b, quat: { ...b.quat } }));
    expect(record.initialBalls[0].x).toBeCloseTo(0.55, 12);
    expect(record.strikeInput.tipOffset?.x).toBeCloseTo(0.3, 12);
    expect(Object.isFrozen(record)).toBe(true);
    expect(Object.isFrozen(record.initialBalls)).toBe(true);
    expect(Object.isFrozen(record.initialBalls[0])).toBe(true);
    expect(Object.isFrozen(record.initialBalls[0].quat)).toBe(true);

    session.strike({ angleRad: 0.02, power: 0.5, tipOffset: { x: 0.3, y: -0.2 } });
    const liveFinalBefore = session.runUntilSettled();

    // Repeated replay, seek, restart, and mid-flight abandonment
    const player = new ShotReplayPlayer(record, { initialSpeed: 0.5, autoPlay: true });
    player.step(0.4);
    player.seekToProgress(0.8);
    player.restart();
    player.step(0.15);
    player.pause();
    player.seekToProgress(0.25);

    const liveFinalAfter = session.getSnapshot();
    expect(liveFinalAfter.shotCount).toBe(liveFinalBefore.shotCount);
    expect(liveFinalAfter.rules).toEqual(liveFinalBefore.rules);
    expectBallsMatch(liveFinalAfter.balls, liveFinalBefore.balls, 0);
    expectBallsMatch(record.initialBalls, recordBaseline, 0);
  });

  it("handles invalid dt, out-of-range seek, short maxDurationSeconds, power=0, and missing cue ball safely", () => {
    const baseBalls: readonly BallSnapshot[] = [
      {
        id: 0,
        kind: "cue",
        points: 0,
        x: 0.8,
        y: 0.885,
        vx: 0,
        vy: 0,
        omegaX: 0,
        omegaY: 0,
        omegaZ: 0,
        quat: IDENTITY_QUAT,
        potted: false,
      },
      {
        id: 1,
        kind: "red",
        points: 1,
        x: 1.5,
        y: 0.885,
        vx: 0,
        vy: 0,
        omegaX: 0,
        omegaY: 0,
        omegaZ: 0,
        quat: IDENTITY_QUAT,
        potted: false,
      },
    ];

    const validRecord = createShotReplayRecord(
      baseBalls,
      { angleRad: 0, power: 0.6, tipOffset: { x: 0, y: 0 } },
      STANDARD_TABLE_DIMENSIONS,
      DEFAULT_PHYSICS_CONFIG,
    );
    const player = new ShotReplayPlayer(validRecord, { initialSpeed: 1, autoPlay: true });
    expect(player.step(0)).toEqual([]);
    expect(player.step(-0.5)).toEqual([]);
    expect(player.step(Number.NaN)).toEqual([]);
    expect(player.step(Number.POSITIVE_INFINITY)).toEqual([]);
    expect(player.getState().currentTime).toBe(0);

    player.seekToTime(Number.NaN);
    expect(player.getState().currentTime).toBe(0);
    player.seekToTime(Number.POSITIVE_INFINITY);
    expect(player.getState().currentTime).toBe(0);
    player.seekToTime(-5);
    expect(player.getState().currentTime).toBe(0);
    player.seekToTime(999);
    expect(player.getState().currentTime).toBe(player.getState().totalDuration);
    expect(player.getState().isFinished).toBe(true);
    expect(player.getState().isPlaying).toBe(false);

    player.seekToProgress(-2);
    expect(player.getState().progress).toBe(0);
    player.seekToProgress(5);
    expect(player.getState().progress).toBe(1);

    // Very short maxDurationSeconds clamps cleanly
    const capped = new ShotReplayPlayer(validRecord, {
      initialSpeed: 1,
      autoPlay: true,
      maxDurationSeconds: 0.05,
    });
    expect(capped.getState().totalDuration).toBeLessThanOrEqual(
      0.05 + DEFAULT_PHYSICS_CONFIG.fixedStepSeconds,
    );
    drainReplayEvents(capped, 0.05);
    expect(capped.getState().isFinished).toBe(true);

    // power = 0 degrades to safe single-frame finished state
    const zeroPowerRecord = createShotReplayRecord(
      baseBalls,
      { angleRad: 0, power: 0, tipOffset: { x: 0, y: 0 } },
      STANDARD_TABLE_DIMENSIONS,
      DEFAULT_PHYSICS_CONFIG,
    );
    const zeroPowerPlayer = new ShotReplayPlayer(zeroPowerRecord, { autoPlay: true });
    expect(zeroPowerPlayer.getState().totalFrames).toBe(1);
    expect(zeroPowerPlayer.getState().isFinished).toBe(true);
    expect(zeroPowerPlayer.getState().isPlaying).toBe(false);
    expect(zeroPowerPlayer.step(0.1)).toEqual([]);

    // Missing cue ball degrades to safe single-frame finished state
    const noCueRecord = createShotReplayRecord(
      baseBalls.filter((b) => b.kind !== "cue"),
      { angleRad: 0, power: 0.5 },
      STANDARD_TABLE_DIMENSIONS,
      DEFAULT_PHYSICS_CONFIG,
    );
    const noCuePlayer = new ShotReplayPlayer(noCueRecord, { autoPlay: true });
    expect(noCuePlayer.getState().totalFrames).toBe(1);
    expect(noCuePlayer.getState().isFinished).toBe(true);
    expect(noCuePlayer.getState().isPlaying).toBe(false);

    // Invalid fixedStepSeconds degrades safely
    const badDtRecord = createShotReplayRecord(
      baseBalls,
      { angleRad: 0, power: 0.5 },
      STANDARD_TABLE_DIMENSIONS,
      { ...DEFAULT_PHYSICS_CONFIG, fixedStepSeconds: 0 },
    );
    const badDtPlayer = new ShotReplayPlayer(badDtRecord, { autoPlay: true });
    expect(badDtPlayer.getState().totalFrames).toBe(1);
    expect(badDtPlayer.getState().isFinished).toBe(true);
  });
});
