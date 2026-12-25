import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { createSnookerSoundEngine, type SnookerSoundEngine } from "./audio/soundEngine";
import { CueTipControl } from "./components/CueTipControl";
import { DEFAULT_PHYSICS_CONFIG, STANDARD_TABLE_DIMENSIONS } from "./core/config";
import { ESCAPE_DRILLS, getEscapeDrillById, isEscapeDrillId } from "./core/escapeDrills";
import { buildTableGeometry, type TableGeometry } from "./core/pockets";
import { createPracticeSession } from "./core/practiceSession";
import { RACK_PRESET_LABELS_ZH } from "./core/rack";
import {
  ballKindLabelZh,
  COLOR_LABELS_ZH,
  COLOR_ORDER_ASC,
  findLegalTablePlacement,
  isBallLegalOn,
} from "./core/rules";
import type {
  BallOn,
  BallSnapshot,
  ColorBallKind,
  CueTipOffset,
  FoulDecisionAction,
  PracticeMode,
  PracticeSession,
  RackPresetId,
  SessionSnapshot,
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
  snapshot: SessionSnapshot,
  cameraMode: CameraMode,
  lockState: AimState["lockState"],
  fastForwarding: boolean,
  isPointerLocked: boolean,
  isThrusting: boolean,
): string {
  if (isThrusting) {
    return "出杆击球中...";
  }
  if (snapshot.phase === "SIMULATING") {
    return fastForwarding
      ? "快进模拟中（3x）· 松开 F 恢复常速"
      : "球体运行中 · 按住 F 3x 快进 · 1/2/3 切换机位";
  }
  if (snapshot.phase === "PLACING_CUE_BALL") {
    return snapshot.cuePlacementArea === "d-zone"
      ? "D 区摆球：移动鼠标预览位置，合法（绿）时左击放置母球"
      : "自由摆球：移动鼠标至合法（绿）位置，左击放置母球";
  }
  if (snapshot.phase === "FOUL_DECISION") {
    return "发生犯规 · 请在上方决策卡片选择继续、Miss 或自由球";
  }
  if (snapshot.phase === "FRAME_OVER") {
    return "本局已结束 · 点击「再来一局」重新开球";
  }
  if (snapshot.rules.isFreeBallActive && snapshot.rules.freeBallBallId === null) {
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

  const sessionRef = useRef<PracticeSession | null>(null);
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

  const snapshotRef = useRef<SessionSnapshot | null>(null);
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

  const initialSession = useRef<PracticeSession | null>(null);
  if (!initialSession.current) {
    initialSession.current = createPracticeSession({
      seed: DEFAULT_SEED,
      mode: "rule-break",
      preset: "standard",
    });
  }

  const [snapshot, setSnapshot] = useState<SessionSnapshot>(() =>
    initialSession.current!.getSnapshot(),
  );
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
    loadSavedGuidelineLevel(),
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
  const [muted, setMuted] = useState<boolean>(false);
  const [volume, setVolume] = useState<number>(0.75);
  const [fastForwarding, setFastForwarding] = useState<boolean>(false);
  const [showOutcomeToast, setShowOutcomeToast] = useState<boolean>(false);
  const [isPointerLocked, setIsPointerLocked] = useState<boolean>(false);
  const [cueClearanceUi, setCueClearanceUi] =
    useState<CueClearanceUiState>(DEFAULT_CUE_CLEARANCE_UI);
  const cueClearanceUiRef = useRef<CueClearanceUiState>(DEFAULT_CUE_CLEARANCE_UI);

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
    const session = sessionRef.current;
    const snap = snapshotRef.current;
    const aim = aimControllerRef.current;
    if (!guideline || !cueRenderer || !session || !snap || !aim) {
      return;
    }

    const curAim = aim.getState();
    const cueBall = getCueBall(snap.balls);
    const isAimingCue = snap.phase === "AIMING" && cueBall !== null && !cueBall.potted;
    const thrusting = strikeThrustingRef.current || cueRenderer.isThrusting();
    let effectiveTipOffset = curAim.tipOffset;
    let cueElevationRad = 1.8 * (Math.PI / 180);

    if (isAimingCue && cueBall) {
      const pullbackMeters = computePullbackMeters(curAim.power, curAim.lockState);
      const clearance = computeCueClearance({
        cueBall,
        aimAngleRad: curAim.angleRad,
        balls: snap.balls,
        table: snap.table,
        tipOffset: curAim.tipOffset,
        maxTipOffsetRatio: snap.physics.maxTipOffsetRatio,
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
      isAimingCue && cueBall ? session.computeAimPreview(curAim.angleRad) : null;

    syncAimDistanceUi(
      preview && preview.hit.kind === "ball" ? preview.travelDistance : null,
    );

    guideline.update({
      level: guidelineLevelRef.current,
      phase: snap.phase,
      activePreset: snap.activePreset,
      cuePlacementArea: snap.cuePlacementArea,
      balls: snap.balls,
      cueBall,
      aimAngleRad: curAim.angleRad,
      power: curAim.power,
      tipOffset: effectiveTipOffset,
      lockState: curAim.lockState,
      aimPreview: preview,
      lastShotTrail: snap.lastShotTrail,
      showShotTrail: showShotTrailRef.current,
      shotCount: snap.shotCount,
      isDraggingBall: isDraggingBallRef.current,
      isThrusting: thrusting,
      ghostPlacement: ghostRef.current,
    });

    if (!cueRenderer.isAnimatingStrike()) {
      const showCue = isAimingCue && cueBall !== null && !(ghostRef.current?.visible);
      if (showCue && cueBall) {
        const maxOffsetMeters = snap.table.ballRadius * snap.physics.maxTipOffsetRatio;
        const yTipMeters = snap.table.ballRadius + effectiveTipOffset.y * maxOffsetMeters;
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

  const commitSnapshot = useCallback(
    (nextSnap: SessionSnapshot, resetAimAngle = false): void => {
      snapshotRef.current = nextSnap;
      setSnapshot(nextSnap);
      if (nextSnap.phase !== "AIMING") {
        exitPointerLockRef.current?.();
      }
      if (resetAimAngle && aimControllerRef.current) {
        const angle = computeInitialAimAngle(nextSnap);
        aimControllerRef.current.forceSetAngle(angle);
        aimControllerRef.current.unlock();
        syncAimUi();
      }
      refreshAimGuide();
    },
    [refreshAimGuide, syncAimUi],
  );

  const performStrike = useCallback((): void => {
    const session = sessionRef.current;
    const aim = aimControllerRef.current;
    const cueRenderer = cueRendererRef.current;
    const snap = snapshotRef.current;
    if (!session || !aim || !cueRenderer || !snap || snap.phase !== "AIMING") {
      return;
    }
    if (strikeThrustingRef.current || cueRenderer.isThrusting()) {
      return;
    }
    if (
      snap.rules.mode === "rule-break" &&
      snap.rules.isFreeBallActive &&
      snap.rules.freeBallBallId === null
    ) {
      return;
    }

    const curAimForStrike = aim.getState();
    const cueBallForStrike = getCueBall(snap.balls);
    if (!cueBallForStrike || cueBallForStrike.potted) {
      return;
    }

    const strikeClearance = computeCueClearance({
      cueBall: cueBallForStrike,
      aimAngleRad: curAimForStrike.angleRad,
      balls: snap.balls,
      table: snap.table,
      tipOffset: curAimForStrike.tipOffset,
      maxTipOffsetRatio: snap.physics.maxTipOffsetRatio,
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
      snap.rules.mode === "rule-break" &&
        !snap.rules.isFreeBallActive &&
        snap.rules.ballOn.kind === "any-color" &&
        snap.rules.nominationSource === "manual" &&
        snap.rules.nominatedColor
        ? snap.rules.nominatedColor
        : undefined,
    );
    if (!strikeInput) {
      return;
    }

    const tipOffset = strikeInput.tipOffset ?? { x: 0, y: 0 };
    const maxOffsetMeters = snap.table.ballRadius * snap.physics.maxTipOffsetRatio;
    const frozenPose: CueStrikePose = {
      cueBallX: cueBallForStrike.x,
      cueBallY: cueBallForStrike.y,
      aimAngleRad: strikeInput.angleRad,
      power: strikeInput.power,
      tipOffset,
      lockState: curAimForStrike.lockState,
      elevationRad: strikeClearance.elevationRad,
      yTipMeters: snap.table.ballRadius + tipOffset.y * maxOffsetMeters,
    };

    unlockAudio();
    cancelPointerSessionRef.current?.();
    exitPointerLockRef.current?.();
    setShowOutcomeToast(false);
    ghostRef.current = null;

    const started = cueRenderer.startStrike(frozenPose, () => {
      strikeThrustingRef.current = false;
      setStrikeThrusting(false);

      const liveSession = sessionRef.current;
      if (!liveSession) {
        return;
      }
      liveSession.strike(strikeInput);
      // Drain the queued cue_strike event on the exact impact frame so audio & visual sync with zero double-trigger
      const impactSnap = liveSession.step(0, 1);
      soundEngineRef.current?.playEvents(impactSnap.recentEvents);
      cameraControllerRef.current?.notifyShotStarted(strikeInput.angleRad);
      snapshotRef.current = impactSnap;
      setSnapshot(impactSnap);
      guidelineRef.current?.invalidateTrailCache();
      refreshAimGuide();
      syncCameraUi();
    });

    if (started) {
      strikeThrustingRef.current = true;
      setStrikeThrusting(true);
      refreshAimGuide();
    }
  }, [refreshAimGuide, syncAimUi, syncCameraUi, syncCueClearanceUi, unlockAudio]);

  const handleSetCameraMode = useCallback(
    (nextMode: CameraMode): void => {
      const cam = cameraControllerRef.current;
      if (!cam) {
        return;
      }
      cam.setMode(nextMode);
      syncCameraUi();
      const snap = snapshotRef.current;
      const aim = aimControllerRef.current;
      if (
        nextMode === "cue-line" &&
        snap?.phase === "AIMING" &&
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
    if (strikeThrustingRef.current) {
      return;
    }
    const session = sessionRef.current;
    const ballRenderer = ballRendererRef.current;
    const aim = aimControllerRef.current;
    const cam = cameraControllerRef.current;
    if (!session || !aim || !cam) {
      return;
    }
    unlockAudio();
    cancelPointerSessionRef.current?.();
    cueRendererRef.current?.cancelAnimation();
    guidelineRef.current?.invalidateTrailCache();
    setShowOutcomeToast(false);
    const nextSnap = session.resetRack();
    ballRenderer?.resetDropState();
    ballRenderer?.sync(nextSnap.balls, 0);
    aim.resetAfterShot();
    cam.notifyShotSettled();
    commitSnapshot(nextSnap, true);
    syncAimUi();
    syncCameraUi();
  }, [commitSnapshot, syncAimUi, syncCameraUi, unlockAudio]);

  const handleLoadPreset = useCallback(
    (preset: RackPresetId): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      const session = sessionRef.current;
      const ballRenderer = ballRendererRef.current;
      const aim = aimControllerRef.current;
      const cam = cameraControllerRef.current;
      if (!session || !aim || !cam) {
        return;
      }
      unlockAudio();
      cancelPointerSessionRef.current?.();
      cueRendererRef.current?.cancelAnimation();
      guidelineRef.current?.invalidateTrailCache();
      setShowOutcomeToast(false);
      // Escape drills strictly run under rule-break with fixed cue ball entering AIMING directly
      if (isEscapeDrillId(preset) && session.getSnapshot().rules.mode !== "rule-break") {
        session.setMode("rule-break");
      }
      const nextSnap = session.loadPreset(preset);
      ballRenderer?.resetDropState();
      ballRenderer?.sync(nextSnap.balls, 0);
      aim.resetAfterShot();
      cam.notifyShotSettled();
      commitSnapshot(nextSnap, true);
      syncAimUi();
      syncCameraUi();
    },
    [commitSnapshot, syncAimUi, syncCameraUi, unlockAudio],
  );

  const handleSetMode = useCallback(
    (nextMode: PracticeMode): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      const session = sessionRef.current;
      const ballRenderer = ballRendererRef.current;
      const aim = aimControllerRef.current;
      if (!session || !aim) {
        return;
      }
      unlockAudio();
      cancelPointerSessionRef.current?.();
      cueRendererRef.current?.cancelAnimation();
      guidelineRef.current?.invalidateTrailCache();
      setShowOutcomeToast(false);
      const nextSnap = session.setMode(nextMode);
      ballRenderer?.sync(nextSnap.balls, 0);
      aim.unlock();
      commitSnapshot(nextSnap, false);
      syncAimUi();
    },
    [commitSnapshot, syncAimUi, unlockAudio],
  );

  const handleUndo = useCallback((): void => {
    if (strikeThrustingRef.current) {
      return;
    }
    const session = sessionRef.current;
    const ballRenderer = ballRendererRef.current;
    const aim = aimControllerRef.current;
    const cam = cameraControllerRef.current;
    if (!session || !aim || !cam) {
      return;
    }
    const result = session.undo();
    if (!result) {
      return;
    }
    unlockAudio();
    cancelPointerSessionRef.current?.();
    cueRendererRef.current?.cancelAnimation();
    guidelineRef.current?.invalidateTrailCache();
    setShowOutcomeToast(false);
    ballRenderer?.resetDropState();
    ballRenderer?.sync(result.snapshot.balls, 0);
    aim.restoreFromUndo(result.restoredShot);
    cam.notifyShotSettled();
    commitSnapshot(result.snapshot, false);
    syncAimUi();
    syncCameraUi();
  }, [commitSnapshot, syncAimUi, syncCameraUi, unlockAudio]);

  const handleTipOffsetChange = useCallback(
    (next: CueTipOffset): void => {
      if (strikeThrustingRef.current) {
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
    },
    [refreshAimGuide, syncAimUi, unlockAudio],
  );

  const handlePowerSliderChange = useCallback(
    (nextPower: number): void => {
      if (strikeThrustingRef.current) {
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
    },
    [refreshAimGuide, syncAimUi, unlockAudio],
  );

  const handleSetGuidelineLevel = useCallback(
    (nextLevel: GuidelineLevel): void => {
      guidelineLevelRef.current = nextLevel;
      setGuidelineLevel(nextLevel);
      saveGuidelineLevel(nextLevel);
      refreshAimGuide();
    },
    [refreshAimGuide],
  );

  const handleCycleGuidelineLevel = useCallback((): void => {
    const idx = GUIDELINE_LEVEL_OPTIONS.findIndex(
      (opt) => opt.value === guidelineLevelRef.current,
    );
    const next =
      GUIDELINE_LEVEL_OPTIONS[(idx + 1) % GUIDELINE_LEVEL_OPTIONS.length].value;
    handleSetGuidelineLevel(next);
  }, [handleSetGuidelineLevel]);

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
      const session = sessionRef.current;
      if (!session) {
        return;
      }
      if (session.nominateColor(color)) {
        commitSnapshot(session.getSnapshot(), false);
      }
    },
    [commitSnapshot],
  );

  const handleNominateFreeBall = useCallback(
    (ballId: number): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      const session = sessionRef.current;
      if (!session) {
        return;
      }
      if (session.nominateFreeBall(ballId)) {
        commitSnapshot(session.getSnapshot(), false);
      }
    },
    [commitSnapshot],
  );

  const handleResolveFoul = useCallback(
    (action: FoulDecisionAction): void => {
      const session = sessionRef.current;
      const ballRenderer = ballRendererRef.current;
      if (!session) {
        return;
      }
      if (session.resolveFoulDecision(action)) {
        setShowOutcomeToast(false);
        const nextSnap = session.getSnapshot();
        ballRenderer?.sync(nextSnap.balls, 0);
        commitSnapshot(nextSnap, action === "miss");
      }
    },
    [commitSnapshot],
  );

  const handleReturnPottedBall = useCallback(
    (ballId: number): void => {
      const session = sessionRef.current;
      const geometry = geometryRef.current;
      const ballRenderer = ballRendererRef.current;
      const snap = snapshotRef.current;
      if (!session || !geometry || !snap || snap.rules.mode !== "free-table") {
        return;
      }
      if (snap.phase !== "AIMING") {
        return;
      }
      const mutableBalls = snap.balls.map((b) => ({ ...b, quat: { ...b.quat } }));
      const pos = findLegalTablePlacement(
        ballId,
        snap.table.width * 0.5,
        snap.table.height * 0.5,
        mutableBalls,
        snap.table,
        geometry,
        snap.physics.pocketFallPullMargin,
      );
      if (!pos) {
        return;
      }
      if (session.placeBall(ballId, pos.x, pos.y)) {
        unlockAudio();
        guidelineRef.current?.invalidateTrailCache();
        const nextSnap = session.getSnapshot();
        ballRenderer?.sync(nextSnap.balls, 0);
        commitSnapshot(nextSnap, false);
      }
    },
    [commitSnapshot, unlockAudio],
  );

  // Main Three.js + session + pointer + keyboard bootstrap
  useEffect(() => {
    const container = viewportRef.current;
    const session = initialSession.current;
    if (!container || !session) {
      return;
    }

    const table = STANDARD_TABLE_DIMENSIONS;
    const physics = DEFAULT_PHYSICS_CONFIG;
    const geometry = buildTableGeometry(table);
    sessionRef.current = session;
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
          snapshotRef.current?.phase !== "SIMULATING" ||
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

    const initialSnap = session.getSnapshot();
    snapshotRef.current = initialSnap;
    const aimController = new AimController(computeInitialAimAngle(initialSnap));
    aimControllerRef.current = aimController;

    ballRenderer.sync(initialSnap.balls, 0);
    const initialCue = getCueBall(initialSnap.balls);
    cameraController.snap({
      cueBallCore: initialCue,
      aimAngleRad: aimController.getState().angleRad,
      table,
      phase: initialSnap.phase,
    });
    cameraController.applyToCamera(sceneManager.camera);
    setSnapshot(initialSnap);
    setAimState(aimController.getState());
    syncCameraUi();
    refreshAimGuide();

    const canvas = sceneManager.renderer.domElement;
    canvas.style.touchAction = "none";

    const requestCanvasPointerLock = (): void => {
      if (drawerOpenRef.current) {
        return;
      }
      const snap = snapshotRef.current;
      const cam = cameraControllerRef.current;
      const aim = aimControllerRef.current;
      if (
        !snap ||
        !cam ||
        !aim ||
        typeof canvas.requestPointerLock !== "function"
      ) {
        return;
      }
      if (
        cam.getMode() !== "cue-line" ||
        snap.phase !== "AIMING" ||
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
      const snap = snapshotRef.current;
      if (!snap || snap.phase !== "PLACING_CUE_BALL") {
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const ndc = clientPointToNdc(clientX, clientY, rect);
      const hit = raycastTablePlane(ndc, sceneManager.camera, table);
      if (!hit) {
        return;
      }
      const preview = session.previewCueBallPlacement(hit.coreX, hit.coreY);
      ghostRef.current = {
        ballId: 0,
        coreX: preview.x,
        coreY: preview.y,
        isValid: preview.isValid,
        visible: true,
      };
      refreshAimGuide();
    };

    const onContextMenu = (event: MouseEvent): void => {
      event.preventDefault();
    };

    const onPointerDown = (event: PointerEvent): void => {
      if (strikeThrustingRef.current) {
        return;
      }
      unlockAudio();
      if (event.button !== 0 && event.button !== 2) {
        return;
      }
      const snap = snapshotRef.current;
      const cam = cameraControllerRef.current;
      const aim = aimControllerRef.current;
      if (!snap || !cam || !aim) {
        return;
      }

      if (pointerSessionRef.current !== null) {
        return;
      }

      const mode = cam.getMode();
      const lockState = aim.getState().lockState;

      // Pointer Lock active: left click locks aim angle and releases cursor
      if (
        pointerLockedRef.current &&
        event.button === 0 &&
        snap.phase === "AIMING" &&
        lockState === "unlocked" &&
        mode === "cue-line"
      ) {
        aim.lock();
        syncAimUi();
        refreshAimGuide();
        exitCanvasPointerLock();
        return;
      }

      // Placement click
      if (snap.phase === "PLACING_CUE_BALL" && event.button === 0) {
        const rect = canvas.getBoundingClientRect();
        const ndc = clientPointToNdc(event.clientX, event.clientY, rect);
        const hit = raycastTablePlane(ndc, sceneManager.camera, table);
        if (hit && session.placeCueBall(hit.coreX, hit.coreY)) {
          ghostRef.current = null;
          const nextSnap = session.getSnapshot();
          ballRenderer.sync(nextSnap.balls, 0);
          commitSnapshot(nextSnap, true);
          syncCameraUi();
          if (nextSnap.phase === "AIMING" && cam.getMode() === "cue-line") {
            requestCanvasPointerLock();
          }
        }
        return;
      }

      // Free-table ball picking when unlocked in AIMING
      let pickedBallId: number | null = null;
      if (
        event.button === 0 &&
        snap.phase === "AIMING" &&
        snap.rules.mode === "free-table" &&
        lockState === "unlocked"
      ) {
        const rect = canvas.getBoundingClientRect();
        const ndc = clientPointToNdc(event.clientX, event.clientY, rect);
        const pick = pickBallAtRay(ndc, sceneManager.camera, snap.balls, table, 1.25);
        if (pick) {
          pickedBallId = pick.ballId;
          isDraggingBallRef.current = true;
          setIsDraggingBall(true);
          const preview = session.previewBallPlacement(
            pick.ballId,
            pick.ball.x,
            pick.ball.y,
          );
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

      const isPowerPull =
        event.button === 0 &&
        snap.phase === "AIMING" &&
        lockState === "locked" &&
        (mode === "cue-line" || mode === "top-down");

      const isOrbitDrag =
        mode === "orbit"
          ? (event.button === 0 || event.button === 2) && pickedBallId === null
          : event.button === 2 &&
            (snap.phase === "SIMULATING" || snap.phase === "PLACING_CUE_BALL");

      const isEyeDrag =
        event.button === 2 && mode === "cue-line" && snap.phase === "AIMING";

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
      const snap = snapshotRef.current;
      const cam = cameraControllerRef.current;
      const aim = aimControllerRef.current;
      if (!snap || !cam || !aim) {
        return;
      }

      const p = pointerSessionRef.current;

      // Pointer Lock 1:1 infinite 360-degree cue-line aiming
      if (
        pointerLockedRef.current &&
        cam.getMode() === "cue-line" &&
        snap.phase === "AIMING" &&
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
                cueBallCore: getCueBall(snap.balls),
                aimAngleRad: aim.getState().angleRad,
                table,
                phase: snap.phase,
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
                cueBallCore: getCueBall(snap.balls),
                aimAngleRad: aim.getState().angleRad,
                table,
                phase: snap.phase,
              });
              cam.applyToCamera(sceneManager.camera);
            }
            refreshAimGuide();
          }
        }
        return;
      }

      // Hover behavior when no button is held down
      if (!p) {
        if (snap.phase === "PLACING_CUE_BALL") {
          updateGhostForPlacement(event.clientX, event.clientY);
          return;
        }
        const mode = cam.getMode();
        const isFreeCueLine =
          snap.phase === "AIMING" &&
          aim.getState().lockState === "unlocked" &&
          mode === "cue-line";
        if (isFreeCueLine) {
          return;
        }
        if (
          snap.phase === "AIMING" &&
          aim.getState().lockState === "unlocked" &&
          (mode === "orbit" || mode === "top-down")
        ) {
          const cue = getCueBall(snap.balls);
          if (cue && !cue.potted) {
            const rect = canvas.getBoundingClientRect();
            const ndc = clientPointToNdc(event.clientX, event.clientY, rect);
            const hit = raycastTablePlane(ndc, sceneManager.camera, table);
            if (hit && aim.aimAtCorePoint(cue, { x: hit.coreX, y: hit.coreY }, event.shiftKey)) {
              refreshAimGuide();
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
        if (snap.rules.mode !== "free-table" || snap.phase !== "AIMING") {
          cancelPointerSession();
          return;
        }
        const rect = canvas.getBoundingClientRect();
        const ndc = clientPointToNdc(event.clientX, event.clientY, rect);
        const hit = raycastTablePlane(ndc, sceneManager.camera, table);
        if (hit) {
          const preview = session.previewBallPlacement(
            p.pickedBallId,
            hit.coreX,
            hit.coreY,
          );
          ghostRef.current = {
            ballId: p.pickedBallId,
            coreX: preview.x,
            coreY: preview.y,
            isValid: preview.isValid,
            visible: true,
          };
          refreshAimGuide();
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
          cam.syncImmediateIfIdle({
            cueBallCore: getCueBall(snap.balls),
            aimAngleRad: aim.getState().angleRad,
            table,
            phase: snap.phase,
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

      const snap = snapshotRef.current;
      const aim = aimControllerRef.current;
      if (!snap || !aim) {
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
          if (session.placeBall(p.pickedBallId, ghost.coreX, ghost.coreY)) {
            guidelineRef.current?.invalidateTrailCache();
            const nextSnap = session.getSnapshot();
            ballRenderer.sync(nextSnap.balls, 0);
            commitSnapshot(nextSnap, false);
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
      if (snap.phase !== "AIMING") {
        return;
      }

      if (p.button === 2) {
        if (aim.getState().lockState === "locked") {
          aim.unlock();
          syncAimUi();
          refreshAimGuide();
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
      if (strikeThrustingRef.current) {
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
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key === "z") {
        event.preventDefault();
        handleUndo();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const snap = snapshotRef.current;
      const cam = cameraControllerRef.current;
      const aim = aimControllerRef.current;
      if (!snap || !cam || !aim) {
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
      if (key === "m") {
        event.preventDefault();
        handleToggleMute();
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
        event.preventDefault();
        handleUndo();
        return;
      }
      if (key === "escape") {
        event.preventDefault();
        cancelPointerSession();
        aim.endPowerDrag();
        aim.unlock();
        syncAimUi();
        refreshAimGuide();
        return;
      }

      if (snap.phase !== "AIMING") {
        return;
      }

      if (key === "a" || event.key === "ArrowLeft") {
        event.preventDefault();
        if (aim.adjustAngleByKey(-1, event.shiftKey)) {
          refreshAimGuide();
        }
        return;
      }
      if (key === "d" || event.key === "ArrowRight") {
        event.preventDefault();
        if (aim.adjustAngleByKey(1, event.shiftKey)) {
          refreshAimGuide();
        }
        return;
      }
      if (key === "w" || event.key === "ArrowUp") {
        event.preventDefault();
        if (aim.adjustPowerByKey(1, event.shiftKey)) {
          syncAimUi();
          refreshAimGuide();
        }
        return;
      }
      if (key === "s" || event.key === "ArrowDown") {
        event.preventDefault();
        if (aim.adjustPowerByKey(-1, event.shiftKey)) {
          syncAimUi();
          refreshAimGuide();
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
      const curSnap = snapshotRef.current;
      if (!curSnap) {
        return;
      }

      const wasSimulating = curSnap.phase === "SIMULATING";
      // Advance 3D cue strike animation first so thrust completion triggers impact cleanly
      cueRenderer.update(dtSeconds);

      if (wasSimulating) {
        const timeScale = fastForwardRef.current ? FAST_FORWARD_SCALE : 1;
        const nextSnap = session.step(dtSeconds, timeScale);
        // Single audio dispatch strictly after session.step() to prevent double triggering
        soundEngine.playEvents(nextSnap.recentEvents);
        snapshotRef.current = nextSnap;
        ballRenderer.sync(nextSnap.balls, Math.min(dtSeconds, 0.05) * timeScale);

        if (nextSnap.phase !== "SIMULATING") {
          cameraController.notifyShotSettled();
          aimController.resetAfterShot();
          if (nextSnap.phase === "AIMING") {
            aimController.forceSetAngle(computeInitialAimAngle(nextSnap));
          } else {
            exitCanvasPointerLock();
          }
          setSnapshot(nextSnap);
          setAimState(aimController.getState());
          setRailClearanceActive(cameraController.getState().railClearanceActive);
          setShowOutcomeToast(nextSnap.rules.lastOutcome !== null);
          refreshAimGuide();
        }
      } else {
        const latestSnap = snapshotRef.current ?? curSnap;
        ballRenderer.sync(latestSnap.balls, Math.min(dtSeconds, 0.05));
        if (
          latestSnap.phase === "AIMING" &&
          !strikeThrustingRef.current &&
          guideline.hasPendingTrailRefresh()
        ) {
          refreshAimGuide();
        }
      }

      guideline.updatePulse(elapsedSeconds);

      const activeSnap = snapshotRef.current ?? curSnap;
      const cueBall = getCueBall(activeSnap.balls);
      cameraController.update(dtSeconds, {
        cueBallCore: cueBall,
        aimAngleRad: aimController.getState().angleRad,
        table,
        phase: activeSnap.phase,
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
      sessionRef.current = null;
      geometryRef.current = null;
      cancelPointerSessionRef.current = null;
      pointerSessionRef.current = null;
      shiftDownRef.current = false;
      ghostRef.current = null;
      audioUnlockedRef.current = false;
      fastForwardRef.current = false;
      strikeThrustingRef.current = false;
      isDraggingBallRef.current = false;
    };
  }, [
    commitSnapshot,
    handleCycleGuidelineLevel,
    handleSetCameraMode,
    handleToggleMute,
    handleToggleShowShotTrail,
    handleUndo,
    performStrike,
    refreshAimGuide,
    syncAimUi,
    syncCameraUi,
    unlockAudio,
  ]);

  const { rules, phase, activePreset } = snapshot;
  const activeEscapeDrill = isEscapeDrillId(activePreset)
    ? getEscapeDrillById(activePreset)
    : undefined;
  const ballOnView = describeBallOn(
    rules.ballOn,
    rules.nominatedColor,
    rules.isFreeBallActive,
    rules.isRespottedBlack,
  );
  const scoreDiff = rules.frameScore - rules.opponentScore;
  const snookersRequired =
    rules.mode === "rule-break" &&
    phase !== "FRAME_OVER" &&
    Math.abs(scoreDiff) > rules.remainingPoints;
  const pottedBalls = snapshot.balls.filter((b) => b.potted);
  const availableColors = COLOR_ORDER_ASC.filter((color) =>
    snapshot.balls.some((b) => b.kind === color && !b.potted),
  );
  const eligibleFreeBalls = rules.isFreeBallActive
    ? snapshot.balls.filter(
        (b) => !b.potted && b.kind !== "cue" && !isBallLegalOn(b, rules.ballOn),
      )
    : [];
  const needFreeBallPick =
    rules.mode === "rule-break" &&
    phase === "AIMING" &&
    rules.isFreeBallActive &&
    rules.freeBallBallId === null;
  const showManualColorBar =
    rules.mode === "rule-break" &&
    phase === "AIMING" &&
    !rules.isFreeBallActive &&
    rules.ballOn.kind === "any-color";
  const guidelinePolicy = resolveGuidelinePolicy(guidelineLevel);
  const stunGuide = resolveStunGuideForLevel({
    level: guidelineLevel,
    phase,
    awaitingFreeBall: needFreeBallPick,
    isDraggingBall,
    isThrusting: strikeThrusting,
    targetDistanceMeters: aimDistanceMeters,
    power: aimState.power,
    table: snapshot.table,
    physics: snapshot.physics,
  });
  const hintText = getDynamicHint(
    snapshot,
    cameraMode,
    aimState.lockState,
    fastForwarding,
    isPointerLocked,
    strikeThrusting,
  );
  const eyeCm = Math.round(eyeHeightMeters * 100);
  const powerPct = Math.round(aimState.power * 100);

  return (
    <div className="snooker-app">
      <div ref={viewportRef} className="snooker-viewport" />

      {/* Top compact status bar */}
      <header className="hud-top">
        <div className="hud-top-left">
          <button
            type="button"
            className={`hud-btn ${drawerOpen ? "is-active" : ""}`}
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
            title="展开/收起训练与视角设置"
          >
            {drawerOpen ? "收起菜单" : "菜单"}
          </button>

          <button
            type="button"
            className={`mode-badge ${rules.mode === "free-table" ? "is-free" : ""}`}
            disabled={strikeThrusting}
            onClick={() =>
              handleSetMode(rules.mode === "rule-break" ? "free-table" : "rule-break")
            }
            title="点击切换规则清台 / 自由摆球"
          >
            {rules.mode === "rule-break" ? "规则清台" : "自由摆球"}
          </button>

          <div className="preset-label-chip">
            <span className="preset-name">{RACK_PRESET_LABELS_ZH[activePreset]}</span>
            {activeEscapeDrill && guidelinePolicy.showEscapeHints && (
              <span className="preset-hint">{activeEscapeDrill.hint}</span>
            )}
          </div>
        </div>

        <div className="hud-top-center">
          {rules.mode === "rule-break" ? (
            <>
              <div className="score-chip">
                <span className="score-val">{rules.frameScore}</span>
                <span className="score-sep">:</span>
                <span className="score-opp">{rules.opponentScore}</span>
              </div>
              <span className="metric-chip">
                单杆 <strong>{rules.currentBreak}</strong>
              </span>
              <span className="metric-chip">
                最高 <strong>{rules.highestBreak}</strong>
              </span>
              <span className="metric-chip">
                剩分 <strong>{rules.remainingPoints}</strong>
              </span>
              {snookersRequired && (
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
          {fastForwarding && <span className="ff-pill">3x 快进</span>}
          <button
            type="button"
            className="hud-btn"
            disabled={!snapshot.canUndo || strikeThrusting}
            onClick={handleUndo}
            title="悔杆（Z / Ctrl+Z）"
          >
            悔杆{snapshot.undoDepth > 0 ? ` (${snapshot.undoDepth})` : ""}
          </button>
          <button
            type="button"
            className="hud-btn"
            disabled={strikeThrusting}
            onClick={handleResetRack}
            title="重新摆开当前阵型"
          >
            重开
          </button>
          <button
            type="button"
            className={`hud-btn ${muted ? "is-muted" : ""}`}
            onClick={handleToggleMute}
            title="静音（M）"
          >
            {muted ? "已静音" : "音效"}
          </button>
        </div>
      </header>

      {/* Left collapsible drawer (collapsed by default) */}
      {drawerOpen && (
        <aside className="hud-drawer" aria-label="训练与设置">
          <section className="drawer-section">
            <h2 className="drawer-heading">模式</h2>
            <div className="seg-row">
              <button
                type="button"
                className={`hud-btn ${rules.mode === "rule-break" ? "is-active" : ""}`}
                disabled={strikeThrusting}
                onClick={() => handleSetMode("rule-break")}
              >
                规则清台
              </button>
              <button
                type="button"
                className={`hud-btn ${rules.mode === "free-table" ? "is-active" : ""}`}
                disabled={strikeThrusting}
                onClick={() => handleSetMode("free-table")}
              >
                自由摆球
              </button>
            </div>
          </section>

          <section className="drawer-section">
            <h2 className="drawer-heading">辅助线档位（G 循环切换）</h2>
            <div className="drawer-grid">
              {GUIDELINE_LEVEL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`hud-btn ${guidelineLevel === opt.value ? "is-active" : ""}`}
                  onClick={() => handleSetGuidelineLevel(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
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
              value={isEscapeDrillId(activePreset) ? activePreset : ""}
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

          <section className="drawer-section">
            <h2 className="drawer-heading">出杆俯视小窗</h2>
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
      {phase === "SIMULATING" && showShotPip && (
        <aside className="shot-pip-card" aria-label="实时俯视小窗">
          <div className="shot-pip-head">
            <span className="shot-pip-dot" />
            <span className="shot-pip-title">实时俯视</span>
          </div>
          <div ref={pipViewportRef} className="shot-pip-viewport" />
        </aside>
      )}

      {/* Contextual floating overlays */}
      {showManualColorBar && (
        <div className="overlay-bar">
          <span className="overlay-label">指球（彩球）：</span>
          {availableColors.map((color) => (
            <button
              key={color}
              type="button"
              className={`chip-btn ${rules.nominatedColor === color ? "is-active" : ""}`}
              disabled={strikeThrusting}
              onClick={() => handleNominateColor(color)}
            >
              <span className={`ball-dot ${color}`} />
              <span>{COLOR_LABELS_ZH[color]}</span>
            </button>
          ))}
        </div>
      )}

      {rules.mode === "rule-break" && phase === "AIMING" && rules.isFreeBallActive && (
        <div className={`overlay-bar ${needFreeBallPick ? "is-emerald" : ""}`}>
          <span className="overlay-label">
            {needFreeBallPick ? "自由球 · 请指定目标球：" : "自由球已指定："}
          </span>
          {eligibleFreeBalls.map((ball) => (
            <button
              key={ball.id}
              type="button"
              className={`chip-btn ${rules.freeBallBallId === ball.id ? "is-active" : ""}`}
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

      {phase === "FOUL_DECISION" && rules.pendingFoulDecision && (
        <div className="foul-card" role="dialog" aria-label="犯规决策">
          <div className="foul-card-head">
            <span className="foul-title">犯规判罚</span>
            {rules.lastOutcome && (
              <span className="foul-pts">+{rules.lastOutcome.foulPoints} 分</span>
            )}
          </div>
          {rules.lastOutcome && rules.lastOutcome.foulReasons.length > 0 && (
            <ul className="foul-reasons">
              {rules.lastOutcome.foulReasons.map((reason, idx) => (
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
            {rules.pendingFoulDecision.canCallMiss && (
              <button
                type="button"
                className="hud-btn is-amber"
                onClick={() => handleResolveFoul("miss")}
              >
                判 Miss 重打
              </button>
            )}
            {rules.pendingFoulDecision.canTakeFreeBall && (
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

      {phase === "FRAME_OVER" && (
        <div className="frame-over-bar">
          <span>
            本局结束 · 比分 {rules.frameScore} : {rules.opponentScore} · 最高单杆{" "}
            {rules.highestBreak}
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

      {showOutcomeToast &&
        phase === "AIMING" &&
        rules.lastOutcome &&
        (rules.lastOutcome.isFoul || rules.lastOutcome.pointsScored > 0) && (
          <div
            className={`outcome-toast ${rules.lastOutcome.isFoul ? "is-foul" : "is-score"}`}
          >
            {rules.lastOutcome.isFoul
              ? `犯规 +${rules.lastOutcome.foulPoints}：${rules.lastOutcome.foulReasons[0] ?? "犯规"}`
              : `得分 +${rules.lastOutcome.pointsScored} · 单杆 ${rules.currentBreak}`}
          </div>
        )}

      {/* Free-table pocket tray (bottom-left) */}
      {rules.mode === "free-table" && pottedBalls.length > 0 && (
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

      {/* Bottom-center camera bar & dynamic single-line hint */}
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
            {GUIDELINE_LEVEL_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`guideline-pill-btn ${guidelineLevel === opt.value ? "is-active" : ""}`}
                onClick={() => handleSetGuidelineLevel(opt.value)}
                title={`辅助线：${opt.label}（快捷键 G 循环切换）`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
        <p className="hint-line">{hintText}</p>
      </footer>

      {/* Bottom-right compact shot console */}
      <div className="shot-console" aria-label="击球控制台">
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
            disabled={phase !== "AIMING" || strikeThrusting}
            onChange={(event) => handlePowerSliderChange(Number(event.target.value))}
            onPointerUp={(event) => event.currentTarget.blur()}
          />
          <div className="shot-btn-row">
            {aimState.lockState === "unlocked" ? (
              <button
                type="button"
                className="hud-btn hud-btn-primary shot-main-btn"
                disabled={phase !== "AIMING" || strikeThrusting}
                onClick={() => {
                  unlockAudio();
                  aimControllerRef.current?.lock();
                  syncAimUi();
                  refreshAimGuide();
                }}
              >
                锁定方向
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="hud-btn hud-btn-primary shot-main-btn"
                  disabled={phase !== "AIMING" || needFreeBallPick || strikeThrusting}
                  onClick={performStrike}
                >
                  出杆
                </button>
                <button
                  type="button"
                  className="hud-btn"
                  disabled={strikeThrusting}
                  onClick={() => {
                    aimControllerRef.current?.unlock();
                    syncAimUi();
                    refreshAimGuide();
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
          maxTipOffsetRatio={snapshot.physics.maxTipOffsetRatio}
          minTipY={cueClearanceUi.minTipY}
          elevationDeg={cueClearanceUi.elevationDeg}
          blockedBy={cueClearanceUi.blockedBy}
          stunGuide={stunGuide}
          disabled={phase !== "AIMING" || strikeThrusting}
          enableKeyboardShortcuts={false}
          sizePx={104}
          onChange={handleTipOffsetChange}
        />
      </div>
    </div>
  );
}
