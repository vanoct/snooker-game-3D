import { describe, expect, it } from "vitest";
import { planSoundTriggers } from "../src/audio/soundPlanner";
import { createPracticeSession } from "../src/core/practiceSession";
import type { PhysicsEvent } from "../src/core/types";

describe("Sound planner consuming PracticeSession impulse events", () => {
  it("scales ball-ball clack gain and brightness with collision impulse from real shots", () => {
    const setup = [
      { id: 0, kind: "cue" as const, points: 0, x: 1.0, y: 0.889 },
      { id: 1, kind: "red" as const, points: 1, x: 1.4, y: 0.889 },
    ];

    const softSession = createPracticeSession({ seed: 1, initialBalls: setup });
    softSession.strike({ angleRad: 0, power: 0.15 });
    const softEvents = softSession.runUntilSettled().shotEvents;

    const hardSession = createPracticeSession({ seed: 1, initialBalls: setup });
    hardSession.strike({ angleRad: 0, power: 0.9 });
    const hardEvents = hardSession.runUntilSettled().shotEvents;

    const softClack = planSoundTriggers(softEvents).find((t) => t.kind === "ball_ball");
    const hardClack = planSoundTriggers(hardEvents).find((t) => t.kind === "ball_ball");

    expect(softClack).toBeDefined();
    expect(hardClack).toBeDefined();
    expect(hardClack!.gain).toBeGreaterThan(softClack!.gain * 1.6);
    expect(hardClack!.brightness).toBeGreaterThan(softClack!.brightness);
  });

  it("caps polyphony and micro-staggers simultaneous break collisions to prevent clipping", () => {
    const burst: PhysicsEvent[] = Array.from({ length: 20 }, (_, i) => ({
      kind: "ball_ball",
      ballIdA: 0,
      ballIdB: i + 1,
      impulse: 0.1 + i * 0.03,
      x: 2.8,
      y: 0.889,
    }));

    const planned = planSoundTriggers(burst);
    const clacks = planned.filter((t) => t.kind === "ball_ball");

    expect(clacks.length).toBeLessThanOrEqual(6);
    // Keeps the loudest impacts first and staggers their start offsets slightly
    expect(clacks[0].gain).toBeGreaterThanOrEqual(clacks[clacks.length - 1].gain);
    expect(clacks[clacks.length - 1].delaySeconds).toBeGreaterThan(0);
    expect(clacks.every((t) => t.gain <= 1 && t.gain > 0)).toBe(true);
  });

  it("produces distinct triggers for cue strike, straight cushion, curved jaw, and pocket drop, and silences when muted", () => {
    const events: PhysicsEvent[] = [
      { kind: "cue_strike", speed: 3.2, tipOffset: { x: 0, y: 0 } },
      { kind: "cushion", ballId: 0, impulse: 0.35, isJaw: false, x: 1.2, y: 0, nx: 0, ny: 1 },
      { kind: "cushion", ballId: 1, impulse: 0.25, isJaw: true, x: 3.5, y: 0, nx: -0.7, ny: 0.7 },
      { kind: "pot", ballId: 1, pocketId: "top-right", speed: 1.4 },
    ];

    const triggers = planSoundTriggers(events, { muted: false });
    expect(triggers.some((t) => t.kind === "cue_strike")).toBe(true);
    expect(triggers.some((t) => t.kind === "cushion" && !t.isJaw)).toBe(true);
    expect(triggers.some((t) => t.kind === "cushion" && t.isJaw)).toBe(true);
    expect(triggers.some((t) => t.kind === "pot")).toBe(true);

    const mutedTriggers = planSoundTriggers(events, { muted: true });
    expect(mutedTriggers).toHaveLength(0);
  });
});
