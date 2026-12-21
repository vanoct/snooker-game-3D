import * as THREE from "three";
import { computeCuePostImpactTrail } from "../core/cueTrajectoryPreview";
import { isEscapeDrillId } from "../core/escapeDrills";
import type { TableGeometry } from "../core/pockets";
import {
  computeStunTipRecommendation,
  type StunGuideRecommendation,
} from "../core/stunGuide";
import type {
  AimPreview,
  BallKind,
  BallShotTrail,
  BallSnapshot,
  CuePlacementArea,
  CuePostImpactTrail,
  CueTipOffset,
  PhysicsConfig,
  RackPresetId,
  SessionPhase,
  TableDimensions,
  TrailPoint,
} from "../core/types";
import type { AimLockState } from "./aimController";
import {
  aimAngleToWorldForward,
  coreBallToWorld,
  coreDirToWorld,
  coreToWorld,
} from "./coords";

export type GuidelineLevel = "novice" | "practice" | "standard" | "hardcore";

export type CushionEdgeId = "top" | "bottom" | "left" | "right";

export interface GuidelinePolicy {
  readonly level: GuidelineLevel;
  readonly primaryMaxMeters: number | null;
  readonly showGhostBall: boolean;
  readonly showObjectLine: boolean;
  readonly showPocketHighlight: boolean;
  readonly showCueTangent: boolean;
  readonly showCushionReflect: boolean;
  readonly showPostImpactTrail: boolean;
  readonly showStunGuide: boolean;
  readonly showEscapeHints: boolean;
}

export interface GuidelineLevelOption {
  readonly value: GuidelineLevel;
  readonly label: string;
}

export const GUIDELINE_STORAGE_KEY = "snooker3d.guidelineLevel";
export const SHOT_TRAIL_STORAGE_KEY = "snooker3d.showShotTrail";
export const DEFAULT_GUIDELINE_LEVEL: GuidelineLevel = "practice";

export const STANDARD_GUIDE_MAX_METERS = 0.45;
export const CUE_TANGENT_LINE_METERS = 0.36;
export const CUSHION_REFLECT_LINE_METERS = 0.34;
export const FALLBACK_AIM_LENGTH_METERS = 1.2;

export const GUIDELINE_LEVEL_OPTIONS: readonly GuidelineLevelOption[] = [
  { value: "novice", label: "新手" },
  { value: "practice", label: "练习" },
  { value: "standard", label: "标准" },
  { value: "hardcore", label: "硬核" },
];

const ESCAPE_DRILL_HINT_CUSHIONS: Readonly<Record<string, readonly CushionEdgeId[]>> = {
  "snooker-escape": ["top", "bottom"],
  "escape-two-cushions": ["top", "right"],
  "escape-cushion-thin": ["top"],
  "escape-three-cushions": ["bottom", "left", "top"],
  "escape-baulk-yellow": ["bottom"],
  "escape-baulk-green": ["left", "top"],
  "escape-black-top-cushion": ["right"],
  "escape-baulk-return": ["left"],
  "escape-z-two-cushions": ["top", "bottom"],
  "escape-middle-jaw-around": ["bottom", "left"],
  "escape-pack-cushion-thin": ["bottom", "right"],
  "escape-colors-yellow": ["bottom"],
};

export function normalizeGuidelineLevel(raw: unknown): GuidelineLevel {
  if (typeof raw !== "string") {
    return DEFAULT_GUIDELINE_LEVEL;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "beginner" || normalized === "novice") {
    return "novice";
  }
  if (normalized === "practice") {
    return "practice";
  }
  if (normalized === "standard") {
    return "standard";
  }
  if (normalized === "hardcore") {
    return "hardcore";
  }
  return DEFAULT_GUIDELINE_LEVEL;
}

export function loadSavedGuidelineLevel(): GuidelineLevel {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return DEFAULT_GUIDELINE_LEVEL;
    }
    return normalizeGuidelineLevel(window.localStorage.getItem(GUIDELINE_STORAGE_KEY));
  } catch {
    return DEFAULT_GUIDELINE_LEVEL;
  }
}

export function saveGuidelineLevel(level: GuidelineLevel): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(GUIDELINE_STORAGE_KEY, normalizeGuidelineLevel(level));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadSavedShowShotTrail(): boolean {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return true;
    }
    const raw = window.localStorage.getItem(SHOT_TRAIL_STORAGE_KEY);
    if (raw === null) {
      return true;
    }
    const normalized = raw.trim().toLowerCase();
    return normalized !== "0" && normalized !== "false";
  } catch {
    return true;
  }
}

export function saveShowShotTrail(show: boolean): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return;
    }
    window.localStorage.setItem(SHOT_TRAIL_STORAGE_KEY, show ? "1" : "0");
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function resolveGuidelinePolicy(level: GuidelineLevel): GuidelinePolicy {
  switch (level) {
    case "novice":
      return {
        level: "novice",
        primaryMaxMeters: null,
        showGhostBall: true,
        showObjectLine: true,
        showPocketHighlight: true,
        showCueTangent: false,
        showCushionReflect: true,
        showPostImpactTrail: true,
        showStunGuide: true,
        showEscapeHints: true,
      };
    case "practice":
      return {
        level: "practice",
        primaryMaxMeters: null,
        showGhostBall: true,
        showObjectLine: true,
        showPocketHighlight: true,
        showCueTangent: true,
        showCushionReflect: true,
        showPostImpactTrail: false,
        showStunGuide: true,
        showEscapeHints: true,
      };
    case "standard":
      return {
        level: "standard",
        primaryMaxMeters: STANDARD_GUIDE_MAX_METERS,
        showGhostBall: true,
        showObjectLine: false,
        showPocketHighlight: false,
        showCueTangent: false,
        showCushionReflect: false,
        showPostImpactTrail: false,
        showStunGuide: true,
        showEscapeHints: true,
      };
    case "hardcore":
      return {
        level: "hardcore",
        primaryMaxMeters: 0,
        showGhostBall: false,
        showObjectLine: false,
        showPocketHighlight: false,
        showCueTangent: false,
        showCushionReflect: false,
        showPostImpactTrail: false,
        showStunGuide: false,
        showEscapeHints: false,
      };
  }
}

export interface ResolveStunGuideParams {
  readonly level: GuidelineLevel;
  readonly phase: SessionPhase;
  readonly awaitingFreeBall: boolean;
  readonly isDraggingBall: boolean;
  readonly isThrusting: boolean;
  readonly targetDistanceMeters: number | null | undefined;
  readonly power: number;
  readonly table: TableDimensions;
  readonly physics: PhysicsConfig;
}

export function resolveStunGuideForLevel(
  params: ResolveStunGuideParams,
): StunGuideRecommendation | null {
  if (!resolveGuidelinePolicy(params.level).showStunGuide) {
    return null;
  }
  if (
    params.phase !== "AIMING" ||
    params.awaitingFreeBall ||
    params.isDraggingBall ||
    params.isThrusting ||
    params.targetDistanceMeters === null ||
    params.targetDistanceMeters === undefined ||
    !Number.isFinite(params.targetDistanceMeters)
  ) {
    return { status: "no-target" };
  }
  return computeStunTipRecommendation(
    params.targetDistanceMeters,
    params.power,
    params.table,
    params.physics,
  );
}

export function getEscapeDrillHintCushions(
  preset: RackPresetId | string,
): readonly CushionEdgeId[] {
  return ESCAPE_DRILL_HINT_CUSHIONS[preset] ?? [];
}

export interface NoviceTrailCacheKeyParams {
  readonly balls: readonly BallSnapshot[];
  readonly angleRad: number;
  readonly power: number;
  readonly tipOffset: CueTipOffset;
  readonly shotCount?: number;
}

export function buildNoviceTrailCacheKey(params: NoviceTrailCacheKeyParams): string {
  const angleQ = Math.round(params.angleRad * 10000);
  const powerQ = Math.round(params.power * 1000);
  const tipXQ = Math.round(params.tipOffset.x * 1000);
  const tipYQ = Math.round(params.tipOffset.y * 1000);
  const shotPart = params.shotCount ?? 0;

  const activeBalls = params.balls
    .filter((b) => !b.potted)
    .slice()
    .sort((a, b) => a.id - b.id);

  let ballPart = "";
  for (const b of activeBalls) {
    ballPart += `${b.id}:${Math.round(b.x * 10000)},${Math.round(b.y * 10000)};`;
  }

  return `${shotPart}|${angleQ}|${powerQ}|${tipXQ},${tipYQ}|${ballPart}`;
}

export interface NoviceTrailCacheStats {
  readonly hits: number;
  readonly misses: number;
  readonly throttledSkips: number;
}

export interface NoviceTrailCacheRequest extends NoviceTrailCacheKeyParams {
  readonly table: TableDimensions;
  readonly geometry: TableGeometry;
  readonly physics: PhysicsConfig;
}

export type NoviceTrailComputeFn = (
  balls: readonly BallSnapshot[],
  shot: {
    readonly angleRad: number;
    readonly power: number;
    readonly tipOffset: CueTipOffset;
  },
  table: TableDimensions,
  geometry: TableGeometry,
  physics: PhysicsConfig,
) => CuePostImpactTrail | null;

export interface NovicePostImpactTrailCacheOptions {
  readonly minRecomputeIntervalMs?: number;
  readonly computeFn?: NoviceTrailComputeFn;
  readonly nowFn?: () => number;
}

function defaultNowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export class NovicePostImpactTrailCache {
  private readonly minRecomputeIntervalMs: number;
  private readonly computeFn: NoviceTrailComputeFn;
  private readonly nowFn: () => number;

  private lastKey: string | null = null;
  private lastValue: CuePostImpactTrail | null = null;
  private hasValue = false;
  private lastComputeTimeMs: number | null = null;

  private hits = 0;
  private misses = 0;
  private throttledSkips = 0;
  private pendingRefresh = false;

  constructor(options?: NovicePostImpactTrailCacheOptions) {
    this.minRecomputeIntervalMs = Math.max(0, options?.minRecomputeIntervalMs ?? 20);
    this.computeFn = options?.computeFn ?? computeCuePostImpactTrail;
    this.nowFn = options?.nowFn ?? defaultNowMs;
  }

  public hasPendingRefresh(): boolean {
    return this.pendingRefresh;
  }

  public get(params: NoviceTrailCacheRequest): CuePostImpactTrail | null {
    const key = buildNoviceTrailCacheKey(params);
    if (this.hasValue && key === this.lastKey) {
      this.hits += 1;
      this.pendingRefresh = false;
      return this.lastValue;
    }

    const nowMs = this.nowFn();
    if (
      this.lastComputeTimeMs !== null &&
      this.minRecomputeIntervalMs > 0 &&
      nowMs - this.lastComputeTimeMs < this.minRecomputeIntervalMs
    ) {
      this.throttledSkips += 1;
      this.pendingRefresh = true;
      return this.lastValue;
    }

    this.misses += 1;
    this.pendingRefresh = false;
    const result = this.computeFn(
      params.balls,
      {
        angleRad: params.angleRad,
        power: params.power,
        tipOffset: params.tipOffset,
      },
      params.table,
      params.geometry,
      params.physics,
    );
    this.lastKey = key;
    this.lastValue = result;
    this.hasValue = true;
    this.lastComputeTimeMs = nowMs;
    return result;
  }

  public invalidate(): void {
    this.lastKey = null;
    this.lastValue = null;
    this.hasValue = false;
    this.lastComputeTimeMs = null;
    this.pendingRefresh = false;
  }

  public getStats(): NoviceTrailCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      throttledSkips: this.throttledSkips,
    };
  }
}

export interface SecondaryBallHitMarker {
  readonly point: TrailPoint;
  readonly ballId: number;
  readonly ballKind: BallKind;
}

export interface PostImpactKeyMarkers {
  readonly cushionCorners: readonly TrailPoint[];
  readonly secondaryBallHits: readonly SecondaryBallHitMarker[];
}

const CORNER_TURN_DOT_THRESHOLD = 0.985;
const CORNER_MIN_SEPARATION_METERS = 0.015;
const SECONDARY_CONTACT_TOLERANCE_METERS = 0.015;

export function extractPostImpactKeyMarkers(
  trail: CuePostImpactTrail,
  balls: readonly BallSnapshot[],
  table: TableDimensions,
): PostImpactKeyMarkers {
  const pts = trail.points;
  const r = table.ballRadius;
  const cushionCorners: TrailPoint[] = [];
  const secondaryByBallId = new Map<number, { marker: SecondaryBallHitMarker; err: number }>();

  if (pts.length < 2) {
    return { cushionCorners, secondaryBallHits: [] };
  }

  const nearRailTol = Math.max(0.012, r * 0.9);
  const targetDiameter = 2 * r;

  // Cushion bounce corners (interior sharp bends near table rails)
  if (trail.cushionBounces > 0 && pts.length >= 3) {
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const next = pts[i + 1];

      const inDx = curr.x - prev.x;
      const inDy = curr.y - prev.y;
      const outDx = next.x - curr.x;
      const outDy = next.y - curr.y;
      const inLen = Math.hypot(inDx, inDy);
      const outLen = Math.hypot(outDx, outDy);
      if (inLen <= 1e-6 || outLen <= 1e-6) {
        continue;
      }
      const dot = (inDx * outDx + inDy * outDy) / (inLen * outLen);
      if (dot >= CORNER_TURN_DOT_THRESHOLD) {
        continue;
      }

      const nearRail =
        curr.x <= r + nearRailTol ||
        curr.x >= table.width - r - nearRailTol ||
        curr.y <= r + nearRailTol ||
        curr.y >= table.height - r - nearRailTol;
      if (!nearRail) {
        continue;
      }

      const tooClose = cushionCorners.some(
        (existing) =>
          Math.hypot(curr.x - existing.x, curr.y - existing.y) < CORNER_MIN_SEPARATION_METERS,
      );
      if (!tooClose) {
        cushionCorners.push(curr);
      }
    }
  }

  // Secondary ball collision markers
  if (trail.hitSecondaryBall) {
    const candidates = balls.filter(
      (b) => !b.potted && b.kind !== "cue" && b.id !== trail.firstTargetBallId,
    );
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i];
      for (const ball of candidates) {
        const dist = Math.hypot(p.x - ball.x, p.y - ball.y);
        const err = Math.abs(dist - targetDiameter);
        if (err > SECONDARY_CONTACT_TOLERANCE_METERS) {
          continue;
        }
        const prevBest = secondaryByBallId.get(ball.id);
        if (!prevBest || err < prevBest.err) {
          secondaryByBallId.set(ball.id, {
            marker: { point: p, ballId: ball.id, ballKind: ball.kind },
            err,
          });
        }
      }
    }
  }

  const secondaryBallHits = Array.from(secondaryByBallId.values()).map((entry) => entry.marker);
  return { cushionCorners, secondaryBallHits };
}

// ===== Y-layering constants (strictly ordered bottom to top to prevent z-fighting) =====
const Y_SHOT_TRAIL = 0.0014;
const Y_ESCAPE_HINT = 0.0017;
const Y_D_ZONE = 0.0020;
const Y_POCKET_HIGHLIGHT = 0.0022;
const Y_OBJECT_AND_REFLECT = 0.0025;
const Y_TANGENT_AND_POST_TRAIL = 0.0029;
const Y_AIM_PRIMARY = 0.0033;

// ===== Visual palette =====
const AIM_COLOR_UNLOCKED = 0xdbeafe;
const AIM_COLOR_LOCKED = 0xfbbf24;
const OBJECT_LINE_COLOR = 0xf8fafc;
const POCKET_ALIGNED_COLOR = 0x34d399;
const POCKET_NEAR_COLOR = 0xf59e0b;
const TANGENT_LINE_COLOR = 0x67e8f9;
const REFLECT_LINE_COLOR = 0xfcd34d;
const POST_TRAIL_COLOR = 0x38bdf8;
const CORNER_MARKER_COLOR = 0xfbbf24;
const SECONDARY_HIT_COLOR = 0xf472b6;
const SCRATCH_COLOR = 0xef4444;
const ESCAPE_HINT_COLOR = 0x34d399;
const GHOST_VALID_COLOR = 0x34d399;
const GHOST_INVALID_COLOR = 0xf87171;
const D_ZONE_COLOR = 0x34d399;

const TRAIL_BALL_COLORS: Readonly<Record<BallKind, number>> = {
  cue: 0xf8fafc,
  red: 0xf87171,
  yellow: 0xfde047,
  green: 0x4ade80,
  brown: 0xd97706,
  blue: 0x60a5fa,
  pink: 0xf9a8d4,
  black: 0x94a3b8,
};

const D_ZONE_ARC_SEGMENTS = 48;
const MAX_SHOT_TRAIL_LINES = 22;
const MAX_SHOT_TRAIL_POINTS = 512;
const MAX_POST_TRAIL_POINTS = 512;
const MAX_CORNER_MARKERS = 6;
const MAX_SECONDARY_HIT_MARKERS = 6;
const ESCAPE_STRIP_WIDTH_METERS = 0.022;

export interface GuidelineUpdateInput {
  readonly level: GuidelineLevel;
  readonly phase: SessionPhase;
  readonly activePreset: RackPresetId;
  readonly cuePlacementArea: CuePlacementArea | null;
  readonly balls: readonly BallSnapshot[];
  readonly cueBall: BallSnapshot | null;
  readonly aimAngleRad: number;
  readonly power: number;
  readonly tipOffset: CueTipOffset;
  readonly lockState: AimLockState;
  readonly aimPreview: AimPreview | null;
  readonly lastShotTrail: readonly BallShotTrail[];
  readonly showShotTrail: boolean;
  readonly shotCount?: number;
  readonly isDraggingBall?: boolean;
  readonly isThrusting?: boolean;
  readonly ghostPlacement: {
    readonly coreX: number;
    readonly coreY: number;
    readonly isValid: boolean;
    readonly visible: boolean;
  } | null;
}

interface EscapeStripEntry {
  readonly edge: CushionEdgeId;
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;
}

function classifySegmentEdge(nx: number, ny: number): CushionEdgeId {
  if (ny > 0.5) return "top";
  if (ny < -0.5) return "bottom";
  if (nx > 0.5) return "left";
  return "right";
}

/**
 * Full 3D aiming guideline suite with 4 difficulty tiers (novice/practice/standard/hardcore),
 * D-zone highlight, free-table/D-zone placement ghost ball, escape-drill cushion hints,
 * previous-shot trail ghosts, and curved novice post-impact prediction.
 *
 * Zero per-frame geometry/material allocations; all 2D<->3D mappings go strictly through coords.ts.
 */
export class Guideline3D {
  public readonly group: THREE.Group;

  private readonly table: TableDimensions;
  private readonly geometry: TableGeometry;
  private readonly physics: PhysicsConfig;
  private readonly trailCache = new NovicePostImpactTrailCache({ minRecomputeIntervalMs: 20 });

  // Layer 0.0014: last shot trails
  private readonly shotTrailLines: THREE.Line[] = [];
  private readonly shotTrailGeos: THREE.BufferGeometry[] = [];
  private readonly shotTrailMats: THREE.LineBasicMaterial[] = [];

  // Layer 0.0017: escape cushion highlight strips
  private readonly escapeStrips: EscapeStripEntry[] = [];
  private readonly escapeStripGeos: THREE.BufferGeometry[] = [];
  private escapeHintsActive = false;

  // Layer 0.0020: D-zone boundary highlight
  private readonly dZoneGeo: THREE.BufferGeometry;
  private readonly dZoneMat: THREE.LineBasicMaterial;
  private readonly dZoneLine: THREE.Line;

  // Layer 0.0022: intended pocket highlight ring
  private readonly pocketRingGeo: THREE.RingGeometry;
  private readonly pocketRingMat: THREE.MeshBasicMaterial;
  private readonly pocketRing: THREE.Mesh;
  private pocketRingActive = false;

  // Layer 0.0025: object ball target line & cushion reflection line
  private readonly objectLineGeo: THREE.BufferGeometry;
  private readonly objectLineMat: THREE.LineBasicMaterial;
  private readonly objectLine: THREE.Line;

  private readonly reflectLineGeo: THREE.BufferGeometry;
  private readonly reflectLineMat: THREE.LineDashedMaterial;
  private readonly reflectLine: THREE.Line;

  // Layer 0.0029: 90° stun tangent line, novice curved post-impact trail & markers, scratch ring + X
  private readonly tangentLineGeo: THREE.BufferGeometry;
  private readonly tangentLineMat: THREE.LineDashedMaterial;
  private readonly tangentLine: THREE.Line;

  private readonly postTrailGeo: THREE.BufferGeometry;
  private readonly postTrailMat: THREE.LineBasicMaterial;
  private readonly postTrailLine: THREE.Line;

  private readonly cornerMarkerGeo: THREE.RingGeometry;
  private readonly cornerMarkerMat: THREE.MeshBasicMaterial;
  private readonly cornerMarkers: THREE.Mesh[] = [];

  private readonly secondaryHitGeo: THREE.RingGeometry;
  private readonly secondaryHitMat: THREE.MeshBasicMaterial;
  private readonly secondaryHitMarkers: THREE.Mesh[] = [];

  private readonly scratchGroup: THREE.Group;
  private readonly scratchRingGeo: THREE.RingGeometry;
  private readonly scratchRingMat: THREE.MeshBasicMaterial;
  private readonly scratchRing: THREE.Mesh;
  private readonly scratchCrossGeo: THREE.BufferGeometry;
  private readonly scratchCrossMat: THREE.LineBasicMaterial;
  private readonly scratchCross: THREE.LineSegments;
  private scratchActive = false;

  // Layer 0.0033: primary 3D aim line, ghost ball floor ring & contact dot
  private readonly aimLineGeo: THREE.BufferGeometry;
  private readonly aimLineMat: THREE.LineBasicMaterial;
  private readonly aimLine: THREE.Line;

  private readonly contactRingGeo: THREE.RingGeometry;
  private readonly contactRingMat: THREE.MeshBasicMaterial;
  private readonly contactRing: THREE.Mesh;

  private readonly contactDotGeo: THREE.CircleGeometry;
  private readonly contactDotMat: THREE.MeshBasicMaterial;
  private readonly contactDot: THREE.Mesh;

  // Layer R: translucent 3D aim ghost ball & placement ghost ball
  private readonly aimGhostBallGeo: THREE.SphereGeometry;
  private readonly aimGhostBallMat: THREE.MeshBasicMaterial;
  private readonly aimGhostBall: THREE.Mesh;

  private readonly placementGhostBallGeo: THREE.SphereGeometry;
  private readonly placementGhostBallMat: THREE.MeshBasicMaterial;
  private readonly placementGhostBall: THREE.Mesh;

  // Reusable scratch vectors (zero per-frame allocations)
  private readonly tmpStart = new THREE.Vector3();
  private readonly tmpEnd = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpPoint = new THREE.Vector3();
  private readonly tmpPointB = new THREE.Vector3();

  private disposed = false;

  constructor(table: TableDimensions, geometry: TableGeometry, physics: PhysicsConfig) {
    this.table = table;
    this.geometry = geometry;
    this.physics = physics;

    this.group = new THREE.Group();
    this.group.name = "snooker-guideline-3d";

    // 1. Layer 0.0014: pooled last-shot trails
    for (let i = 0; i < MAX_SHOT_TRAIL_LINES; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(MAX_SHOT_TRAIL_POINTS * 3), 3),
      );
      geo.setDrawRange(0, 0);
      const mat = new THREE.LineBasicMaterial({
        color: 0xf8fafc,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.name = `shot-trail-${i}`;
      line.renderOrder = 10;
      line.frustumCulled = false;
      line.visible = false;
      this.shotTrailGeos.push(geo);
      this.shotTrailMats.push(mat);
      this.shotTrailLines.push(line);
      this.group.add(line);
    }

    // 2. Layer 0.0017: escape drill reference cushion glow strips (one per straight segment)
    for (let i = 0; i < geometry.segments.length; i++) {
      const seg = geometry.segments[i];
      const edge = classifySegmentEdge(seg.nx, seg.ny);
      const inset = ESCAPE_STRIP_WIDTH_METERS * 0.5 + 0.002;

      const ax = seg.ax + seg.nx * inset;
      const ay = seg.ay + seg.ny * inset;
      const bx = seg.bx + seg.nx * inset;
      const by = seg.by + seg.ny * inset;
      const len = Math.hypot(bx - ax, by - ay);
      if (len <= 1e-4) {
        continue;
      }

      const midW = coreToWorld((ax + bx) * 0.5, (ay + by) * 0.5, table, -Y_ESCAPE_HINT);
      const dirW = coreDirToWorld((bx - ax) / len, (by - ay) / len, 0);

      const geo = new THREE.PlaneGeometry(len, ESCAPE_STRIP_WIDTH_METERS);
      geo.rotateX(-Math.PI * 0.5);
      const mat = new THREE.MeshBasicMaterial({
        color: ESCAPE_HINT_COLOR,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(midW);
      mesh.rotation.y = Math.atan2(-dirW.z, dirW.x);
      mesh.name = `escape-hint-${edge}-${i}`;
      mesh.renderOrder = 12;
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.escapeStripGeos.push(geo);
      this.escapeStrips.push({ edge, mesh, material: mat });
      this.group.add(mesh);
    }

    // 3. Layer 0.0020: D-zone boundary highlight line
    const dPoints: number[] = [];
    const centerY = table.height * 0.5;
    for (let i = 0; i <= D_ZONE_ARC_SEGMENTS; i++) {
      const theta = Math.PI * 0.5 + (Math.PI * i) / D_ZONE_ARC_SEGMENTS;
      const cx = table.baulkLineX + table.dZoneRadius * Math.cos(theta);
      const cy = centerY + table.dZoneRadius * Math.sin(theta);
      const w = coreToWorld(cx, cy, table, -Y_D_ZONE);
      dPoints.push(w.x, w.y, w.z);
    }
    const dClose = coreToWorld(table.baulkLineX, centerY + table.dZoneRadius, table, -Y_D_ZONE);
    dPoints.push(dClose.x, dClose.y, dClose.z);

    this.dZoneGeo = new THREE.BufferGeometry();
    this.dZoneGeo.setAttribute("position", new THREE.Float32BufferAttribute(dPoints, 3));
    this.dZoneMat = new THREE.LineBasicMaterial({
      color: D_ZONE_COLOR,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.dZoneLine = new THREE.Line(this.dZoneGeo, this.dZoneMat);
    this.dZoneLine.name = "d-zone-highlight";
    this.dZoneLine.renderOrder = 14;
    this.dZoneLine.frustumCulled = false;
    this.dZoneLine.visible = false;
    this.group.add(this.dZoneLine);

    // 4. Layer 0.0022: intended pocket highlight ring
    this.pocketRingGeo = new THREE.RingGeometry(
      table.cornerPocketVisualRadius * 0.72,
      table.cornerPocketVisualRadius * 1.08,
      36,
    );
    this.pocketRingGeo.rotateX(-Math.PI * 0.5);
    this.pocketRingMat = new THREE.MeshBasicMaterial({
      color: POCKET_ALIGNED_COLOR,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.pocketRing = new THREE.Mesh(this.pocketRingGeo, this.pocketRingMat);
    this.pocketRing.name = "intended-pocket-ring";
    this.pocketRing.renderOrder = 16;
    this.pocketRing.frustumCulled = false;
    this.pocketRing.visible = false;
    this.group.add(this.pocketRing);

    // 5. Layer 0.0025: object ball travel line & cushion reflection line
    this.objectLineGeo = new THREE.BufferGeometry();
    this.objectLineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    this.objectLineMat = new THREE.LineBasicMaterial({
      color: OBJECT_LINE_COLOR,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.objectLine = new THREE.Line(this.objectLineGeo, this.objectLineMat);
    this.objectLine.name = "object-target-line";
    this.objectLine.renderOrder = 18;
    this.objectLine.frustumCulled = false;
    this.objectLine.visible = false;
    this.group.add(this.objectLine);

    this.reflectLineGeo = new THREE.BufferGeometry();
    this.reflectLineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    this.reflectLineMat = new THREE.LineDashedMaterial({
      color: REFLECT_LINE_COLOR,
      transparent: true,
      opacity: 0.82,
      dashSize: 0.032,
      gapSize: 0.022,
      depthWrite: false,
    });
    this.reflectLine = new THREE.Line(this.reflectLineGeo, this.reflectLineMat);
    this.reflectLine.name = "cushion-reflect-line";
    this.reflectLine.renderOrder = 19;
    this.reflectLine.frustumCulled = false;
    this.reflectLine.visible = false;
    this.group.add(this.reflectLine);

    // 6. Layer 0.0029: 90° stun tangent line, novice curved post-impact trail & markers, scratch ring + X
    this.tangentLineGeo = new THREE.BufferGeometry();
    this.tangentLineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    this.tangentLineMat = new THREE.LineDashedMaterial({
      color: TANGENT_LINE_COLOR,
      transparent: true,
      opacity: 0.78,
      dashSize: 0.028,
      gapSize: 0.02,
      depthWrite: false,
    });
    this.tangentLine = new THREE.Line(this.tangentLineGeo, this.tangentLineMat);
    this.tangentLine.name = "cue-tangent-line";
    this.tangentLine.renderOrder = 21;
    this.tangentLine.frustumCulled = false;
    this.tangentLine.visible = false;
    this.group.add(this.tangentLine);

    this.postTrailGeo = new THREE.BufferGeometry();
    this.postTrailGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(MAX_POST_TRAIL_POINTS * 3), 3),
    );
    this.postTrailGeo.setDrawRange(0, 0);
    this.postTrailMat = new THREE.LineBasicMaterial({
      color: POST_TRAIL_COLOR,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.postTrailLine = new THREE.Line(this.postTrailGeo, this.postTrailMat);
    this.postTrailLine.name = "novice-post-impact-trail";
    this.postTrailLine.renderOrder = 22;
    this.postTrailLine.frustumCulled = false;
    this.postTrailLine.visible = false;
    this.group.add(this.postTrailLine);

    this.cornerMarkerGeo = new THREE.RingGeometry(
      table.ballRadius * 0.34,
      table.ballRadius * 0.62,
      4,
    );
    this.cornerMarkerGeo.rotateX(-Math.PI * 0.5);
    this.cornerMarkerMat = new THREE.MeshBasicMaterial({
      color: CORNER_MARKER_COLOR,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (let i = 0; i < MAX_CORNER_MARKERS; i++) {
      const m = new THREE.Mesh(this.cornerMarkerGeo, this.cornerMarkerMat);
      m.name = `post-trail-corner-${i}`;
      m.renderOrder = 23;
      m.frustumCulled = false;
      m.visible = false;
      this.cornerMarkers.push(m);
      this.group.add(m);
    }

    this.secondaryHitGeo = new THREE.RingGeometry(
      table.ballRadius * 0.55,
      table.ballRadius * 0.92,
      20,
    );
    this.secondaryHitGeo.rotateX(-Math.PI * 0.5);
    this.secondaryHitMat = new THREE.MeshBasicMaterial({
      color: SECONDARY_HIT_COLOR,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    for (let i = 0; i < MAX_SECONDARY_HIT_MARKERS; i++) {
      const m = new THREE.Mesh(this.secondaryHitGeo, this.secondaryHitMat);
      m.name = `post-trail-secondary-hit-${i}`;
      m.renderOrder = 24;
      m.frustumCulled = false;
      m.visible = false;
      this.secondaryHitMarkers.push(m);
      this.group.add(m);
    }

    this.scratchGroup = new THREE.Group();
    this.scratchGroup.name = "scratch-warning-marker";
    this.scratchGroup.visible = false;
    this.scratchRingGeo = new THREE.RingGeometry(
      table.ballRadius * 0.95,
      table.ballRadius * 1.32,
      28,
    );
    this.scratchRingGeo.rotateX(-Math.PI * 0.5);
    this.scratchRingMat = new THREE.MeshBasicMaterial({
      color: SCRATCH_COLOR,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.scratchRing = new THREE.Mesh(this.scratchRingGeo, this.scratchRingMat);
    this.scratchRing.renderOrder = 25;
    this.scratchRing.frustumCulled = false;
    this.scratchGroup.add(this.scratchRing);

    const crossHalf = table.ballRadius * 0.72;
    this.scratchCrossGeo = new THREE.BufferGeometry();
    this.scratchCrossGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [
          -crossHalf, 0.0001, -crossHalf,
          crossHalf, 0.0001, crossHalf,
          crossHalf, 0.0001, -crossHalf,
          -crossHalf, 0.0001, crossHalf,
        ],
        3,
      ),
    );
    this.scratchCrossMat = new THREE.LineBasicMaterial({
      color: SCRATCH_COLOR,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.scratchCross = new THREE.LineSegments(this.scratchCrossGeo, this.scratchCrossMat);
    this.scratchCross.renderOrder = 26;
    this.scratchCross.frustumCulled = false;
    this.scratchGroup.add(this.scratchCross);
    this.group.add(this.scratchGroup);

    // 7. Layer 0.0033: primary 3D aim line, contact ring & contact dot
    this.aimLineGeo = new THREE.BufferGeometry();
    this.aimLineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
    this.aimLineMat = new THREE.LineBasicMaterial({
      color: AIM_COLOR_UNLOCKED,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.aimLine = new THREE.Line(this.aimLineGeo, this.aimLineMat);
    this.aimLine.name = "primary-aim-line";
    this.aimLine.renderOrder = 28;
    this.aimLine.frustumCulled = false;
    this.aimLine.visible = false;
    this.group.add(this.aimLine);

    this.contactRingGeo = new THREE.RingGeometry(
      table.ballRadius * 0.84,
      table.ballRadius * 1.04,
      36,
    );
    this.contactRingGeo.rotateX(-Math.PI * 0.5);
    this.contactRingMat = new THREE.MeshBasicMaterial({
      color: AIM_COLOR_UNLOCKED,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.contactRing = new THREE.Mesh(this.contactRingGeo, this.contactRingMat);
    this.contactRing.name = "aim-contact-ring";
    this.contactRing.renderOrder = 29;
    this.contactRing.frustumCulled = false;
    this.contactRing.visible = false;
    this.group.add(this.contactRing);

    this.contactDotGeo = new THREE.CircleGeometry(table.ballRadius * 0.16, 16);
    this.contactDotGeo.rotateX(-Math.PI * 0.5);
    this.contactDotMat = new THREE.MeshBasicMaterial({
      color: AIM_COLOR_LOCKED,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.contactDot = new THREE.Mesh(this.contactDotGeo, this.contactDotMat);
    this.contactDot.name = "aim-contact-dot";
    this.contactDot.renderOrder = 30;
    this.contactDot.frustumCulled = false;
    this.contactDot.visible = false;
    this.group.add(this.contactDot);

    // 8. Layer R: semi-transparent 3D ghost ball & placement ghost ball
    this.aimGhostBallGeo = new THREE.SphereGeometry(table.ballRadius, 28, 20);
    this.aimGhostBallMat = new THREE.MeshBasicMaterial({
      color: AIM_COLOR_UNLOCKED,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    this.aimGhostBall = new THREE.Mesh(this.aimGhostBallGeo, this.aimGhostBallMat);
    this.aimGhostBall.name = "aim-ghost-ball";
    this.aimGhostBall.renderOrder = 31;
    this.aimGhostBall.frustumCulled = false;
    this.aimGhostBall.visible = false;
    this.group.add(this.aimGhostBall);

    this.placementGhostBallGeo = new THREE.SphereGeometry(table.ballRadius, 28, 20);
    this.placementGhostBallMat = new THREE.MeshBasicMaterial({
      color: GHOST_VALID_COLOR,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    this.placementGhostBall = new THREE.Mesh(
      this.placementGhostBallGeo,
      this.placementGhostBallMat,
    );
    this.placementGhostBall.name = "placement-ghost-ball";
    this.placementGhostBall.renderOrder = 32;
    this.placementGhostBall.frustumCulled = false;
    this.placementGhostBall.visible = false;
    this.group.add(this.placementGhostBall);
  }

  private hideAimElements(): void {
    this.aimLine.visible = false;
    this.contactRing.visible = false;
    this.contactDot.visible = false;
    this.aimGhostBall.visible = false;
    this.objectLine.visible = false;
    this.reflectLine.visible = false;
    this.tangentLine.visible = false;
    this.pocketRing.visible = false;
    this.pocketRingActive = false;
    this.hidePostImpactTrail();
  }

  private hidePostImpactTrail(): void {
    this.postTrailLine.visible = false;
    for (const m of this.cornerMarkers) {
      m.visible = false;
    }
    for (const m of this.secondaryHitMarkers) {
      m.visible = false;
    }
    this.scratchGroup.visible = false;
    this.scratchActive = false;
  }

  private updateLastShotTrails(input: GuidelineUpdateInput, policy: GuidelinePolicy): void {
    const show =
      input.showShotTrail &&
      policy.level !== "hardcore" &&
      input.lastShotTrail.length > 0 &&
      input.phase !== "FRAME_OVER";

    if (!show) {
      for (const line of this.shotTrailLines) {
        line.visible = false;
      }
      return;
    }

    const count = Math.min(input.lastShotTrail.length, MAX_SHOT_TRAIL_LINES);
    for (let i = 0; i < MAX_SHOT_TRAIL_LINES; i++) {
      const line = this.shotTrailLines[i];
      if (i >= count) {
        line.visible = false;
        continue;
      }
      const trail = input.lastShotTrail[i];
      const ptCount = Math.min(trail.points.length, MAX_SHOT_TRAIL_POINTS);
      if (ptCount < 2) {
        line.visible = false;
        continue;
      }

      const posAttr = this.shotTrailGeos[i].getAttribute("position") as THREE.BufferAttribute;
      for (let p = 0; p < ptCount; p++) {
        const pt = trail.points[p];
        coreToWorld(pt.x, pt.y, this.table, -Y_SHOT_TRAIL, this.tmpPoint);
        posAttr.setXYZ(p, this.tmpPoint.x, this.tmpPoint.y, this.tmpPoint.z);
      }
      posAttr.needsUpdate = true;
      this.shotTrailGeos[i].setDrawRange(0, ptCount);

      const mat = this.shotTrailMats[i];
      mat.color.setHex(TRAIL_BALL_COLORS[trail.ballKind] ?? 0xe2e8f0);
      mat.opacity = trail.ballKind === "cue" ? 0.42 : 0.28;
      line.visible = true;
    }
  }

  private updateEscapeHints(input: GuidelineUpdateInput, policy: GuidelinePolicy): void {
    const show =
      policy.showEscapeHints &&
      input.phase === "AIMING" &&
      !input.isThrusting &&
      isEscapeDrillId(input.activePreset);

    if (!show) {
      this.escapeHintsActive = false;
      for (const strip of this.escapeStrips) {
        strip.mesh.visible = false;
      }
      return;
    }

    const hintEdges = getEscapeDrillHintCushions(input.activePreset);
    if (hintEdges.length === 0) {
      this.escapeHintsActive = false;
      for (const strip of this.escapeStrips) {
        strip.mesh.visible = false;
      }
      return;
    }

    const edgeSet = new Set<CushionEdgeId>(hintEdges);
    let anyVisible = false;
    for (const strip of this.escapeStrips) {
      const visible = edgeSet.has(strip.edge);
      strip.mesh.visible = visible;
      if (visible) anyVisible = true;
    }
    this.escapeHintsActive = anyVisible;
  }

  private updatePostImpactTrail(input: GuidelineUpdateInput, policy: GuidelinePolicy): void {
    if (
      !policy.showPostImpactTrail ||
      !input.aimPreview ||
      input.aimPreview.hit.kind !== "ball" ||
      input.isDraggingBall ||
      input.isThrusting ||
      input.power <= 0
    ) {
      this.hidePostImpactTrail();
      return;
    }

    const trail = this.trailCache.get({
      balls: input.balls,
      angleRad: input.aimAngleRad,
      power: input.power,
      tipOffset: input.tipOffset,
      shotCount: input.shotCount,
      table: this.table,
      geometry: this.geometry,
      physics: this.physics,
    });

    if (!trail || trail.points.length < 2) {
      this.hidePostImpactTrail();
      return;
    }

    const ptCount = Math.min(trail.points.length, MAX_POST_TRAIL_POINTS);
    const posAttr = this.postTrailGeo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < ptCount; i++) {
      const pt = trail.points[i];
      coreToWorld(pt.x, pt.y, this.table, -Y_TANGENT_AND_POST_TRAIL, this.tmpPoint);
      posAttr.setXYZ(i, this.tmpPoint.x, this.tmpPoint.y, this.tmpPoint.z);
    }
    posAttr.needsUpdate = true;
    this.postTrailGeo.setDrawRange(0, ptCount);
    this.postTrailMat.color.setHex(
      trail.endReason === "potted" ? SCRATCH_COLOR : POST_TRAIL_COLOR,
    );
    this.postTrailLine.visible = true;

    const markers = extractPostImpactKeyMarkers(trail, input.balls, this.table);

    for (let i = 0; i < MAX_CORNER_MARKERS; i++) {
      const mesh = this.cornerMarkers[i];
      if (i < markers.cushionCorners.length) {
        const pt = markers.cushionCorners[i];
        coreToWorld(pt.x, pt.y, this.table, -Y_TANGENT_AND_POST_TRAIL - 0.0001, this.tmpPoint);
        mesh.position.copy(this.tmpPoint);
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    }

    for (let i = 0; i < MAX_SECONDARY_HIT_MARKERS; i++) {
      const mesh = this.secondaryHitMarkers[i];
      if (i < markers.secondaryBallHits.length) {
        const hit = markers.secondaryBallHits[i];
        coreToWorld(
          hit.point.x,
          hit.point.y,
          this.table,
          -Y_TANGENT_AND_POST_TRAIL - 0.0001,
          this.tmpPoint,
        );
        mesh.position.copy(this.tmpPoint);
        mesh.visible = true;
      } else {
        mesh.visible = false;
      }
    }

    if (trail.endReason === "potted") {
      const lastPt = trail.points[trail.points.length - 1];
      coreToWorld(lastPt.x, lastPt.y, this.table, -Y_TANGENT_AND_POST_TRAIL - 0.0002, this.tmpPoint);
      this.scratchGroup.position.copy(this.tmpPoint);
      this.scratchGroup.visible = true;
      this.scratchActive = true;
    } else {
      this.scratchGroup.visible = false;
      this.scratchActive = false;
    }
  }

  public update(input: GuidelineUpdateInput): void {
    if (this.disposed) {
      return;
    }

    const policy = resolveGuidelinePolicy(input.level);

    // Layer 0.0014: previous shot trail ghosts
    this.updateLastShotTrails(input, policy);

    // Layer 0.0017: escape drill reference cushion highlights
    this.updateEscapeHints(input, policy);

    // Layer 0.0020: D-zone highlight
    this.dZoneLine.visible =
      input.phase === "PLACING_CUE_BALL" && input.cuePlacementArea === "d-zone";

    // Layer R: placement ghost ball (D-zone or free-table ball dragging)
    const ghost = input.ghostPlacement;
    if (ghost && ghost.visible) {
      coreBallToWorld(ghost.coreX, ghost.coreY, this.table, this.tmpPoint);
      this.placementGhostBall.position.copy(this.tmpPoint);
      this.placementGhostBallMat.color.setHex(
        ghost.isValid ? GHOST_VALID_COLOR : GHOST_INVALID_COLOR,
      );
      this.placementGhostBall.visible = true;
    } else {
      this.placementGhostBall.visible = false;
    }

    const showAim =
      policy.level !== "hardcore" &&
      input.phase === "AIMING" &&
      input.cueBall !== null &&
      !input.cueBall.potted &&
      !(ghost && ghost.visible) &&
      !input.isThrusting;

    if (!showAim || !input.cueBall) {
      this.hideAimElements();
      return;
    }

    const cue = input.cueBall;
    const isLocked = input.lockState === "locked";
    const lineColor = isLocked ? AIM_COLOR_LOCKED : AIM_COLOR_UNLOCKED;
    const preview = input.aimPreview;

    coreBallToWorld(cue.x, cue.y, this.table, this.tmpStart);
    aimAngleToWorldForward(input.aimAngleRad, this.tmpFwd);

    // Primary aim line end (respects policy.primaryMaxMeters truncation for "standard")
    const fullDist = preview ? preview.travelDistance : FALLBACK_AIM_LENGTH_METERS;
    const clampedDist =
      policy.primaryMaxMeters !== null ? Math.min(fullDist, policy.primaryMaxMeters) : fullDist;

    if (clampedDist > 1e-4) {
      this.tmpEnd.copy(this.tmpStart).addScaledVector(this.tmpFwd, clampedDist);
      const aimPos = this.aimLineGeo.getAttribute("position") as THREE.BufferAttribute;
      aimPos.setXYZ(0, this.tmpStart.x, Y_AIM_PRIMARY, this.tmpStart.z);
      aimPos.setXYZ(1, this.tmpEnd.x, Y_AIM_PRIMARY, this.tmpEnd.z);
      aimPos.needsUpdate = true;

      this.aimLineMat.color.setHex(lineColor);
      this.aimLineMat.opacity = isLocked ? 0.96 : 0.82;
      this.aimLine.visible = true;
    } else {
      this.aimLine.visible = false;
    }

    // Ghost ball, contact ring & contact dot
    if (preview && policy.showGhostBall) {
      coreBallToWorld(preview.ghostX, preview.ghostY, this.table, this.tmpPoint);

      this.contactRing.position.set(this.tmpPoint.x, Y_AIM_PRIMARY, this.tmpPoint.z);
      this.contactRingMat.color.setHex(lineColor);
      this.contactRingMat.opacity = isLocked ? 0.9 : 0.68;
      this.contactRing.visible = true;

      this.aimGhostBall.position.copy(this.tmpPoint);
      this.aimGhostBallMat.color.setHex(lineColor);
      this.aimGhostBallMat.opacity = isLocked ? 0.28 : 0.2;
      this.aimGhostBall.visible = true;

      if (preview.hit.kind === "ball") {
        const contactCoreX = (preview.ghostX + preview.hit.ballX) * 0.5;
        const contactCoreY = (preview.ghostY + preview.hit.ballY) * 0.5;
        coreToWorld(contactCoreX, contactCoreY, this.table, -Y_AIM_PRIMARY - 0.0001, this.tmpPointB);
        this.contactDot.position.copy(this.tmpPointB);
        this.contactDotMat.color.setHex(isLocked ? AIM_COLOR_LOCKED : OBJECT_LINE_COLOR);
        this.contactDot.visible = true;
      } else {
        this.contactDot.visible = false;
      }
    } else {
      this.contactRing.visible = false;
      this.contactDot.visible = false;
      this.aimGhostBall.visible = false;
    }

    // Object target line, pocket highlight, 90° tangent, cushion reflection
    if (preview && preview.hit.kind === "ball") {
      const hit = preview.hit;

      if (policy.showObjectLine) {
        coreToWorld(hit.ballX, hit.ballY, this.table, -Y_OBJECT_AND_REFLECT, this.tmpPoint);
        coreToWorld(
          hit.objectEndX,
          hit.objectEndY,
          this.table,
          -Y_OBJECT_AND_REFLECT,
          this.tmpTarget,
        );
        const objPos = this.objectLineGeo.getAttribute("position") as THREE.BufferAttribute;
        objPos.setXYZ(0, this.tmpPoint.x, this.tmpPoint.y, this.tmpPoint.z);
        objPos.setXYZ(1, this.tmpTarget.x, this.tmpTarget.y, this.tmpTarget.z);
        objPos.needsUpdate = true;

        if (hit.intendedPocket) {
          this.objectLineMat.color.setHex(
            hit.intendedPocket.alignedToPot ? POCKET_ALIGNED_COLOR : POCKET_NEAR_COLOR,
          );
        } else {
          this.objectLineMat.color.setHex(OBJECT_LINE_COLOR);
        }
        this.objectLine.visible = true;
      } else {
        this.objectLine.visible = false;
      }

      if (policy.showPocketHighlight && hit.intendedPocket) {
        coreToWorld(
          hit.intendedPocket.x,
          hit.intendedPocket.y,
          this.table,
          -Y_POCKET_HIGHLIGHT,
          this.tmpPoint,
        );
        this.pocketRing.position.copy(this.tmpPoint);
        this.pocketRingMat.color.setHex(
          hit.intendedPocket.alignedToPot ? POCKET_ALIGNED_COLOR : POCKET_NEAR_COLOR,
        );
        this.pocketRing.visible = true;
        this.pocketRingActive = true;
      } else {
        this.pocketRing.visible = false;
        this.pocketRingActive = false;
      }

      if (policy.showCueTangent) {
        coreToWorld(
          preview.ghostX,
          preview.ghostY,
          this.table,
          -Y_TANGENT_AND_POST_TRAIL,
          this.tmpPoint,
        );
        coreDirToWorld(hit.cueTangentDirX, hit.cueTangentDirY, 0, this.tmpDir);
        this.tmpTarget.copy(this.tmpPoint).addScaledVector(this.tmpDir, CUE_TANGENT_LINE_METERS);
        const tanPos = this.tangentLineGeo.getAttribute("position") as THREE.BufferAttribute;
        tanPos.setXYZ(0, this.tmpPoint.x, this.tmpPoint.y, this.tmpPoint.z);
        tanPos.setXYZ(1, this.tmpTarget.x, this.tmpTarget.y, this.tmpTarget.z);
        tanPos.needsUpdate = true;
        this.tangentLine.computeLineDistances();
        this.tangentLine.visible = true;
      } else {
        this.tangentLine.visible = false;
      }

      this.reflectLine.visible = false;
    } else if (preview && preview.hit.kind === "cushion") {
      this.objectLine.visible = false;
      this.pocketRing.visible = false;
      this.pocketRingActive = false;
      this.tangentLine.visible = false;

      if (policy.showCushionReflect) {
        coreToWorld(
          preview.ghostX,
          preview.ghostY,
          this.table,
          -Y_OBJECT_AND_REFLECT,
          this.tmpPoint,
        );
        coreDirToWorld(preview.hit.reflectDirX, preview.hit.reflectDirY, 0, this.tmpDir);
        const rLen = Math.hypot(this.tmpDir.x, this.tmpDir.z);
        if (rLen > 1e-6) {
          this.tmpDir.divideScalar(rLen);
          this.tmpTarget
            .copy(this.tmpPoint)
            .addScaledVector(this.tmpDir, CUSHION_REFLECT_LINE_METERS);
          const refPos = this.reflectLineGeo.getAttribute("position") as THREE.BufferAttribute;
          refPos.setXYZ(0, this.tmpPoint.x, this.tmpPoint.y, this.tmpPoint.z);
          refPos.setXYZ(1, this.tmpTarget.x, this.tmpTarget.y, this.tmpTarget.z);
          refPos.needsUpdate = true;
          this.reflectLine.computeLineDistances();
          this.reflectLine.visible = true;
        } else {
          this.reflectLine.visible = false;
        }
      } else {
        this.reflectLine.visible = false;
      }
    } else {
      this.objectLine.visible = false;
      this.pocketRing.visible = false;
      this.pocketRingActive = false;
      this.tangentLine.visible = false;
      this.reflectLine.visible = false;
    }

    // Novice curved post-impact prediction trail
    this.updatePostImpactTrail(input, policy);
  }

  public updatePulse(elapsedSeconds: number): void {
    if (this.disposed || !Number.isFinite(elapsedSeconds)) {
      return;
    }

    if (this.escapeHintsActive) {
      const opacity = 0.34 + 0.24 * Math.sin(elapsedSeconds * 3.2);
      for (const strip of this.escapeStrips) {
        if (strip.mesh.visible) {
          strip.material.opacity = opacity;
        }
      }
    }

    if (this.pocketRingActive) {
      const pulse = Math.sin(elapsedSeconds * 4.2);
      const scale = 1 + 0.07 * pulse;
      this.pocketRing.scale.set(scale, 1, scale);
      this.pocketRingMat.opacity = 0.68 + 0.22 * pulse;
    }

    if (this.scratchActive) {
      const pulse = Math.sin(elapsedSeconds * 5.2);
      const scale = 1 + 0.1 * pulse;
      this.scratchRing.scale.set(scale, 1, scale);
      this.scratchRingMat.opacity = 0.72 + 0.24 * pulse;
    }
  }

  public hasPendingTrailRefresh(): boolean {
    return this.trailCache.hasPendingRefresh();
  }

  public invalidateTrailCache(): void {
    this.trailCache.invalidate();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    for (let i = 0; i < this.shotTrailGeos.length; i++) {
      this.shotTrailGeos[i].dispose();
      this.shotTrailMats[i].dispose();
    }
    for (const geo of this.escapeStripGeos) {
      geo.dispose();
    }
    for (const strip of this.escapeStrips) {
      strip.material.dispose();
    }

    this.dZoneGeo.dispose();
    this.dZoneMat.dispose();
    this.pocketRingGeo.dispose();
    this.pocketRingMat.dispose();
    this.objectLineGeo.dispose();
    this.objectLineMat.dispose();
    this.reflectLineGeo.dispose();
    this.reflectLineMat.dispose();
    this.tangentLineGeo.dispose();
    this.tangentLineMat.dispose();
    this.postTrailGeo.dispose();
    this.postTrailMat.dispose();
    this.cornerMarkerGeo.dispose();
    this.cornerMarkerMat.dispose();
    this.secondaryHitGeo.dispose();
    this.secondaryHitMat.dispose();
    this.scratchRingGeo.dispose();
    this.scratchRingMat.dispose();
    this.scratchCrossGeo.dispose();
    this.scratchCrossMat.dispose();
    this.aimLineGeo.dispose();
    this.aimLineMat.dispose();
    this.contactRingGeo.dispose();
    this.contactRingMat.dispose();
    this.contactDotGeo.dispose();
    this.contactDotMat.dispose();
    this.aimGhostBallGeo.dispose();
    this.aimGhostBallMat.dispose();
    this.placementGhostBallGeo.dispose();
    this.placementGhostBallMat.dispose();

    this.group.clear();
  }
}
