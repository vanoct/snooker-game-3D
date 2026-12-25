import { createMatchSession } from "../core/matchSession";
import { createPracticeSession } from "../core/practiceSession";
import type {
  AimPreview,
  BallOn,
  BallPlacementPreview,
  BallShotTrail,
  BallSnapshot,
  ColorBallKind,
  CuePlacementArea,
  CuePlacementPreview,
  FoulDecisionAction,
  InitialBallPlacement,
  MatchBestOf,
  MatchFoulDecisionAction,
  MatchOpeningChoice,
  MatchPhase,
  MatchSession,
  MatchSnapshot,
  MatchState,
  NominationSource,
  PendingFoulDecision,
  PhysicsConfig,
  PhysicsEvent,
  PlayerSeat,
  PracticeMode,
  PracticeSession,
  RackPresetId,
  RuleState,
  SessionPhase,
  SessionSnapshot,
  ShotRuleOutcome,
  StrikeInput,
  TableDimensions,
  UndoResult,
} from "../core/types";
import {
  DEFAULT_GUIDELINE_LEVEL,
  GUIDELINE_LEVEL_OPTIONS,
  MATCH_GUIDELINE_LEVEL_OPTIONS,
  sanitizeMatchGuidelineLevel,
  type GuidelineLevel,
  type MatchGuidelineLevel,
} from "./guidelinePolicy";

export type AppSessionMode = "practice" | "local-match" | "online-match";

export type AnySessionPhase = SessionPhase | MatchPhase;

export interface LocalMatchConfig {
  readonly playerNames: readonly [string, string];
  readonly bestOf: MatchBestOf;
  readonly openingChoice: MatchOpeningChoice;
  readonly guidelineLevel: MatchGuidelineLevel;
}

export interface StartLocalMatchOverrides {
  readonly seed?: number;
  readonly initialBalls?: readonly InitialBallPlacement[];
  readonly initialScores?: readonly [number, number];
}

export const DEFAULT_LOCAL_MATCH_CONFIG: LocalMatchConfig = {
  playerNames: ["玩家 1", "玩家 2"],
  bestOf: 3,
  openingChoice: "random",
  guidelineLevel: "standard",
};

export interface UnifiedSessionView {
  readonly mode: AppSessionMode;
  readonly epoch: number;
  readonly isMatch: boolean;
  readonly isOnline: boolean;
  readonly isCompetitive: boolean;
  readonly mySeat: PlayerSeat | null;
  readonly isMyTurn: boolean;
  readonly phase: AnySessionPhase;
  readonly table: TableDimensions;
  readonly physics: PhysicsConfig;
  readonly balls: readonly BallSnapshot[];
  readonly cuePlacementArea: CuePlacementArea | null;
  readonly shotCount: number;
  readonly recentEvents: readonly PhysicsEvent[];
  readonly shotEvents: readonly PhysicsEvent[];
  readonly lastShotTrail: readonly BallShotTrail[];

  // Shared rule projection (directly compatible with InitialAimContext)
  readonly practiceMode: PracticeMode;
  readonly activePreset: RackPresetId | null;
  readonly ballOn: BallOn;
  readonly nominatedColor: ColorBallKind | null;
  readonly nominationSource: NominationSource;
  readonly isFreeTable: boolean;
  readonly isFreeBallActive: boolean;
  readonly freeBallBallId: number | null;
  readonly isRespottedBlack: boolean;
  readonly remainingPoints: number;
  readonly redsRemaining: number;
  readonly lastOutcome: ShotRuleOutcome | null;

  // Practice-specific state
  readonly practiceRules: RuleState | null;
  readonly practiceFoulDecision: PendingFoulDecision | null;

  // Match-specific state
  readonly match: MatchState | null;
  readonly matchConfig: LocalMatchConfig | null;
  readonly activeActorSeat: PlayerSeat | null;

  // Mode-isolated guideline tiers
  readonly guidelineLevel: GuidelineLevel;
  readonly practiceGuideline: GuidelineLevel;
  readonly matchGuideline: MatchGuidelineLevel;

  // Derived interaction flags
  readonly canPlaceCueBall: boolean;
  readonly canDragBalls: boolean;
  readonly needsFreeBallPick: boolean;
  readonly needsColorNomination: boolean;
  readonly canStrike: boolean;
  readonly foulDecisionRequired: boolean;
  readonly canConcede: boolean;
  readonly isFrameEnded: boolean;
  readonly canUndo: boolean;
  readonly undoDepth: number;
}

export interface SessionAdapterOptions {
  readonly seed?: number;
  readonly practiceMode?: PracticeMode;
  readonly practicePreset?: RackPresetId;
  readonly practiceGuideline?: GuidelineLevel;
  readonly matchGuideline?: MatchGuidelineLevel;
  readonly table?: Partial<TableDimensions>;
  readonly physics?: Partial<PhysicsConfig>;
  readonly initialPracticeBalls?: readonly InitialBallPlacement[];
  readonly initialPracticeScores?: {
    readonly frameScore?: number;
    readonly opponentScore?: number;
  };
}

export interface SessionAdapter {
  getMode(): AppSessionMode;
  getEpoch(): number;
  getView(): UnifiedSessionView;
  getLastMatchConfig(): LocalMatchConfig;
  getGuidelineLevel(): GuidelineLevel;
  setGuidelineLevel(level: GuidelineLevel): GuidelineLevel;
  cycleGuidelineLevel(): GuidelineLevel;

  startLocalMatch(
    config: LocalMatchConfig,
    overrides?: StartLocalMatchOverrides,
  ): UnifiedSessionView;
  exitMatchToPractice(): UnifiedSessionView;

  computeAimPreview(angleRad: number): AimPreview | null;
  previewCueBallPlacement(x: number, y: number): CuePlacementPreview;
  placeCueBall(x: number, y: number): boolean;
  nominateColor(color: ColorBallKind): boolean;
  nominateFreeBall(ballId: number): boolean;

  applyStrike(shot: StrikeInput, expectedEpoch?: number): boolean;
  step(dtSeconds: number, timeScale?: number): UnifiedSessionView;
  runUntilSettled(maxSimSeconds?: number): UnifiedSessionView;

  // Practice-only operations (no-op returning false/null in local-match mode)
  undo(): UndoResult | null;
  previewBallPlacement(
    ballId: number,
    x: number,
    y: number,
  ): BallPlacementPreview | null;
  placeBall(ballId: number, x: number, y: number): boolean;
  setPracticeMode(mode: PracticeMode): UnifiedSessionView | null;
  loadPracticePreset(
    preset: RackPresetId,
    seed?: number,
  ): UnifiedSessionView | null;
  resetPracticeRack(seed?: number): UnifiedSessionView | null;
  resolvePracticeFoul(action: FoulDecisionAction): boolean;

  // Local-match-only operations (no-op returning false/null in practice mode)
  chooseMatchFoulDecision(action: MatchFoulDecisionAction): boolean;
  concedeFrame(concedingSeat?: PlayerSeat): boolean;
  startNextFrame(): boolean;
  restartMatch(seed?: number): UnifiedSessionView | null;
}

const DEFAULT_BASE_SEED = 42;

function sanitizePlayerName(raw: string | undefined, fallback: string): string {
  const trimmed = raw?.trim() ?? "";
  return trimmed.length > 0 ? trimmed.slice(0, 16) : fallback;
}

function sanitizeMatchConfig(config: LocalMatchConfig): LocalMatchConfig {
  return {
    playerNames: [
      sanitizePlayerName(config.playerNames[0], "玩家 1"),
      sanitizePlayerName(config.playerNames[1], "玩家 2"),
    ],
    bestOf: config.bestOf,
    openingChoice: config.openingChoice,
    guidelineLevel: sanitizeMatchGuidelineLevel(config.guidelineLevel),
  };
}

function buildPracticeView(
  snap: SessionSnapshot,
  epoch: number,
  practiceGuideline: GuidelineLevel,
  matchGuideline: MatchGuidelineLevel,
): UnifiedSessionView {
  const { rules, phase } = snap;
  const isCompetitive = rules.mode === "rule-break";
  const hasCue = snap.balls.some((b) => b.kind === "cue" && !b.potted);
  const needsFreeBallPick =
    phase === "AIMING" &&
    rules.isFreeBallActive &&
    rules.freeBallBallId === null &&
    isCompetitive;
  const needsColorNomination =
    phase === "AIMING" &&
    !rules.isFreeBallActive &&
    rules.ballOn.kind === "any-color" &&
    isCompetitive;

  return {
    mode: "practice",
    epoch,
    isMatch: false,
    isOnline: false,
    isCompetitive,
    mySeat: null,
    isMyTurn: true,
    phase,
    table: snap.table,
    physics: snap.physics,
    balls: snap.balls,
    cuePlacementArea: snap.cuePlacementArea,
    shotCount: snap.shotCount,
    recentEvents: snap.recentEvents,
    shotEvents: snap.shotEvents,
    lastShotTrail: snap.lastShotTrail,

    practiceMode: rules.mode,
    activePreset: snap.activePreset,
    ballOn: rules.ballOn,
    nominatedColor: rules.nominatedColor,
    nominationSource: rules.nominationSource,
    isFreeTable: rules.mode === "free-table",
    isFreeBallActive: rules.isFreeBallActive,
    freeBallBallId: rules.freeBallBallId,
    isRespottedBlack: rules.isRespottedBlack,
    remainingPoints: rules.remainingPoints,
    redsRemaining: rules.redsRemaining,
    lastOutcome: rules.lastOutcome,

    practiceRules: rules,
    practiceFoulDecision: rules.pendingFoulDecision,

    match: null,
    matchConfig: null,
    activeActorSeat: null,

    guidelineLevel: practiceGuideline,
    practiceGuideline,
    matchGuideline,

    canPlaceCueBall: phase === "PLACING_CUE_BALL",
    canDragBalls: rules.mode === "free-table" && phase === "AIMING",
    needsFreeBallPick,
    needsColorNomination,
    canStrike: phase === "AIMING" && !needsFreeBallPick && hasCue,
    foulDecisionRequired: phase === "FOUL_DECISION",
    canConcede: false,
    isFrameEnded: phase === "FRAME_OVER",
    canUndo: snap.canUndo,
    undoDepth: snap.undoDepth,
  };
}

export interface MatchSnapshotProjectionOptions {
  readonly mode?: "local-match" | "online-match";
  readonly epoch: number;
  readonly matchConfig: LocalMatchConfig;
  readonly practiceGuideline: GuidelineLevel;
  readonly matchGuideline: MatchGuidelineLevel;
  readonly mySeat?: PlayerSeat | null;
}

export function projectMatchSnapshotToView(
  snap: MatchSnapshot,
  options: MatchSnapshotProjectionOptions,
): UnifiedSessionView {
  const {
    mode = "local-match",
    epoch,
    matchConfig,
    practiceGuideline,
    matchGuideline,
    mySeat = null,
  } = options;
  const isOnline = mode === "online-match";
  const { match, phase } = snap;
  const hasCue = snap.balls.some((b) => b.kind === "cue" && !b.potted);
  const activeActorSeat: PlayerSeat =
    phase === "FOUL_DECISION"
      ? (match.pendingFoulDecision?.decisionSeat ?? match.activeSeat)
      : match.activeSeat;
  const isMyTurn = isOnline ? mySeat !== null && activeActorSeat === mySeat : true;
  const needsFreeBallPick =
    isMyTurn &&
    phase === "AIMING" &&
    match.isFreeBallActive &&
    match.freeBallBallId === null;
  const needsColorNomination =
    isMyTurn &&
    phase === "AIMING" &&
    !match.isFreeBallActive &&
    match.ballOn.kind === "any-color";

  return {
    mode,
    epoch,
    isMatch: true,
    isOnline,
    isCompetitive: true,
    mySeat,
    isMyTurn,
    phase,
    table: snap.table,
    physics: snap.physics,
    balls: snap.balls,
    cuePlacementArea: phase === "PLACING_CUE_BALL" ? "d-zone" : null,
    shotCount: snap.shotCount,
    recentEvents: snap.recentEvents,
    shotEvents: snap.shotEvents,
    lastShotTrail: snap.lastShotTrail,

    practiceMode: "rule-break",
    activePreset: null,
    ballOn: match.ballOn,
    nominatedColor: match.nominatedColor,
    nominationSource: match.nominationSource,
    isFreeTable: false,
    isFreeBallActive: match.isFreeBallActive,
    freeBallBallId: match.freeBallBallId,
    isRespottedBlack: match.isRespottedBlack,
    remainingPoints: match.remainingPoints,
    redsRemaining: match.redsRemaining,
    lastOutcome: match.lastOutcome,

    practiceRules: null,
    practiceFoulDecision: null,

    match,
    matchConfig,
    activeActorSeat,

    guidelineLevel: matchGuideline,
    practiceGuideline,
    matchGuideline,

    canPlaceCueBall: isMyTurn && phase === "PLACING_CUE_BALL",
    canDragBalls: false,
    needsFreeBallPick,
    needsColorNomination,
    canStrike: isMyTurn && phase === "AIMING" && !needsFreeBallPick && hasCue,
    foulDecisionRequired: isMyTurn && phase === "FOUL_DECISION",
    canConcede:
      isMyTurn &&
      phase !== "SIMULATING" &&
      phase !== "FRAME_OVER" &&
      phase !== "MATCH_OVER",
    isFrameEnded: phase === "FRAME_OVER" || phase === "MATCH_OVER",
    canUndo: false,
    undoDepth: 0,
  };
}

function buildMatchView(
  snap: MatchSnapshot,
  epoch: number,
  matchConfig: LocalMatchConfig,
  practiceGuideline: GuidelineLevel,
  matchGuideline: MatchGuidelineLevel,
): UnifiedSessionView {
  return projectMatchSnapshotToView(snap, {
    mode: "local-match",
    epoch,
    matchConfig,
    practiceGuideline,
    matchGuideline,
  });
}

/**
 * Pure, DOM-free and Three.js-free unified session adapter owning a persistent
 * PracticeSession alongside an optional MatchSession with strict mode isolation
 * and monotonic epoch guards against stale async strike callbacks.
 */
export function createSessionAdapter(
  options: SessionAdapterOptions = {},
): SessionAdapter {
  const baseSeed = options.seed ?? DEFAULT_BASE_SEED;
  const practiceSession: PracticeSession = createPracticeSession({
    seed: baseSeed,
    mode: options.practiceMode ?? "rule-break",
    preset: options.practicePreset ?? "standard",
    table: options.table,
    physics: options.physics,
    initialBalls: options.initialPracticeBalls,
    initialScores: options.initialPracticeScores,
  });

  let matchSession: MatchSession | null = null;
  let activeMode: AppSessionMode = "practice";
  let epoch = 0;
  let matchSeedSeq = 0;
  let practiceGuideline: GuidelineLevel =
    options.practiceGuideline ?? DEFAULT_GUIDELINE_LEVEL;
  let matchGuideline: MatchGuidelineLevel = sanitizeMatchGuidelineLevel(
    options.matchGuideline ?? DEFAULT_LOCAL_MATCH_CONFIG.guidelineLevel,
  );
  let lastMatchConfig: LocalMatchConfig = {
    ...DEFAULT_LOCAL_MATCH_CONFIG,
    guidelineLevel: matchGuideline,
  };

  const getView = (): UnifiedSessionView => {
    if (activeMode === "local-match" && matchSession !== null) {
      return buildMatchView(
        matchSession.getSnapshot(),
        epoch,
        lastMatchConfig,
        practiceGuideline,
        matchGuideline,
      );
    }
    return buildPracticeView(
      practiceSession.getSnapshot(),
      epoch,
      practiceGuideline,
      matchGuideline,
    );
  };

  const nextMatchSeed = (): number => {
    matchSeedSeq += 1;
    return baseSeed + matchSeedSeq * 1009;
  };

  return {
    getMode(): AppSessionMode {
      return activeMode;
    },
    getEpoch(): number {
      return epoch;
    },
    getView,
    getLastMatchConfig(): LocalMatchConfig {
      return lastMatchConfig;
    },
    getGuidelineLevel(): GuidelineLevel {
      return activeMode === "local-match" ? matchGuideline : practiceGuideline;
    },
    setGuidelineLevel(level: GuidelineLevel): GuidelineLevel {
      if (activeMode === "local-match") {
        matchGuideline = sanitizeMatchGuidelineLevel(level);
        lastMatchConfig = {
          ...lastMatchConfig,
          guidelineLevel: matchGuideline,
        };
        return matchGuideline;
      }
      practiceGuideline = level;
      return practiceGuideline;
    },
    cycleGuidelineLevel(): GuidelineLevel {
      if (activeMode === "local-match") {
        const idx = MATCH_GUIDELINE_LEVEL_OPTIONS.findIndex(
          (opt) => opt.value === matchGuideline,
        );
        const next =
          MATCH_GUIDELINE_LEVEL_OPTIONS[
            (idx + 1) % MATCH_GUIDELINE_LEVEL_OPTIONS.length
          ].value;
        matchGuideline = next;
        lastMatchConfig = {
          ...lastMatchConfig,
          guidelineLevel: next,
        };
        return next;
      }
      const idx = GUIDELINE_LEVEL_OPTIONS.findIndex(
        (opt) => opt.value === practiceGuideline,
      );
      const next =
        GUIDELINE_LEVEL_OPTIONS[(idx + 1) % GUIDELINE_LEVEL_OPTIONS.length]
          .value;
      practiceGuideline = next;
      return next;
    },

    startLocalMatch(
      config: LocalMatchConfig,
      overrides?: StartLocalMatchOverrides,
    ): UnifiedSessionView {
      const cleanConfig = sanitizeMatchConfig(config);
      lastMatchConfig = cleanConfig;
      matchGuideline = cleanConfig.guidelineLevel;
      const seed = overrides?.seed ?? nextMatchSeed();
      matchSession = createMatchSession({
        seed,
        playerNames: cleanConfig.playerNames,
        bestOf: cleanConfig.bestOf,
        openingChoice: cleanConfig.openingChoice,
        table: options.table,
        physics: options.physics,
        initialBalls: overrides?.initialBalls,
        initialScores: overrides?.initialScores,
      });
      activeMode = "local-match";
      epoch += 1;
      return getView();
    },
    exitMatchToPractice(): UnifiedSessionView {
      activeMode = "practice";
      matchSession = null;
      epoch += 1;
      return getView();
    },

    computeAimPreview(angleRad: number): AimPreview | null {
      if (activeMode === "local-match" && matchSession !== null) {
        return matchSession.computeAimPreview(angleRad);
      }
      return practiceSession.computeAimPreview(angleRad);
    },
    previewCueBallPlacement(x: number, y: number): CuePlacementPreview {
      if (activeMode === "local-match" && matchSession !== null) {
        return matchSession.previewCueBallPlacement(x, y);
      }
      return practiceSession.previewCueBallPlacement(x, y);
    },
    placeCueBall(x: number, y: number): boolean {
      if (activeMode === "local-match" && matchSession !== null) {
        return matchSession.placeCueBall(x, y);
      }
      return practiceSession.placeCueBall(x, y);
    },
    nominateColor(color: ColorBallKind): boolean {
      if (activeMode === "local-match" && matchSession !== null) {
        return matchSession.nominateColor(color);
      }
      return practiceSession.nominateColor(color);
    },
    nominateFreeBall(ballId: number): boolean {
      if (activeMode === "local-match" && matchSession !== null) {
        return matchSession.nominateFreeBall(ballId);
      }
      return practiceSession.nominateFreeBall(ballId);
    },

    applyStrike(shot: StrikeInput, expectedEpoch?: number): boolean {
      if (expectedEpoch !== undefined && expectedEpoch !== epoch) {
        return false;
      }
      const view = getView();
      if (
        !view.canStrike ||
        !Number.isFinite(shot.angleRad) ||
        !Number.isFinite(shot.power) ||
        shot.power <= 0
      ) {
        return false;
      }
      if (activeMode === "local-match" && matchSession !== null) {
        matchSession.strike(shot);
        return true;
      }
      practiceSession.strike(shot);
      return true;
    },
    step(dtSeconds: number, timeScale?: number): UnifiedSessionView {
      if (activeMode === "local-match" && matchSession !== null) {
        matchSession.step(dtSeconds, timeScale);
      } else {
        practiceSession.step(dtSeconds, timeScale);
      }
      return getView();
    },
    runUntilSettled(maxSimSeconds?: number): UnifiedSessionView {
      if (activeMode === "local-match" && matchSession !== null) {
        matchSession.runUntilSettled(maxSimSeconds);
      } else {
        practiceSession.runUntilSettled(maxSimSeconds);
      }
      return getView();
    },

    // Practice-only methods
    undo(): UndoResult | null {
      if (activeMode === "local-match") {
        return null;
      }
      const result = practiceSession.undo();
      if (result !== null) {
        epoch += 1;
      }
      return result;
    },
    previewBallPlacement(
      ballId: number,
      x: number,
      y: number,
    ): BallPlacementPreview | null {
      if (activeMode === "local-match") {
        return null;
      }
      return practiceSession.previewBallPlacement(ballId, x, y);
    },
    placeBall(ballId: number, x: number, y: number): boolean {
      if (activeMode === "local-match") {
        return false;
      }
      return practiceSession.placeBall(ballId, x, y);
    },
    setPracticeMode(mode: PracticeMode): UnifiedSessionView | null {
      if (activeMode === "local-match") {
        return null;
      }
      const prevMode = practiceSession.getSnapshot().rules.mode;
      practiceSession.setMode(mode);
      if (prevMode !== mode) {
        epoch += 1;
      }
      return getView();
    },
    loadPracticePreset(
      preset: RackPresetId,
      seed?: number,
    ): UnifiedSessionView | null {
      if (activeMode === "local-match") {
        return null;
      }
      practiceSession.loadPreset(preset, seed);
      epoch += 1;
      return getView();
    },
    resetPracticeRack(seed?: number): UnifiedSessionView | null {
      if (activeMode === "local-match") {
        return null;
      }
      practiceSession.resetRack(seed);
      epoch += 1;
      return getView();
    },
    resolvePracticeFoul(action: FoulDecisionAction): boolean {
      if (activeMode === "local-match") {
        return false;
      }
      const ok = practiceSession.resolveFoulDecision(action);
      if (ok && action === "miss") {
        epoch += 1;
      }
      return ok;
    },

    // Local-match-only methods
    chooseMatchFoulDecision(action: MatchFoulDecisionAction): boolean {
      if (activeMode !== "local-match" || matchSession === null) {
        return false;
      }
      const ok = matchSession.resolveFoulDecision(action);
      if (ok && action === "miss") {
        epoch += 1;
      }
      return ok;
    },
    concedeFrame(concedingSeat?: PlayerSeat): boolean {
      if (activeMode !== "local-match" || matchSession === null) {
        return false;
      }
      const ok = matchSession.concedeFrame(concedingSeat);
      if (ok) {
        epoch += 1;
      }
      return ok;
    },
    startNextFrame(): boolean {
      if (activeMode !== "local-match" || matchSession === null) {
        return false;
      }
      const ok = matchSession.startNextFrame();
      if (ok) {
        epoch += 1;
      }
      return ok;
    },
    restartMatch(seed?: number): UnifiedSessionView | null {
      if (activeMode !== "local-match" || matchSession === null) {
        return null;
      }
      matchSession.rematch(seed ?? nextMatchSeed());
      epoch += 1;
      return getView();
    },
  };
}
