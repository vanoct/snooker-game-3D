import * as THREE from "three";
import type {
  AimPreview,
  BallSnapshot,
  CuePlacementArea,
  CueTipOffset,
  PhysicsConfig,
  SessionPhase,
  TableDimensions,
} from "../core/types";
import type { AimLockState } from "./aimController";
import {
  aimAngleToWorldForward,
  aimAngleToWorldRight,
  coreBallToWorld,
  coreToWorld,
} from "./coords";
import {
  CUE_BASE_ELEVATION_RAD,
  CUE_BASE_GAP_METERS,
  CUE_BUTT_RADIUS_METERS,
  CUE_LENGTH_METERS,
  CUE_MAX_PULLBACK_METERS,
  CUE_MAX_VISUAL_ELEVATION_RAD,
  CUE_TIP_RADIUS_METERS,
  CUE_TIP_SURFACE_GAP_METERS,
} from "./cueClearance";

export interface AimGuideUpdateInput {
  readonly phase: SessionPhase;
  readonly cuePlacementArea: CuePlacementArea | null;
  readonly cueBall: BallSnapshot | null;
  readonly aimAngleRad: number;
  readonly power: number;
  readonly tipOffset: CueTipOffset;
  readonly lockState: AimLockState;
  readonly aimPreview: AimPreview | null;
  readonly cueElevationRad?: number;
  readonly ghostPlacement: {
    readonly coreX: number;
    readonly coreY: number;
    readonly isValid: boolean;
    readonly visible: boolean;
  } | null;
}

const AIM_COLOR_UNLOCKED = 0xdbeafe;
const AIM_COLOR_LOCKED = 0xfbbf24;
const GHOST_VALID_COLOR = 0x34d399;
const GHOST_INVALID_COLOR = 0xf87171;
const D_ZONE_COLOR = 0x34d399;

const FALLBACK_AIM_LENGTH_METERS = 1.2;

const D_ZONE_ARC_SEGMENTS = 48;
const GUIDE_LINE_Y_OFFSET = 0.0022;

/**
 * Minimal T2 3D visual feedback: simple aim line + contact ring + placeholder cue stick
 * + placement ghost ball + D-zone boundary highlight.
 */
export class AimGuide3D {
  public readonly group: THREE.Group;

  private readonly table: TableDimensions;
  private readonly physics: PhysicsConfig;

  private readonly aimLineGeo: THREE.BufferGeometry;
  private readonly aimLineMat: THREE.LineBasicMaterial;
  private readonly aimLine: THREE.Line;

  private readonly contactRingGeo: THREE.RingGeometry;
  private readonly contactRingMat: THREE.MeshBasicMaterial;
  private readonly contactRing: THREE.Mesh;

  private readonly cueGroup: THREE.Group;
  private readonly cueShaftGeo: THREE.CylinderGeometry;
  private readonly cueShaftMat: THREE.MeshStandardMaterial;
  private readonly cueFerruleGeo: THREE.CylinderGeometry;
  private readonly cueFerruleMat: THREE.MeshStandardMaterial;
  private readonly cueTipGeo: THREE.CylinderGeometry;
  private readonly cueTipMat: THREE.MeshStandardMaterial;

  private readonly ghostBallGeo: THREE.SphereGeometry;
  private readonly ghostBallMat: THREE.MeshBasicMaterial;
  private readonly ghostBall: THREE.Mesh;

  private readonly dZoneGeo: THREE.BufferGeometry;
  private readonly dZoneMat: THREE.LineBasicMaterial;
  private readonly dZoneLine: THREE.Line;

  private readonly tmpStart = new THREE.Vector3();
  private readonly tmpEnd = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpCueAxis = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpUnitY = new THREE.Vector3(0, 1, 0);

  private disposed = false;

  constructor(table: TableDimensions, physics: PhysicsConfig) {
    this.table = table;
    this.physics = physics;

    this.group = new THREE.Group();
    this.group.name = "snooker-aim-guide-t2";

    // 1. Simple aim line
    this.aimLineGeo = new THREE.BufferGeometry();
    this.aimLineGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(6), 3),
    );
    this.aimLineMat = new THREE.LineBasicMaterial({
      color: AIM_COLOR_UNLOCKED,
      transparent: true,
      opacity: 0.88,
      depthTest: true,
    });
    this.aimLine = new THREE.Line(this.aimLineGeo, this.aimLineMat);
    this.aimLine.name = "aim-line";
    this.aimLine.visible = false;
    this.group.add(this.aimLine);

    // 2. Contact / ghost-ball flat ring
    this.contactRingGeo = new THREE.RingGeometry(
      table.ballRadius * 0.86,
      table.ballRadius * 1.04,
      36,
    );
    this.contactRingGeo.rotateX(-Math.PI * 0.5);
    this.contactRingMat = new THREE.MeshBasicMaterial({
      color: AIM_COLOR_UNLOCKED,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.contactRing = new THREE.Mesh(this.contactRingGeo, this.contactRingMat);
    this.contactRing.name = "aim-contact-ring";
    this.contactRing.visible = false;
    this.group.add(this.contactRing);

    // 3. Minimal tapered placeholder cue stick (tip at local y = 0, butt toward local +y)
    this.cueGroup = new THREE.Group();
    this.cueGroup.name = "placeholder-cue-stick";
    this.cueGroup.visible = false;

    const tipLen = 0.008;
    const ferruleLen = 0.024;
    const shaftLen = CUE_LENGTH_METERS - tipLen - ferruleLen;

    this.cueTipGeo = new THREE.CylinderGeometry(
      CUE_TIP_RADIUS_METERS,
      CUE_TIP_RADIUS_METERS * 0.96,
      tipLen,
      12,
    );
    this.cueTipMat = new THREE.MeshStandardMaterial({
      color: 0x1d4e89,
      roughness: 0.9,
      metalness: 0.0,
    });
    const tipMesh = new THREE.Mesh(this.cueTipGeo, this.cueTipMat);
    tipMesh.position.y = tipLen * 0.5;
    this.cueGroup.add(tipMesh);

    this.cueFerruleGeo = new THREE.CylinderGeometry(
      CUE_TIP_RADIUS_METERS * 1.06,
      CUE_TIP_RADIUS_METERS,
      ferruleLen,
      12,
    );
    this.cueFerruleMat = new THREE.MeshStandardMaterial({
      color: 0xd4b26a,
      roughness: 0.35,
      metalness: 0.78,
    });
    const ferruleMesh = new THREE.Mesh(this.cueFerruleGeo, this.cueFerruleMat);
    ferruleMesh.position.y = tipLen + ferruleLen * 0.5;
    this.cueGroup.add(ferruleMesh);

    this.cueShaftGeo = new THREE.CylinderGeometry(
      CUE_BUTT_RADIUS_METERS,
      CUE_TIP_RADIUS_METERS * 1.06,
      shaftLen,
      16,
    );
    this.cueShaftMat = new THREE.MeshStandardMaterial({
      color: 0xd8b98a,
      roughness: 0.42,
      metalness: 0.06,
    });
    const shaftMesh = new THREE.Mesh(this.cueShaftGeo, this.cueShaftMat);
    shaftMesh.position.y = tipLen + ferruleLen + shaftLen * 0.5;
    shaftMesh.castShadow = true;
    this.cueGroup.add(shaftMesh);

    this.group.add(this.cueGroup);

    // 4. Translucent ghost ball for D-zone / free-table placement
    this.ghostBallGeo = new THREE.SphereGeometry(table.ballRadius, 28, 20);
    this.ghostBallMat = new THREE.MeshBasicMaterial({
      color: GHOST_VALID_COLOR,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this.ghostBall = new THREE.Mesh(this.ghostBallGeo, this.ghostBallMat);
    this.ghostBall.name = "placement-ghost-ball";
    this.ghostBall.visible = false;
    this.group.add(this.ghostBall);

    // 5. D-zone boundary highlight line
    const dPoints: number[] = [];
    const centerY = table.height * 0.5;
    for (let i = 0; i <= D_ZONE_ARC_SEGMENTS; i++) {
      const theta = Math.PI * 0.5 + (Math.PI * i) / D_ZONE_ARC_SEGMENTS;
      const cx = table.baulkLineX + table.dZoneRadius * Math.cos(theta);
      const cy = centerY + table.dZoneRadius * Math.sin(theta);
      const w = coreToWorld(cx, cy, table, -GUIDE_LINE_Y_OFFSET);
      dPoints.push(w.x, w.y, w.z);
    }
    // Close back straight edge along baulk line
    const dStart = coreToWorld(
      table.baulkLineX,
      centerY + table.dZoneRadius,
      table,
      -GUIDE_LINE_Y_OFFSET,
    );
    dPoints.push(dStart.x, dStart.y, dStart.z);

    this.dZoneGeo = new THREE.BufferGeometry();
    this.dZoneGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(dPoints, 3),
    );
    this.dZoneMat = new THREE.LineBasicMaterial({
      color: D_ZONE_COLOR,
      transparent: true,
      opacity: 0.72,
    });
    this.dZoneLine = new THREE.Line(this.dZoneGeo, this.dZoneMat);
    this.dZoneLine.name = "d-zone-highlight";
    this.dZoneLine.visible = false;
    this.group.add(this.dZoneLine);
  }

  public update(input: AimGuideUpdateInput): void {
    if (this.disposed) {
      return;
    }

    // D-zone highlight
    this.dZoneLine.visible =
      input.phase === "PLACING_CUE_BALL" && input.cuePlacementArea === "d-zone";

    // Ghost placement ball
    const ghost = input.ghostPlacement;
    if (ghost && ghost.visible) {
      coreBallToWorld(ghost.coreX, ghost.coreY, this.table, this.tmpStart);
      this.ghostBall.position.copy(this.tmpStart);
      this.ghostBallMat.color.setHex(
        ghost.isValid ? GHOST_VALID_COLOR : GHOST_INVALID_COLOR,
      );
      this.ghostBall.visible = true;
    } else {
      this.ghostBall.visible = false;
    }

    // Aim line + contact ring + placeholder cue stick (AIMING only)
    const showAim =
      input.phase === "AIMING" &&
      input.cueBall !== null &&
      !input.cueBall.potted &&
      !(ghost && ghost.visible);

    if (!showAim || !input.cueBall) {
      this.aimLine.visible = false;
      this.contactRing.visible = false;
      this.cueGroup.visible = false;
      return;
    }

    const cue = input.cueBall;
    const isLocked = input.lockState === "locked";
    const lineColor = isLocked ? AIM_COLOR_LOCKED : AIM_COLOR_UNLOCKED;

    coreBallToWorld(cue.x, cue.y, this.table, this.tmpStart);
    aimAngleToWorldForward(input.aimAngleRad, this.tmpFwd);
    aimAngleToWorldRight(input.aimAngleRad, this.tmpRight);

    if (input.aimPreview) {
      coreBallToWorld(
        input.aimPreview.ghostX,
        input.aimPreview.ghostY,
        this.table,
        this.tmpEnd,
      );
      this.contactRing.visible = true;
      this.contactRing.position.set(
        this.tmpEnd.x,
        GUIDE_LINE_Y_OFFSET + 0.0003,
        this.tmpEnd.z,
      );
      this.contactRingMat.color.setHex(lineColor);
      this.contactRingMat.opacity = isLocked ? 0.88 : 0.65;
    } else {
      this.tmpEnd
        .copy(this.tmpStart)
        .addScaledVector(this.tmpFwd, FALLBACK_AIM_LENGTH_METERS);
      this.contactRing.visible = false;
    }

    const posAttr = this.aimLineGeo.getAttribute(
      "position",
    ) as THREE.BufferAttribute;
    posAttr.setXYZ(0, this.tmpStart.x, GUIDE_LINE_Y_OFFSET, this.tmpStart.z);
    posAttr.setXYZ(1, this.tmpEnd.x, GUIDE_LINE_Y_OFFSET, this.tmpEnd.z);
    posAttr.needsUpdate = true;

    this.aimLineMat.color.setHex(lineColor);
    this.aimLineMat.opacity = isLocked ? 0.96 : 0.78;
    this.aimLine.visible = true;

    // Position tapered placeholder cue stick pivoted accurately around the cue tip contact
    const maxOffset = this.table.ballRadius * this.physics.maxTipOffsetRatio;
    const safePower = Number.isFinite(input.power) ? input.power : 0;
    const pullback =
      CUE_BASE_GAP_METERS + Math.max(0, Math.min(1, safePower)) * CUE_MAX_PULLBACK_METERS;
    const elevRad =
      input.cueElevationRad !== undefined && Number.isFinite(input.cueElevationRad)
        ? Math.max(0, Math.min(CUE_MAX_VISUAL_ELEVATION_RAD, input.cueElevationRad))
        : CUE_BASE_ELEVATION_RAD;

    // Elevated stick axis points from tip toward butt (backward and upward)
    const cosElev = Math.cos(elevRad);
    const sinElev = Math.sin(elevRad);
    this.tmpCueAxis
      .copy(this.tmpFwd)
      .multiplyScalar(-cosElev)
      .addScaledVector(this.tmpUp, sinElev)
      .normalize();

    // cueGroup local origin is at the tip (butt at +Y = CUE_LENGTH_METERS), so tipAnchor + elevBack * pullback
    // places the shaft center at tipAnchor + elevBack * (pullback + CUE_LENGTH_METERS * 0.5)
    this.cueGroup.position
      .copy(this.tmpStart)
      .addScaledVector(this.tmpFwd, -(this.table.ballRadius + CUE_TIP_SURFACE_GAP_METERS))
      .addScaledVector(this.tmpRight, input.tipOffset.x * maxOffset)
      .addScaledVector(this.tmpUp, input.tipOffset.y * maxOffset)
      .addScaledVector(this.tmpCueAxis, pullback);

    this.tmpQuat.setFromUnitVectors(this.tmpUnitY, this.tmpCueAxis);
    this.cueGroup.quaternion.copy(this.tmpQuat);
    this.cueGroup.visible = true;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    this.aimLineGeo.dispose();
    this.aimLineMat.dispose();
    this.contactRingGeo.dispose();
    this.contactRingMat.dispose();
    this.cueShaftGeo.dispose();
    this.cueShaftMat.dispose();
    this.cueFerruleGeo.dispose();
    this.cueFerruleMat.dispose();
    this.cueTipGeo.dispose();
    this.cueTipMat.dispose();
    this.ghostBallGeo.dispose();
    this.ghostBallMat.dispose();
    this.dZoneGeo.dispose();
    this.dZoneMat.dispose();
    this.group.clear();
  }
}
