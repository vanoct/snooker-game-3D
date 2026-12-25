import { describe, expect, it } from "vitest";
import {
  MATCH_GUIDELINE_LEVEL_OPTIONS,
  resolveGuidelinePolicy,
  sanitizeMatchGuidelineLevel,
} from "../src/app/guidelinePolicy";
import {
  DEFAULT_LOCAL_MATCH_CONFIG,
  createSessionAdapter,
} from "../src/app/sessionAdapter";
import { DEFAULT_PHYSICS_CONFIG, STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import { createMatchSession } from "../src/core/matchSession";
import { buildTableGeometry } from "../src/core/pockets";
import type { BallSnapshot, InitialBallPlacement } from "../src/core/types";
import { computeInitialAimAngle } from "../src/renderer3d/aimController";
import {
  CameraController,
  CUE_LINE_DEFAULT_EYE_HEIGHT,
  CUE_LINE_PLACING_MIN_EYE_HEIGHT,
} from "../src/renderer3d/cameraController";
import { resolveStunGuideForLevel } from "../src/renderer3d/guideline3d";

const TABLE = STANDARD_TABLE_DIMENSIONS;
const PHYSICS = DEFAULT_PHYSICS_CONFIG;
const GEOMETRY = buildTableGeometry(TABLE);

function makeBall(
  id: number,
  kind: BallSnapshot["kind"],
  x: number,
  y: number,
  potted = false,
): BallSnapshot {
  const points =
    kind === "cue"
      ? 0
      : kind === "red"
        ? 1
        : kind === "yellow"
          ? 2
          : kind === "green"
            ? 3
            : kind === "brown"
              ? 4
              : kind === "blue"
                ? 5
                : kind === "pink"
                  ? 6
                  : 7;
  return {
    id,
    kind,
    points,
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

function makePlacement(
  id: number,
  kind: InitialBallPlacement["kind"],
  x: number,
  y: number,
): InitialBallPlacement {
  const points =
    kind === "cue"
      ? 0
      : kind === "red"
        ? 1
        : kind === "yellow"
          ? 2
          : kind === "green"
            ? 3
            : kind === "brown"
              ? 4
              : kind === "blue"
                ? 5
                : kind === "pink"
                  ? 6
                  : 7;
  return { id, kind, points, x, y };
}

describe("sessionAdapter unified practice & local-match lifecycle", () => {
  it("maps single-player practice view accurately and safely no-ops match-only methods", () => {
    const adapter = createSessionAdapter({
      seed: 101,
      practiceMode: "free-table",
      practicePreset: "standard",
      practiceGuideline: "novice",
    });

    const view = adapter.getView();
    expect(view.mode).toBe("practice");
    expect(view.isMatch).toBe(false);
    expect(view.isCompetitive).toBe(false);
    expect(view.phase).toBe("AIMING");
    expect(view.practiceMode).toBe("free-table");
    expect(view.isFreeTable).toBe(true);
    expect(view.canDragBalls).toBe(true);
    expect(view.canStrike).toBe(true);
    expect(view.canConcede).toBe(false);
    expect(view.activeActorSeat).toBeNull();
    expect(view.match).toBeNull();
    expect(view.guidelineLevel).toBe("novice");
    expect(view.practiceGuideline).toBe("novice");

    // Match-only actions safely no-op in practice mode
    expect(adapter.chooseMatchFoulDecision("take-turn")).toBe(false);
    expect(adapter.concedeFrame()).toBe(false);
    expect(adapter.startNextFrame()).toBe(false);
    expect(adapter.restartMatch()).toBeNull();
  });

  it("bans novice guidelines in competitive local-match mode and restores practice state on exit", () => {
    const adapter = createSessionAdapter({
      seed: 202,
      practiceMode: "rule-break",
      practicePreset: "standard",
      practiceGuideline: "novice",
    });

    const initialPracticeView = adapter.getView();
    expect(initialPracticeView.guidelineLevel).toBe("novice");
    expect(initialPracticeView.phase).toBe("PLACING_CUE_BALL");
    expect(adapter.placeCueBall(TABLE.baulkLineX - 0.1, TABLE.height * 0.5)).toBe(true);
    const practiceAfterPlace = adapter.getView();
    expect(practiceAfterPlace.phase).toBe("AIMING");
    const practiceCueBefore = practiceAfterPlace.balls.find((b) => b.kind === "cue");

    // Even if caller passes "novice" into local match config, it sanitizes to "practice"
    expect(sanitizeMatchGuidelineLevel("novice")).toBe("practice");
    const matchView = adapter.startLocalMatch({
      ...DEFAULT_LOCAL_MATCH_CONFIG,
      playerNames: ["甲", "乙"],
      bestOf: 3,
      openingChoice: 0,
      guidelineLevel: "novice" as unknown as "practice",
    });

    expect(matchView.isMatch).toBe(true);
    expect(matchView.isCompetitive).toBe(true);
    expect(matchView.guidelineLevel).toBe("practice");
    expect(matchView.practiceGuideline).toBe("novice");
    expect(matchView.matchGuideline).toBe("practice");
    expect(matchView.canUndo).toBe(false);
    expect(matchView.undoDepth).toBe(0);
    expect(matchView.canDragBalls).toBe(false);

    // Explicitly trying to set novice in local-match clamps to practice
    expect(adapter.setGuidelineLevel("novice")).toBe("practice");
    expect(adapter.getGuidelineLevel()).toBe("practice");

    // Cycle runs strictly across the 3 competitive tiers
    expect(MATCH_GUIDELINE_LEVEL_OPTIONS.map((o) => o.value)).toEqual([
      "practice",
      "standard",
      "hardcore",
    ]);
    expect(adapter.cycleGuidelineLevel()).toBe("standard");
    expect(adapter.cycleGuidelineLevel()).toBe("hardcore");
    expect(adapter.cycleGuidelineLevel()).toBe("practice");

    // Practice-only methods safely no-op in local-match mode
    expect(adapter.undo()).toBeNull();
    expect(adapter.previewBallPlacement(0, 1.0, 0.9)).toBeNull();
    expect(adapter.placeBall(0, 1.0, 0.9)).toBe(false);
    expect(adapter.setPracticeMode("free-table")).toBeNull();
    expect(adapter.loadPracticePreset("snake-clearance")).toBeNull();
    expect(adapter.resetPracticeRack()).toBeNull();
    expect(adapter.resolvePracticeFoul("continue")).toBe(false);

    // Policy & stun guide strictly enforce competitive disabling
    for (const tier of ["novice", "practice", "standard", "hardcore"] as const) {
      const policy = resolveGuidelinePolicy(tier, { competitive: true });
      expect(policy.level).not.toBe("novice");
      expect(policy.showPostImpactTrail).toBe(false);
      expect(policy.showStunGuide).toBe(false);
      expect(policy.showEscapeHints).toBe(false);

      expect(
        resolveStunGuideForLevel({
          level: tier,
          phase: "AIMING",
          competitive: true,
          awaitingFreeBall: false,
          isDraggingBall: false,
          isThrusting: false,
          targetDistanceMeters: 0.7,
          power: 0.6,
          table: TABLE,
          physics: PHYSICS,
        }),
      ).toBeNull();
    }

    // Single-player rule-break (competitive omitted/false) still preserves v1 novice & stunGuide
    const practicePolicy = resolveGuidelinePolicy("novice");
    expect(practicePolicy.showPostImpactTrail).toBe(true);
    expect(practicePolicy.showStunGuide).toBe(true);
    expect(practicePolicy.showEscapeHints).toBe(true);

    // Exiting local match restores original practice session and novice guideline losslessly
    const restoredView = adapter.exitMatchToPractice();
    expect(restoredView.isMatch).toBe(false);
    expect(restoredView.phase).toBe("AIMING");
    expect(restoredView.guidelineLevel).toBe("novice");
    const practiceCueAfter = restoredView.balls.find((b) => b.kind === "cue");
    expect(practiceCueAfter?.x).toBeCloseTo(practiceCueBefore?.x ?? -1, 6);
    expect(practiceCueAfter?.y).toBeCloseTo(practiceCueBefore?.y ?? -1, 6);
  });

  it("handles full BO3 local-match flow: foul 4-choice, miss reset, concede, frame rotation, summary, and rematch", () => {
    const adapter = createSessionAdapter({ seed: 303 });
    const startView = adapter.startLocalMatch(
      {
        playerNames: ["  张三  ", ""],
        bestOf: 3,
        openingChoice: 0,
        guidelineLevel: "standard",
      },
      {
        seed: 777,
        initialBalls: [
          makePlacement(0, "cue", 1.1, 0.9),
          makePlacement(1, "red", 1.9, 0.9),
          makePlacement(16, "blue", 1.5, 0.9),
          makePlacement(17, "pink", 1.3, 0.35),
        ],
        initialScores: [0, 0],
      },
    );

    // Name sanitization
    expect(startView.match?.players[0].name).toBe("张三");
    expect(startView.match?.players[1].name).toBe("玩家 2");
    expect(startView.match?.bestOf).toBe(3);
    expect(startView.match?.framesToWin).toBe(2);
    expect(startView.activeActorSeat).toBe(0);

    // Player 0 shoots straight back (misses red while snookered behind blue -> foul + free ball + miss allowed)
    expect(adapter.applyStrike({ angleRad: Math.PI, power: 0.02, tipOffset: { x: 0, y: 0 } })).toBe(true);
    const foulView = adapter.runUntilSettled();
    expect(foulView.phase).toBe("FOUL_DECISION");
    expect(foulView.foulDecisionRequired).toBe(true);
    expect(foulView.activeActorSeat).toBe(1);
    expect(foulView.match?.pendingFoulDecision?.canCallMiss).toBe(true);
    expect(foulView.match?.pendingFoulDecision?.canTakeFreeBall).toBe(true);

    // Test Miss resets balls and bumps epoch
    const epochBeforeMiss = adapter.getEpoch();
    expect(adapter.chooseMatchFoulDecision("miss")).toBe(true);
    expect(adapter.getEpoch()).toBe(epochBeforeMiss + 1);
    const afterMiss = adapter.getView();
    expect(afterMiss.phase).toBe("AIMING");
    expect(afterMiss.activeActorSeat).toBe(0);
    expect(afterMiss.balls.find((b) => b.kind === "cue")?.x).toBeCloseTo(1.1, 4);

    // Foul again, then test free-ball nomination gate
    expect(adapter.applyStrike({ angleRad: Math.PI, power: 0.02, tipOffset: { x: 0, y: 0 } })).toBe(true);
    const foulView2 = adapter.runUntilSettled();
    expect(foulView2.phase).toBe("FOUL_DECISION");
    expect(adapter.chooseMatchFoulDecision("free-ball")).toBe(true);

    const freeBallPending = adapter.getView();
    expect(freeBallPending.needsFreeBallPick).toBe(true);
    expect(freeBallPending.canStrike).toBe(false);
    expect(adapter.applyStrike({ angleRad: 0, power: 0.2 })).toBe(false);

    // Nominate pink (#17) as free ball -> now allowed to strike
    expect(adapter.nominateFreeBall(17)).toBe(true);
    const freeBallReady = adapter.getView();
    expect(freeBallReady.needsFreeBallPick).toBe(false);
    expect(freeBallReady.canStrike).toBe(true);
    expect(freeBallReady.freeBallBallId).toBe(17);

    // Player 1 concedes frame 1 -> player 0 leads 1-0
    expect(adapter.concedeFrame()).toBe(true);
    const frameOverView = adapter.getView();
    expect(frameOverView.phase).toBe("FRAME_OVER");
    expect(frameOverView.isFrameEnded).toBe(true);
    expect(frameOverView.match?.players[0].framesWon).toBe(1);
    expect(frameOverView.match?.players[1].framesWon).toBe(0);
    expect(frameOverView.match?.lastFrameSummary?.reason).toBe("conceded");

    // Start frame 2 -> breaker rotates to seat 1
    expect(adapter.startNextFrame()).toBe(true);
    const frame2View = adapter.getView();
    expect(frame2View.phase).toBe("PLACING_CUE_BALL");
    expect(frame2View.cuePlacementArea).toBe("d-zone");
    expect(frame2View.match?.frameNumber).toBe(2);
    expect(frame2View.match?.breakerSeat).toBe(1);
    expect(frame2View.activeActorSeat).toBe(1);

    // Seat 1 concedes frame 2 -> seat 0 wins BO3 match (2-0)
    expect(adapter.concedeFrame()).toBe(true);
    const matchOverView = adapter.getView();
    expect(matchOverView.phase).toBe("MATCH_OVER");
    expect(matchOverView.match?.matchWinnerSeat).toBe(0);
    expect(matchOverView.match?.frameHistory).toHaveLength(2);
    expect(adapter.startNextFrame()).toBe(false);

    // Rematch resets frames, history, and winner
    const rematchView = adapter.restartMatch(999);
    expect(rematchView).not.toBeNull();
    expect(rematchView?.phase).toBe("PLACING_CUE_BALL");
    expect(rematchView?.match?.frameNumber).toBe(1);
    expect(rematchView?.match?.players[0].framesWon).toBe(0);
    expect(rematchView?.match?.players[1].framesWon).toBe(0);
    expect(rematchView?.match?.frameHistory).toHaveLength(0);
    expect(rematchView?.match?.matchWinnerSeat).toBeNull();
  });

  it("bans Miss when snookers are required and enters respotted black on tie", () => {
    const adapter = createSessionAdapter({ seed: 404 });

    // Snookers required: remaining = red(1+7) + black(7) = 15, trailing by 30
    adapter.startLocalMatch(
      {
        ...DEFAULT_LOCAL_MATCH_CONFIG,
        bestOf: 1,
        openingChoice: 0,
        guidelineLevel: "standard",
      },
      {
        seed: 555,
        initialBalls: [
          makePlacement(0, "cue", 1.1, 0.9),
          makePlacement(1, "red", 1.9, 0.9),
          makePlacement(18, "black", 2.8, 0.9),
        ],
        initialScores: [0, 30],
      },
    );

    expect(adapter.applyStrike({ angleRad: Math.PI, power: 0.02, tipOffset: { x: 0, y: 0 } })).toBe(true);
    const snookerFoul = adapter.runUntilSettled();
    expect(snookerFoul.phase).toBe("FOUL_DECISION");
    expect(snookerFoul.match?.snookers.isRequired).toBe(true);
    expect(snookerFoul.match?.pendingFoulDecision?.canCallMiss).toBe(false);
    expect(adapter.chooseMatchFoulDecision("miss")).toBe(false);
    // play-again still remains available
    expect(adapter.chooseMatchFoulDecision("play-again")).toBe(true);
    expect(adapter.getView().activeActorSeat).toBe(0);

    // Respotted black when potting final black ties the score (43 + 7 === 50)
    const topRight = GEOMETRY.pockets.find((p) => p.id === "top-right")!;
    const blackX = TABLE.width - 0.18;
    const blackY = 0.18;
    const dx = topRight.x - blackX;
    const dy = topRight.y - blackY;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const cueX = blackX - ux * 0.24;
    const cueY = blackY - uy * 0.24;
    const potAngle = Math.atan2(uy, ux);

    adapter.startLocalMatch(
      {
        ...DEFAULT_LOCAL_MATCH_CONFIG,
        bestOf: 1,
        openingChoice: 0,
        guidelineLevel: "standard",
      },
      {
        seed: 888,
        initialBalls: [
          makePlacement(0, "cue", cueX, cueY),
          makePlacement(18, "black", blackX, blackY),
        ],
        initialScores: [43, 50],
      },
    );

    expect(
      adapter.applyStrike({
        angleRad: potAngle,
        power: 0.25,
        tipOffset: { x: 0, y: -0.3 },
      }),
    ).toBe(true);
    const respottedView = adapter.runUntilSettled();
    expect(respottedView.isRespottedBlack).toBe(true);
    expect(respottedView.phase).toBe("PLACING_CUE_BALL");
    expect(respottedView.cuePlacementArea).toBe("d-zone");
    expect(respottedView.match?.respottedBlackTossWinner).not.toBeNull();
  });

  it("covers BO5, openingChoice=1, take-turn, local-match nominateColor, and concedeFrame during FOUL_DECISION", () => {
    const adapter = createSessionAdapter({ seed: 454 });
    const topRight = GEOMETRY.pockets.find((p) => p.id === "top-right")!;
    const redX = TABLE.width - 0.18;
    const redY = 0.18;
    const dx = topRight.x - redX;
    const dy = topRight.y - redY;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const cueX = redX - ux * 0.24;
    const cueY = redY - uy * 0.24;
    const potAngle = Math.atan2(uy, ux);

    const startView = adapter.startLocalMatch(
      {
        playerNames: ["选手 A", "选手 B"],
        bestOf: 5,
        openingChoice: 1,
        guidelineLevel: "practice",
      },
      {
        seed: 612,
        initialBalls: [
          makePlacement(0, "cue", cueX, cueY),
          makePlacement(1, "red", redX, redY),
          makePlacement(14, "yellow", 1.0, 0.9),
          makePlacement(16, "blue", 1.8, 0.9),
        ],
        initialScores: [0, 0],
      },
    );

    expect(startView.match?.bestOf).toBe(5);
    expect(startView.match?.framesToWin).toBe(3);
    expect(startView.match?.breakerSeat).toBe(1);
    expect(startView.activeActorSeat).toBe(1);

    // Seat 1 pots red -> enters any-color nomination -> manually nominates blue
    expect(
      adapter.applyStrike({
        angleRad: potAngle,
        power: 0.25,
        tipOffset: { x: 0, y: -0.3 },
      }),
    ).toBe(true);
    const afterPot = adapter.runUntilSettled();
    expect(afterPot.phase).toBe("AIMING");
    expect(afterPot.ballOn.kind).toBe("any-color");
    expect(afterPot.needsColorNomination).toBe(true);
    expect(afterPot.activeActorSeat).toBe(1);
    expect(adapter.nominateColor("blue")).toBe(true);
    const afterNominate = adapter.getView();
    expect(afterNominate.nominatedColor).toBe("blue");
    expect(afterNominate.nominationSource).toBe("manual");

    // Seat 1 misses blue -> foul decision goes to seat 0 -> seat 0 chooses take-turn
    expect(
      adapter.applyStrike({
        angleRad: Math.PI * 0.5,
        power: 0.02,
        tipOffset: { x: 0, y: 0 },
      }),
    ).toBe(true);
    const foul1 = adapter.runUntilSettled();
    expect(foul1.phase).toBe("FOUL_DECISION");
    expect(foul1.activeActorSeat).toBe(0);
    expect(adapter.chooseMatchFoulDecision("take-turn")).toBe(true);
    const afterTakeTurn = adapter.getView();
    expect(afterTakeTurn.phase).toBe("AIMING");
    expect(afterTakeTurn.activeActorSeat).toBe(0);

    // Seat 0 fouls -> decision goes to seat 1 -> seat 1 concedes during FOUL_DECISION -> seat 0 wins frame 1
    expect(
      adapter.applyStrike({
        angleRad: -Math.PI * 0.5,
        power: 0.02,
        tipOffset: { x: 0, y: 0 },
      }),
    ).toBe(true);
    const foul2 = adapter.runUntilSettled();
    expect(foul2.phase).toBe("FOUL_DECISION");
    expect(foul2.activeActorSeat).toBe(1);
    expect(adapter.concedeFrame()).toBe(true);
    const afterConcede = adapter.getView();
    expect(afterConcede.phase).toBe("FRAME_OVER");
    expect(afterConcede.match?.lastFrameSummary?.reason).toBe("conceded");
    expect(afterConcede.match?.lastFrameSummary?.winnerSeat).toBe(0);
    expect(afterConcede.match?.players[0].framesWon).toBe(1);
    expect(afterConcede.match?.players[1].framesWon).toBe(0);
  });

  it("drops stale onImpact strike calls via monotonic epoch guard", () => {
    const adapter = createSessionAdapter({ seed: 505, practiceMode: "free-table" });
    const practiceEpoch = adapter.getEpoch();

    // Switching to local match bumps epoch
    adapter.startLocalMatch({
      ...DEFAULT_LOCAL_MATCH_CONFIG,
      bestOf: 1,
      openingChoice: 0,
      guidelineLevel: "standard",
    });
    expect(adapter.getEpoch()).toBeGreaterThan(practiceEpoch);
    expect(adapter.placeCueBall(TABLE.baulkLineX - 0.1, TABLE.height * 0.5)).toBe(true);
    const matchEpoch = adapter.getEpoch();

    // Stale strike carrying previous practiceEpoch is silently dropped
    expect(adapter.applyStrike({ angleRad: 0, power: 0.4 }, practiceEpoch)).toBe(false);
    expect(adapter.getView().phase).toBe("AIMING");
    expect(adapter.getView().shotCount).toBe(0);

    // Conceding / restarting bumps epoch again
    adapter.concedeFrame();
    const afterConcedeEpoch = adapter.getEpoch();
    expect(afterConcedeEpoch).toBeGreaterThan(matchEpoch);
    expect(adapter.applyStrike({ angleRad: 0, power: 0.4 }, matchEpoch)).toBe(false);

    // Fresh strike with current epoch succeeds
    adapter.restartMatch(123);
    expect(adapter.placeCueBall(TABLE.baulkLineX - 0.1, TABLE.height * 0.5)).toBe(true);
    const freshEpoch = adapter.getEpoch();
    expect(adapter.applyStrike({ angleRad: 0, power: 0.4 }, freshEpoch)).toBe(true);
    expect(adapter.getView().phase).toBe("SIMULATING");
  });

  it("computes initial aim angle for MatchSnapshot and UnifiedSessionView and lifts cue-line camera for FOUL_DECISION/MATCH_OVER without cue", () => {
    // 0. Practice-mode UnifiedSessionView (contains `match: null` property) must not throw
    const practiceAdapter = createSessionAdapter({
      seed: 605,
      practiceMode: "rule-break",
      initialPracticeBalls: [
        makePlacement(0, "cue", 0.5, 0.9),
        makePlacement(16, "blue", 0.8, 0.9),
        makePlacement(1, "red", 1.5, 1.3),
      ],
    });
    const practiceView = practiceAdapter.getView();
    expect(practiceView.match).toBeNull();
    expect(computeInitialAimAngle(practiceView)).toBeCloseTo(
      Math.atan2(1.3 - 0.9, 1.5 - 0.5),
      6,
    );

    // 1. MatchSnapshot with red on: aims at nearest red rather than closer color
    const matchSession = createMatchSession({
      seed: 606,
      bestOf: 1,
      openingChoice: 0,
      initialBalls: [
        makePlacement(0, "cue", 0.5, 0.9),
        makePlacement(16, "blue", 0.8, 0.9), // closer illegal color
        makePlacement(1, "red", 1.5, 1.3), // legal red
      ],
    });
    const matchSnap = matchSession.getSnapshot();
    const redAngle = computeInitialAimAngle(matchSnap);
    expect(redAngle).toBeCloseTo(Math.atan2(1.3 - 0.9, 1.5 - 0.5), 6);

    // 2. UnifiedSessionView free-ball pending: excludes legal ballOn (red) and aims at nearest illegal ball
    const freeBallPendingAngle = computeInitialAimAngle({
      balls: [
        makeBall(0, "cue", 0.5, 0.9),
        makeBall(1, "red", 0.7, 0.9), // legal on -> excluded when picking free ball
        makeBall(17, "pink", 1.2, 0.5), // nearest illegal ball
        makeBall(18, "black", 2.4, 0.9),
      ],
      ballOn: { kind: "red" },
      isFreeBallActive: true,
      freeBallBallId: null,
    });
    expect(freeBallPendingAngle).toBeCloseTo(Math.atan2(0.5 - 0.9, 1.2 - 0.5), 6);

    // 3. Free-ball nominated: aims straight at chosen freeBallBallId even if farther
    const freeBallChosenAngle = computeInitialAimAngle({
      balls: [
        makeBall(0, "cue", 0.5, 0.9),
        makeBall(17, "pink", 1.2, 0.5),
        makeBall(18, "black", 2.4, 1.4),
      ],
      ballOn: { kind: "red" },
      isFreeBallActive: true,
      freeBallBallId: 18,
    });
    expect(freeBallChosenAngle).toBeCloseTo(Math.atan2(1.4 - 0.9, 2.4 - 0.5), 6);

    // 4. any-color with manual nominatedColor: aims straight at nominated color
    const nominatedAngle = computeInitialAimAngle({
      balls: [
        makeBall(0, "cue", 0.5, 0.9),
        makeBall(14, "yellow", 0.9, 0.9),
        makeBall(16, "blue", 1.8, 0.6),
      ],
      ballOn: { kind: "any-color" },
      nominatedColor: "blue",
    });
    expect(nominatedAngle).toBeCloseTo(Math.atan2(0.6 - 0.9, 1.8 - 0.5), 6);

    // 5. Respotted black (ballOn = color black)
    const blackAngle = computeInitialAimAngle({
      balls: [
        makeBall(0, "cue", 0.7, 0.9),
        makeBall(18, "black", 3.2, 0.9),
      ],
      ballOn: { kind: "color", color: "black" },
    });
    expect(blackAngle).toBeCloseTo(0, 6);

    // 6. CameraController accepts MatchPhase FOUL_DECISION & MATCH_OVER and lifts eye height only when cue is missing
    const cam = new CameraController({
      initialMode: "cue-line",
      initialEyeHeight: CUE_LINE_DEFAULT_EYE_HEIGHT,
    });
    const foulNoCue = cam.snap({
      cueBallCore: null,
      aimAngleRad: 0,
      table: TABLE,
      phase: "FOUL_DECISION",
    });
    expect(foulNoCue.position.y).toBeGreaterThanOrEqual(CUE_LINE_PLACING_MIN_EYE_HEIGHT - 1e-6);

    const matchOverNoCue = cam.snap({
      cueBallCore: null,
      aimAngleRad: 0,
      table: TABLE,
      phase: "MATCH_OVER",
    });
    expect(matchOverNoCue.position.y).toBeGreaterThanOrEqual(CUE_LINE_PLACING_MIN_EYE_HEIGHT - 1e-6);

    const foulWithCue = cam.snap({
      cueBallCore: { x: TABLE.width * 0.5, y: TABLE.height * 0.5 },
      aimAngleRad: 0,
      table: TABLE,
      phase: "FOUL_DECISION",
    });
    expect(foulWithCue.position.y).toBeCloseTo(CUE_LINE_DEFAULT_EYE_HEIGHT, 6);
  });
});
