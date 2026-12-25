import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  createSessionAdapter,
  type LocalMatchConfig,
  type SessionAdapter,
  type UnifiedSessionView,
} from "./app/sessionAdapter";
import type {
  OnlineShotStartEvent,
  OnlineStepReplayResult,
} from "./app/onlineBridge";
import { useOnlineMatch } from "./app/useOnlineMatch";
import { createSnookerSoundEngine, type SnookerSoundEngine } from "./audio/soundEngine";
import { ConfirmModal } from "./components/ConfirmModal";
import { CueTipControl } from "./components/CueTipControl";
import { MatchCornerScoreboards, MatchTopScoreBar } from "./components/MatchScoreHud";
import { MatchSetupModal } from "./components/MatchSetupModal";
import { MatchSummaryModal } from "./components/MatchSummaryModal";
import { OnlineLobbyModal } from "./components/OnlineLobbyModal";
import { ShortcutsHelpModal } from "./components/ShortcutsHelpModal";
import { computeAimPreview as computeCoreAimPreview } from "./core/aimPreview";
import { DEFAULT_PHYSICS_CONFIG, STANDARD_TABLE_DIMENSIONS } from "./core/config";
import { ESCAPE_DRILLS, getEscapeDrillById, isEscapeDrillId } from "./core/escapeDrills";
import { buildTableGeometry, type TableGeometry } from "./core/pockets";
import { RACK_PRESET_LABELS_ZH } from "./core/rack";
import {
  ballKindLabelZh,
  COLOR_LABELS_ZH,
  COLOR_ORDER_ASC,
  evaluateCueBallPlacement,
  findLegalTablePlacement,
  isBallLegalOn,
} from "./core/rules";
import {
  createShotReplayRecord,
  DEFAULT_REPLAY_SPEED,
  REPLAY_SPEEDS,
  ShotReplayPlayer,
  type ReplaySpeed,
  type ShotReplayRecord,
  type ShotReplayState,
} from "./core/shotReplay";
import type {
  BallOn,
  BallSnapshot,
  ColorBallKind,
  CueTipOffset,
  FoulDecisionAction,
  MatchFoulDecisionAction,
  PracticeMode,
  RackPresetId,
} from "./core/types";
import {
  AimController,
  DEFAULT_RADIANS_PER_PIXEL,
  computeInitialAimAngle,
  type AimState,
} from "./renderer3d/aimController";
import { BallRenderer, type CueBallStyle } from "./renderer3d/ballRenderer";
import {
  CameraController,
  type CameraControllerState,
  type CameraMode,
  type OrbitFocusMode,
  type PostShotCameraPolicy,
} from "./renderer3d/cameraController";
import {
  buildCrucibleArena,
  type BuiltCrucibleArena,
} from "./renderer3d/crucibleArena";
import {
  computeCueClearance,
  type CueObstacleSource,
} from "./renderer3d/cueClearance";
import {
  CueRenderer,
  computePullbackMeters,
  type CueStrikePose,
} from "./renderer3d/cueRenderer";
import {
  GUIDELINE_LEVEL_OPTIONS,
  Guideline3D,
  MATCH_GUIDELINE_LEVEL_OPTIONS,
  loadSavedGuidelineLevel,
  loadSavedShowShotTrail,
  resolveGuidelinePolicy,
  resolveStunGuideForLevel,
  saveGuidelineLevel,
  saveShowShotTrail,
  type GuidelineLevel,
} from "./renderer3d/guideline3d";
import {
  QUALITY_TIER_OPTIONS,
  getQualityProfile,
  loadSavedQualityTier,
  saveQualityTier,
  type QualityTier,
} from "./renderer3d/qualityProfile";
import { SceneManager } from "./renderer3d/sceneManager";
import {
  buildSnookerTable,
  RAIL_OUTER_MARGIN_METERS,
  type BuiltTable3D,
} from "./renderer3d/tableBuilder";
import {
  clientPointToNdc,
  pickBallAtRay,
  raycastTablePlane,
} from "./renderer3d/tableRaycaster";

const DRAG_THRESHOLD_PX = 6;
const DEFAULT_SEED = 42;
const FAST_FORWARD_SCALE = 3;
const REPLAY_UI_SYNC_INTERVAL_SEC = 1 / 30;
const TURN_TOAST_DURATION_MS = 2400;

type ConfirmActionKind = "concede" | "exit-match" | null;

interface ResetTurnOptions {
  readonly recomputeAim?: boolean;
  readonly resetDropState?: boolean;
  readonly resetShotControls?: boolean;
  readonly updateLocalViewState?: boolean;
}

interface ReplayUiState {
  readonly isPlaying: boolean;
  readonly isFinished: boolean;
  readonly speed: ReplaySpeed;
  readonly currentTime: number;
  readonly totalDuration: number;
  readonly progress: number;
}

function toReplayUiState(state: ShotReplayState): ReplayUiState {
  return {
    isPlaying: state.isPlaying,
    isFinished: state.isFinished,
    speed: state.speed,
    currentTime: state.currentTime,
    totalDuration: state.totalDuration,
    progress: state.progress,
  };
}

function formatReplayTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return `${safe.toFixed(2)}s`;
}

interface CueClearanceUiState {
  readonly minTipY: number;
  readonly elevationDeg: number;
  readonly blockedBy: CueObstacleSource;
}

const DEFAULT_CUE_CLEARANCE_UI: CueClearanceUiState = {
  minTipY: -1,
  elevationDeg: 1.8,
  blockedBy: "none",
};

const PRACTICE_PRESETS: readonly RackPresetId[] = [
  "standard",
  "snake-clearance",
  "black-spot-break",
  "long-pot-screw",
];

const CAMERA_MODE_OPTIONS: readonly { readonly id: CameraMode; readonly label: string }[] = [
  { id: "cue-line", label: "1 贴杆" },
  { id: "orbit", label: "2 环绕" },
  { id: "top-down", label: "3 顶视" },
];

interface GhostPlacementState {
  readonly ballId: number;
  readonly coreX: number;
  readonly coreY: number;
  readonly isValid: boolean;
  readonly visible: boolean;
}

interface PointerSession {
  readonly pointerId: number;
  readonly button: number;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  lastY: number;
  dragging: boolean;
  readonly startAimAngle: number;
  readonly startPower: number;
  readonly pickedBallId: number | null;
  readonly isPowerPull: boolean;
  readonly isOrbitDrag: boolean;
  readonly isEyeDrag: boolean;
  restoredAimForOrbit: boolean;
}

function getPaceLabel(power: number): string {
  if (power < 0.2) return "轻推";
  if (power < 0.38) return "小力";
  if (power < 0.58) return "中力";
  if (power < 0.76) return "较重";
  if (power < 0.92) return "重杆";
  return "满力";
}

function describeBallOn(
  ballOn: BallOn,
  nominatedColor: ColorBallKind | null,
  isFreeBallActive: boolean,
  isRespottedBlack: boolean,
): { readonly text: string; readonly dotClass: string } {
  if (isRespottedBlack) {
    return { text: "争黑决胜", dotClass: "black" };
  }
  if (isFreeBallActive) {
    return {
      text: nominatedColor ? `自由球 · ${COLOR_LABELS_ZH[nominatedColor]}` : "自由球 · 请指定",
      dotClass: nominatedColor ?? "any-color",
    };
  }
  if (ballOn.kind === "red") {
    return { text: "目标：红球", dotClass: "red" };
  }
  if (ballOn.kind === "any-color") {
    return {
      text: nominatedColor ? `目标：${COLOR_LABELS_ZH[nominatedColor]}` : "目标：任意彩球",
      dotClass: nominatedColor ?? "any-color",
    };
  }
  return { text: `目标：${COLOR_LABELS_ZH[ballOn.color]}`, dotClass: ballOn.color };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tag = target.tagName;
  if (tag === "INPUT") {
    return (target as HTMLInputElement).type !== "range";
  }
  return tag === "TEXTAREA" || tag === "SELECT";
}

function getDynamicHint(
  view: UnifiedSessionView,
  cameraMode: CameraMode,
  lockState: AimState["lockState"],
  fastForwarding: boolean,
  isPointerLocked: boolean,
  isThrusting: boolean,
): string {
  if (isThrusting) {
    return "出杆击球中...";
  }
  if (view.phase === "SIMULATING") {
    return fastForwarding
      ? "快进模拟中（3x）· 松开 F 恢复常速"
      : "球体运行中 · 按住 F 3x 快进 · 1/2/3 切换机位";
  }
  if (view.isOnline && !view.isMyTurn) {
    if (view.phase === "FRAME_OVER") {
      return "本局已结束 · 请在战报弹窗点击就绪等待对手";
    }
    if (view.phase === "MATCH_OVER") {
      return "整场比赛已结束 · 请在终场战报选择再来一场或离开房间";
    }
    const actorName =
      view.match?.players[view.activeActorSeat ?? view.match.activeSeat]?.name ?? "对手";
    if (view.phase === "PLACING_CUE_BALL") {
      return `观战中 · 等待 ${actorName} 在 D 区放置母球（可自由切换 1/2/3 机位）`;
    }
    if (view.phase === "FOUL_DECISION") {
      return `观战中 · 等待 ${actorName} 进行犯规决策`;
    }
    return `观战中 · ${actorName} 正在瞄准（可自由切换 1/2/3 机位、V 俯视小窗、R 慢放上一杆）`;
  }
  if (view.phase === "PLACING_CUE_BALL") {
    if (view.isMatch && view.match) {
      const actor = view.match.players[view.activeActorSeat ?? view.match.activeSeat];
      return `${actor.name} D 区摆球：移动鼠标预览位置，合法（绿）时左击放置母球`;
    }
    return view.cuePlacementArea === "d-zone"
      ? "D 区摆球：移动鼠标预览位置，合法（绿）时左击放置母球"
      : "自由摆球：移动鼠标至合法（绿）位置，左击放置母球";
  }
  if (view.phase === "FOUL_DECISION") {
    if (view.isMatch && view.match?.pendingFoulDecision) {
      const decider = view.match.players[view.match.pendingFoulDecision.decisionSeat];
      return `犯规决策 · 请由 ${decider.name} 选择接手打、让对方重打、Miss 或自由球`;
    }
    return "发生犯规 · 请在上方决策卡片选择继续、Miss 或自由球";
  }
  if (view.phase === "FRAME_OVER") {
    return view.isMatch
      ? "本局已结束 · 请在战报弹窗选择开始下一局或返回练球"
      : "本局已结束 · 点击「再来一局」重新开球";
  }
  if (view.phase === "MATCH_OVER") {
    return "整场比赛已结束 · 请在终场战报选择再来一场或返回练球";
  }
  if (view.needsFreeBallPick) {
    return "自由球激活 · 请先在上方指定一颗自由球";
  }
  if (cameraMode === "cue-line") {
    return lockState === "unlocked"
      ? isPointerLocked
        ? "1:1 瞄准中（Shift 精调 · 滚轮调眼高）· 左键锁定出杆角度并显示光标 · Esc 唤出光标"
        : "点击画布中央隐藏光标并 1:1 瞄准（360° 无限转动）· 滚轮调眼高"
      : "左拖拉杆调力（松手不出杆）· 左击/Space 出杆 · 右击/Esc 解锁";
  }
  if (cameraMode === "orbit") {
    return lockState === "unlocked"
      ? "悬停台面瞄准 · 左击锁定 · 拖拽环绕观察 · 滚轮缩放"
      : "方向已锁定 · 拖拽环绕检查走位 · 左击/Space 出杆 · 右击/Esc 解锁";
  }
  return lockState === "unlocked"
    ? "悬停台面瞄准（Shift 精调）· 左击锁定 · 滚轮缩放"
    : "左拖拉杆调力（松手不出杆）· 左击/Space 出杆 · 右击/Esc 解锁";
}

function getCueBall(balls: readonly BallSnapshot[]): BallSnapshot | null {
  return balls.find((b) => b.kind === "cue") ?? null;
}

function computeOneToOneRadiansPerPixel(
  camera: THREE.PerspectiveCamera,
  canvasWidthPx: number,
): number {
  if (!Number.isFinite(canvasWidthPx) || canvasWidthPx <= 0) {
    return DEFAULT_RADIANS_PER_PIXEL;
  }
  const vFovRad = THREE.MathUtils.degToRad(camera.fov);
  const hFovRad = 2 * Math.atan(Math.tan(vFovRad * 0.5) * camera.aspect);
  return hFovRad / canvasWidthPx;
}

export function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const pipViewportRef = useRef<HTMLDivElement | null>(null);

  const adapterRef = useRef<SessionAdapter | null>(null);
  if (!adapterRef.current) {
    adapterRef.current = createSessionAdapter({
      seed: DEFAULT_SEED,
      practiceMode: "rule-break",
      practicePreset: "standard",
      practiceGuideline: loadSavedGuidelineLevel(),
    });
  }
  const geometryRef = useRef<TableGeometry | null>(null);
  const sceneManagerRef = useRef<SceneManager | null>(null);
  const builtTableRef = useRef<BuiltTable3D | null>(null);
  const crucibleArenaRef = useRef<BuiltCrucibleArena | null>(null);
  const ballRendererRef = useRef<BallRenderer | null>(null);
  const guidelineRef = useRef<Guideline3D | null>(null);
  const cueRendererRef = useRef<CueRenderer | null>(null);
  const cameraControllerRef = useRef<CameraController | null>(null);
  const aimControllerRef = useRef<AimController | null>(null);
  const soundEngineRef = useRef<SnookerSoundEngine | null>(null);

  const [view, setView] = useState<UnifiedSessionView>(() =>
    adapterRef.current!.getView(),
  );
  const viewRef = useRef<UnifiedSessionView>(view);
  const ghostRef = useRef<GhostPlacementState | null>(null);
  const pointerSessionRef = useRef<PointerSession | null>(null);
  const shiftDownRef = useRef<boolean>(false);
  const cancelPointerSessionRef = useRef<(() => void) | null>(null);
  const pointerLockedRef = useRef<boolean>(false);
  const pointerLockSkipEventsRef = useRef<number>(0);
  const drawerOpenRef = useRef<boolean>(false);
  const requestPointerLockRef = useRef<(() => void) | null>(null);
  const exitPointerLockRef = useRef<(() => void) | null>(null);
  const fastForwardRef = useRef<boolean>(false);
  const audioUnlockedRef = useRef<boolean>(false);
  const volumeRef = useRef<number>(0.75);
  const mutedRef = useRef<boolean>(false);
  const showShotPipRef = useRef<boolean>(true);
  const strikeThrustingRef = useRef<boolean>(false);
  const isDraggingBallRef = useRef<boolean>(false);
  const aimDistanceRef = useRef<number | null>(null);
  const lastReplayRecordRef = useRef<ShotReplayRecord | null>(null);
  const replayPlayerRef = useRef<ShotReplayPlayer | null>(null);
  const isReplayActiveRef = useRef<boolean>(false);
  const preReplayCameraStateRef = useRef<CameraControllerState | null>(null);
  const replayUiSyncAccumRef = useRef<number>(0);
  const lastReplayUiMetaRef = useRef<{
    isPlaying: boolean;
    isFinished: boolean;
    speed: ReplaySpeed;
  }>({
    isPlaying: false,
    isFinished: true,
    speed: DEFAULT_REPLAY_SPEED,
  });
  const helpOpenRef = useRef<boolean>(false);
  const setupOpenRef = useRef<boolean>(false);
  const lobbyOpenRef = useRef<boolean>(false);
  const confirmActionRef = useRef<ConfirmActionKind>(null);
  const fullModalOpenRef = useRef<boolean>(false);
  const turnToastTimerRef = useRef<number | null>(null);
  const spectateAngleRef = useRef<number | null>(null);
  const onlineBridgeRef = useRef<ReturnType<typeof useOnlineMatch>["bridge"] | null>(null);
  const onlineExitReplayRef = useRef<() => void>(() => {});
  const onlineResetTurnControlsRef = useRef<
    (nextView: UnifiedSessionView, options?: ResetTurnOptions) => void
  >(() => {});
  const onlineRefreshAimGuideRef = useRef<() => void>(() => {});
  const onlineCloseLobbyRef = useRef<() => void>(() => {});
  const onlineSyncCameraUiRef = useRef<() => void>(() => {});
  const onlineClearReplayRecordRef = useRef<() => void>(() => {});
  const onlineClearTurnToastRef = useRef<() => void>(() => {});
  const onlineShowTurnSwitchToastRef = useRef<(name: string) => void>(() => {});
  const onlineUnlockAudioRef = useRef<() => void>(() => {});
  const onlineOnShotStartedRef = useRef<(event: OnlineShotStartEvent) => void>(() => {});
  const onlineOnAbortThrustRef = useRef<() => void>(() => {});
  const onlineOnReplaySettledRef = useRef<(result: OnlineStepReplayResult) => void>(() => {});
  const onlineOnFatalSessionErrorRef = useRef<(code: string, message: string) => void>(() => {});

  const [aimState, setAimState] = useState<AimState>(() => ({
    angleRad: 0,
    power: 0.5,
    tipOffset: { x: 0, y: 0 },
    lockState: "unlocked",
    isPullingPower: false,
  }));
  const [cameraMode, setCameraMode] = useState<CameraMode>("cue-line");
  const [postShotPolicy, setPostShotPolicy] = useState<PostShotCameraPolicy>("keep-eye");
  const [showShotPip, setShowShotPip] = useState<boolean>(true);
  const [guidelineLevel, setGuidelineLevel] = useState<GuidelineLevel>(() =>
    adapterRef.current!.getGuidelineLevel(),
  );
  const guidelineLevelRef = useRef<GuidelineLevel>(guidelineLevel);
  guidelineLevelRef.current = guidelineLevel;
  const [showShotTrail, setShowShotTrail] = useState<boolean>(() =>
    loadSavedShowShotTrail(),
  );
  const showShotTrailRef = useRef<boolean>(showShotTrail);
  showShotTrailRef.current = showShotTrail;
  const [strikeThrusting, setStrikeThrusting] = useState<boolean>(false);
  const [isDraggingBall, setIsDraggingBall] = useState<boolean>(false);
  const [aimDistanceMeters, setAimDistanceMeters] = useState<number | null>(null);
  const [orbitFocus, setOrbitFocus] = useState<OrbitFocusMode>("table");
  const [eyeHeightMeters, setEyeHeightMeters] = useState<number>(0.24);
  const [railClearanceActive, setRailClearanceActive] = useState<boolean>(false);
  const [cueStyle, setCueStyle] = useState<CueBallStyle>("pro-cup");
  const [qualityTier, setQualityTier] = useState<QualityTier>(() =>
    loadSavedQualityTier(),
  );
  const qualityTierRef = useRef<QualityTier>(qualityTier);
  qualityTierRef.current = qualityTier;
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  drawerOpenRef.current = drawerOpen;
  const [helpOpen, setHelpOpen] = useState<boolean>(false);
  helpOpenRef.current = helpOpen;
  const [setupOpen, setSetupOpen] = useState<boolean>(false);
  setupOpenRef.current = setupOpen;
  const [confirmAction, setConfirmAction] = useState<ConfirmActionKind>(null);
  confirmActionRef.current = confirmAction;
  const [hasReplayRecord, setHasReplayRecord] = useState<boolean>(false);
  const [isReplayActive, setIsReplayActive] = useState<boolean>(false);
  isReplayActiveRef.current = isReplayActive;
  const [replayUi, setReplayUi] = useState<ReplayUiState | null>(null);
  const [muted, setMuted] = useState<boolean>(false);
  const [volume, setVolume] = useState<number>(0.75);
  const [fastForwarding, setFastForwarding] = useState<boolean>(false);
  const [showOutcomeToast, setShowOutcomeToast] = useState<boolean>(false);
  const [turnToastText, setTurnToastText] = useState<string | null>(null);
  const [onlineNotice, setOnlineNotice] = useState<string | null>(null);
  const [isPointerLocked, setIsPointerLocked] = useState<boolean>(false);
  const [cueClearanceUi, setCueClearanceUi] =
    useState<CueClearanceUiState>(DEFAULT_CUE_CLEARANCE_UI);
  const cueClearanceUiRef = useRef<CueClearanceUiState>(DEFAULT_CUE_CLEARANCE_UI);

  const online = useOnlineMatch(view.practiceGuideline, {
    onShotStarted: (event) => {
      onlineOnShotStartedRef.current(event);
    },
    onAbortThrust: () => {
      onlineOnAbortThrustRef.current();
    },
    onRoomApplied: (room, meta) => {
      const bridge = onlineBridgeRef.current;
      if (!bridge) return;
      const nextView = bridge.getUnifiedView(adapterRef.current!.getView().practiceGuideline);
      if (!nextView) return;
      if (meta.frameChanged || meta.conceded) {
        onlineExitReplayRef.current();
        cueRendererRef.current?.cancelAnimation();
        strikeThrustingRef.current = false;
        setStrikeThrusting(false);
        guidelineRef.current?.invalidateTrailCache();
        onlineClearReplayRecordRef.current();
        onlineClearTurnToastRef.current();
        setShowOutcomeToast(false);
        setOnlineNotice(null);
        cameraControllerRef.current?.notifyShotSettled();
        spectateAngleRef.current = null;
        onlineResetTurnControlsRef.current(nextView, {
          recomputeAim: nextView.phase === "AIMING",
          resetDropState: meta.frameChanged,
          updateLocalViewState: false,
        });
        onlineSyncCameraUiRef.current();
        return;
      }
      if (room.status === "playing") {
        setOnlineNotice(null);
        viewRef.current = nextView;
        if (guidelineLevelRef.current !== nextView.guidelineLevel) {
          guidelineLevelRef.current = nextView.guidelineLevel;
        }
        ballRendererRef.current?.sync(nextView.balls, 0);
        if (meta.resetAim) {
          exitPointerLockRef.current?.();
          cancelPointerSessionRef.current?.();
          ghostRef.current = null;
          if (nextView.phase === "AIMING" && nextView.isMyTurn) {
            const aim = aimControllerRef.current;
            if (aim) {
              aim.resetAfterShot();
              aim.forceSetAngle(computeInitialAimAngle(nextView));
              setAimState(aim.getState());
            }
          }
          spectateAngleRef.current = null;
        }
        onlineRefreshAimGuideRef.current();
      }
    },
    onReplaySettled: (result) => {
      onlineOnReplaySettledRef.current(result);
    },
    onFatalSessionError: (code, message) => {
      onlineOnFatalSessionErrorRef.current(code, message);
    },
  });
  onlineBridgeRef.current = online.bridge;
  lobbyOpenRef.current = online.isLobbyOpen || online.waitingRoom !== null;

  const effectiveView = online.activeView ?? view;
  const effectiveGuidelineLevel = effectiveView.isOnline
    ? effectiveView.guidelineLevel
    : guidelineLevel;
  guidelineLevelRef.current = effectiveGuidelineLevel;
  viewRef.current = effectiveView;

  fullModalOpenRef.current =
    setupOpen ||
    online.isLobbyOpen ||
    online.waitingRoom !== null ||
    confirmAction !== null ||
    helpOpen ||
    (effectiveView.isMatch && effectiveView.isFrameEnded && !isReplayActive);

  const clearTurnToast = useCallback((): void => {
    if (turnToastTimerRef.current !== null) {
      window.clearTimeout(turnToastTimerRef.current);
      turnToastTimerRef.current = null;
    }
    setTurnToastText(null);
  }, []);

  const showTurnSwitchToast = useCallback(
    (nextPlayerName: string): void => {
      if (turnToastTimerRef.current !== null) {
        window.clearTimeout(turnToastTimerRef.current);
      }
      setTurnToastText(`换手 · 轮到 ${nextPlayerName} 击球`);
      turnToastTimerRef.current = window.setTimeout(() => {
        turnToastTimerRef.current = null;
        setTurnToastText(null);
      }, TURN_TOAST_DURATION_MS);
    },
    [],
  );

  const syncCueClearanceUi = useCallback((next: CueClearanceUiState): void => {
    const prev = cueClearanceUiRef.current;
    if (
      Math.abs(next.minTipY - prev.minTipY) > 0.01 ||
      Math.abs(next.elevationDeg - prev.elevationDeg) > 0.25 ||
      next.blockedBy !== prev.blockedBy
    ) {
      cueClearanceUiRef.current = next;
      setCueClearanceUi(next);
    }
  }, []);

  const unlockAudio = useCallback((): void => {
    if (!audioUnlockedRef.current) {
      audioUnlockedRef.current = true;
      soundEngineRef.current?.unlock();
    }
  }, []);

  const syncAimUi = useCallback((): void => {
    const aim = aimControllerRef.current;
    if (aim) {
      setAimState(aim.getState());
    }
  }, []);

  const syncCameraUi = useCallback((): void => {
    const cam = cameraControllerRef.current;
    if (cam) {
      const state = cam.getState();
      setCameraMode(state.mode);
      setPostShotPolicy(state.postShotPolicy);
      setOrbitFocus(state.orbitFocus);
      setEyeHeightMeters(state.eyeHeight);
      setRailClearanceActive(state.railClearanceActive);
    }
  }, []);

  const syncAimDistanceUi = useCallback((nextDist: number | null): void => {
    const prev = aimDistanceRef.current;
    if (nextDist === null && prev === null) {
      return;
    }
    if (
      nextDist === null ||
      prev === null ||
      Math.abs(nextDist - prev) > 0.002
    ) {
      aimDistanceRef.current = nextDist;
      setAimDistanceMeters(nextDist);
    }
  }, []);

  const refreshAimGuide = useCallback((): void => {
    const guideline = guidelineRef.current;
    const cueRenderer = cueRendererRef.current;
    const adapter = adapterRef.current;
    const geometry = geometryRef.current;
    const curView = viewRef.current;
    const aim = aimControllerRef.current;
    if (!guideline || !cueRenderer || !adapter || !curView || !aim) {
      return;
    }

    const thrusting = strikeThrustingRef.current || cueRenderer.isThrusting();
    const cueBall = getCueBall(curView.balls);
    const isSpectatingOnline = curView.isOnline && !curView.isMyTurn;
    const onlineBridge = onlineBridgeRef.current;

    if (isSpectatingOnline && onlineBridge) {
      const oppAim = onlineBridge.getOpponentAim();
      const oppPlace = onlineBridge.getOpponentPlacement();
      const isOppAiming =
        curView.phase === "AIMING" &&
        cueBall !== null &&
        !cueBall.potted &&
        oppAim !== null;
      const isOppPlacing =
        curView.phase === "PLACING_CUE_BALL" && oppPlace !== null;

      let spectateGhost: GhostPlacementState | null = null;
      if (isOppPlacing && oppPlace) {
        const preview = evaluateCueBallPlacement(
          oppPlace.x,
          oppPlace.y,
          curView.balls,
          curView.table,
        );
        spectateGhost = {
          ballId: 0,
          coreX: preview.x,
          coreY: preview.y,
          isValid: preview.isValid,
          visible: true,
        };
      }

      if (isOppAiming && cueBall && oppAim) {
        const renderAngle = spectateAngleRef.current ?? oppAim.angleRad;
        spectateAngleRef.current = renderAngle;
        const oppLockState = oppAim.isLocked ? "locked" : "unlocked";
        const pullbackMeters = computePullbackMeters(oppAim.power, oppLockState);
        const clearance = computeCueClearance({
          cueBall,
          aimAngleRad: renderAngle,
          balls: curView.balls,
          table: curView.table,
          tipOffset: oppAim.tipOffset,
          maxTipOffsetRatio: curView.physics.maxTipOffsetRatio,
          pullbackMeters,
        });
        const preview = geometry
          ? computeCoreAimPreview(
              curView.balls.map((b) => ({ ...b, quat: { ...b.quat } })),
              renderAngle,
              curView.table,
              geometry,
            )
          : null;
        syncAimDistanceUi(
          preview && preview.hit.kind === "ball" ? preview.travelDistance : null,
        );
        guideline.update({
          level: curView.guidelineLevel,
          competitive: true,
          phase: curView.phase,
          activePreset: null,
          cuePlacementArea: curView.cuePlacementArea,
          balls: curView.balls,
          cueBall,
          aimAngleRad: renderAngle,
          power: oppAim.power,
          tipOffset: clearance.clampedTipOffset,
          lockState: oppLockState,
          aimPreview: preview,
          lastShotTrail: curView.lastShotTrail,
          showShotTrail: showShotTrailRef.current,
          shotCount: curView.shotCount,
          isDraggingBall: false,
          isThrusting: thrusting,
          ghostPlacement: null,
        });
        if (!cueRenderer.isAnimatingStrike()) {
          const maxOffsetMeters =
            curView.table.ballRadius * curView.physics.maxTipOffsetRatio;
          const yTipMeters =
            curView.table.ballRadius + clearance.clampedTipOffset.y * maxOffsetMeters;
          cueRenderer.setAimPose({
            cueBallX: cueBall.x,
            cueBallY: cueBall.y,
            aimAngleRad: renderAngle,
            power: oppAim.power,
            tipOffset: clearance.clampedTipOffset,
            lockState: oppLockState,
            elevationRad: clearance.elevationRad,
            yTipMeters,
          });
        }
        syncCueClearanceUi({
          minTipY: clearance.minTipY,
          elevationDeg: clearance.elevationDeg,
          blockedBy: clearance.blockedBy,
        });
        return;
      }

      // Opponent is placing or idle/deciding
      spectateAngleRef.current = null;
      syncAimDistanceUi(null);
      syncCueClearanceUi(DEFAULT_CUE_CLEARANCE_UI);
      guideline.update({
        level: curView.guidelineLevel,
        competitive: true,
        phase: curView.phase,
        activePreset: null,
        cuePlacementArea: curView.cuePlacementArea,
        balls: curView.balls,
        cueBall,
        aimAngleRad: 0,
        power: 0,
        tipOffset: { x: 0, y: 0 },
        lockState: "unlocked",
        aimPreview: null,
        lastShotTrail: curView.lastShotTrail,
        showShotTrail: showShotTrailRef.current,
        shotCount: curView.shotCount,
        isDraggingBall: false,
        isThrusting: thrusting,
        ghostPlacement: spectateGhost,
      });
      if (!cueRenderer.isAnimatingStrike()) {
        cueRenderer.setAimPose(null);
      }
      return;
    }

    const curAim = aim.getState();
    const isAimingCue =
      curView.phase === "AIMING" && cueBall !== null && !cueBall.potted;
    let effectiveTipOffset = curAim.tipOffset;
    let cueElevationRad = 1.8 * (Math.PI / 180);

    if (isAimingCue && cueBall) {
      const pullbackMeters = computePullbackMeters(curAim.power, curAim.lockState);
      const clearance = computeCueClearance({
        cueBall,
        aimAngleRad: curAim.angleRad,
        balls: curView.balls,
        table: curView.table,
        tipOffset: curAim.tipOffset,
        maxTipOffsetRatio: curView.physics.maxTipOffsetRatio,
        pullbackMeters,
      });
      cueElevationRad = clearance.elevationRad;
      effectiveTipOffset = clearance.clampedTipOffset;
      if (
        !thrusting &&
        (Math.abs(effectiveTipOffset.x - curAim.tipOffset.x) > 1e-4 ||
          Math.abs(effectiveTipOffset.y - curAim.tipOffset.y) > 1e-4)
      ) {
        aim.setTipOffset(effectiveTipOffset);
        syncAimUi();
      }
      syncCueClearanceUi({
        minTipY: clearance.minTipY,
        elevationDeg: clearance.elevationDeg,
        blockedBy: clearance.blockedBy,
      });
    } else {
      syncCueClearanceUi(DEFAULT_CUE_CLEARANCE_UI);
    }

    const preview =
      isAimingCue && cueBall
        ? curView.isOnline && geometry
          ? computeCoreAimPreview(
              curView.balls.map((b) => ({ ...b, quat: { ...b.quat } })),
              curAim.angleRad,
              curView.table,
              geometry,
            )
          : adapter.computeAimPreview(curAim.angleRad)
        : null;

    syncAimDistanceUi(
      preview && preview.hit.kind === "ball" ? preview.travelDistance : null,
    );

    guideline.update({
      level: guidelineLevelRef.current,
      competitive: curView.isMatch,
      phase: curView.phase,
      activePreset: curView.activePreset,
      cuePlacementArea: curView.cuePlacementArea,
      balls: curView.balls,
      cueBall,
      aimAngleRad: curAim.angleRad,
      power: curAim.power,
      tipOffset: effectiveTipOffset,
      lockState: curAim.lockState,
      aimPreview: preview,
      lastShotTrail: curView.lastShotTrail,
      showShotTrail: showShotTrailRef.current,
      shotCount: curView.shotCount,
      isDraggingBall: isDraggingBallRef.current,
      isThrusting: thrusting,
      ghostPlacement: ghostRef.current,
    });

    if (!cueRenderer.isAnimatingStrike()) {
      const showCue = isAimingCue && cueBall !== null && !(ghostRef.current?.visible);
      if (showCue && cueBall) {
        const maxOffsetMeters = curView.table.ballRadius * curView.physics.maxTipOffsetRatio;
        const yTipMeters = curView.table.ballRadius + effectiveTipOffset.y * maxOffsetMeters;
        cueRenderer.setAimPose({
          cueBallX: cueBall.x,
          cueBallY: cueBall.y,
          aimAngleRad: curAim.angleRad,
          power: curAim.power,
          tipOffset: effectiveTipOffset,
          lockState: curAim.lockState,
          elevationRad: cueElevationRad,
          yTipMeters,
        });
      } else {
        cueRenderer.setAimPose(null);
      }
    }
  }, [syncAimDistanceUi, syncAimUi, syncCueClearanceUi]);

  const commitView = useCallback(
    (nextView: UnifiedSessionView, resetAimAngle = false): void => {
      viewRef.current = nextView;
      setView(nextView);
      if (guidelineLevelRef.current !== nextView.guidelineLevel) {
        guidelineLevelRef.current = nextView.guidelineLevel;
        setGuidelineLevel(nextView.guidelineLevel);
      }
      if (nextView.phase !== "AIMING") {
        exitPointerLockRef.current?.();
      }
      if (resetAimAngle && aimControllerRef.current) {
        const angle = computeInitialAimAngle(nextView);
        aimControllerRef.current.forceSetAngle(angle);
        aimControllerRef.current.unlock();
        syncAimUi();
      }
      refreshAimGuide();
    },
    [refreshAimGuide, syncAimUi],
  );

  const resetTurnControls = useCallback(
    (nextView: UnifiedSessionView, options: ResetTurnOptions = {}): void => {
      const {
        recomputeAim = true,
        resetDropState = false,
        resetShotControls = true,
        updateLocalViewState = true,
      } = options;
      exitPointerLockRef.current?.();
      cancelPointerSessionRef.current?.();
      ghostRef.current = null;
      if (resetDropState) {
        ballRendererRef.current?.resetDropState();
      }
      ballRendererRef.current?.sync(nextView.balls, 0);

      const aim = aimControllerRef.current;
      if (aim) {
        if (resetShotControls) {
          aim.resetAfterShot();
        } else {
          aim.unlock();
        }
        if (recomputeAim && nextView.balls.some((b) => b.kind === "cue" && !b.potted)) {
          aim.forceSetAngle(computeInitialAimAngle(nextView));
        }
      }

      viewRef.current = nextView;
      if (updateLocalViewState) {
        setView(nextView);
        if (guidelineLevelRef.current !== nextView.guidelineLevel) {
          guidelineLevelRef.current = nextView.guidelineLevel;
          setGuidelineLevel(nextView.guidelineLevel);
        }
      } else {
        guidelineLevelRef.current = nextView.guidelineLevel;
      }
      syncAimUi();
      refreshAimGuide();
    },
    [refreshAimGuide, syncAimUi],
  );

  const performStrike = useCallback((): void => {
    const adapter = adapterRef.current;
    const aim = aimControllerRef.current;
    const cueRenderer = cueRendererRef.current;
    const curView = viewRef.current;
    if (!adapter || !aim || !cueRenderer || !curView.canStrike) {
      return;
    }
    if (strikeThrustingRef.current || cueRenderer.isThrusting()) {
      return;
    }

    const curAimForStrike = aim.getState();
    const cueBallForStrike = getCueBall(curView.balls);
    if (!cueBallForStrike || cueBallForStrike.potted) {
      return;
    }

    const strikeClearance = computeCueClearance({
      cueBall: cueBallForStrike,
      aimAngleRad: curAimForStrike.angleRad,
      balls: curView.balls,
      table: curView.table,
      tipOffset: curAimForStrike.tipOffset,
      maxTipOffsetRatio: curView.physics.maxTipOffsetRatio,
      pullbackMeters: computePullbackMeters(
        curAimForStrike.power,
        curAimForStrike.lockState,
      ),
    });
    if (
      Math.abs(strikeClearance.clampedTipOffset.x - curAimForStrike.tipOffset.x) > 1e-4 ||
      Math.abs(strikeClearance.clampedTipOffset.y - curAimForStrike.tipOffset.y) > 1e-4
    ) {
      aim.setTipOffset(strikeClearance.clampedTipOffset);
      syncAimUi();
    }
    syncCueClearanceUi({
      minTipY: strikeClearance.minTipY,
      elevationDeg: strikeClearance.elevationDeg,
      blockedBy: strikeClearance.blockedBy,
    });

    const strikeInput = aim.buildStrikeInput(
      curView.isCompetitive &&
        !curView.isFreeBallActive &&
        curView.ballOn.kind === "any-color" &&
        curView.nominationSource === "manual" &&
        curView.nominatedColor
        ? curView.nominatedColor
        : undefined,
    );
    if (!strikeInput) {
      return;
    }

    // Online authoritative mode: ONLY send strike packet; never jumpstart local animation or physics!
    if (curView.isOnline) {
      const bridge = onlineBridgeRef.current;
      if (!bridge) {
        return;
      }
      unlockAudio();
      cancelPointerSessionRef.current?.();
      exitPointerLockRef.current?.();
      clearTurnToast();
      setShowOutcomeToast(false);
      bridge.sendStrike({ ...strikeInput, elevationRad: 0 });
      return;
    }

    const tipOffset = strikeInput.tipOffset ?? { x: 0, y: 0 };
    const maxOffsetMeters = curView.table.ballRadius * curView.physics.maxTipOffsetRatio;
    const frozenPose: CueStrikePose = {
      cueBallX: cueBallForStrike.x,
      cueBallY: cueBallForStrike.y,
      aimAngleRad: strikeInput.angleRad,
      power: strikeInput.power,
      tipOffset,
      lockState: curAimForStrike.lockState,
      elevationRad: strikeClearance.elevationRad,
      yTipMeters: curView.table.ballRadius + tipOffset.y * maxOffsetMeters,
    };

    const strikeEpoch = adapter.getEpoch();
    unlockAudio();
    cancelPointerSessionRef.current?.();
    exitPointerLockRef.current?.();
    clearTurnToast();
    setShowOutcomeToast(false);
    ghostRef.current = null;

    const started = cueRenderer.startStrike(frozenPose, () => {
      strikeThrustingRef.current = false;
      setStrikeThrusting(false);

      const liveAdapter = adapterRef.current;
      if (!liveAdapter || liveAdapter.getEpoch() !== strikeEpoch) {
        return;
      }
      const preStrikeView = liveAdapter.getView();
      const applied = liveAdapter.applyStrike(strikeInput, strikeEpoch);
      if (!applied) {
        return;
      }
      lastReplayRecordRef.current = createShotReplayRecord(
        preStrikeView.balls,
        strikeInput,
        preStrikeView.table,
        preStrikeView.physics,
      );
      setHasReplayRecord(true);
      // Drain the queued cue_strike event on the exact impact frame so audio & visual sync with zero double-trigger
      const impactView = liveAdapter.step(0, 1);
      soundEngineRef.current?.playEvents(impactView.recentEvents);
      cameraControllerRef.current?.notifyShotStarted(strikeInput.angleRad);
      viewRef.current = impactView;
      setView(impactView);
      guidelineRef.current?.invalidateTrailCache();
      refreshAimGuide();
      syncCameraUi();
    });

    if (started) {
      strikeThrustingRef.current = true;
      setStrikeThrusting(true);
      refreshAimGuide();
    }
  }, [clearTurnToast, refreshAimGuide, syncAimUi, syncCameraUi, syncCueClearanceUi, unlockAudio]);

  const clearReplayRecord = useCallback((): void => {
    lastReplayRecordRef.current = null;
    setHasReplayRecord(false);
  }, []);

  const enterReplay = useCallback((): void => {
    const record = lastReplayRecordRef.current;
    const curView = viewRef.current;
    const ballRenderer = ballRendererRef.current;
    const cam = cameraControllerRef.current;
    const guideline = guidelineRef.current;
    const cueRenderer = cueRendererRef.current;
    if (
      !record ||
      isReplayActiveRef.current ||
      curView.phase === "SIMULATING" ||
      strikeThrustingRef.current ||
      !ballRenderer ||
      !cam ||
      !guideline ||
      !cueRenderer
    ) {
      return;
    }

    unlockAudio();
    cancelPointerSessionRef.current?.();
    exitPointerLockRef.current?.();
    drawerOpenRef.current = false;
    setDrawerOpen(false);
    helpOpenRef.current = false;
    setHelpOpen(false);
    setupOpenRef.current = false;
    setSetupOpen(false);
    confirmActionRef.current = null;
    setConfirmAction(null);
    fastForwardRef.current = false;
    setFastForwarding(false);
    ghostRef.current = null;
    clearTurnToast();
    setShowOutcomeToast(false);

    cueRenderer.cancelAnimation();
    cueRenderer.setAimPose(null);
    guideline.group.visible = false;

    preReplayCameraStateRef.current = cam.getState();
    cam.notifyShotSettled();
    cam.setMode("orbit");
    syncCameraUi();

    const player = new ShotReplayPlayer(record, {
      initialSpeed: DEFAULT_REPLAY_SPEED,
      autoPlay: true,
    });
    replayPlayerRef.current = player;
    isReplayActiveRef.current = true;
    replayUiSyncAccumRef.current = 0;

    const initialState = player.getState();
    lastReplayUiMetaRef.current = {
      isPlaying: initialState.isPlaying,
      isFinished: initialState.isFinished,
      speed: initialState.speed,
    };
    ballRenderer.resetDropState();
    ballRenderer.sync(initialState.balls, 0);
    setIsReplayActive(true);
    setReplayUi(toReplayUiState(initialState));
  }, [clearTurnToast, syncCameraUi, unlockAudio]);

  const exitReplay = useCallback((): void => {
    if (!isReplayActiveRef.current && !replayPlayerRef.current) {
      return;
    }
    cancelPointerSessionRef.current?.();
    exitPointerLockRef.current?.();

    replayPlayerRef.current = null;
    isReplayActiveRef.current = false;
    replayUiSyncAccumRef.current = 0;
    lastReplayUiMetaRef.current = {
      isPlaying: false,
      isFinished: true,
      speed: DEFAULT_REPLAY_SPEED,
    };
    setIsReplayActive(false);
    setReplayUi(null);

    const cam = cameraControllerRef.current;
    const savedCam = preReplayCameraStateRef.current;
    preReplayCameraStateRef.current = null;
    if (cam) {
      cam.notifyShotSettled();
      if (savedCam) {
        cam.setEyeHeight(savedCam.eyeHeight);
        cam.setOrbitFocus(savedCam.orbitFocus);
        cam.setOrbitDistance(savedCam.orbitDistance);
        cam.setOrbitAngles(savedCam.orbitAzimuth, savedCam.orbitPolar);
        cam.setTopDownHeight(savedCam.topDownHeight);
        cam.setMode(savedCam.mode);
        setOrbitFocus(savedCam.orbitFocus);
      }
      syncCameraUi();
    }

    const liveView = viewRef.current;
    const ballRenderer = ballRendererRef.current;
    if (ballRenderer) {
      ballRenderer.resetDropState();
      ballRenderer.sync(liveView.balls, 0);
    }

    if (guidelineRef.current) {
      guidelineRef.current.group.visible = true;
    }
    refreshAimGuide();
  }, [refreshAimGuide, syncCameraUi]);

  const handleReplayTogglePlay = useCallback((): void => {
    const player = replayPlayerRef.current;
    if (!player) {
      return;
    }
    unlockAudio();
    const wasFinished = player.getState().isFinished;
    player.togglePlay();
    const next = player.getState();
    if (wasFinished) {
      ballRendererRef.current?.resetDropState();
      ballRendererRef.current?.sync(next.balls, 0);
    }
    replayUiSyncAccumRef.current = 0;
    lastReplayUiMetaRef.current = {
      isPlaying: next.isPlaying,
      isFinished: next.isFinished,
      speed: next.speed,
    };
    setReplayUi(toReplayUiState(next));
  }, [unlockAudio]);

  const handleReplayRestart = useCallback((): void => {
    const player = replayPlayerRef.current;
    if (!player) {
      return;
    }
    unlockAudio();
    player.restart();
    const next = player.getState();
    ballRendererRef.current?.resetDropState();
    ballRendererRef.current?.sync(next.balls, 0);
    replayUiSyncAccumRef.current = 0;
    lastReplayUiMetaRef.current = {
      isPlaying: next.isPlaying,
      isFinished: next.isFinished,
      speed: next.speed,
    };
    setReplayUi(toReplayUiState(next));
  }, [unlockAudio]);

  const handleReplaySpeedChange = useCallback((speed: ReplaySpeed): void => {
    const player = replayPlayerRef.current;
    if (!player) {
      return;
    }
    player.setSpeed(speed);
    const next = player.getState();
    lastReplayUiMetaRef.current = {
      isPlaying: next.isPlaying,
      isFinished: next.isFinished,
      speed: next.speed,
    };
    setReplayUi(toReplayUiState(next));
  }, []);

  const handleReplaySeek = useCallback((progress01: number): void => {
    const player = replayPlayerRef.current;
    if (!player) {
      return;
    }
    player.seekToProgress(progress01);
    const next = player.getState();
    ballRendererRef.current?.resetDropState();
    ballRendererRef.current?.sync(next.balls, 0);
    replayUiSyncAccumRef.current = 0;
    lastReplayUiMetaRef.current = {
      isPlaying: next.isPlaying,
      isFinished: next.isFinished,
      speed: next.speed,
    };
    setReplayUi(toReplayUiState(next));
  }, []);

  const handleToggleHelp = useCallback((): void => {
    setHelpOpen((prev) => {
      const next = !prev;
      helpOpenRef.current = next;
      if (next) {
        exitPointerLockRef.current?.();
        cancelPointerSessionRef.current?.();
      }
      return next;
    });
  }, []);

  const handleCloseHelp = useCallback((): void => {
    helpOpenRef.current = false;
    setHelpOpen(false);
  }, []);

  const handleOpenMatchSetup = useCallback((): void => {
    if (strikeThrustingRef.current || isReplayActiveRef.current) {
      return;
    }
    unlockAudio();
    exitPointerLockRef.current?.();
    cancelPointerSessionRef.current?.();
    drawerOpenRef.current = false;
    setDrawerOpen(false);
    helpOpenRef.current = false;
    setHelpOpen(false);
    setupOpenRef.current = true;
    setSetupOpen(true);
  }, [unlockAudio]);

  const handleCloseMatchSetup = useCallback((): void => {
    setupOpenRef.current = false;
    setSetupOpen(false);
  }, []);

  const handleStartLocalMatch = useCallback(
    (config: LocalMatchConfig): void => {
      const adapter = adapterRef.current;
      const cam = cameraControllerRef.current;
      if (!adapter || !cam) {
        return;
      }
      unlockAudio();
      exitReplay();
      setupOpenRef.current = false;
      setSetupOpen(false);
      confirmActionRef.current = null;
      setConfirmAction(null);
      drawerOpenRef.current = false;
      setDrawerOpen(false);
      cueRendererRef.current?.cancelAnimation();
      guidelineRef.current?.invalidateTrailCache();
      clearReplayRecord();
      clearTurnToast();
      setShowOutcomeToast(false);
      fastForwardRef.current = false;
      setFastForwarding(false);

      const nextView = adapter.startLocalMatch(config);
      cam.notifyShotSettled();
      resetTurnControls(nextView, { recomputeAim: true, resetDropState: true });
      syncCameraUi();
    },
    [clearReplayRecord, clearTurnToast, exitReplay, resetTurnControls, syncCameraUi, unlockAudio],
  );

  const sendOnlineAimSync = useCallback((force = false): void => {
    const curView = viewRef.current;
    const bridge = onlineBridgeRef.current;
    const aim = aimControllerRef.current;
    if (!curView.isOnline || !curView.isMyTurn || !bridge || !aim) {
      return;
    }
    if (curView.phase !== "AIMING" || strikeThrustingRef.current) {
      return;
    }
    const curAim = aim.getState();
    bridge.sendAimSync(
      curAim.angleRad,
      curAim.power,
      curAim.lockState === "locked",
      curAim.tipOffset,
      0,
      force,
    );
  }, []);

  const handleOpenOnlineLobby = useCallback((): void => {
    if (strikeThrustingRef.current || isReplayActiveRef.current) {
      return;
    }
    unlockAudio();
    exitPointerLockRef.current?.();
    cancelPointerSessionRef.current?.();
    drawerOpenRef.current = false;
    setDrawerOpen(false);
    helpOpenRef.current = false;
    setHelpOpen(false);
    setupOpenRef.current = false;
    setSetupOpen(false);
    online.openLobby("create", "");
  }, [online, unlockAudio]);

  const handleExitToPractice = useCallback((): void => {
    const adapter = adapterRef.current;
    const cam = cameraControllerRef.current;
    if (!adapter || !cam) {
      return;
    }
    unlockAudio();
    exitReplay();
    confirmActionRef.current = null;
    setConfirmAction(null);
    drawerOpenRef.current = false;
    setDrawerOpen(false);
    cueRendererRef.current?.cancelAnimation();
    strikeThrustingRef.current = false;
    setStrikeThrusting(false);
    spectateAngleRef.current = null;
    if (onlineBridgeRef.current?.isActive()) {
      online.leaveRoom();
    }
    guidelineRef.current?.invalidateTrailCache();
    clearReplayRecord();
    clearTurnToast();
    setShowOutcomeToast(false);
    fastForwardRef.current = false;
    setFastForwarding(false);

    const nextView = adapter.exitMatchToPractice();
    cam.notifyShotSettled();
    resetTurnControls(nextView, { recomputeAim: true, resetDropState: true });
    syncCameraUi();
  }, [clearReplayRecord, clearTurnToast, exitReplay, online, resetTurnControls, syncCameraUi, unlockAudio]);

  const handleRequestExitMatch = useCallback((): void => {
    const curView = viewRef.current;
    if (!curView.isMatch || curView.isFrameEnded) {
      handleExitToPractice();
      return;
    }
    exitPointerLockRef.current?.();
    cancelPointerSessionRef.current?.();
    confirmActionRef.current = "exit-match";
    setConfirmAction("exit-match");
  }, [handleExitToPractice]);

  const handleRequestConcede = useCallback((): void => {
    if (!viewRef.current.canConcede || strikeThrustingRef.current || isReplayActiveRef.current) {
      return;
    }
    exitPointerLockRef.current?.();
    cancelPointerSessionRef.current?.();
    confirmActionRef.current = "concede";
    setConfirmAction("concede");
  }, []);

  const handleConfirmAction = useCallback((): void => {
    const kind = confirmActionRef.current;
    confirmActionRef.current = null;
    setConfirmAction(null);
    if (kind === "exit-match") {
      handleExitToPractice();
      return;
    }
    if (kind === "concede") {
      if (viewRef.current.isOnline) {
        onlineBridgeRef.current?.sendConcedeFrame();
        return;
      }
      const adapter = adapterRef.current;
      const cam = cameraControllerRef.current;
      if (!adapter || !cam) {
        return;
      }
      if (adapter.concedeFrame()) {
        cueRendererRef.current?.cancelAnimation();
        guidelineRef.current?.invalidateTrailCache();
        clearReplayRecord();
        clearTurnToast();
        setShowOutcomeToast(false);
        cam.notifyShotSettled();
        resetTurnControls(adapter.getView(), { recomputeAim: false, resetDropState: false });
        syncCameraUi();
      }
    }
  }, [clearReplayRecord, clearTurnToast, handleExitToPractice, resetTurnControls, syncCameraUi]);

  const handleCancelConfirm = useCallback((): void => {
    confirmActionRef.current = null;
    setConfirmAction(null);
  }, []);

  const handleStartNextFrame = useCallback((): void => {
    if (viewRef.current.isOnline) {
      unlockAudio();
      onlineBridgeRef.current?.sendReadyNextFrame();
      return;
    }
    const adapter = adapterRef.current;
    const cam = cameraControllerRef.current;
    if (!adapter || !cam) {
      return;
    }
    if (!adapter.startNextFrame()) {
      return;
    }
    unlockAudio();
    exitReplay();
    cueRendererRef.current?.cancelAnimation();
    guidelineRef.current?.invalidateTrailCache();
    clearReplayRecord();
    clearTurnToast();
    setShowOutcomeToast(false);
    cam.notifyShotSettled();
    resetTurnControls(adapter.getView(), { recomputeAim: true, resetDropState: true });
    syncCameraUi();
  }, [clearReplayRecord, clearTurnToast, exitReplay, resetTurnControls, syncCameraUi, unlockAudio]);

  const handleRematch = useCallback((): void => {
    if (viewRef.current.isOnline) {
      unlockAudio();
      onlineBridgeRef.current?.sendRequestRematch();
      return;
    }
    const adapter = adapterRef.current;
    const cam = cameraControllerRef.current;
    if (!adapter || !cam) {
      return;
    }
    const nextView = adapter.restartMatch();
    if (!nextView) {
      return;
    }
    unlockAudio();
    exitReplay();
    cueRendererRef.current?.cancelAnimation();
    guidelineRef.current?.invalidateTrailCache();
    clearReplayRecord();
    clearTurnToast();
    setShowOutcomeToast(false);
    cam.notifyShotSettled();
    resetTurnControls(nextView, { recomputeAim: true, resetDropState: true });
    syncCameraUi();
  }, [clearReplayRecord, clearTurnToast, exitReplay, resetTurnControls, syncCameraUi, unlockAudio]);

  const handleSetCameraMode = useCallback(
    (nextMode: CameraMode): void => {
      const cam = cameraControllerRef.current;
      if (!cam) {
        return;
      }
      cam.setMode(nextMode);
      syncCameraUi();
      const curView = viewRef.current;
      const aim = aimControllerRef.current;
      if (
        !isReplayActiveRef.current &&
        !fullModalOpenRef.current &&
        nextMode === "cue-line" &&
        curView.phase === "AIMING" &&
        (!curView.isOnline || curView.isMyTurn) &&
        !strikeThrustingRef.current &&
        aim?.getState().lockState === "unlocked"
      ) {
        requestPointerLockRef.current?.();
      } else {
        exitPointerLockRef.current?.();
      }
    },
    [syncCameraUi],
  );

  const handleResetRack = useCallback((): void => {
    if (strikeThrustingRef.current || isReplayActiveRef.current) {
      return;
    }
    const adapter = adapterRef.current;
    const cam = cameraControllerRef.current;
    if (!adapter || !cam || adapter.getMode() !== "practice") {
      return;
    }
    const nextView = adapter.resetPracticeRack();
    if (!nextView) {
      return;
    }
    unlockAudio();
    cueRendererRef.current?.cancelAnimation();
    guidelineRef.current?.invalidateTrailCache();
    clearReplayRecord();
    clearTurnToast();
    setShowOutcomeToast(false);
    cam.notifyShotSettled();
    resetTurnControls(nextView, { recomputeAim: true, resetDropState: true });
    syncCameraUi();
  }, [clearReplayRecord, clearTurnToast, resetTurnControls, syncCameraUi, unlockAudio]);

  const handleLoadPreset = useCallback(
    (preset: RackPresetId): void => {
      if (strikeThrustingRef.current || isReplayActiveRef.current) {
        return;
      }
      const adapter = adapterRef.current;
      const cam = cameraControllerRef.current;
      if (!adapter || !cam || adapter.getMode() !== "practice") {
        return;
      }
      // Escape drills strictly run under rule-break with fixed cue ball entering AIMING directly
      if (isEscapeDrillId(preset) && adapter.getView().practiceMode !== "rule-break") {
        adapter.setPracticeMode("rule-break");
      }
      const nextView = adapter.loadPracticePreset(preset);
      if (!nextView) {
        return;
      }
      unlockAudio();
      cueRendererRef.current?.cancelAnimation();
      guidelineRef.current?.invalidateTrailCache();
      clearReplayRecord();
      clearTurnToast();
      setShowOutcomeToast(false);
      cam.notifyShotSettled();
      resetTurnControls(nextView, { recomputeAim: true, resetDropState: true });
      syncCameraUi();
    },
    [clearReplayRecord, clearTurnToast, resetTurnControls, syncCameraUi, unlockAudio],
  );

  const handleSetMode = useCallback(
    (nextMode: PracticeMode): void => {
      if (strikeThrustingRef.current || isReplayActiveRef.current) {
        return;
      }
      const adapter = adapterRef.current;
      if (!adapter || adapter.getMode() !== "practice") {
        return;
      }
      const nextView = adapter.setPracticeMode(nextMode);
      if (!nextView) {
        return;
      }
      unlockAudio();
      cancelPointerSessionRef.current?.();
      cueRendererRef.current?.cancelAnimation();
      guidelineRef.current?.invalidateTrailCache();
      clearReplayRecord();
      clearTurnToast();
      setShowOutcomeToast(false);
      ballRendererRef.current?.sync(nextView.balls, 0);
      aimControllerRef.current?.unlock();
      commitView(nextView, false);
      syncAimUi();
    },
    [clearReplayRecord, clearTurnToast, commitView, syncAimUi, unlockAudio],
  );

  const handleUndo = useCallback((): void => {
    if (strikeThrustingRef.current || isReplayActiveRef.current) {
      return;
    }
    const adapter = adapterRef.current;
    const ballRenderer = ballRendererRef.current;
    const aim = aimControllerRef.current;
    const cam = cameraControllerRef.current;
    if (!adapter || !aim || !cam || adapter.getMode() !== "practice") {
      return;
    }
    const result = adapter.undo();
    if (!result) {
      return;
    }
    unlockAudio();
    cancelPointerSessionRef.current?.();
    cueRendererRef.current?.cancelAnimation();
    guidelineRef.current?.invalidateTrailCache();
    clearReplayRecord();
    clearTurnToast();
    setShowOutcomeToast(false);
    const nextView = adapter.getView();
    ballRenderer?.resetDropState();
    ballRenderer?.sync(nextView.balls, 0);
    aim.restoreFromUndo(result.restoredShot);
    cam.notifyShotSettled();
    commitView(nextView, false);
    syncAimUi();
    syncCameraUi();
  }, [clearReplayRecord, clearTurnToast, commitView, syncAimUi, syncCameraUi, unlockAudio]);

  const handleTipOffsetChange = useCallback(
    (next: CueTipOffset): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      const curView = viewRef.current;
      if (curView.isOnline && !curView.isMyTurn) {
        return;
      }
      const aim = aimControllerRef.current;
      if (!aim) {
        return;
      }
      unlockAudio();
      aim.setTipOffset(next);
      syncAimUi();
      refreshAimGuide();
      sendOnlineAimSync();
    },
    [refreshAimGuide, sendOnlineAimSync, syncAimUi, unlockAudio],
  );

  const handlePowerSliderChange = useCallback(
    (nextPower: number): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      const curView = viewRef.current;
      if (curView.isOnline && !curView.isMyTurn) {
        return;
      }
      const aim = aimControllerRef.current;
      if (!aim) {
        return;
      }
      unlockAudio();
      aim.setPower(nextPower);
      syncAimUi();
      refreshAimGuide();
      sendOnlineAimSync();
    },
    [refreshAimGuide, sendOnlineAimSync, syncAimUi, unlockAudio],
  );

  const handleSetGuidelineLevel = useCallback(
    (nextLevel: GuidelineLevel): void => {
      if (viewRef.current.isOnline) {
        return;
      }
      const adapter = adapterRef.current;
      if (!adapter) {
        return;
      }
      const appliedLevel = adapter.setGuidelineLevel(nextLevel);
      guidelineLevelRef.current = appliedLevel;
      setGuidelineLevel(appliedLevel);
      if (adapter.getMode() === "practice") {
        saveGuidelineLevel(appliedLevel);
      }
      const nextView = adapter.getView();
      viewRef.current = nextView;
      setView(nextView);
      refreshAimGuide();
    },
    [refreshAimGuide],
  );

  const handleCycleGuidelineLevel = useCallback((): void => {
    if (viewRef.current.isOnline) {
      return;
    }
    const adapter = adapterRef.current;
    if (!adapter) {
      return;
    }
    const appliedLevel = adapter.cycleGuidelineLevel();
    guidelineLevelRef.current = appliedLevel;
    setGuidelineLevel(appliedLevel);
    if (adapter.getMode() === "practice") {
      saveGuidelineLevel(appliedLevel);
    }
    const nextView = adapter.getView();
    viewRef.current = nextView;
    setView(nextView);
    refreshAimGuide();
  }, [refreshAimGuide]);

  const handleSetShowShotTrail = useCallback(
    (show: boolean): void => {
      showShotTrailRef.current = show;
      setShowShotTrail(show);
      saveShowShotTrail(show);
      refreshAimGuide();
    },
    [refreshAimGuide],
  );

  const handleToggleShowShotTrail = useCallback((): void => {
    handleSetShowShotTrail(!showShotTrailRef.current);
  }, [handleSetShowShotTrail]);

  const handleToggleMute = useCallback((): void => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      soundEngineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  const handleVolumeChange = useCallback((nextVolume: number): void => {
    const clamped = Math.min(1, Math.max(0, nextVolume));
    volumeRef.current = clamped;
    setVolume(clamped);
    soundEngineRef.current?.setVolume(clamped);
    if (clamped > 0) {
      mutedRef.current = false;
      setMuted(false);
      soundEngineRef.current?.setMuted(false);
    }
  }, []);

  const handleToggleCueStyle = useCallback((nextStyle: CueBallStyle): void => {
    setCueStyle(nextStyle);
    ballRendererRef.current?.setCueBallStyle(nextStyle);
  }, []);

  const handleSetQualityTier = useCallback((nextTier: QualityTier): void => {
    qualityTierRef.current = nextTier;
    setQualityTier(nextTier);
    saveQualityTier(nextTier);
    const profile = getQualityProfile(nextTier);
    const sceneManager = sceneManagerRef.current;
    sceneManager?.applyQuality(profile);
    const maxAnisotropy = sceneManager?.getMaxAnisotropy();
    builtTableRef.current?.applyQuality(profile, maxAnisotropy);
    crucibleArenaRef.current?.applyQuality(profile, maxAnisotropy);
    ballRendererRef.current?.applyQuality(profile, maxAnisotropy);
  }, []);

  const handleSetPostShotPolicy = useCallback(
    (policy: PostShotCameraPolicy): void => {
      cameraControllerRef.current?.setPostShotPolicy(policy);
      syncCameraUi();
    },
    [syncCameraUi],
  );

  const handleSetShowShotPip = useCallback((enabled: boolean): void => {
    showShotPipRef.current = enabled;
    setShowShotPip(enabled);
  }, []);

  const handleSetOrbitFocus = useCallback(
    (focus: OrbitFocusMode): void => {
      cameraControllerRef.current?.setOrbitFocus(focus);
      syncCameraUi();
    },
    [syncCameraUi],
  );

  const handleNominateColor = useCallback(
    (color: ColorBallKind): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      const curView = viewRef.current;
      if (curView.isOnline) {
        onlineBridgeRef.current?.sendNominateColor(color);
        return;
      }
      const adapter = adapterRef.current;
      if (!adapter) {
        return;
      }
      if (adapter.nominateColor(color)) {
        commitView(adapter.getView(), false);
      }
    },
    [commitView],
  );

  const handleNominateFreeBall = useCallback(
    (ballId: number): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      const curView = viewRef.current;
      if (curView.isOnline) {
        onlineBridgeRef.current?.sendNominateFreeBall(ballId);
        return;
      }
      const adapter = adapterRef.current;
      if (!adapter) {
        return;
      }
      if (adapter.nominateFreeBall(ballId)) {
        commitView(adapter.getView(), false);
      }
    },
    [commitView],
  );

  const handleResolveFoul = useCallback(
    (action: FoulDecisionAction): void => {
      if (isReplayActiveRef.current) {
        return;
      }
      const adapter = adapterRef.current;
      const ballRenderer = ballRendererRef.current;
      if (!adapter) {
        return;
      }
      if (adapter.resolvePracticeFoul(action)) {
        if (action === "miss") {
          clearReplayRecord();
        }
        clearTurnToast();
        setShowOutcomeToast(false);
        const nextView = adapter.getView();
        ballRenderer?.sync(nextView.balls, 0);
        commitView(nextView, action === "miss");
      }
    },
    [clearReplayRecord, clearTurnToast, commitView],
  );

  const handleResolveMatchFoul = useCallback(
    (action: MatchFoulDecisionAction): void => {
      if (isReplayActiveRef.current) {
        return;
      }
      const curView = viewRef.current;
      if (curView.isOnline) {
        onlineBridgeRef.current?.sendFoulDecision(action);
        return;
      }
      const adapter = adapterRef.current;
      if (!adapter) {
        return;
      }
      if (adapter.chooseMatchFoulDecision(action)) {
        if (action === "miss") {
          clearReplayRecord();
        }
        clearTurnToast();
        setShowOutcomeToast(false);
        const nextView = adapter.getView();
        resetTurnControls(nextView, {
          recomputeAim: nextView.phase === "AIMING",
          resetDropState: action === "miss",
        });
      }
    },
    [clearReplayRecord, clearTurnToast, resetTurnControls],
  );

  // Sync live callbacks into refs so useOnlineMatch stays thin and stale-free
  onlineExitReplayRef.current = exitReplay;
  onlineResetTurnControlsRef.current = resetTurnControls;
  onlineRefreshAimGuideRef.current = refreshAimGuide;
  onlineCloseLobbyRef.current = online.closeLobby;

  useEffect(() => {
    if (effectiveView.isOnline && !effectiveView.isMyTurn) {
      onlineRefreshAimGuideRef.current();
    }
  }, [
    effectiveView.isMyTurn,
    effectiveView.isOnline,
    online.state.opponentAim,
    online.state.opponentPlacement,
  ]);
  onlineSyncCameraUiRef.current = syncCameraUi;
  onlineClearReplayRecordRef.current = clearReplayRecord;
  onlineClearTurnToastRef.current = clearTurnToast;
  onlineShowTurnSwitchToastRef.current = showTurnSwitchToast;
  onlineUnlockAudioRef.current = unlockAudio;

  onlineOnAbortThrustRef.current = () => {
    cueRendererRef.current?.cancelAnimation();
    strikeThrustingRef.current = false;
    setStrikeThrusting(false);
    onlineExitReplayRef.current();
    spectateAngleRef.current = null;
  };

  onlineOnFatalSessionErrorRef.current = (_code, message) => {
    cueRendererRef.current?.cancelAnimation();
    strikeThrustingRef.current = false;
    setStrikeThrusting(false);
    onlineExitReplayRef.current();
    cancelPointerSessionRef.current?.();
    exitPointerLockRef.current?.();
    confirmActionRef.current = null;
    setConfirmAction(null);
    spectateAngleRef.current = null;
    onlineClearReplayRecordRef.current();
    onlineClearTurnToastRef.current();
    setShowOutcomeToast(false);
    fastForwardRef.current = false;
    setFastForwarding(false);
    guidelineRef.current?.invalidateTrailCache();
    cameraControllerRef.current?.notifyShotSettled();
    const adapter = adapterRef.current;
    if (adapter) {
      onlineResetTurnControlsRef.current(adapter.getView(), {
        recomputeAim: true,
        resetDropState: true,
        updateLocalViewState: true,
      });
    }
    onlineSyncCameraUiRef.current();
    setOnlineNotice(
      message
        ? `联机房间已失效或重连超时，已返回单人练球（${message}）`
        : "联机房间已失效或重连超时，已返回单人练球。",
    );
  };

  onlineOnShotStartedRef.current = (event: OnlineShotStartEvent) => {
    const cueRenderer = cueRendererRef.current;
    const bridge = onlineBridgeRef.current;
    if (!cueRenderer || !bridge) {
      return;
    }
    onlineUnlockAudioRef.current();
    onlineExitReplayRef.current();
    cancelPointerSessionRef.current?.();
    exitPointerLockRef.current?.();
    onlineClearTurnToastRef.current();
    setShowOutcomeToast(false);
    setOnlineNotice(null);
    ghostRef.current = null;
    spectateAngleRef.current = null;

    const finalizeImmediateFallback = () => {
      const impact = bridge.confirmImpact(event.shotSeq, event.epoch);
      if (!impact) {
        return;
      }
      if (impact.replayRecord) {
        lastReplayRecordRef.current = impact.replayRecord;
        setHasReplayRecord(true);
      }
      if (impact.events.length > 0) {
        soundEngineRef.current?.playEvents(impact.events);
      }
      cameraControllerRef.current?.notifyShotStarted(event.shot.angleRad);
      guidelineRef.current?.invalidateTrailCache();
      const liveView = bridge.getUnifiedView(
        adapterRef.current!.getView().practiceGuideline,
      );
      if (liveView) {
        viewRef.current = liveView;
      }
      onlineRefreshAimGuideRef.current();
      onlineSyncCameraUiRef.current();
    };

    const preBalls = event.preShotSnapshot.balls;
    const cueBall = getCueBall(preBalls);
    if (!cueBall || cueBall.potted) {
      finalizeImmediateFallback();
      return;
    }

    ballRendererRef.current?.sync(preBalls, 0);
    const tipOffset = event.shot.tipOffset ?? { x: 0, y: 0 };
    const clearance = computeCueClearance({
      cueBall,
      aimAngleRad: event.shot.angleRad,
      balls: preBalls,
      table: event.preShotSnapshot.table,
      tipOffset,
      maxTipOffsetRatio: event.preShotSnapshot.physics.maxTipOffsetRatio,
      pullbackMeters: computePullbackMeters(event.shot.power, "locked"),
    });
    const maxOffsetMeters =
      event.preShotSnapshot.table.ballRadius *
      event.preShotSnapshot.physics.maxTipOffsetRatio;
    const frozenPose: CueStrikePose = {
      cueBallX: cueBall.x,
      cueBallY: cueBall.y,
      aimAngleRad: event.shot.angleRad,
      power: event.shot.power,
      tipOffset: clearance.clampedTipOffset,
      lockState: "locked",
      elevationRad: clearance.elevationRad,
      yTipMeters:
        event.preShotSnapshot.table.ballRadius +
        clearance.clampedTipOffset.y * maxOffsetMeters,
    };

    const started = cueRenderer.startStrike(frozenPose, () => {
      strikeThrustingRef.current = false;
      setStrikeThrusting(false);
      const liveBridge = onlineBridgeRef.current;
      if (!liveBridge) {
        return;
      }
      const impact = liveBridge.confirmImpact(event.shotSeq, event.epoch);
      if (!impact) {
        return;
      }
      if (impact.replayRecord) {
        lastReplayRecordRef.current = impact.replayRecord;
        setHasReplayRecord(true);
      }
      if (impact.events.length > 0) {
        soundEngineRef.current?.playEvents(impact.events);
      }
      cameraControllerRef.current?.notifyShotStarted(event.shot.angleRad);
      guidelineRef.current?.invalidateTrailCache();
      const liveView = liveBridge.getUnifiedView(
        adapterRef.current!.getView().practiceGuideline,
      );
      if (liveView) {
        viewRef.current = liveView;
      }
      onlineRefreshAimGuideRef.current();
      onlineSyncCameraUiRef.current();
    });

    if (started) {
      strikeThrustingRef.current = true;
      setStrikeThrusting(true);
      onlineRefreshAimGuideRef.current();
    } else {
      finalizeImmediateFallback();
    }
  };

  onlineOnReplaySettledRef.current = (result: OnlineStepReplayResult) => {
    const bridge = onlineBridgeRef.current;
    const cam = cameraControllerRef.current;
    const aim = aimControllerRef.current;
    if (!bridge || !cam || !aim) {
      return;
    }
    cam.notifyShotSettled();
    const nextView = bridge.getUnifiedView(
      adapterRef.current!.getView().practiceGuideline,
    );
    if (!nextView) {
      return;
    }
    viewRef.current = nextView;
    ballRendererRef.current?.sync(nextView.balls, 0);
    aim.resetAfterShot();
    if (nextView.phase === "AIMING" && nextView.isMyTurn) {
      aim.forceSetAngle(computeInitialAimAngle(nextView));
    } else {
      exitPointerLockRef.current?.();
      cancelPointerSessionRef.current?.();
    }
    setAimState(aim.getState());
    setRailClearanceActive(cam.getState().railClearanceActive);

    if (result.isCleanTurnSwitch && nextView.match) {
      setShowOutcomeToast(false);
      onlineShowTurnSwitchToastRef.current(
        nextView.match.players[nextView.match.activeSeat].name,
      );
    } else {
      setShowOutcomeToast(nextView.lastOutcome !== null);
    }
    onlineRefreshAimGuideRef.current();
  };

  const handleReturnPottedBall = useCallback(
    (ballId: number): void => {
      const adapter = adapterRef.current;
      const geometry = geometryRef.current;
      const ballRenderer = ballRendererRef.current;
      const curView = viewRef.current;
      if (!adapter || !geometry || !curView.canDragBalls) {
        return;
      }
      const mutableBalls = curView.balls.map((b) => ({ ...b, quat: { ...b.quat } }));
      const pos = findLegalTablePlacement(
        ballId,
        curView.table.width * 0.5,
        curView.table.height * 0.5,
        mutableBalls,
        curView.table,
        geometry,
        curView.physics.pocketFallPullMargin,
      );
      if (!pos) {
        return;
      }
      if (adapter.placeBall(ballId, pos.x, pos.y)) {
        unlockAudio();
        guidelineRef.current?.invalidateTrailCache();
        const nextView = adapter.getView();
        ballRenderer?.sync(nextView.balls, 0);
        commitView(nextView, false);
      }
    },
    [commitView, unlockAudio],
  );

  // Main Three.js + adapter + pointer + keyboard bootstrap
  useEffect(() => {
    const container = viewportRef.current;
    const adapter = adapterRef.current;
    if (!container || !adapter) {
      return;
    }

    const table = STANDARD_TABLE_DIMENSIONS;
    const physics = DEFAULT_PHYSICS_CONFIG;
    const geometry = buildTableGeometry(table);
    geometryRef.current = geometry;

    const soundEngine = createSnookerSoundEngine(volumeRef.current);
    soundEngine.setMuted(mutedRef.current);
    soundEngineRef.current = soundEngine;

    const initialQuality = getQualityProfile(qualityTierRef.current);
    const sceneManager = new SceneManager({ container, initialQuality });
    sceneManagerRef.current = sceneManager;
    const maxAnisotropy = sceneManager.getMaxAnisotropy();

    const fullTableWidth = table.width + 2 * RAIL_OUTER_MARGIN_METERS;
    const fullTableHeight = table.height + 2 * RAIL_OUTER_MARGIN_METERS;
    const pipBaseHalfW = fullTableWidth * 0.53;
    const pipBaseHalfH = fullTableHeight * 0.53;
    const pipCamera = new THREE.OrthographicCamera(
      -pipBaseHalfW,
      pipBaseHalfW,
      pipBaseHalfH,
      -pipBaseHalfH,
      0.1,
      10,
    );
    pipCamera.position.set(0, 3.2, 0.0001);
    pipCamera.up.set(0, 1, 0);
    pipCamera.lookAt(0, 0, 0);
    sceneManager.setPipViewport({
      camera: pipCamera,
      getRect: () => {
        if (
          isReplayActiveRef.current ||
          viewRef.current.phase !== "SIMULATING" ||
          !showShotPipRef.current ||
          !pipViewportRef.current
        ) {
          return null;
        }
        const canvasEl = sceneManager.renderer.domElement;
        const canvasRect = canvasEl.getBoundingClientRect();
        const pipRect = pipViewportRef.current.getBoundingClientRect();
        const width = pipRect.width;
        const height = pipRect.height;
        if (width <= 4 || height <= 4) {
          return null;
        }
        const aspect = width / height;
        let halfW = pipBaseHalfW;
        let halfH = pipBaseHalfH;
        if (halfW / halfH < aspect) {
          halfW = halfH * aspect;
        } else {
          halfH = halfW / aspect;
        }
        pipCamera.left = -halfW;
        pipCamera.right = halfW;
        pipCamera.top = halfH;
        pipCamera.bottom = -halfH;
        pipCamera.updateProjectionMatrix();
        return {
          x: pipRect.left - canvasRect.left,
          y: pipRect.top - canvasRect.top,
          width,
          height,
        };
      },
    });

    const builtTable = buildSnookerTable(table, initialQuality, maxAnisotropy);
    builtTableRef.current = builtTable;
    sceneManager.scene.add(builtTable.group);

    const crucibleArena = buildCrucibleArena(initialQuality, maxAnisotropy);
    crucibleArenaRef.current = crucibleArena;
    sceneManager.scene.add(crucibleArena.group);

    const ballRenderer = new BallRenderer(
      table,
      geometry.pockets,
      "pro-cup",
      initialQuality,
      maxAnisotropy,
    );
    sceneManager.scene.add(ballRenderer.group);
    ballRendererRef.current = ballRenderer;

    const guideline = new Guideline3D(table, geometry, physics);
    sceneManager.scene.add(guideline.group);
    guidelineRef.current = guideline;

    const cueRenderer = new CueRenderer(table, physics.maxTipOffsetRatio);
    sceneManager.scene.add(cueRenderer.group);
    cueRendererRef.current = cueRenderer;

    const cameraController = new CameraController({
      initialMode: "cue-line",
      initialPostShotPolicy: "keep-eye",
      initialOrbitFocus: "table",
    });
    cameraControllerRef.current = cameraController;

    const initialView = adapter.getView();
    viewRef.current = initialView;
    const aimController = new AimController(computeInitialAimAngle(initialView));
    aimControllerRef.current = aimController;

    ballRenderer.sync(initialView.balls, 0);
    const initialCue = getCueBall(initialView.balls);
    cameraController.snap({
      cueBallCore: initialCue,
      aimAngleRad: aimController.getState().angleRad,
      table,
      phase: initialView.phase,
    });
    cameraController.applyToCamera(sceneManager.camera);
    setView(initialView);
    setAimState(aimController.getState());
    syncCameraUi();
    refreshAimGuide();

    const canvas = sceneManager.renderer.domElement;
    canvas.style.touchAction = "none";

    const requestCanvasPointerLock = (): void => {
      if (drawerOpenRef.current || fullModalOpenRef.current || isReplayActiveRef.current) {
        return;
      }
      const curView = viewRef.current;
      const cam = cameraControllerRef.current;
      const aim = aimControllerRef.current;
      if (
        !cam ||
        !aim ||
        typeof canvas.requestPointerLock !== "function"
      ) {
        return;
      }
      if (
        cam.getMode() !== "cue-line" ||
        curView.phase !== "AIMING" ||
        (curView.isOnline && !curView.isMyTurn) ||
        aim.getState().lockState !== "unlocked"
      ) {
        return;
      }
      if (document.pointerLockElement === canvas) {
        return;
      }
      try {
        const maybePromise = canvas.requestPointerLock() as unknown as
          | Promise<void>
          | undefined;
        if (maybePromise && typeof maybePromise.catch === "function") {
          maybePromise.catch(() => {});
        }
      } catch {
        // Ignore gesture/browser rejection
      }
    };

    const exitCanvasPointerLock = (): void => {
      if (document.pointerLockElement === canvas) {
        try {
          document.exitPointerLock?.();
        } catch {
          // Ignore exit errors
        }
      }
    };

    requestPointerLockRef.current = requestCanvasPointerLock;
    exitPointerLockRef.current = exitCanvasPointerLock;

    const onPointerLockChange = (): void => {
      const locked = document.pointerLockElement === canvas;
      pointerLockedRef.current = locked;
      pointerLockSkipEventsRef.current = locked ? 2 : 0;
      setIsPointerLocked(locked);
      if (!locked) {
        cancelPointerSession();
      }
    };

    const onPointerLockError = (): void => {
      pointerLockedRef.current = false;
      pointerLockSkipEventsRef.current = 0;
      setIsPointerLocked(false);
      cancelPointerSession();
    };

    const cancelPointerSession = (): void => {
      const p = pointerSessionRef.current;
      if (p) {
        try {
          if (canvas.hasPointerCapture(p.pointerId)) {
            canvas.releasePointerCapture(p.pointerId);
          }
        } catch {
          // Ignore synthetic/detached pointer capture errors
        }
        if (p.isPowerPull) {
          aimControllerRef.current?.endPowerDrag();
          syncAimUi();
        }
        if (p.isOrbitDrag && p.button === 0 && p.dragging && !p.restoredAimForOrbit) {
          aimControllerRef.current?.forceSetAngle(p.startAimAngle);
        }
        pointerSessionRef.current = null;
      }
      if (ghostRef.current) {
        ghostRef.current = null;
      }
      if (isDraggingBallRef.current) {
        isDraggingBallRef.current = false;
        setIsDraggingBall(false);
      }
      refreshAimGuide();
    };
    cancelPointerSessionRef.current = cancelPointerSession;

    const updateGhostForPlacement = (clientX: number, clientY: number): void => {
      const curView = viewRef.current;
      if (!curView.canPlaceCueBall) {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const ndc = clientPointToNdc(clientX, clientY, rect);
      const hit = raycastTablePlane(ndc, sceneManager.camera, table);
      if (!hit) {
        return;
      }
      const preview = curView.isOnline
        ? evaluateCueBallPlacement(hit.coreX, hit.coreY, curView.balls, table)
        : adapter.previewCueBallPlacement(hit.coreX, hit.coreY);
      ghostRef.current = {
        ballId: 0,
        coreX: preview.x,
        coreY: preview.y,
        isValid: preview.isValid,
        visible: true,
      };
      if (curView.isOnline && curView.isMyTurn) {
        onlineBridgeRef.current?.sendPlacementSync(preview.x, preview.y);
      }
      refreshAimGuide();
    };

    const onContextMenu = (event: MouseEvent): void => {
      event.preventDefault();
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (strikeThrustingRef.current || fullModalOpenRef.current) {
        return;
      }
      unlockAudio();
      if (event.button !== 0 && event.button !== 2) {
        return;
      }
      const curView = viewRef.current;
      const cam = cameraControllerRef.current;
      const aim = aimControllerRef.current;
      if (!cam || !aim) {
        return;
      }

      if (pointerSessionRef.current !== null) {
        return;
      }

      const mode = cam.getMode();

      // Replay mode OR online spectating: allow free orbit / eye-height drags without touching session or Pointer Lock
      const isSpectatingOnline = curView.isOnline && !curView.isMyTurn;
      if (isReplayActiveRef.current || isSpectatingOnline) {
        pointerSessionRef.current = {
          pointerId: event.pointerId,
          button: event.button,
          startX: event.clientX,
          startY: event.clientY,
          lastX: event.clientX,
          lastY: event.clientY,
          dragging: false,
          startAimAngle: aim.getState().angleRad,
          startPower: aim.getState().power,
          pickedBallId: null,
          isPowerPull: false,
          isOrbitDrag: mode === "orbit",
          isEyeDrag: mode === "cue-line" && event.button === 2,
          restoredAimForOrbit: true,
        };
        try {
          canvas.setPointerCapture(event.pointerId);
        } catch {
          // Ignore capture failure on unsupported or synthetic events
        }
        return;
      }

      const lockState = aim.getState().lockState;

      // Pointer Lock active: left click locks aim angle and releases cursor
      if (
        pointerLockedRef.current &&
        event.button === 0 &&
        curView.phase === "AIMING" &&
        lockState === "unlocked" &&
        mode === "cue-line"
      ) {
        aim.lock();
        syncAimUi();
        refreshAimGuide();
        sendOnlineAimSync(true);
        exitCanvasPointerLock();
        return;
      }

      // Placement click
      if (curView.canPlaceCueBall && event.button === 0) {
        const rect = canvas.getBoundingClientRect();
        const ndc = clientPointToNdc(event.clientX, event.clientY, rect);
        const hit = raycastTablePlane(ndc, sceneManager.camera, table);
        if (hit) {
          if (curView.isOnline) {
            const preview = evaluateCueBallPlacement(
              hit.coreX,
              hit.coreY,
              curView.balls,
              table,
            );
            if (preview.isValid) {
              onlineBridgeRef.current?.sendPlaceCueBall(preview.x, preview.y);
            }
            return;
          }
          if (adapter.placeCueBall(hit.coreX, hit.coreY)) {
            ghostRef.current = null;
            const nextView = adapter.getView();
            ballRenderer.sync(nextView.balls, 0);
            commitView(nextView, true);
            syncCameraUi();
            if (nextView.phase === "AIMING" && cam.getMode() === "cue-line") {
              requestCanvasPointerLock();
            }
          }
        }
        return;
      }

      // Free-table ball picking when unlocked in AIMING (practice free-table only)
      let pickedBallId: number | null = null;
      if (
        event.button === 0 &&
        curView.canDragBalls &&
        lockState === "unlocked"
      ) {
        const rect = canvas.getBoundingClientRect();
        const ndc = clientPointToNdc(event.clientX, event.clientY, rect);
        const pick = pickBallAtRay(ndc, sceneManager.camera, curView.balls, table, 1.25);
        if (pick) {
          const preview = adapter.previewBallPlacement(
            pick.ballId,
            pick.ball.x,
            pick.ball.y,
          );
          if (preview) {
            pickedBallId = pick.ballId;
            isDraggingBallRef.current = true;
            setIsDraggingBall(true);
            ghostRef.current = {
              ballId: pick.ballId,
              coreX: preview.x,
              coreY: preview.y,
              isValid: preview.isValid,
              visible: true,
            };
            refreshAimGuide();
          }
        }
      }

      const isPowerPull =
        event.button === 0 &&
        curView.phase === "AIMING" &&
        lockState === "locked" &&
        (mode === "cue-line" || mode === "top-down");

      const isOrbitDrag =
        mode === "orbit"
          ? (event.button === 0 || event.button === 2) && pickedBallId === null
          : event.button === 2 &&
            (curView.phase === "SIMULATING" ||
              curView.phase === "PLACING_CUE_BALL" ||
              curView.phase === "FOUL_DECISION");

      const isEyeDrag =
        event.button === 2 && mode === "cue-line" && curView.phase === "AIMING";

      pointerSessionRef.current = {
        pointerId: event.pointerId,
        button: event.button,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        dragging: false,
        startAimAngle: aim.getState().angleRad,
        startPower: aim.getState().power,
        pickedBallId,
        isPowerPull,
        isOrbitDrag,
        isEyeDrag,
        restoredAimForOrbit: false,
      };
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failure on unsupported or synthetic events
      }
    };

    const onPointerMove = (event: PointerEvent): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      const curView = viewRef.current;
      const cam = cameraControllerRef.current;
      const aim = aimControllerRef.current;
      if (!cam || !aim) {
        return;
      }

      const p = pointerSessionRef.current;

      // Pointer Lock 1:1 infinite 360-degree cue-line aiming
      if (
        !isReplayActiveRef.current &&
        !fullModalOpenRef.current &&
        pointerLockedRef.current &&
        cam.getMode() === "cue-line" &&
        curView.phase === "AIMING" &&
        (!curView.isOnline || curView.isMyTurn) &&
        aim.getState().lockState === "unlocked"
      ) {
        if (pointerLockSkipEventsRef.current > 0) {
          pointerLockSkipEventsRef.current -= 1;
          return;
        }
        const rect = canvas.getBoundingClientRect();
        const maxDelta = Math.min(160, Math.max(80, rect.width * 0.2));
        if (
          !Number.isFinite(event.movementX) ||
          !Number.isFinite(event.movementY) ||
          Math.abs(event.movementX) > maxDelta ||
          Math.abs(event.movementY) > maxDelta
        ) {
          return;
        }
        if (p && event.pointerId !== p.pointerId) {
          return;
        }
        if (p?.isEyeDrag) {
          const dyMove = event.movementY;
          if (dyMove !== 0) {
            cam.adjustEyeHeight(-dyMove * 0.0014);
            setEyeHeightMeters(cam.getEyeHeight());
            if (!cam.isTransitioning()) {
              cam.syncImmediateIfIdle({
                cueBallCore: getCueBall(curView.balls),
                aimAngleRad: aim.getState().angleRad,
                table,
                phase: curView.phase,
              });
              cam.applyToCamera(sceneManager.camera);
            }
          }
          return;
        }
        const dxMove = event.movementX;
        if (dxMove !== 0) {
          const radPerPx = computeOneToOneRadiansPerPixel(
            sceneManager.camera,
            rect.width,
          );
          if (aim.adjustAngleByPixels(dxMove, event.shiftKey, radPerPx)) {
            if (!cam.isTransitioning()) {
              cam.syncImmediateIfIdle({
                cueBallCore: getCueBall(curView.balls),
                aimAngleRad: aim.getState().angleRad,
                table,
                phase: curView.phase,
              });
              cam.applyToCamera(sceneManager.camera);
            }
            refreshAimGuide();
            sendOnlineAimSync();
          }
        }
        return;
      }

      // Hover behavior when no button is held down
      if (!p) {
        if (isReplayActiveRef.current || fullModalOpenRef.current) {
          return;
        }
        if (curView.isOnline && !curView.isMyTurn) {
          return;
        }
        if (curView.canPlaceCueBall) {
          updateGhostForPlacement(event.clientX, event.clientY);
          return;
        }
        const mode = cam.getMode();
        const isFreeCueLine =
          curView.phase === "AIMING" &&
          aim.getState().lockState === "unlocked" &&
          mode === "cue-line";
        if (isFreeCueLine) {
          return;
        }
        if (
          curView.phase === "AIMING" &&
          aim.getState().lockState === "unlocked" &&
          (mode === "orbit" || mode === "top-down")
        ) {
          const cue = getCueBall(curView.balls);
          if (cue && !cue.potted) {
            const rect = canvas.getBoundingClientRect();
            const ndc = clientPointToNdc(event.clientX, event.clientY, rect);
            const hit = raycastTablePlane(ndc, sceneManager.camera, table);
            if (hit && aim.aimAtCorePoint(cue, { x: hit.coreX, y: hit.coreY }, event.shiftKey)) {
              refreshAimGuide();
              sendOnlineAimSync();
            }
          }
        }
        return;
      }

      if (event.pointerId !== p.pointerId) {
        return;
      }

      const dx = event.clientX - p.lastX;
      const dy = event.clientY - p.lastY;
      p.lastX = event.clientX;
      p.lastY = event.clientY;

      const totalDx = event.clientX - p.startX;
      const totalDy = event.clientY - p.startY;
      if (!p.dragging && Math.hypot(totalDx, totalDy) >= DRAG_THRESHOLD_PX) {
        p.dragging = true;
      }

      if (!p.dragging) {
        return;
      }

      // Free-table ball drag
      if (p.pickedBallId !== null) {
        if (isReplayActiveRef.current || !curView.canDragBalls) {
          cancelPointerSession();
          return;
        }
        const rect = canvas.getBoundingClientRect();
        const ndc = clientPointToNdc(event.clientX, event.clientY, rect);
        const hit = raycastTablePlane(ndc, sceneManager.camera, table);
        if (hit) {
          const preview = adapter.previewBallPlacement(
            p.pickedBallId,
            hit.coreX,
            hit.coreY,
          );
          if (preview) {
            ghostRef.current = {
              ballId: p.pickedBallId,
              coreX: preview.x,
              coreY: preview.y,
              isValid: preview.isValid,
              visible: true,
            };
            refreshAimGuide();
          }
        }
        return;
      }

      // Orbit drag (restore pre-pointerdown aim angle once on left-drag start)
      if (p.isOrbitDrag) {
        if (p.button === 0 && !p.restoredAimForOrbit) {
          aim.forceSetAngle(p.startAimAngle);
          p.restoredAimForOrbit = true;
          refreshAimGuide();
        }
        const rect = canvas.getBoundingClientRect();
        const radPerPx = computeOneToOneRadiansPerPixel(
          sceneManager.camera,
          rect.width,
        );
        const vRadPerPx =
          Number.isFinite(rect.height) && rect.height > 0
            ? THREE.MathUtils.degToRad(sceneManager.camera.fov) / rect.height
            : radPerPx;
        cam.adjustOrbitByPixels(dx, dy, radPerPx, vRadPerPx);
        if (!cam.isTransitioning()) {
          const activeReplay = isReplayActiveRef.current ? replayPlayerRef.current : null;
          const focusCue = activeReplay
            ? getCueBall(activeReplay.getState().balls)
            : getCueBall(curView.balls);
          const focusAngle = activeReplay
            ? activeReplay.getRecord().strikeInput.angleRad
            : aim.getState().angleRad;
          cam.syncImmediateIfIdle({
            cueBallCore: focusCue,
            aimAngleRad: focusAngle,
            table,
            phase: activeReplay ? "AIMING" : curView.phase,
          });
          cam.applyToCamera(sceneManager.camera);
        }
        return;
      }

      // Cue-line right-drag eye height
      if (p.isEyeDrag) {
        cam.adjustEyeHeight(-dy * 0.0014);
        setEyeHeightMeters(cam.getEyeHeight());
        return;
      }

      // Locked vertical power pull-back drag (never fires automatically on release)
      if (p.isPowerPull) {
        if (aim.adjustPowerByDrag(totalDy, p.startPower)) {
          syncAimUi();
          refreshAimGuide();
          sendOnlineAimSync();
        }
      }
    };

    const finishPointer = (event: PointerEvent, cancelled: boolean): void => {
      const p = pointerSessionRef.current;
      if (!p || event.pointerId !== p.pointerId) {
        return;
      }
      pointerSessionRef.current = null;
      try {
        if (canvas.hasPointerCapture(event.pointerId)) {
          canvas.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore synthetic/detached pointer capture errors
      }

      if (isReplayActiveRef.current) {
        return;
      }

      const curView = viewRef.current;
      const aim = aimControllerRef.current;
      if (!aim) {
        return;
      }

      // Finish free-table ball drag
      if (p.pickedBallId !== null) {
        const ghost = ghostRef.current;
        ghostRef.current = null;
        if (isDraggingBallRef.current) {
          isDraggingBallRef.current = false;
          setIsDraggingBall(false);
        }
        if (!cancelled && p.dragging && ghost && ghost.isValid) {
          if (adapter.placeBall(p.pickedBallId, ghost.coreX, ghost.coreY)) {
            guidelineRef.current?.invalidateTrailCache();
            const nextView = adapter.getView();
            ballRenderer.sync(nextView.balls, 0);
            commitView(nextView, false);
            return;
          }
        }
        refreshAimGuide();
        return;
      }

      if (cancelled) {
        aim.endPowerDrag();
        syncAimUi();
        refreshAimGuide();
        return;
      }

      // Release after power pull: preserve new power and stay locked (DO NOT auto-strike)
      if (p.dragging && p.isPowerPull) {
        aim.endPowerDrag();
        syncAimUi();
        refreshAimGuide();
        return;
      }

      if (p.dragging) {
        return;
      }

      // Short click handling
      if (curView.phase !== "AIMING" || (curView.isOnline && !curView.isMyTurn)) {
        return;
      }

      if (p.button === 2) {
        if (aim.getState().lockState === "locked") {
          aim.unlock();
          syncAimUi();
          refreshAimGuide();
          sendOnlineAimSync(true);
          if (cameraControllerRef.current?.getMode() === "cue-line") {
            requestCanvasPointerLock();
          }
        }
        return;
      }

      if (p.button === 0) {
        if (aim.getState().lockState === "unlocked") {
          if (
            cameraControllerRef.current?.getMode() === "cue-line" &&
            !pointerLockedRef.current &&
            typeof canvas.requestPointerLock === "function"
          ) {
            requestCanvasPointerLock();
            return;
          }
          aim.lock();
          syncAimUi();
          refreshAimGuide();
          sendOnlineAimSync(true);
        } else {
          performStrike();
        }
      }
    };

    const onPointerUp = (event: PointerEvent): void => finishPointer(event, false);
    const onPointerCancel = (event: PointerEvent): void => finishPointer(event, true);
    const onPointerLeave = (): void => {
      // No-op: retained listener removed cleanly
    };

    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      if (strikeThrustingRef.current || fullModalOpenRef.current) {
        return;
      }
      unlockAudio();
      const cam = cameraControllerRef.current;
      if (!cam) {
        return;
      }
      cam.handleWheel(event.deltaY);
      setEyeHeightMeters(cam.getEyeHeight());
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Shift") {
        shiftDownRef.current = true;
      }
      const key = event.key.toLowerCase();

      // Always allow Esc to close confirm / setup modals even when focus is inside an input
      if (!event.ctrlKey && !event.metaKey && !event.altKey && key === "escape") {
        if (confirmActionRef.current !== null) {
          event.preventDefault();
          confirmActionRef.current = null;
          setConfirmAction(null);
          return;
        }
        if (setupOpenRef.current) {
          event.preventDefault();
          setupOpenRef.current = false;
          setSetupOpen(false);
          return;
        }
        if (lobbyOpenRef.current && !onlineBridgeRef.current?.isWaiting()) {
          event.preventDefault();
          onlineCloseLobbyRef.current();
          return;
        }
      }

      if (isEditableTarget(event.target)) {
        return;
      }
      if (strikeThrustingRef.current) {
        if (
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          /^F([1-9]|1[0-2])$/.test(event.key)
        ) {
          return;
        }
        event.preventDefault();
        return;
      }

      // While confirm, setup, or online lobby modal is open, block all remaining game shortcuts
      if (
        confirmActionRef.current !== null ||
        setupOpenRef.current ||
        lobbyOpenRef.current
      ) {
        return;
      }

      // While help modal is open, block all game shortcuts except H and Esc
      if (helpOpenRef.current) {
        if (!event.ctrlKey && !event.metaKey && !event.altKey && (key === "h" || key === "escape")) {
          event.preventDefault();
          handleCloseHelp();
        }
        return;
      }

      const curView = viewRef.current;
      const isMatchSummaryOpen = curView.isMatch && curView.isFrameEnded && !isReplayActiveRef.current;

      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === "z") {
        if (isReplayActiveRef.current || curView.isMatch) {
          return;
        }
        event.preventDefault();
        handleUndo();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const cam = cameraControllerRef.current;
      const aim = aimControllerRef.current;
      if (!cam || !aim) {
        return;
      }

      if (key === "h") {
        event.preventDefault();
        handleToggleHelp();
        return;
      }
      if (key === "m") {
        event.preventDefault();
        handleToggleMute();
        return;
      }
      if (key === "r") {
        event.preventDefault();
        if (isReplayActiveRef.current) {
          exitReplay();
        } else {
          enterReplay();
        }
        return;
      }
      if (key === "escape") {
        event.preventDefault();
        if (isReplayActiveRef.current) {
          exitReplay();
          return;
        }
        if (drawerOpenRef.current) {
          drawerOpenRef.current = false;
          setDrawerOpen(false);
          return;
        }
        if (isMatchSummaryOpen) {
          return;
        }
        cancelPointerSession();
        aim.endPowerDrag();
        aim.unlock();
        syncAimUi();
        refreshAimGuide();
        sendOnlineAimSync(true);
        return;
      }

      // While match summary modal is open, only R/M/H/Esc are active
      if (isMatchSummaryOpen) {
        return;
      }

      if (key === "v") {
        event.preventDefault();
        handleSetShowShotPip(!showShotPipRef.current);
        return;
      }
      if (key === "1") {
        event.preventDefault();
        handleSetCameraMode("cue-line");
        return;
      }
      if (key === "2") {
        event.preventDefault();
        handleSetCameraMode("orbit");
        return;
      }
      if (key === "3") {
        event.preventDefault();
        handleSetCameraMode("top-down");
        return;
      }
      if (key === "q") {
        if (cam.getMode() !== "cue-line") {
          return;
        }
        event.preventDefault();
        cam.adjustEyeHeight(-0.025);
        setEyeHeightMeters(cam.getEyeHeight());
        return;
      }
      if (key === "e") {
        if (cam.getMode() !== "cue-line") {
          return;
        }
        event.preventDefault();
        cam.adjustEyeHeight(0.025);
        setEyeHeightMeters(cam.getEyeHeight());
        return;
      }

      // Replay-only controls: isolate from all live aim/session shortcuts
      if (isReplayActiveRef.current) {
        if (event.code === "Space") {
          event.preventDefault();
          handleReplayTogglePlay();
        }
        return;
      }

      if (key === "g") {
        event.preventDefault();
        handleCycleGuidelineLevel();
        return;
      }
      if (key === "t") {
        event.preventDefault();
        handleToggleShowShotTrail();
        return;
      }
      if (key === "f") {
        if (!fastForwardRef.current) {
          fastForwardRef.current = true;
          setFastForwarding(true);
        }
        return;
      }
      if (key === "z") {
        if (curView.isMatch) {
          return;
        }
        event.preventDefault();
        handleUndo();
        return;
      }

      if (curView.phase !== "AIMING" || (curView.isOnline && !curView.isMyTurn)) {
        return;
      }

      if (key === "c") {
        event.preventDefault();
        handleTipOffsetChange({ x: 0, y: 0 });
        return;
      }
      if (key === "a" || event.key === "ArrowLeft") {
        event.preventDefault();
        if (aim.adjustAngleByKey(-1, event.shiftKey)) {
          refreshAimGuide();
          sendOnlineAimSync();
        }
        return;
      }
      if (key === "d" || event.key === "ArrowRight") {
        event.preventDefault();
        if (aim.adjustAngleByKey(1, event.shiftKey)) {
          refreshAimGuide();
          sendOnlineAimSync();
        }
        return;
      }
      if (key === "w" || event.key === "ArrowUp") {
        event.preventDefault();
        if (aim.adjustPowerByKey(1, event.shiftKey)) {
          syncAimUi();
          refreshAimGuide();
          sendOnlineAimSync();
        }
        return;
      }
      if (key === "s" || event.key === "ArrowDown") {
        event.preventDefault();
        if (aim.adjustPowerByKey(-1, event.shiftKey)) {
          syncAimUi();
          refreshAimGuide();
          sendOnlineAimSync();
        }
        return;
      }
      if (event.code === "Space") {
        event.preventDefault();
        if (aim.getState().lockState === "locked") {
          performStrike();
        }
      }
    };

    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === "Shift") {
        shiftDownRef.current = false;
      }
      if (event.key.toLowerCase() === "f" && fastForwardRef.current) {
        fastForwardRef.current = false;
        setFastForwarding(false);
      }
    };

    const onBlur = (): void => {
      shiftDownRef.current = false;
      exitCanvasPointerLock();
      cancelPointerSession();
      if (fastForwardRef.current) {
        fastForwardRef.current = false;
        setFastForwarding(false);
      }
    };

    canvas.addEventListener("contextmenu", onContextMenu);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("pointerlockerror", onPointerLockError);

    // High-frequency rAF loop (zero per-frame React setState!)
    let lastRailFlag = cameraController.getState().railClearanceActive;
    sceneManager.start((dtSeconds, elapsedSeconds) => {
      const activeReplay = replayPlayerRef.current;
      if (isReplayActiveRef.current && activeReplay) {
        const events = activeReplay.step(dtSeconds);
        if (events.length > 0) {
          soundEngine.playEvents(events);
        }
        const nextState = activeReplay.getState();
        const dropDt = nextState.isPlaying
          ? Math.min(dtSeconds, 0.05) * nextState.speed
          : 0;
        ballRenderer.sync(nextState.balls, dropDt);

        const prevMeta = lastReplayUiMetaRef.current;
        const metaChanged =
          nextState.isPlaying !== prevMeta.isPlaying ||
          nextState.isFinished !== prevMeta.isFinished ||
          nextState.speed !== prevMeta.speed;

        if (nextState.isPlaying || metaChanged) {
          replayUiSyncAccumRef.current += dtSeconds;
          if (metaChanged || replayUiSyncAccumRef.current >= REPLAY_UI_SYNC_INTERVAL_SEC) {
            replayUiSyncAccumRef.current = 0;
            lastReplayUiMetaRef.current = {
              isPlaying: nextState.isPlaying,
              isFinished: nextState.isFinished,
              speed: nextState.speed,
            };
            setReplayUi(toReplayUiState(nextState));
          }
        } else {
          replayUiSyncAccumRef.current = 0;
        }

        const replayCue = getCueBall(nextState.balls);
        cameraController.update(dtSeconds, {
          cueBallCore: replayCue,
          aimAngleRad: activeReplay.getRecord().strikeInput.angleRad,
          table,
          phase: "AIMING",
        });
        cameraController.applyToCamera(sceneManager.camera);
        return;
      }

      const curView = viewRef.current;
      // Advance 3D cue strike animation first so thrust completion triggers impact cleanly
      cueRenderer.update(dtSeconds);

      const onlineBridge = onlineBridgeRef.current;
      if (curView.isOnline && onlineBridge && onlineBridge.isReplaying()) {
        const timeScale = fastForwardRef.current ? FAST_FORWARD_SCALE : 1;
        const stepRes = onlineBridge.stepReplay(dtSeconds, timeScale);
        if (stepRes) {
          if (stepRes.events.length > 0) {
            soundEngine.playEvents(stepRes.events);
          }
          ballRenderer.sync(
            stepRes.visualSnapshot.balls,
            Math.min(dtSeconds, 0.05) * timeScale,
          );
          const replayCue = getCueBall(stepRes.visualSnapshot.balls);
          cameraController.update(dtSeconds, {
            cueBallCore: replayCue,
            aimAngleRad: aimController.getState().angleRad,
            table,
            phase: stepRes.finished ? viewRef.current.phase : "SIMULATING",
          });
          cameraController.applyToCamera(sceneManager.camera);
          const railFlagNow = cameraController.getState().railClearanceActive;
          if (railFlagNow !== lastRailFlag) {
            lastRailFlag = railFlagNow;
            setRailClearanceActive(railFlagNow);
          }
          return;
        }
      }

      if (curView.isOnline && onlineBridge && !curView.isMyTurn && curView.phase === "AIMING") {
        const oppAim = onlineBridge.getOpponentAim();
        if (oppAim) {
          const prev = spectateAngleRef.current;
          if (prev === null) {
            spectateAngleRef.current = oppAim.angleRad;
            refreshAimGuide();
          } else {
            let delta = oppAim.angleRad - prev;
            while (delta > Math.PI) delta -= Math.PI * 2;
            while (delta < -Math.PI) delta += Math.PI * 2;
            if (Math.abs(delta) > 1e-4) {
              const alpha = 1 - Math.exp(-16 * Math.min(dtSeconds, 0.05));
              spectateAngleRef.current = prev + delta * alpha;
              refreshAimGuide();
            }
          }
        }
      }

      const wasSimulating = !curView.isOnline && curView.phase === "SIMULATING";

      if (wasSimulating) {
        const prevActorSeat = curView.activeActorSeat;
        const prevMatchActiveSeat = curView.match?.activeSeat ?? null;
        const timeScale = fastForwardRef.current ? FAST_FORWARD_SCALE : 1;
        const nextView = adapter.step(dtSeconds, timeScale);
        // Single audio dispatch strictly after adapter.step() to prevent double triggering
        soundEngine.playEvents(nextView.recentEvents);
        viewRef.current = nextView;
        ballRenderer.sync(nextView.balls, Math.min(dtSeconds, 0.05) * timeScale);

        if (nextView.phase !== "SIMULATING") {
          cameraController.notifyShotSettled();
          aimController.resetAfterShot();
          const actorChanged = prevActorSeat !== nextView.activeActorSeat;
          if (nextView.phase === "AIMING") {
            aimController.forceSetAngle(computeInitialAimAngle(nextView));
            if (actorChanged) {
              exitCanvasPointerLock();
              cancelPointerSession();
            }
          } else {
            exitCanvasPointerLock();
            cancelPointerSession();
          }
          setView(nextView);
          setAimState(aimController.getState());
          setRailClearanceActive(cameraController.getState().railClearanceActive);

          const isCleanTurnSwitch =
            nextView.isMatch &&
            nextView.match !== null &&
            nextView.phase === "AIMING" &&
            prevMatchActiveSeat !== null &&
            prevMatchActiveSeat !== nextView.match.activeSeat &&
            nextView.lastOutcome !== null &&
            !nextView.lastOutcome.isFoul &&
            nextView.lastOutcome.pointsScored === 0;

          if (isCleanTurnSwitch && nextView.match) {
            setShowOutcomeToast(false);
            showTurnSwitchToast(nextView.match.players[nextView.match.activeSeat].name);
          } else {
            setShowOutcomeToast(nextView.lastOutcome !== null);
          }
          refreshAimGuide();
        }
      } else {
        const latestView = viewRef.current;
        ballRenderer.sync(latestView.balls, Math.min(dtSeconds, 0.05));
        if (
          latestView.phase === "AIMING" &&
          !strikeThrustingRef.current &&
          guideline.hasPendingTrailRefresh()
        ) {
          refreshAimGuide();
        }
      }

      guideline.updatePulse(elapsedSeconds);

      const activeView = viewRef.current;
      const cueBall = getCueBall(activeView.balls);
      const cameraAimAngle =
        activeView.isOnline &&
        !activeView.isMyTurn &&
        activeView.phase === "AIMING" &&
        spectateAngleRef.current !== null
          ? spectateAngleRef.current
          : aimController.getState().angleRad;
      cameraController.update(dtSeconds, {
        cueBallCore: cueBall,
        aimAngleRad: cameraAimAngle,
        table,
        phase: activeView.phase,
      });
      cameraController.applyToCamera(sceneManager.camera);

      const railFlagNow = cameraController.getState().railClearanceActive;
      if (railFlagNow !== lastRailFlag) {
        lastRailFlag = railFlagNow;
        setRailClearanceActive(railFlagNow);
      }
    });

    return () => {
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("pointerlockchange", onPointerLockChange);
      document.removeEventListener("pointerlockerror", onPointerLockError);
      exitCanvasPointerLock();
      requestPointerLockRef.current = null;
      exitPointerLockRef.current = null;
      pointerLockedRef.current = false;

      if (turnToastTimerRef.current !== null) {
        window.clearTimeout(turnToastTimerRef.current);
        turnToastTimerRef.current = null;
      }

      soundEngine.dispose();
      soundEngineRef.current = null;
      cueRenderer.dispose();
      cueRendererRef.current = null;
      guideline.dispose();
      guidelineRef.current = null;
      ballRenderer.dispose();
      ballRendererRef.current = null;
      builtTable.dispose();
      builtTableRef.current = null;
      crucibleArena.dispose();
      crucibleArenaRef.current = null;
      sceneManager.dispose();
      sceneManagerRef.current = null;
      cameraControllerRef.current = null;
      aimControllerRef.current = null;
      geometryRef.current = null;
      cancelPointerSessionRef.current = null;
      pointerSessionRef.current = null;
      shiftDownRef.current = false;
      ghostRef.current = null;
      audioUnlockedRef.current = false;
      fastForwardRef.current = false;
      strikeThrustingRef.current = false;
      isDraggingBallRef.current = false;
      replayPlayerRef.current = null;
      isReplayActiveRef.current = false;
      helpOpenRef.current = false;
      setupOpenRef.current = false;
      confirmActionRef.current = null;
      fullModalOpenRef.current = false;
    };
  }, [
    commitView,
    enterReplay,
    exitReplay,
    handleCloseHelp,
    handleCycleGuidelineLevel,
    handleReplayTogglePlay,
    handleSetCameraMode,
    handleSetShowShotPip,
    handleTipOffsetChange,
    handleToggleHelp,
    handleToggleMute,
    handleToggleShowShotTrail,
    handleUndo,
    performStrike,
    refreshAimGuide,
    sendOnlineAimSync,
    showTurnSwitchToast,
    syncAimUi,
    syncCameraUi,
    unlockAudio,
  ]);

  const { phase, activePreset, match, practiceRules } = effectiveView;
  const activeEscapeDrill =
    activePreset !== null && isEscapeDrillId(activePreset)
      ? getEscapeDrillById(activePreset)
      : undefined;
  const ballOnView = describeBallOn(
    effectiveView.ballOn,
    effectiveView.nominatedColor,
    effectiveView.isFreeBallActive,
    effectiveView.isRespottedBlack,
  );
  const scoreDiff = practiceRules
    ? practiceRules.frameScore - practiceRules.opponentScore
    : 0;
  const practiceSnookersRequired =
    practiceRules !== null &&
    practiceRules.mode === "rule-break" &&
    phase !== "FRAME_OVER" &&
    Math.abs(scoreDiff) > practiceRules.remainingPoints;
  const pottedBalls = effectiveView.balls.filter((b) => b.potted);
  const availableColors = COLOR_ORDER_ASC.filter((color) =>
    effectiveView.balls.some((b) => b.kind === color && !b.potted),
  );
  const eligibleFreeBalls = effectiveView.isFreeBallActive
    ? effectiveView.balls.filter(
        (b) => !b.potted && b.kind !== "cue" && !isBallLegalOn(b, effectiveView.ballOn),
      )
    : [];
  const needFreeBallPick = effectiveView.needsFreeBallPick;
  const showManualColorBar = effectiveView.needsColorNomination;
  const isSpectatingOnline = effectiveView.isOnline && !effectiveView.isMyTurn;
  const onlineRoom = online.state.room;
  const onlineTopMeta =
    effectiveView.isOnline && onlineRoom
      ? {
          roomCode: onlineRoom.roomCode,
          connectionState: online.connectionState,
          lockedGuidelineLevel: onlineRoom.settings.guidelineLevel,
        }
      : null;
  const onlineMySeat = effectiveView.mySeat;
  const onlineOppSeat = onlineMySeat === 0 ? 1 : onlineMySeat === 1 ? 0 : null;
  const onlineSummaryState =
    effectiveView.isOnline && onlineRoom && onlineMySeat !== null && onlineOppSeat !== null
      ? {
          myReady: Boolean(onlineRoom.seats[onlineMySeat]?.readyForNext),
          opponentReady: Boolean(onlineRoom.seats[onlineOppSeat]?.readyForNext),
          opponentName: onlineRoom.seats[onlineOppSeat]?.name ?? "对手",
          opponentConnected: Boolean(onlineRoom.seats[onlineOppSeat]?.connected),
          opponentLeftRoom: Boolean(onlineRoom.seats[onlineOppSeat]?.leftRoom),
        }
      : null;
  const guidelineOptions = effectiveView.isMatch
    ? MATCH_GUIDELINE_LEVEL_OPTIONS
    : GUIDELINE_LEVEL_OPTIONS;
  const guidelinePolicy = resolveGuidelinePolicy(effectiveGuidelineLevel, {
    competitive: effectiveView.isMatch,
  });
  const stunGuide = resolveStunGuideForLevel({
    level: effectiveGuidelineLevel,
    competitive: effectiveView.isMatch,
    phase,
    awaitingFreeBall: needFreeBallPick,
    isDraggingBall,
    isThrusting: strikeThrusting,
    targetDistanceMeters: aimDistanceMeters,
    power: aimState.power,
    table: effectiveView.table,
    physics: effectiveView.physics,
  });
  const hintText = getDynamicHint(
    effectiveView,
    cameraMode,
    aimState.lockState,
    fastForwarding,
    isPointerLocked,
    strikeThrusting,
  );
  const canEnterReplay =
    hasReplayRecord &&
    !isReplayActive &&
    phase !== "SIMULATING" &&
    !strikeThrusting;
  const eyeCm = Math.round(eyeHeightMeters * 100);
  const powerPct = Math.round(aimState.power * 100);
  const matchFoulPending =
    effectiveView.isMatch && match !== null ? match.pendingFoulDecision : null;
  const lastMatchConfigForModal =
    adapterRef.current!.getLastMatchConfig();
  const isSummaryModalOpen =
    effectiveView.isMatch && match !== null && effectiveView.isFrameEnded && !isReplayActive && !setupOpen;
  const showRespottedBlackBanner =
    !isReplayActive &&
    effectiveView.isMatch &&
    match !== null &&
    effectiveView.isRespottedBlack &&
    !effectiveView.isFrameEnded &&
    !effectiveView.foulDecisionRequired;
  const currentBreakForToast =
    effectiveView.isMatch && match !== null
      ? match.players[match.activeSeat].currentBreak
      : (practiceRules?.currentBreak ?? 0);

  return (
    <div className="snooker-app">
      <div ref={viewportRef} className="snooker-viewport" />

      {/* Top compact status bar */}
      <header className="hud-top">
        <div className="hud-top-left">
          <button
            type="button"
            className={`hud-btn ${drawerOpen ? "is-active" : ""}`}
            disabled={isReplayActive}
            onClick={() =>
              setDrawerOpen((v) => {
                const next = !v;
                drawerOpenRef.current = next;
                if (next) {
                  exitPointerLockRef.current?.();
                }
                return next;
              })
            }
            title={effectiveView.isMatch ? "展开/收起视角与画质设置" : "展开/收起训练与视角设置"}
          >
            {drawerOpen ? "收起菜单" : "菜单"}
          </button>

          {!effectiveView.isMatch ? (
            <>
              <button
                type="button"
                className="hud-btn is-emerald-btn"
                disabled={strikeThrusting || isReplayActive}
                onClick={handleOpenMatchSetup}
                title="开启本地双人对战（同屏轮流击球 · 完整 WPBSA 规则）"
              >
                本地双人
              </button>
              <button
                type="button"
                className="hud-btn is-online-btn"
                disabled={strikeThrusting || isReplayActive}
                onClick={handleOpenOnlineLobby}
                title="创建或加入局域网 / 在线双人联机房间"
              >
                局域网联机
              </button>

              <button
                type="button"
                className={`mode-badge ${effectiveView.practiceMode === "free-table" ? "is-free" : ""}`}
                disabled={strikeThrusting || isReplayActive}
                onClick={() =>
                  handleSetMode(
                    effectiveView.practiceMode === "rule-break" ? "free-table" : "rule-break",
                  )
                }
                title="点击切换规则清台 / 自由摆球"
              >
                {effectiveView.practiceMode === "rule-break" ? "规则清台" : "自由摆球"}
              </button>

              {activePreset !== null && (
                <div className="preset-label-chip">
                  <span className="preset-name">{RACK_PRESET_LABELS_ZH[activePreset]}</span>
                  {activeEscapeDrill && guidelinePolicy.showEscapeHints && (
                    <span className="preset-hint">{activeEscapeDrill.hint}</span>
                  )}
                </div>
              )}
            </>
          ) : (
            <span className={`mode-badge ${effectiveView.isOnline ? "is-online" : ""}`}>
              {effectiveView.isOnline ? "联机双人" : "本地双人"} · 第 {match?.frameNumber ?? 1} 局
            </span>
          )}
        </div>

        <div className="hud-top-center">
          {effectiveView.isMatch && match !== null ? (
            <MatchTopScoreBar
              phase={phase}
              match={match}
              activeActorSeat={effectiveView.activeActorSeat}
              ballOnText={ballOnView.text}
              ballOnDotClass={ballOnView.dotClass}
              onlineMeta={onlineTopMeta}
            />
          ) : practiceRules !== null && practiceRules.mode === "rule-break" ? (
            <>
              <div className="score-chip">
                <span className="score-val">{practiceRules.frameScore}</span>
                <span className="score-sep">:</span>
                <span className="score-opp">{practiceRules.opponentScore}</span>
              </div>
              <span className="metric-chip">
                单杆 <strong>{practiceRules.currentBreak}</strong>
              </span>
              <span className="metric-chip">
                最高 <strong>{practiceRules.highestBreak}</strong>
              </span>
              <span className="metric-chip">
                剩分 <strong>{practiceRules.remainingPoints}</strong>
              </span>
              {practiceSnookersRequired && (
                <span className="snookers-badge">
                  {scoreDiff > 0 ? "已超分" : "需做斯诺克"}
                </span>
              )}
              <span className="ball-on-pill">
                <span className={`ball-dot ${ballOnView.dotClass}`} />
                <span>{ballOnView.text}</span>
              </span>
            </>
          ) : (
            <span className="ball-on-pill is-free-table">
              <span className="ball-dot any-color" />
              <span>自由摆球 · 可拖拽球体调整阵型</span>
            </span>
          )}
        </div>

        <div className="hud-top-right">
          {fastForwarding && !isReplayActive && <span className="ff-pill">3x 快进</span>}
          <button
            type="button"
            className={`hud-btn ${isReplayActive ? "is-active" : ""}`}
            disabled={isReplayActive ? false : !canEnterReplay}
            onClick={() => (isReplayActive ? exitReplay() : enterReplay())}
            title={isReplayActive ? "退出慢放回放 (R / Esc)" : "慢放回放上一杆 (R)"}
          >
            {isReplayActive ? "退出回放" : "回放 (R)"}
          </button>

          {effectiveView.isMatch ? (
            <>
              <button
                type="button"
                className="hud-btn is-amber"
                disabled={!effectiveView.canConcede || strikeThrusting || isReplayActive}
                onClick={handleRequestConcede}
                title={effectiveView.isOnline ? "认输本局（仅限己方回合）" : "当前行动方认输本局"}
              >
                认输
              </button>
              <button
                type="button"
                className="hud-btn"
                disabled={strikeThrusting || isReplayActive}
                onClick={handleRequestExitMatch}
                title={effectiveView.isOnline ? "离开联机房间并返回单人练球" : "返回单人练球"}
              >
                {effectiveView.isOnline ? "离开房间" : "返回练球"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="hud-btn"
                disabled={!effectiveView.canUndo || strikeThrusting || isReplayActive}
                onClick={handleUndo}
                title="悔杆（Z / Ctrl+Z）"
              >
                悔杆{effectiveView.undoDepth > 0 ? ` (${effectiveView.undoDepth})` : ""}
              </button>
              <button
                type="button"
                className="hud-btn"
                disabled={strikeThrusting || isReplayActive}
                onClick={handleResetRack}
                title="重新摆开当前阵型"
              >
                重开
              </button>
            </>
          )}

          <button
            type="button"
            className={`hud-btn ${muted ? "is-muted" : ""}`}
            onClick={handleToggleMute}
            title="静音（M）"
          >
            {muted ? "已静音" : "音效"}
          </button>
          <button
            type="button"
            className={`hud-btn help-icon-btn ${helpOpen ? "is-active" : ""}`}
            onClick={handleToggleHelp}
            title="快捷键与操作指南 (H)"
            aria-label="快捷键与操作指南"
          >
            ?
          </button>
        </div>
      </header>

      {/* Left collapsible drawer (collapsed by default) */}
      {drawerOpen && !isReplayActive && (
        <aside className="hud-drawer" aria-label={effectiveView.isMatch ? "对局设置" : "训练与设置"}>
          {!effectiveView.isMatch && (
            <section className="drawer-section">
              <h2 className="drawer-heading">模式</h2>
              <div className="seg-row">
                <button
                  type="button"
                  className={`hud-btn ${effectiveView.practiceMode === "rule-break" ? "is-active" : ""}`}
                  disabled={strikeThrusting}
                  onClick={() => handleSetMode("rule-break")}
                >
                  规则清台
                </button>
                <button
                  type="button"
                  className={`hud-btn ${effectiveView.practiceMode === "free-table" ? "is-active" : ""}`}
                  disabled={strikeThrusting}
                  onClick={() => handleSetMode("free-table")}
                >
                  自由摆球
                </button>
                <button
                  type="button"
                  className="hud-btn is-emerald-btn"
                  disabled={strikeThrusting}
                  onClick={handleOpenMatchSetup}
                >
                  本地双人对战
                </button>
                <button
                  type="button"
                  className="hud-btn is-online-btn"
                  disabled={strikeThrusting}
                  onClick={handleOpenOnlineLobby}
                >
                  局域网联机
                </button>
              </div>
            </section>
          )}

          <section className="drawer-section">
            <h2 className="drawer-heading">
              {effectiveView.isOnline ? "辅助线档位（房间已锁定）" : "辅助线档位（G 循环切换）"}
            </h2>
            <div className={effectiveView.isMatch ? "drawer-grid-3" : "drawer-grid"}>
              {guidelineOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`hud-btn ${effectiveGuidelineLevel === opt.value ? "is-active" : ""}`}
                  disabled={effectiveView.isOnline}
                  onClick={() => handleSetGuidelineLevel(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {effectiveView.isOnline ? (
              <p className="drawer-note">
                联机房间已统一锁定辅助线档位，双方使用完全一致的瞄准辅助标准。
              </p>
            ) : effectiveView.isMatch ? (
              <p className="drawer-note">
                双人竞技已关闭新手预测曲线、定杆提示、自由摆球与悔杆。
              </p>
            ) : null}
          </section>

          <section className="drawer-section">
            <h2 className="drawer-heading">上一杆轨迹残影（T 切换）</h2>
            <div className="seg-row">
              <button
                type="button"
                className={`hud-btn ${showShotTrail ? "is-active" : ""}`}
                onClick={() => handleSetShowShotTrail(true)}
              >
                开启
              </button>
              <button
                type="button"
                className={`hud-btn ${!showShotTrail ? "is-active" : ""}`}
                onClick={() => handleSetShowShotTrail(false)}
              >
                关闭
              </button>
            </div>
          </section>

          {!effectiveView.isMatch && (
            <>
              <section className="drawer-section">
                <h2 className="drawer-heading">练习阵型</h2>
                <div className="drawer-grid">
                  {PRACTICE_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`hud-btn ${activePreset === preset ? "is-active" : ""}`}
                      disabled={strikeThrusting}
                      onClick={() => handleLoadPreset(preset)}
                    >
                      {RACK_PRESET_LABELS_ZH[preset]}
                    </button>
                  ))}
                </div>
              </section>

              <section className="drawer-section">
                <h2 className="drawer-heading">经典解球训练（12 种）</h2>
                <select
                  className="drawer-select"
                  disabled={strikeThrusting}
                  value={activePreset !== null && isEscapeDrillId(activePreset) ? activePreset : ""}
                  onChange={(event) => {
                    if (event.target.value) {
                      handleLoadPreset(event.target.value as RackPresetId);
                    }
                  }}
                >
                  <option value="">选择解球题型...</option>
                  {ESCAPE_DRILLS.map((drill) => (
                    <option key={drill.id} value={drill.id}>
                      {drill.label}
                    </option>
                  ))}
                </select>
                {activeEscapeDrill && guidelinePolicy.showEscapeHints && (
                  <p className="drawer-note">参考路线：{activeEscapeDrill.hint}</p>
                )}
              </section>
            </>
          )}

          <section className="drawer-section">
            <h2 className="drawer-heading">出杆俯视小窗（V 切换）</h2>
            <div className="seg-row">
              <button
                type="button"
                className={`hud-btn ${showShotPip ? "is-active" : ""}`}
                onClick={() => handleSetShowShotPip(true)}
              >
                开启
              </button>
              <button
                type="button"
                className={`hud-btn ${!showShotPip ? "is-active" : ""}`}
                onClick={() => handleSetShowShotPip(false)}
              >
                关闭
              </button>
            </div>
          </section>

          <section className="drawer-section">
            <h2 className="drawer-heading">出杆镜头策略</h2>
            <div className="seg-row">
              <button
                type="button"
                className={`hud-btn ${postShotPolicy === "follow-rise" ? "is-active" : ""}`}
                onClick={() => handleSetPostShotPolicy("follow-rise")}
              >
                出杆切俯视
              </button>
              <button
                type="button"
                className={`hud-btn ${postShotPolicy === "keep-eye" ? "is-active" : ""}`}
                onClick={() => handleSetPostShotPolicy("keep-eye")}
              >
                保持眼位
              </button>
            </div>
          </section>

          <section className="drawer-section">
            <h2 className="drawer-heading">环绕聚焦中心</h2>
            <div className="seg-row">
              <button
                type="button"
                className={`hud-btn ${orbitFocus === "table" ? "is-active" : ""}`}
                onClick={() => handleSetOrbitFocus("table")}
              >
                球台中心
              </button>
              <button
                type="button"
                className={`hud-btn ${orbitFocus === "cue-ball" ? "is-active" : ""}`}
                onClick={() => handleSetOrbitFocus("cue-ball")}
              >
                母球
              </button>
            </div>
          </section>

          <section className="drawer-section">
            <h2 className="drawer-heading">母球外观</h2>
            <div className="seg-row">
              <button
                type="button"
                className={`hud-btn ${cueStyle === "pro-cup" ? "is-active" : ""}`}
                onClick={() => handleToggleCueStyle("pro-cup")}
              >
                6 红点 Pro-Cup
              </button>
              <button
                type="button"
                className={`hud-btn ${cueStyle === "plain" ? "is-active" : ""}`}
                onClick={() => handleToggleCueStyle("plain")}
              >
                纯白母球
              </button>
            </div>
          </section>

          <section className="drawer-section">
            <h2 className="drawer-heading">画面质量</h2>
            <div className="drawer-grid-3">
              {QUALITY_TIER_OPTIONS.map((opt) => (
                <button
                  key={opt.tier}
                  type="button"
                  className={`hud-btn ${qualityTier === opt.tier ? "is-active" : ""}`}
                  onClick={() => handleSetQualityTier(opt.tier)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="drawer-note">
              {getQualityProfile(qualityTier).description}
            </p>
          </section>

          <section className="drawer-section">
            <h2 className="drawer-heading">音量 {Math.round(volume * 100)}%</h2>
            <input
              type="range"
              className="drawer-slider"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(event) => handleVolumeChange(Number(event.target.value))}
            />
          </section>
        </aside>
      )}

      {/* Top-right live overhead PiP during shot simulation */}
      {phase === "SIMULATING" && showShotPip && !isReplayActive && (
        <aside
          className={`shot-pip-card ${effectiveView.isMatch ? "is-match-pip" : ""}`}
          aria-label="实时俯视小窗"
        >
          <div className="shot-pip-head">
            <span className="shot-pip-dot" />
            <span className="shot-pip-title">实时俯视</span>
          </div>
          <div ref={pipViewportRef} className="shot-pip-viewport" />
        </aside>
      )}

      {/* Contextual floating overlays */}
      {(() => {
        const bannerText =
          onlineNotice ??
          (!online.isLobbyOpen && !online.waitingRoom ? online.state.errorText : null);
        if (!bannerText) {
          return null;
        }
        return (
          <div className="online-error-banner" role="alert">
            <span>{bannerText}</span>
            <button
              type="button"
              className="online-error-dismiss"
              aria-label="关闭错误提示"
              onClick={() => {
                setOnlineNotice(null);
                onlineBridgeRef.current?.clearError();
              }}
            >
              ×
            </button>
          </div>
        );
      })()}

      {showRespottedBlackBanner && match !== null && (
        <div className="respotted-black-banner" role="status">
          <span className="ball-dot black" />
          <span>
            平分争黑决胜
            {match.respottedBlackTossWinner !== null
              ? ` · 掷币先手：${match.players[match.respottedBlackTossWinner].name}`
              : ""}
            {phase === "PLACING_CUE_BALL" ? "（请在 D 区放置母球开球）" : ""}
          </span>
        </div>
      )}

      {!isReplayActive && showManualColorBar && (
        <div className="overlay-bar">
          <span className="overlay-label">指球（彩球）：</span>
          {availableColors.map((color) => (
            <button
              key={color}
              type="button"
              className={`chip-btn ${effectiveView.nominatedColor === color ? "is-active" : ""}`}
              disabled={strikeThrusting || isSpectatingOnline}
              onClick={() => handleNominateColor(color)}
            >
              <span className={`ball-dot ${color}`} />
              <span>{COLOR_LABELS_ZH[color]}</span>
            </button>
          ))}
        </div>
      )}

      {!isReplayActive &&
        effectiveView.isCompetitive &&
        effectiveView.isMyTurn &&
        phase === "AIMING" &&
        effectiveView.isFreeBallActive && (
        <div className={`overlay-bar ${needFreeBallPick ? "is-emerald" : ""}`}>
          <span className="overlay-label">
            {needFreeBallPick ? "自由球 · 请指定目标球：" : "自由球已指定："}
          </span>
          {eligibleFreeBalls.map((ball) => (
            <button
              key={ball.id}
              type="button"
              className={`chip-btn ${effectiveView.freeBallBallId === ball.id ? "is-active" : ""}`}
              disabled={strikeThrusting}
              onClick={() => handleNominateFreeBall(ball.id)}
            >
              <span className={`ball-dot ${ball.kind}`} />
              <span>
                {ballKindLabelZh(ball.kind)} #{ball.id}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Match 4-option foul decision card (only interactive for decision seat) */}
      {!isReplayActive &&
        effectiveView.isMatch &&
        match !== null &&
        phase === "FOUL_DECISION" &&
        matchFoulPending !== null && (
          <div className="foul-card" role="dialog" aria-label="双人犯规决策">
            <div className="foul-card-head">
              <span className="foul-title">
                {match.players[matchFoulPending.offenderSeat].name} 犯规 · 由{" "}
                {match.players[matchFoulPending.decisionSeat].name} 决策
              </span>
              {effectiveView.lastOutcome && (
                <span className="foul-pts">+{effectiveView.lastOutcome.foulPoints} 分</span>
              )}
            </div>
            {effectiveView.lastOutcome && effectiveView.lastOutcome.foulReasons.length > 0 && (
              <ul className="foul-reasons">
                {effectiveView.lastOutcome.foulReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            )}
            {effectiveView.isMyTurn ? (
              <div className="foul-actions">
                <button
                  type="button"
                  className="hud-btn hud-btn-primary"
                  onClick={() => handleResolveMatchFoul("take-turn")}
                >
                  {matchFoulPending.nextPhaseOnContinue === "PLACING_CUE_BALL"
                    ? "自己接手打（D区摆球）"
                    : "自己接手打"}
                </button>
                <button
                  type="button"
                  className="hud-btn"
                  onClick={() => handleResolveMatchFoul("play-again")}
                >
                  让对方重打
                </button>
                <button
                  type="button"
                  className="hud-btn is-amber"
                  disabled={!matchFoulPending.canCallMiss}
                  onClick={() => handleResolveMatchFoul("miss")}
                >
                  复位重打 Miss
                </button>
                {matchFoulPending.canTakeFreeBall && (
                  <button
                    type="button"
                    className="hud-btn is-emerald-btn"
                    onClick={() => handleResolveMatchFoul("free-ball")}
                  >
                    启用自由球
                  </button>
                )}
              </div>
            ) : (
              <p className="foul-wait-note">
                等待 {match.players[matchFoulPending.decisionSeat].name} 选择犯规处置方式…
              </p>
            )}
            {effectiveView.isMyTurn && !matchFoulPending.canCallMiss && (
              <p className="foul-miss-note">
                {match.snookers.isRequired
                  ? "当前已超分 / 需做斯诺克，依据 WPBSA 规则禁止判 Miss。"
                  : "当前局面不满足判 Miss 条件。"}
              </p>
            )}
          </div>
        )}

      {/* Single-player practice foul decision card */}
      {!isReplayActive &&
        !effectiveView.isMatch &&
        phase === "FOUL_DECISION" &&
        effectiveView.practiceFoulDecision !== null && (
          <div className="foul-card" role="dialog" aria-label="犯规决策">
            <div className="foul-card-head">
              <span className="foul-title">犯规判罚</span>
              {effectiveView.lastOutcome && (
                <span className="foul-pts">+{effectiveView.lastOutcome.foulPoints} 分</span>
              )}
            </div>
            {effectiveView.lastOutcome && effectiveView.lastOutcome.foulReasons.length > 0 && (
              <ul className="foul-reasons">
                {effectiveView.lastOutcome.foulReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            )}
            <div className="foul-actions">
              <button
                type="button"
                className="hud-btn hud-btn-primary"
                onClick={() => handleResolveFoul("continue")}
              >
                继续击球
              </button>
              {effectiveView.practiceFoulDecision.canCallMiss && (
                <button
                  type="button"
                  className="hud-btn is-amber"
                  onClick={() => handleResolveFoul("miss")}
                >
                  判 Miss 重打
                </button>
              )}
              {effectiveView.practiceFoulDecision.canTakeFreeBall && (
                <button
                  type="button"
                  className="hud-btn is-emerald-btn"
                  onClick={() => handleResolveFoul("free-ball")}
                >
                  指定自由球
                </button>
              )}
            </div>
          </div>
        )}

      {!isReplayActive && !effectiveView.isMatch && phase === "FRAME_OVER" && practiceRules !== null && (
        <div className="frame-over-bar">
          <span>
            本局结束 · 比分 {practiceRules.frameScore} : {practiceRules.opponentScore} · 最高单杆{" "}
            {practiceRules.highestBreak}
          </span>
          <button
            type="button"
            className="hud-btn hud-btn-primary"
            onClick={handleResetRack}
          >
            再来一局
          </button>
        </div>
      )}

      {!isReplayActive && turnToastText !== null && phase === "AIMING" && (
        <div
          className={`outcome-toast is-turn ${showRespottedBlackBanner ? "is-below-banner" : ""}`}
          role="status"
        >
          {turnToastText}
        </div>
      )}

      {!isReplayActive &&
        turnToastText === null &&
        showOutcomeToast &&
        phase === "AIMING" &&
        effectiveView.lastOutcome !== null &&
        (effectiveView.lastOutcome.isFoul || effectiveView.lastOutcome.pointsScored > 0) && (
          <div
            className={`outcome-toast ${effectiveView.lastOutcome.isFoul ? "is-foul" : "is-score"} ${showRespottedBlackBanner ? "is-below-banner" : ""}`}
          >
            {effectiveView.lastOutcome.isFoul
              ? `犯规 +${effectiveView.lastOutcome.foulPoints}：${effectiveView.lastOutcome.foulReasons[0] ?? "犯规"}`
              : `得分 +${effectiveView.lastOutcome.pointsScored} · 单杆 ${currentBreakForToast}`}
          </div>
        )}

      {/* Match large top-left & top-right corner scoreboards */}
      {!isReplayActive && effectiveView.isMatch && match !== null && (
        <MatchCornerScoreboards
          phase={phase}
          match={match}
          activeActorSeat={effectiveView.activeActorSeat}
          mySeat={effectiveView.mySeat}
          seatSummaries={onlineRoom?.seats ?? null}
        />
      )}

      {/* Free-table pocket tray (bottom-left, practice free-table only) */}
      {!isReplayActive && !effectiveView.isMatch && effectiveView.practiceMode === "free-table" && pottedBalls.length > 0 && (
        <div className="pocket-tray" aria-label="落袋球托盘">
          <span className="tray-label">落袋球（点击放回）：</span>
          <div className="tray-list">
            {pottedBalls.map((ball) => (
              <button
                key={ball.id}
                type="button"
                className="chip-btn"
                onClick={() => handleReturnPottedBall(ball.id)}
              >
                <span className={`ball-dot ${ball.kind}`} />
                <span>{ballKindLabelZh(ball.kind)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Replay playback dock */}
      {isReplayActive && replayUi && (
        <section className="replay-dock" aria-label="慢放回放控制台">
          <div className="replay-controls-row">
            <span className="replay-badge">慢放回放</span>
            <button
              type="button"
              className="hud-btn hud-btn-primary"
              onClick={handleReplayTogglePlay}
              title="播放 / 暂停 (Space)"
            >
              {replayUi.isPlaying ? "暂停 (Space)" : replayUi.isFinished ? "重播 (Space)" : "播放 (Space)"}
            </button>
            <button
              type="button"
              className="hud-btn"
              onClick={handleReplayRestart}
              title="从头重播"
            >
              重播
            </button>
            <div className="guideline-seg" role="group" aria-label="回放倍速">
              {REPLAY_SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  className={`guideline-pill-btn ${replayUi.speed === spd ? "is-active" : ""}`}
                  onClick={() => handleReplaySpeedChange(spd)}
                >
                  {spd}x
                </button>
              ))}
            </div>
            <span className="hud-bar-divider" aria-hidden="true" />
            <div className="seg-row" role="group" aria-label="回放机位">
              {CAMERA_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`hud-btn ${cameraMode === opt.id ? "is-active" : ""}`}
                  onClick={() => handleSetCameraMode(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {cameraMode === "orbit" && (
              <button
                type="button"
                className="hud-btn"
                onClick={() =>
                  handleSetOrbitFocus(orbitFocus === "table" ? "cue-ball" : "table")
                }
                title="切换环绕聚焦中心"
              >
                聚焦：{orbitFocus === "table" ? "球台" : "母球"}
              </button>
            )}
            <button
              type="button"
              className="hud-btn is-amber"
              onClick={exitReplay}
              title="退出回放 (Esc / R)"
            >
              退出回放 (Esc)
            </button>
          </div>
          <div className="replay-timeline-row">
            <input
              type="range"
              className="replay-timeline"
              min={0}
              max={1}
              step={0.001}
              value={replayUi.progress}
              aria-label="回放进度"
              onChange={(event) => handleReplaySeek(Number(event.target.value))}
              onPointerUp={(event) => event.currentTarget.blur()}
            />
            <span className="replay-timecode">
              {formatReplayTime(replayUi.currentTime)} / {formatReplayTime(replayUi.totalDuration)}
            </span>
          </div>
        </section>
      )}

      {/* Bottom-center camera bar & dynamic single-line hint */}
      {!isReplayActive && (
        <footer className="hud-bottom-center">
          <div className="camera-row">
            <div className="seg-row" role="group" aria-label="机位切换">
              {CAMERA_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`hud-btn ${cameraMode === opt.id ? "is-active" : ""}`}
                  onClick={() => handleSetCameraMode(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {cameraMode === "cue-line" && (
              <span className={`eye-chip ${railClearanceActive ? "is-lifted" : ""}`}>
                眼高 {eyeCm}cm{railClearanceActive ? " · 贴库抬升" : ""}
              </span>
            )}
            <span className="hud-bar-divider" aria-hidden="true" />
            <div className="guideline-seg" role="group" aria-label="瞄准辅助线档位">
              {guidelineOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`guideline-pill-btn ${effectiveGuidelineLevel === opt.value ? "is-active" : ""}`}
                  disabled={effectiveView.isOnline}
                  onClick={() => handleSetGuidelineLevel(opt.value)}
                  title={
                    effectiveView.isOnline
                      ? `联机房间已锁定：${opt.label}`
                      : `辅助线：${opt.label}（快捷键 G 循环切换）`
                  }
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {isSpectatingOnline && (
              <span className="spectate-pill" role="status">观战中</span>
            )}
          </div>
          <p className="hint-line">{hintText}</p>
        </footer>
      )}

      {/* Bottom-right compact shot console */}
      {!isReplayActive && (
        <div
          className={`shot-console ${isSpectatingOnline ? "is-spectating" : ""}`}
          aria-label={isSpectatingOnline ? "观战模式（击球已锁定）" : "击球控制台"}
        >
          <div className={`power-box ${aimState.lockState === "locked" ? "is-locked" : ""}`}>
            <div className="power-head">
              <span className="power-title">力度</span>
              <span className="power-pace">{getPaceLabel(aimState.power)}</span>
              <span className="power-pct">{powerPct}%</span>
            </div>
            <input
              type="range"
              className="power-slider"
              min={0.02}
              max={1}
              step={0.01}
              value={aimState.power}
              disabled={phase !== "AIMING" || strikeThrusting || isSpectatingOnline}
              onChange={(event) => handlePowerSliderChange(Number(event.target.value))}
              onPointerUp={(event) => event.currentTarget.blur()}
            />
            <div className="shot-btn-row">
              {aimState.lockState === "unlocked" ? (
                <button
                  type="button"
                  className="hud-btn hud-btn-primary shot-main-btn"
                  disabled={phase !== "AIMING" || strikeThrusting || isSpectatingOnline}
                  onClick={() => {
                    unlockAudio();
                    aimControllerRef.current?.lock();
                    syncAimUi();
                    refreshAimGuide();
                    sendOnlineAimSync(true);
                  }}
                >
                  锁定方向
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="hud-btn hud-btn-primary shot-main-btn"
                    disabled={
                      phase !== "AIMING" ||
                      needFreeBallPick ||
                      strikeThrusting ||
                      online.state.awaitingStrikeAck ||
                      isSpectatingOnline
                    }
                    onClick={performStrike}
                  >
                    {online.state.awaitingStrikeAck ? "出杆中…" : "出杆"}
                  </button>
                  <button
                    type="button"
                    className="hud-btn"
                    disabled={strikeThrusting || isSpectatingOnline}
                    onClick={() => {
                      aimControllerRef.current?.unlock();
                      syncAimUi();
                      refreshAimGuide();
                      sendOnlineAimSync(true);
                      if (cameraControllerRef.current?.getMode() === "cue-line") {
                        requestPointerLockRef.current?.();
                      }
                    }}
                  >
                    解锁
                  </button>
                </>
              )}
            </div>
          </div>

          <CueTipControl
            offset={aimState.tipOffset}
            maxTipOffsetRatio={effectiveView.physics.maxTipOffsetRatio}
            minTipY={cueClearanceUi.minTipY}
            elevationDeg={cueClearanceUi.elevationDeg}
            blockedBy={cueClearanceUi.blockedBy}
            stunGuide={stunGuide}
            disabled={phase !== "AIMING" || strikeThrusting || isSpectatingOnline}
            enableKeyboardShortcuts={false}
            sizePx={104}
            onChange={handleTipOffsetChange}
          />
        </div>
      )}

      {/* Match summary modal (FRAME_OVER / MATCH_OVER) */}
      {isSummaryModalOpen && match !== null && (
        <MatchSummaryModal
          phase={phase === "MATCH_OVER" ? "MATCH_OVER" : "FRAME_OVER"}
          match={match}
          onlineState={onlineSummaryState}
          onStartNextFrame={handleStartNextFrame}
          onRematch={handleRematch}
          onOpenNewSetup={handleOpenMatchSetup}
          onExitToPractice={handleExitToPractice}
        />
      )}

      {/* Online lobby modal */}
      <OnlineLobbyModal
        open={online.isLobbyOpen}
        initialTab={online.lobbyInitialTab}
        initialRoomCode={online.lobbyInitialRoomCode}
        connectionState={online.connectionState}
        waitingRoom={online.waitingRoom}
        lanInviteHosts={online.state.lanInviteHosts}
        errorText={online.state.errorText}
        onCreateRoom={online.createRoom}
        onJoinRoom={online.joinRoom}
        onCancel={online.closeLobby}
      />

      {/* Local match setup modal */}
      {setupOpen && (
        <MatchSetupModal
          initialConfig={lastMatchConfigForModal}
          onCancel={handleCloseMatchSetup}
          onStart={handleStartLocalMatch}
        />
      )}

      {/* Confirmation modal for concede / exiting active match */}
      <ConfirmModal
        open={confirmAction !== null}
        title={
          confirmAction === "concede"
            ? "确认认输本局？"
            : effectiveView.isOnline
              ? "离开联机房间？"
              : "返回单人练球？"
        }
        message={
          confirmAction === "concede"
            ? effectiveView.isMatch && match !== null
              ? `当前行动方「${match.players[effectiveView.activeActorSeat ?? match.activeSeat].name}」将直接认输本局，对手自动赢得本局。`
              : "确认认输本局吗？"
            : effectiveView.isOnline
              ? "离开房间将立即退出本次联机对局并吊销重连凭据，返回单人练球（原有练习局面会保留）。"
              : "当前双人对局尚未结束，返回单人练球将放弃本次对局进度（单人练球原有局面会无损恢复）。"
        }
        confirmLabel={
          confirmAction === "concede"
            ? "确认认输"
            : effectiveView.isOnline
              ? "确认离开房间"
              : "确认返回"
        }
        danger={confirmAction === "concede" || effectiveView.isOnline}
        onConfirm={handleConfirmAction}
        onCancel={handleCancelConfirm}
      />

      {/* Keyboard shortcuts & help modal */}
      <ShortcutsHelpModal
        open={helpOpen}
        isMatchMode={effectiveView.isMatch}
        isOnlineMode={effectiveView.isOnline}
        onClose={handleCloseHelp}
      />
    </div>
  );
}
