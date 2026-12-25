import * as THREE from "three";
import type { CueTipOffset, TableDimensions } from "../core/types";
import type { AimLockState } from "./aimController";
import {
  aimAngleToWorldForward,
  aimAngleToWorldRight,
  coreBallToWorld,
} from "./coords";
import {
  CUE_BASE_ELEVATION_RAD,
  CUE_BASE_GAP_METERS,
  CUE_LENGTH_METERS,
  CUE_MAX_PULLBACK_METERS,
  CUE_MAX_VISUAL_ELEVATION_RAD,
  CUE_TIP_RADIUS_METERS,
  computeTipSurfaceAnchorDist,
  cueRadiusAt,
} from "./cueClearance";

export type CueAnimPhase = "idle" | "pullback" | "thrust" | "follow-through" | "fade-out";

export const THRUST_DURATION_MIN_SEC = 0.055;
export const THRUST_DURATION_MAX_SEC = 0.085;
export const FOLLOW_THROUGH_DURATION_SEC = 0.14;
export const FOLLOW_THROUGH_MIN_METERS = 0.06;
export const FOLLOW_THROUGH_MAX_METERS = 0.14;
export const FADE_OUT_DURATION_SEC = 0.22;
export const UNLOCKED_PULLBACK_RATIO = 0.25;

const LARGE_STEP_THRESHOLD_SEC = 0.03;
const SHADOW_OPACITY_THRESHOLD = 0.35;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function easeOutCubic(u: number): number {
  const t = clamp01(u);
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Duration of the forward strike thrust in seconds, strictly within [0.055, 0.085].
 * Harder shots accelerate faster and complete thrust slightly quicker.
 */
export function computeThrustDurationSeconds(power: number): number {
  return (
    THRUST_DURATION_MAX_SEC -
    (THRUST_DURATION_MAX_SEC - THRUST_DURATION_MIN_SEC) * clamp01(power)
  );
}

/**
 * Pullback offset (meters) behind the cue-tip anchor along the elevated cue axis.
 */
export function computePullbackMeters(power: number, lockState: AimLockState): number {
  const ratio = lockState === "locked" ? 1 : UNLOCKED_PULLBACK_RATIO;
  return CUE_BASE_GAP_METERS + clamp01(power) * CUE_MAX_PULLBACK_METERS * ratio;
}

/**
 * Forward follow-through travel distance (meters) past the impact point (axialOffset = 0).
 * Clamped at high cue elevations so the leather tip never clips below the Y = 0 cloth plane.
 */
export function computeFollowThroughMeters(
  power: number,
  elevationRad: number,
  yTipMeters: number,
): number {
  const base =
    FOLLOW_THROUGH_MIN_METERS +
    (FOLLOW_THROUGH_MAX_METERS - FOLLOW_THROUGH_MIN_METERS) * clamp01(power);
  const safeElev = Number.isFinite(elevationRad) ? Math.max(0, elevationRad) : 0;
  const sinElev = Math.sin(safeElev);
  if (sinElev > 1e-4) {
    const safeTipY = Number.isFinite(yTipMeters) ? yTipMeters : CUE_TIP_RADIUS_METERS;
    const maxBeforeCloth = Math.max(0, (safeTipY - CUE_TIP_RADIUS_METERS) / sinElev);
    return Math.min(base, maxBeforeCloth);
  }
  return base;
}

export interface CueStrikePose {
  readonly cueBallX: number;
  readonly cueBallY: number;
  readonly aimAngleRad: number;
  readonly power: number;
  readonly tipOffset: CueTipOffset;
  readonly lockState: AimLockState;
  readonly elevationRad: number;
  readonly yTipMeters: number;
}

export interface CueStrikeAnimState {
  readonly phase: CueAnimPhase;
  readonly axialOffsetMeters: number;
  readonly opacity: number;
  readonly visible: boolean;
  readonly castShadow: boolean;
  readonly phaseElapsedSec: number;
  readonly phaseDurationSec: number;
  readonly pose: CueStrikePose | null;
}

function clonePose(pose: CueStrikePose): CueStrikePose {
  return {
    cueBallX: pose.cueBallX,
    cueBallY: pose.cueBallY,
    aimAngleRad: pose.aimAngleRad,
    power: clamp01(pose.power),
    tipOffset: { x: pose.tipOffset.x, y: pose.tipOffset.y },
    lockState: pose.lockState,
    elevationRad: Number.isFinite(pose.elevationRad)
      ? Math.max(0, Math.min(CUE_MAX_VISUAL_ELEVATION_RAD, pose.elevationRad))
      : CUE_BASE_ELEVATION_RAD,
    yTipMeters: Number.isFinite(pose.yTipMeters) ? pose.yTipMeters : CUE_TIP_RADIUS_METERS,
  };
}

/**
 * Pure, DOM-free 4-stage strike animation state machine:
 * idle -> pullback (aiming) -> thrust -> follow-through -> fade-out -> idle.
 */
export class CueStrikeAnimController {
  private phase: CueAnimPhase = "idle";
  private phaseElapsedSec = 0;
  private phaseDurationSec = 0;
  private axialOffsetMeters = 0;
  private opacity = 0;
  private visible = false;

  private startPullbackMeters = 0;
  private followThroughMeters = 0;
  private aimPose: CueStrikePose | null = null;
  private frozenPose: CueStrikePose | null = null;
  private onImpact: (() => void) | null = null;
  private impactFired = false;

  public getPhase(): CueAnimPhase {
    return this.phase;
  }

  public isThrusting(): boolean {
    return this.phase === "thrust";
  }

  public isAnimatingStrike(): boolean {
    return (
      this.phase === "thrust" ||
      this.phase === "follow-through" ||
      this.phase === "fade-out"
    );
  }

  public getState(): CueStrikeAnimState {
    const activePose = this.isAnimatingStrike() ? this.frozenPose : this.aimPose;
    return {
      phase: this.phase,
      axialOffsetMeters: this.axialOffsetMeters,
      opacity: this.opacity,
      visible: this.visible,
      castShadow: this.visible && this.opacity > SHADOW_OPACITY_THRESHOLD,
      phaseElapsedSec: this.phaseElapsedSec,
      phaseDurationSec: this.phaseDurationSec,
      pose: activePose ? clonePose(activePose) : null,
    };
  }

  public setAimPose(pose: CueStrikePose | null): void {
    if (this.isAnimatingStrike()) {
      return;
    }
    if (!pose) {
      this.aimPose = null;
      this.phase = "idle";
      this.phaseElapsedSec = 0;
      this.phaseDurationSec = 0;
      this.axialOffsetMeters = 0;
      this.opacity = 0;
      this.visible = false;
      return;
    }

    const cloned = clonePose(pose);
    this.aimPose = cloned;
    this.phase = "pullback";
    this.phaseElapsedSec = 0;
    this.phaseDurationSec = 0;
    this.axialOffsetMeters = computePullbackMeters(cloned.power, cloned.lockState);
    this.opacity = 1;
    this.visible = true;
  }

  public startStrike(pose: CueStrikePose, onImpact: () => void): boolean {
    if (this.isAnimatingStrike()) {
      return false;
    }

    const frozen = clonePose(pose);
    this.frozenPose = frozen;
    this.aimPose = frozen;
    this.onImpact = onImpact;
    this.impactFired = false;

    this.startPullbackMeters = computePullbackMeters(frozen.power, frozen.lockState);
    this.followThroughMeters = computeFollowThroughMeters(
      frozen.power,
      frozen.elevationRad,
      frozen.yTipMeters,
    );

    this.phase = "thrust";
    this.phaseElapsedSec = 0;
    this.phaseDurationSec = computeThrustDurationSeconds(frozen.power);
    this.axialOffsetMeters = this.startPullbackMeters;
    this.opacity = 1;
    this.visible = true;
    return true;
  }

  public step(dtSeconds: number): CueStrikeAnimState {
    if (this.phase === "idle" || this.phase === "pullback") {
      return this.getState();
    }

    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
    const isLargeStep = dt >= LARGE_STEP_THRESHOLD_SEC;
    let remaining = dt;

    // Guard against unexpected infinite loops while allowing clean cross-phase steps
    for (let iter = 0; iter < 6; iter++) {
      if (this.phase === "thrust") {
        this.phaseElapsedSec += remaining;
        if (this.phaseElapsedSec >= this.phaseDurationSec) {
          const overflow = this.phaseElapsedSec - this.phaseDurationSec;
          this.phaseElapsedSec = 0;
          this.phase = "follow-through";
          this.phaseDurationSec = FOLLOW_THROUGH_DURATION_SEC;
          this.axialOffsetMeters = 0;
          this.opacity = 1;
          this.visible = true;

          if (!this.impactFired) {
            this.impactFired = true;
            const cb = this.onImpact;
            this.onImpact = null;
            cb?.();
          }

          // Guard against cancel() or state mutation inside onImpact before applying overflow
          if (this.phase !== "follow-through" || this.phaseElapsedSec !== 0) {
            break;
          }

          // Regular frames pause at exact axialOffset = 0 impact frame; large dt advances across phases
          if (!isLargeStep || overflow <= 1e-9) {
            break;
          }
          remaining = overflow;
          continue;
        }

        const u =
          this.phaseDurationSec > 0
            ? Math.min(1, this.phaseElapsedSec / this.phaseDurationSec)
            : 1;
        this.axialOffsetMeters = this.startPullbackMeters * (1 - u * u);
        this.opacity = 1;
        this.visible = true;
        break;
      }

      if (this.phase === "follow-through") {
        this.phaseElapsedSec += remaining;
        if (this.phaseElapsedSec >= this.phaseDurationSec) {
          const overflow = this.phaseElapsedSec - this.phaseDurationSec;
          this.phaseElapsedSec = 0;
          this.phase = "fade-out";
          this.phaseDurationSec = FADE_OUT_DURATION_SEC;
          this.axialOffsetMeters = -this.followThroughMeters;
          this.opacity = 1;
          this.visible = true;
          if (overflow <= 1e-9) {
            break;
          }
          remaining = overflow;
          continue;
        }

        const u =
          this.phaseDurationSec > 0
            ? Math.min(1, this.phaseElapsedSec / this.phaseDurationSec)
            : 1;
        this.axialOffsetMeters = -this.followThroughMeters * easeOutCubic(u);
        this.opacity = 1;
        this.visible = true;
        break;
      }

      if (this.phase === "fade-out") {
        this.phaseElapsedSec += remaining;
        if (this.phaseElapsedSec >= this.phaseDurationSec) {
          this.phase = "idle";
          this.phaseElapsedSec = 0;
          this.phaseDurationSec = 0;
          this.axialOffsetMeters = -this.followThroughMeters;
          this.opacity = 0;
          this.visible = false;
          this.frozenPose = null;
          this.onImpact = null;
          this.impactFired = false;
          break;
        }

        const u =
          this.phaseDurationSec > 0
            ? Math.min(1, this.phaseElapsedSec / this.phaseDurationSec)
            : 1;
        this.opacity = Math.pow(1 - u, 2);
        this.axialOffsetMeters = -this.followThroughMeters;
        this.visible = this.opacity > 0.001;
        break;
      }

      break;
    }

    return this.getState();
  }

  public cancel(): void {
    this.onImpact = null;
    this.impactFired = false;
    this.frozenPose = null;
    this.phase = "idle";
    this.phaseElapsedSec = 0;
    this.phaseDurationSec = 0;
    this.axialOffsetMeters = 0;
    this.opacity = 0;
    this.visible = false;
  }
}

// ===== Procedural Canvas Textures (only invoked inside CueRenderer) =====

function createAshShaftTexture(): THREE.CanvasTexture {
  const width = 512;
  const height = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to create 2D context for ash cue shaft texture");
  }

  // Warm natural kiln-dried ash base gradient
  const grad = ctx.createLinearGradient(0, 0, width, 0);
  grad.addColorStop(0, "#e2c79a");
  grad.addColorStop(0.25, "#edd6ad");
  grad.addColorStop(0.55, "#dfc08d");
  grad.addColorStop(0.82, "#ebd2a5");
  grad.addColorStop(1, "#e2c79a");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle longitudinal wood grain fibers
  for (let i = 0; i < 64; i++) {
    const x = (i / 64) * width;
    const alpha = 0.04 + ((i * 37) % 10) * 0.006;
    ctx.strokeStyle = i % 2 === 0 ? `rgba(128, 92, 46, ${alpha})` : `rgba(255, 244, 220, ${alpha})`;
    ctx.lineWidth = 1.2 + (i % 3) * 0.6;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    for (let y = 0; y <= height; y += 64) {
      const sway = Math.sin(y * 0.008 + i * 0.7) * 3.5;
      ctx.lineTo(x + sway, y);
    }
    ctx.stroke();
  }

  // Characteristic snooker ash V-chevron feather grain rings ("箭羽纹")
  ctx.strokeStyle = "rgba(112, 76, 36, 0.22)";
  for (let row = 0; row < 20; row++) {
    const cy = 28 + row * 50;
    const spread = 16 + (row % 3) * 6;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    // Draw twin subtle chevrons along two opposite grain faces
    for (const faceX of [width * 0.25, width * 0.75]) {
      ctx.moveTo(faceX - 72, cy + spread);
      ctx.quadraticCurveTo(faceX, cy - spread, faceX + 72, cy + spread);
    }
    ctx.stroke();

    ctx.strokeStyle = "rgba(148, 108, 56, 0.13)";
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    for (const faceX of [width * 0.25, width * 0.75]) {
      ctx.moveTo(faceX - 50, cy + spread * 0.72 + 8);
      ctx.quadraticCurveTo(faceX, cy - spread * 0.52 + 8, faceX + 50, cy + spread * 0.72 + 8);
    }
    ctx.stroke();
    ctx.strokeStyle = "rgba(112, 76, 36, 0.22)";
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createEbonyButtTexture(): THREE.CanvasTexture {
  const width = 512;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to create 2D context for ebony cue butt texture");
  }

  // Deep Macassar ebony base (note: Cylinder UV v=1 is top/butt end, v=0 is bottom/joint end)
  ctx.fillStyle = "#171413";
  ctx.fillRect(0, 0, width, height);

  // Subtle dark chocolate wood streaks
  for (let i = 0; i < 48; i++) {
    const x = (i / 48) * width;
    ctx.fillStyle = i % 3 === 0 ? "rgba(52, 34, 24, 0.28)" : "rgba(12, 10, 10, 0.35)";
    ctx.fillRect(x, 0, 5 + (i % 5), height);
  }

  // 4 symmetric hand-spliced ash/rosewood butterfly points rising from the butt (top of canvas = joint side, bottom = butt)
  // Remember CanvasTexture has flipY=true by default: y=0 in canvas maps to v=1 (+Y local = butt end),
  // y=height maps to v=0 (-Y local = 3/4 joint side).
  const spliceBaseY = 0;
  const spliceTipY = height * 0.62;
  const quarters = 4;
  const qWidth = width / quarters;

  for (let q = 0; q < quarters; q++) {
    const cx = q * qWidth + qWidth * 0.5;
    const halfOuter = qWidth * 0.36;
    const halfInner = qWidth * 0.25;
    const halfCore = qWidth * 0.14;

    // Outer pale maple veneer
    ctx.fillStyle = "#d9c29c";
    ctx.beginPath();
    ctx.moveTo(cx - halfOuter, spliceBaseY);
    ctx.quadraticCurveTo(cx - halfOuter * 0.38, spliceTipY * 0.55, cx, spliceTipY);
    ctx.quadraticCurveTo(cx + halfOuter * 0.38, spliceTipY * 0.55, cx + halfOuter, spliceBaseY);
    ctx.closePath();
    ctx.fill();

    // Rich rosewood accent veneer
    ctx.fillStyle = "#6e2920";
    ctx.beginPath();
    ctx.moveTo(cx - halfInner, spliceBaseY);
    ctx.quadraticCurveTo(cx - halfInner * 0.36, spliceTipY * 0.5, cx, spliceTipY * 0.86);
    ctx.quadraticCurveTo(cx + halfInner * 0.36, spliceTipY * 0.5, cx + halfInner, spliceBaseY);
    ctx.closePath();
    ctx.fill();

    // Inner ebony center dart
    ctx.fillStyle = "#191514";
    ctx.beginPath();
    ctx.moveTo(cx - halfCore, spliceBaseY);
    ctx.quadraticCurveTo(cx - halfCore * 0.32, spliceTipY * 0.44, cx, spliceTipY * 0.72);
    ctx.quadraticCurveTo(cx + halfCore * 0.32, spliceTipY * 0.44, cx + halfCore, spliceBaseY);
    ctx.closePath();
    ctx.fill();
  }

  // Golden-bronze heritage nameplate badge near the butt end (centered on front face q=0)
  const plateW = 78;
  const plateH = 38;
  const plateX = width * 0.5 - plateW * 0.5;
  const plateY = 44;
  ctx.fillStyle = "#c89d47";
  ctx.fillRect(plateX, plateY, plateW, plateH);
  ctx.strokeStyle = "#f4df9d";
  ctx.lineWidth = 2;
  ctx.strokeRect(plateX + 2, plateY + 2, plateW - 4, plateH - 4);
  ctx.fillStyle = "#3a2710";
  ctx.font = "bold 12px serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("147", width * 0.5, plateY + plateH * 0.5);

  // Subtle decorative brass inlay ring line near butt collar
  ctx.fillStyle = "#d4af5a";
  ctx.fillRect(0, 14, width, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

// Segment lengths along local +Y (tip apex at y = 0, butt end at y = CUE_LENGTH_METERS = 1.45)
const Y_TIP_DOME_END = 0.0055;
const Y_TIP_PAD_END = 0.007;
const Y_FERRULE_END = 0.017;
const Y_SHAFT_END = 1.022;
const Y_JOINT_END = 1.03;
const Y_BUTT_END = 1.435;
const Y_COLLAR_END = 1.441;
const Y_BUMPER_END = CUE_LENGTH_METERS;

/**
 * Procedural 5-segment snooker cue stick renderer driven by CueStrikeAnimController.
 * Local origin (0, 0, 0) is the tip apex; local +Y points along the shaft toward the butt.
 * Placement math matches cueClearance.ts and coords.ts identically (zero clipping).
 */
export class CueRenderer {
  public readonly group: THREE.Group;

  private readonly table: TableDimensions;
  private readonly maxTipOffsetRatio: number;
  private readonly animController = new CueStrikeAnimController();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.MeshStandardMaterial[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly shadowMeshes: THREE.Mesh[] = [];

  private readonly tmpBall = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpCueAxis = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpUnitY = new THREE.Vector3(0, 1, 0);

  private lastAppliedOpacity = -1;
  private lastTransparentFlag = false;
  private disposed = false;

  constructor(table: TableDimensions, maxTipOffsetRatio: number) {
    this.table = table;
    this.maxTipOffsetRatio = maxTipOffsetRatio;

    this.group = new THREE.Group();
    this.group.name = "snooker-cue-stick-3d";
    this.group.visible = false;

    const ashTex = createAshShaftTexture();
    const ebonyTex = createEbonyButtTexture();
    this.textures.push(ashTex, ebonyTex);

    // 1. Blue chalked leather tip (domed Lathe) + dark cowhide ring pad
    const rTipPad = cueRadiusAt(Y_TIP_DOME_END);
    const tipProfile: THREE.Vector2[] = [
      new THREE.Vector2(0, 0),
      new THREE.Vector2(rTipPad * 0.42, Y_TIP_DOME_END * 0.08),
      new THREE.Vector2(rTipPad * 0.78, Y_TIP_DOME_END * 0.34),
      new THREE.Vector2(rTipPad * 0.96, Y_TIP_DOME_END * 0.68),
      new THREE.Vector2(rTipPad, Y_TIP_DOME_END),
    ];
    const tipGeo = new THREE.LatheGeometry(tipProfile, 24);
    const tipMat = new THREE.MeshStandardMaterial({
      color: 0x1d5b96,
      roughness: 0.92,
      metalness: 0.0,
    });
    const tipMesh = new THREE.Mesh(tipGeo, tipMat);
    tipMesh.name = "cue-blue-chalk-tip";
    this.group.add(tipMesh);
    this.geometries.push(tipGeo);
    this.materials.push(tipMat);

    const padLen = Y_TIP_PAD_END - Y_TIP_DOME_END;
    const padGeo = new THREE.CylinderGeometry(
      cueRadiusAt(Y_TIP_PAD_END),
      cueRadiusAt(Y_TIP_DOME_END),
      padLen,
      24,
    );
    const padMat = new THREE.MeshStandardMaterial({
      color: 0x2b1e16,
      roughness: 0.85,
      metalness: 0.02,
    });
    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.position.y = Y_TIP_DOME_END + padLen * 0.5;
    padMesh.name = "cue-leather-pad";
    this.group.add(padMesh);
    this.geometries.push(padGeo);
    this.materials.push(padMat);

    // 2. Brass ferrule (0.007 ~ 0.017m)
    const ferruleLen = Y_FERRULE_END - Y_TIP_PAD_END;
    const ferruleGeo = new THREE.CylinderGeometry(
      cueRadiusAt(Y_FERRULE_END),
      cueRadiusAt(Y_TIP_PAD_END),
      ferruleLen,
      24,
    );
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd8b25c,
      roughness: 0.24,
      metalness: 0.88,
    });
    const ferruleMesh = new THREE.Mesh(ferruleGeo, brassMat);
    ferruleMesh.position.y = Y_TIP_PAD_END + ferruleLen * 0.5;
    ferruleMesh.name = "cue-brass-ferrule";
    this.group.add(ferruleMesh);
    this.geometries.push(ferruleGeo);
    this.materials.push(brassMat);

    // 3. Ash wood shaft (0.017 ~ 1.022m) + 3/4 brass joint collar (1.022 ~ 1.030m)
    const shaftLen = Y_SHAFT_END - Y_FERRULE_END;
    const shaftGeo = new THREE.CylinderGeometry(
      cueRadiusAt(Y_SHAFT_END),
      cueRadiusAt(Y_FERRULE_END),
      shaftLen,
      28,
    );
    const shaftMat = new THREE.MeshStandardMaterial({
      map: ashTex,
      roughness: 0.34,
      metalness: 0.04,
    });
    const shaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
    shaftMesh.position.y = Y_FERRULE_END + shaftLen * 0.5;
    shaftMesh.castShadow = true;
    shaftMesh.name = "cue-ash-shaft";
    this.group.add(shaftMesh);
    this.geometries.push(shaftGeo);
    this.materials.push(shaftMat);
    this.shadowMeshes.push(shaftMesh);

    const jointLen = Y_JOINT_END - Y_SHAFT_END;
    const jointGeo = new THREE.CylinderGeometry(
      cueRadiusAt(Y_JOINT_END),
      cueRadiusAt(Y_SHAFT_END),
      jointLen,
      28,
    );
    const jointMesh = new THREE.Mesh(jointGeo, brassMat);
    jointMesh.position.y = Y_SHAFT_END + jointLen * 0.5;
    jointMesh.castShadow = true;
    jointMesh.name = "cue-brass-joint";
    this.group.add(jointMesh);
    this.geometries.push(jointGeo);
    this.shadowMeshes.push(jointMesh);

    // 4. Ebony hand-spliced butt (1.030 ~ 1.435m)
    const buttLen = Y_BUTT_END - Y_JOINT_END;
    const buttGeo = new THREE.CylinderGeometry(
      cueRadiusAt(Y_BUTT_END),
      cueRadiusAt(Y_JOINT_END),
      buttLen,
      32,
    );
    const buttMat = new THREE.MeshStandardMaterial({
      map: ebonyTex,
      roughness: 0.28,
      metalness: 0.08,
    });
    const buttMesh = new THREE.Mesh(buttGeo, buttMat);
    buttMesh.position.y = Y_JOINT_END + buttLen * 0.5;
    buttMesh.castShadow = true;
    buttMesh.name = "cue-ebony-butt";
    this.group.add(buttMesh);
    this.geometries.push(buttGeo);
    this.materials.push(buttMat);
    this.shadowMeshes.push(buttMesh);

    // 5. Brass butt collar (1.435 ~ 1.441m) + black rubber bumper (1.441 ~ 1.450m)
    const collarLen = Y_COLLAR_END - Y_BUTT_END;
    const collarGeo = new THREE.CylinderGeometry(
      cueRadiusAt(Y_COLLAR_END),
      cueRadiusAt(Y_BUTT_END),
      collarLen,
      28,
    );
    const collarMesh = new THREE.Mesh(collarGeo, brassMat);
    collarMesh.position.y = Y_BUTT_END + collarLen * 0.5;
    collarMesh.castShadow = true;
    collarMesh.name = "cue-brass-butt-collar";
    this.group.add(collarMesh);
    this.geometries.push(collarGeo);
    this.shadowMeshes.push(collarMesh);

    const bumperLen = Y_BUMPER_END - Y_COLLAR_END;
    const bumperGeo = new THREE.CylinderGeometry(
      cueRadiusAt(Y_BUMPER_END) * 0.92,
      cueRadiusAt(Y_COLLAR_END),
      bumperLen,
      24,
    );
    const bumperMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.9,
      metalness: 0.0,
    });
    const bumperMesh = new THREE.Mesh(bumperGeo, bumperMat);
    bumperMesh.position.y = Y_COLLAR_END + bumperLen * 0.5;
    bumperMesh.name = "cue-rubber-bumper";
    this.group.add(bumperMesh);
    this.geometries.push(bumperGeo);
    this.materials.push(bumperMat);
  }

  private applyState(state: CueStrikeAnimState): void {
    if (!state.visible || !state.pose) {
      this.group.visible = false;
      return;
    }

    const pose = state.pose;
    const maxOffset = this.table.ballRadius * this.maxTipOffsetRatio;
    const elevRad = Math.max(0, Math.min(CUE_MAX_VISUAL_ELEVATION_RAD, pose.elevationRad));

    coreBallToWorld(pose.cueBallX, pose.cueBallY, this.table, this.tmpBall);
    aimAngleToWorldForward(pose.aimAngleRad, this.tmpFwd);
    aimAngleToWorldRight(pose.aimAngleRad, this.tmpRight);

    // Axis points from tip backward and upward toward butt (identical to cueClearance.ts)
    const cosElev = Math.cos(elevRad);
    const sinElev = Math.sin(elevRad);
    this.tmpCueAxis
      .copy(this.tmpFwd)
      .multiplyScalar(-cosElev)
      .addScaledVector(this.tmpUp, sinElev)
      .normalize();

    const latWorld = pose.tipOffset.x * maxOffset;
    const vertWorld = pose.tipOffset.y * maxOffset;
    const tipAnchor = computeTipSurfaceAnchorDist(
      this.table.ballRadius,
      latWorld,
      vertWorld,
    );

    this.group.position
      .copy(this.tmpBall)
      .addScaledVector(this.tmpFwd, -tipAnchor)
      .addScaledVector(this.tmpRight, latWorld)
      .addScaledVector(this.tmpUp, vertWorld)
      .addScaledVector(this.tmpCueAxis, state.axialOffsetMeters);

    this.tmpQuat.setFromUnitVectors(this.tmpUnitY, this.tmpCueAxis);
    this.group.quaternion.copy(this.tmpQuat);
    this.group.visible = true;

    const opacity = clamp01(state.opacity);
    const needTransparent = opacity < 0.999;
    if (
      Math.abs(opacity - this.lastAppliedOpacity) > 0.001 ||
      needTransparent !== this.lastTransparentFlag
    ) {
      const castShadow = opacity > SHADOW_OPACITY_THRESHOLD;
      const flagChanged = needTransparent !== this.lastTransparentFlag;

      for (const mat of this.materials) {
        mat.opacity = opacity;
        mat.transparent = needTransparent;
        mat.depthWrite = !needTransparent;
        if (flagChanged) {
          mat.needsUpdate = true;
        }
      }
      for (const mesh of this.shadowMeshes) {
        mesh.castShadow = castShadow;
      }

      this.lastAppliedOpacity = opacity;
      this.lastTransparentFlag = needTransparent;
    }
  }

  public getState(): CueStrikeAnimState {
    return this.animController.getState();
  }

  public getPhase(): CueAnimPhase {
    return this.animController.getPhase();
  }

  public isThrusting(): boolean {
    return this.animController.isThrusting();
  }

  public isAnimatingStrike(): boolean {
    return this.animController.isAnimatingStrike();
  }

  public setAimPose(pose: CueStrikePose | null): void {
    if (this.disposed) {
      return;
    }
    this.animController.setAimPose(pose);
    this.applyState(this.animController.getState());
  }

  public startStrike(pose: CueStrikePose, onImpact: () => void): boolean {
    if (this.disposed) {
      return false;
    }
    const started = this.animController.startStrike(pose, onImpact);
    if (started) {
      this.applyState(this.animController.getState());
    }
    return started;
  }

  public update(dtSeconds: number): CueStrikeAnimState {
    if (this.disposed) {
      return this.animController.getState();
    }
    const state = this.animController.step(dtSeconds);
    this.applyState(state);
    return state;
  }

  public cancelAnimation(): void {
    if (this.disposed) {
      return;
    }
    this.animController.cancel();
    this.applyState(this.animController.getState());
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.animController.cancel();

    for (const geo of this.geometries) {
      geo.dispose();
    }
    for (const mat of this.materials) {
      mat.dispose();
    }
    for (const tex of this.textures) {
      tex.dispose();
    }
    this.group.clear();
  }
}
