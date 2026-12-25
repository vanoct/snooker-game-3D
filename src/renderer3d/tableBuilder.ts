import * as THREE from "three";
import { getTableSpots } from "../core/config";
import { buildTableGeometry, type CushionSegment, type PocketJaw } from "../core/pockets";
import type { PocketId, TableDimensions, TableSpots } from "../core/types";
import { coreDirToWorld, coreToWorld } from "./coords";
import {
  DEFAULT_QUALITY_TIER,
  getQualityProfile,
  type QualityProfile,
} from "./qualityProfile";
import {
  clampAniso,
  createBrassTextureBundle,
  createCarpetTextureBundle,
  createClothAoLightMapTexture,
  createClothTextureBundle,
  createFlutedLegNormalTexture,
  createLeatherNormalTexture,
  createNameplateTextureBundle,
  createPocketNetTextureBundle,
  createTableFloorShadowTexture,
  createWoodTextureBundle,
  disposeBrassTextureBundle,
  disposeCarpetTextureBundle,
  disposeClothTextureBundle,
  disposeNameplateTextureBundle,
  disposePocketNetTextureBundle,
  disposeWoodTextureBundle,
  smoothstep01,
  type BrassTextureBundle,
  type CarpetTextureBundle,
  type ClothTextureBundle,
  type NameplateTextureBundle,
  type PocketNetTextureBundle,
  type WoodTextureBundle,
} from "./tableTextures";

export const CUSHION_NOSE_HEIGHT_RATIO = 1.38;
export const JAW_ARC_SEGMENTS = 48;
export const POCKET_ARC_SEGMENTS = 96;
export const POCKET_WELL_DEPTH_METERS = 0.16;

export const RAIL_OUTER_MARGIN_METERS = 0.148;
export const RAIL_CORNER_RADIUS_METERS = 0.1;
export const APRON_OUTER_MARGIN_METERS = 0.145;
export const APRON_CORNER_RADIUS_METERS = 0.097;
export const SLATE_OUTER_MARGIN_METERS = 0.125;
export const SLATE_CORNER_RADIUS_METERS = 0.077;
export const LEATHER_WALL_THICKNESS_METERS = 0.009;

const CORNER_JAW_SWEEP_RAD = (65 * Math.PI) / 180;
const CUSHION_TOP_HEIGHT_METERS = 0.044;
const CUSHION_UNDERCUT_RECESS_METERS = 0.007;
const SLATE_THICKNESS_METERS = 0.025;
const BRASS_DEPTH_METERS = 0.0018;
const BRASS_BEVEL_THICKNESS_METERS = 0.0012;
const BRASS_BEVEL_SIZE_METERS = 0.0014;
const BRASS_BEVEL_SEGMENTS = 8;
const BRASS_EXTRA_OVER_VISUAL_METERS = 0.0065;
const BRASS_LIP_THICKNESS_METERS = 0.0022;
const BRASS_LIP_BOTTOM_Y_METERS = 0.016;
const BRASS_LIP_TOP_Y_METERS = 0.0455;
const CORNER_BRASS_WING_METERS = 0.058;
const MIDDLE_BRASS_WING_METERS = 0.095;
const CORNER_ROUND_SEGMENTS = 40;
const LEATHER_ARC_SEGMENTS = 48;
const LEATHER_WING_SEGMENTS = 8;
const MARKING_Y_METERS = 0.0004;
const MARKING_WIDTH_METERS = 0.0026;
const SPOT_RADIUS_METERS = 0.004;
const D_ZONE_SEGMENTS = 128;
const TABLE_FLOOR_Y_METERS = -0.82;
const APRON_BOTTOM_Y_METERS = -0.142;

const WOOD_BEVEL_SIZE = 0.0035;
const WOOD_BEVEL_THICKNESS = 0.0035;
const WOOD_BEVEL_SEGMENTS = 8;
const BRASS_PLATE_TOP_Y_METERS =
  CUSHION_TOP_HEIGHT_METERS + BRASS_DEPTH_METERS + BRASS_BEVEL_THICKNESS_METERS * 2;
const EBONY_REVEAL_MARGIN_METERS = 0.14;
const EBONY_REVEAL_CORNER_RADIUS_METERS = 0.092;
const LOWER_MOLDING_UPPER_MARGIN_METERS = 0.151;
const LOWER_MOLDING_UPPER_RADIUS_METERS = 0.103;
const LOWER_MOLDING_LOWER_MARGIN_METERS = 0.147;
const LOWER_MOLDING_LOWER_RADIUS_METERS = 0.099;
const LEATHER_SHIELD_SEGMENTS = 24;
const LEATHER_SHIELD_CORNER_SWEEP_RAD = (38 * Math.PI) / 180;
const LEATHER_SHIELD_MIDDLE_HALF_WIDTH = 0.075;
const CLOTH_AO_OVERLAY_Y_METERS = 0.00025;

export interface CorePoint2D {
  readonly x: number;
  readonly y: number;
}

export interface RoundedRectBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly cornerRadius: number;
}

export interface CushionContourPoint {
  readonly x: number;
  readonly y: number;
  readonly outX: number;
  readonly outY: number;
  readonly kind: "jaw" | "straight";
  readonly jawIndex?: number;
}

export interface Cushion3DSpec {
  readonly index: number;
  readonly segment: CushionSegment;
  readonly nosePolyline: readonly CushionContourPoint[];
  readonly backEdgeCore: readonly CorePoint2D[];
  readonly backAxis: "x" | "y";
  readonly backValue: number;
}

export interface Pocket3DSpec {
  readonly id: PocketId;
  readonly x: number;
  readonly y: number;
  readonly dropRadius: number;
  readonly visualRadius: number;
  readonly woodCutoutRadius: number;
  readonly brassInnerRadius: number;
  readonly bracketStartAngleRad: number;
  readonly bracketEndAngleRad: number;
}

export interface PocketTrimSpec {
  readonly id: PocketId;
  readonly kind: "corner" | "middle";
  readonly center: CorePoint2D;
  readonly visualRadius: number;
  readonly woodCutoutRadius: number;
  readonly brassInnerRadius: number;
  readonly leatherEndNoseA: CorePoint2D;
  readonly leatherEndBackA: CorePoint2D;
  readonly leatherEndNoseB: CorePoint2D;
  readonly leatherEndBackB: CorePoint2D;
  readonly leatherTangentA: CorePoint2D;
  readonly leatherTangentB: CorePoint2D;
  readonly woodIntersectA: CorePoint2D;
  readonly woodIntersectB: CorePoint2D;
  readonly brassShapePoints: readonly CorePoint2D[];
  readonly brassLipOuterPoints: readonly CorePoint2D[];
}

export interface Table3DLayout {
  readonly table: TableDimensions;
  readonly cushionNoseHeight: number;
  readonly cushionBackDepth: number;
  readonly slateBounds: {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
  };
  readonly railOuterBounds: RoundedRectBounds;
  readonly apronBounds: RoundedRectBounds;
  readonly cushions: readonly Cushion3DSpec[];
  readonly pockets: readonly Pocket3DSpec[];
  readonly pocketTrimSpecs: readonly PocketTrimSpec[];
  readonly baulkLine: {
    readonly x: number;
    readonly yStart: number;
    readonly yEnd: number;
  };
  readonly dZoneArc: readonly CorePoint2D[];
  readonly spots: TableSpots;
}

export interface BuiltTable3D {
  readonly group: THREE.Group;
  readonly layout: Table3DLayout;
  applyQuality(profile: QualityProfile, maxRendererAnisotropy?: number): void;
  dispose(): void;
}

interface CushionDef {
  readonly segIndex: number;
  readonly startJawIndex: number;
  readonly startAngle: number;
  readonly startEndAngle: number;
  readonly endJawIndex: number;
  readonly endStartAngle: number;
  readonly endAngle: number;
  readonly backAxis: "x" | "y";
  readonly backValue: (w: number, h: number, backDepth: number) => number;
}

const CUSHION_DEFS: readonly CushionDef[] = [
  // Cushion 0: Top-left rail (seg[0]), back line y = -cushionBackDepth
  {
    segIndex: 0,
    startJawIndex: 0,
    startAngle: Math.PI * 0.5 + CORNER_JAW_SWEEP_RAD,
    startEndAngle: Math.PI * 0.5,
    endJawIndex: 2,
    endStartAngle: Math.PI * 0.5,
    endAngle: 0,
    backAxis: "y",
    backValue: (_w, _h, d) => -d,
  },
  // Cushion 1: Top-right rail (seg[1]), back line y = -cushionBackDepth
  {
    segIndex: 1,
    startJawIndex: 3,
    startAngle: Math.PI,
    startEndAngle: Math.PI * 0.5,
    endJawIndex: 4,
    endStartAngle: Math.PI * 0.5,
    endAngle: Math.PI * 0.5 - CORNER_JAW_SWEEP_RAD,
    backAxis: "y",
    backValue: (_w, _h, d) => -d,
  },
  // Cushion 2: Bottom-left rail (seg[2]), back line y = H + cushionBackDepth
  {
    segIndex: 2,
    startJawIndex: 6,
    startAngle: -Math.PI * 0.5 - CORNER_JAW_SWEEP_RAD,
    startEndAngle: -Math.PI * 0.5,
    endJawIndex: 8,
    endStartAngle: -Math.PI * 0.5,
    endAngle: 0,
    backAxis: "y",
    backValue: (_w, h, d) => h + d,
  },
  // Cushion 3: Bottom-right rail (seg[3]), back line y = H + cushionBackDepth
  {
    segIndex: 3,
    startJawIndex: 9,
    startAngle: -Math.PI,
    startEndAngle: -Math.PI * 0.5,
    endJawIndex: 10,
    endStartAngle: -Math.PI * 0.5,
    endAngle: -Math.PI * 0.5 + CORNER_JAW_SWEEP_RAD,
    backAxis: "y",
    backValue: (_w, h, d) => h + d,
  },
  // Cushion 4: Left (baulk) rail (seg[4]), back line x = -cushionBackDepth
  {
    segIndex: 4,
    startJawIndex: 1,
    startAngle: -CORNER_JAW_SWEEP_RAD,
    startEndAngle: 0,
    endJawIndex: 7,
    endStartAngle: 0,
    endAngle: CORNER_JAW_SWEEP_RAD,
    backAxis: "x",
    backValue: (_w, _h, d) => -d,
  },
  // Cushion 5: Right (top) rail (seg[5]), back line x = W + cushionBackDepth
  {
    segIndex: 5,
    startJawIndex: 5,
    startAngle: Math.PI + CORNER_JAW_SWEEP_RAD,
    startEndAngle: Math.PI,
    endJawIndex: 11,
    endStartAngle: Math.PI,
    endAngle: Math.PI - CORNER_JAW_SWEEP_RAD,
    backAxis: "x",
    backValue: (w, _h, d) => w + d,
  },
];

const BRACKET_ANGLES_DEG: Readonly<Record<PocketId, readonly [number, number]>> = {
  "top-left": [90, 360],
  "top-right": [180, 450],
  "bottom-right": [270, 540],
  "bottom-left": [0, 270],
  "top-middle": [180, 360],
  "bottom-middle": [0, 180],
};

function sampleJawArc(
  jaw: PocketJaw,
  jawIndex: number,
  angleStart: number,
  angleEnd: number,
  segments: number,
): CushionContourPoint[] {
  const pts: CushionContourPoint[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = angleStart + (angleEnd - angleStart) * t;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    pts.push({
      x: jaw.x + jaw.radius * cosA,
      y: jaw.y + jaw.radius * sinA,
      outX: cosA,
      outY: sinA,
      kind: "jaw",
      jawIndex,
    });
  }
  return pts;
}

function sampleRoundedRectCore(
  bounds: RoundedRectBounds,
  segmentsPerCorner = CORNER_ROUND_SEGMENTS,
): CorePoint2D[] {
  const { minX, maxX, minY, maxY, cornerRadius: r } = bounds;
  const pts: CorePoint2D[] = [];
  // Clockwise in Core (x right, y down): top -> right -> bottom -> left
  const corners: readonly { cx: number; cy: number; start: number; end: number }[] = [
    { cx: maxX - r, cy: minY + r, start: -Math.PI * 0.5, end: 0 },
    { cx: maxX - r, cy: maxY - r, start: 0, end: Math.PI * 0.5 },
    { cx: minX + r, cy: maxY - r, start: Math.PI * 0.5, end: Math.PI },
    { cx: minX + r, cy: minY + r, start: Math.PI, end: Math.PI * 1.5 },
  ];
  for (const corner of corners) {
    for (let i = 0; i <= segmentsPerCorner; i++) {
      const t = i / segmentsPerCorner;
      const a = corner.start + (corner.end - corner.start) * t;
      pts.push({
        x: corner.cx + r * Math.cos(a),
        y: corner.cy + r * Math.sin(a),
      });
    }
  }
  return pts;
}

function sampleArcCore(
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
  segments: number,
): CorePoint2D[] {
  const pts: CorePoint2D[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = startAngle + (endAngle - startAngle) * t;
    pts.push({ x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) });
  }
  return pts;
}

function lerpPoint2D(a: CorePoint2D, b: CorePoint2D, t: number): CorePoint2D {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}

function normalizeAngleDiff(angle: number, target: number): number {
  let diff = angle - target;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Computes the external tangent point on circle (center, radius) from external point `ext`
 * choosing the tangent whose angle is closest to `rearAngle` (the pocket's rear direction).
 */
function solveRearTangentPoint(
  ext: CorePoint2D,
  center: CorePoint2D,
  radius: number,
  rearAngle: number,
): { readonly point: CorePoint2D; readonly angle: number } {
  const dx = ext.x - center.x;
  const dy = ext.y - center.y;
  const dist = Math.hypot(dx, dy);
  const baseAngle = Math.atan2(dy, dx);
  const ratio = Math.min(1, radius / Math.max(dist, 1e-9));
  const alpha = Math.acos(ratio);

  const cand1 = baseAngle + alpha;
  const cand2 = baseAngle - alpha;
  const chosen =
    Math.abs(normalizeAngleDiff(cand1, rearAngle)) <=
    Math.abs(normalizeAngleDiff(cand2, rearAngle))
      ? cand1
      : cand2;

  return {
    point: {
      x: center.x + radius * Math.cos(chosen),
      y: center.y + radius * Math.sin(chosen),
    },
    angle: chosen,
  };
}

function getCornerFrame(
  id: PocketId,
  table: TableDimensions,
  cushions: readonly Cushion3DSpec[],
): {
  readonly cornerX: number;
  readonly cornerY: number;
  readonly sx: number;
  readonly sy: number;
  readonly localToCore: (u: number, v: number) => CorePoint2D;
  readonly endNoseA: CorePoint2D;
  readonly endBackA: CorePoint2D;
  readonly endNoseB: CorePoint2D;
  readonly endBackB: CorePoint2D;
  readonly rearAngleCore: number;
} {
  const w = table.width;
  const h = table.height;
  // A corresponds to the horizontal cushion jaw end (along u axis / top or bottom rail)
  // B corresponds to the vertical cushion jaw end (along v axis / left or right rail)
  if (id === "top-left") {
    return {
      cornerX: 0,
      cornerY: 0,
      sx: 1,
      sy: 1,
      localToCore: (u, v) => ({ x: u, y: v }),
      endNoseA: cushions[0].nosePolyline[0],
      endBackA: cushions[0].backEdgeCore[0],
      endNoseB: cushions[4].nosePolyline[0],
      endBackB: cushions[4].backEdgeCore[0],
      rearAngleCore: Math.PI * 1.25,
    };
  }
  if (id === "top-right") {
    const c1End = cushions[1].nosePolyline.length - 1;
    return {
      cornerX: w,
      cornerY: 0,
      sx: -1,
      sy: 1,
      localToCore: (u, v) => ({ x: w - u, y: v }),
      endNoseA: cushions[1].nosePolyline[c1End],
      endBackA: cushions[1].backEdgeCore[c1End],
      endNoseB: cushions[5].nosePolyline[0],
      endBackB: cushions[5].backEdgeCore[0],
      rearAngleCore: Math.PI * 1.75,
    };
  }
  if (id === "bottom-right") {
    const c3End = cushions[3].nosePolyline.length - 1;
    const c5End = cushions[5].nosePolyline.length - 1;
    return {
      cornerX: w,
      cornerY: h,
      sx: -1,
      sy: -1,
      localToCore: (u, v) => ({ x: w - u, y: h - v }),
      endNoseA: cushions[3].nosePolyline[c3End],
      endBackA: cushions[3].backEdgeCore[c3End],
      endNoseB: cushions[5].nosePolyline[c5End],
      endBackB: cushions[5].backEdgeCore[c5End],
      rearAngleCore: Math.PI * 0.25,
    };
  }
  const c4End = cushions[4].nosePolyline.length - 1;
  return {
    cornerX: 0,
    cornerY: h,
    sx: 1,
    sy: -1,
    localToCore: (u, v) => ({ x: u, y: h - v }),
    endNoseA: cushions[2].nosePolyline[0],
    endBackA: cushions[2].backEdgeCore[0],
    endNoseB: cushions[4].nosePolyline[c4End],
    endBackB: cushions[4].backEdgeCore[c4End],
    rearAngleCore: Math.PI * 0.75,
  };
}

function getMiddleFrame(
  id: "top-middle" | "bottom-middle",
  table: TableDimensions,
  cushions: readonly Cushion3DSpec[],
  pocket: Pocket3DSpec,
): {
  readonly localToCore: (u: number, v: number) => CorePoint2D;
  readonly endNoseLeft: CorePoint2D;
  readonly endBackLeft: CorePoint2D;
  readonly endNoseRight: CorePoint2D;
  readonly endBackRight: CorePoint2D;
  readonly rearAngleCore: number;
  readonly vBackLine: number;
  readonly vOuterRail: number;
} {
  const backDepth = Math.max(table.middleJawRadius, table.cornerJawRadius) + 0.002;
  if (id === "top-middle") {
    const c0End = cushions[0].nosePolyline.length - 1;
    return {
      // +u right, +v outward toward table rear (-y)
      localToCore: (u, v) => ({ x: pocket.x + u, y: pocket.y - v }),
      endNoseLeft: cushions[0].nosePolyline[c0End],
      endBackLeft: cushions[0].backEdgeCore[c0End],
      endNoseRight: cushions[1].nosePolyline[0],
      endBackRight: cushions[1].backEdgeCore[0],
      rearAngleCore: Math.PI * 1.5,
      vBackLine: pocket.y - -backDepth,
      vOuterRail: pocket.y - -RAIL_OUTER_MARGIN_METERS,
    };
  }
  const c2End = cushions[2].nosePolyline.length - 1;
  return {
    // +u right, +v outward toward table rear (+y)
    localToCore: (u, v) => ({ x: pocket.x + u, y: pocket.y + v }),
    endNoseLeft: cushions[2].nosePolyline[c2End],
    endBackLeft: cushions[2].backEdgeCore[c2End],
    endNoseRight: cushions[3].nosePolyline[0],
    endBackRight: cushions[3].backEdgeCore[0],
    rearAngleCore: Math.PI * 0.5,
    vBackLine: table.height + backDepth - pocket.y,
    vOuterRail: table.height + RAIL_OUTER_MARGIN_METERS - pocket.y,
  };
}

function buildCornerTrimSpec(
  pocket: Pocket3DSpec,
  table: TableDimensions,
  cushions: readonly Cushion3DSpec[],
  backDepth: number,
): PocketTrimSpec {
  const frame = getCornerFrame(pocket.id, table, cushions);
  const center: CorePoint2D = { x: pocket.x, y: pocket.y };
  const cInset = table.cornerPocketInset;
  const rWood = pocket.woodCutoutRadius;
  const rBrass = pocket.brassInnerRadius;
  const d = backDepth;

  // Wood cutout intersections with v = -d (A side) and u = -d (B side)
  const deltaWood = Math.sqrt(Math.max(0, rWood * rWood - (d - cInset) * (d - cInset)));
  const woodIntersectA = frame.localToCore(-cInset + deltaWood, -d);
  const woodIntersectB = frame.localToCore(-d, -cInset + deltaWood);

  const tanA = solveRearTangentPoint(frame.endNoseA, center, pocket.visualRadius, frame.rearAngleCore);
  const tanB = solveRearTangentPoint(frame.endNoseB, center, pocket.visualRadius, frame.rearAngleCore);

  // Brass plate in local (u, v) compensated inward by BRASS_BEVEL_SIZE_METERS
  const b = BRASS_BEVEL_SIZE_METERS;
  const rOuterComp = RAIL_CORNER_RADIUS_METERS - b;
  const arcCenterLocal = -RAIL_OUTER_MARGIN_METERS + RAIL_CORNER_RADIUS_METERS;
  const outerCoordComp = -RAIL_OUTER_MARGIN_METERS + b;
  const innerLineComp = -d - b;
  const deltaBrass = Math.sqrt(
    Math.max(0, rBrass * rBrass - (Math.abs(innerLineComp) - cInset) ** 2),
  );
  const brassIntA = { u: -cInset + deltaBrass, v: innerLineComp };
  const brassIntB = { u: innerLineComp, v: -cInset + deltaBrass };

  const cornerWingComp = CORNER_BRASS_WING_METERS - b;
  const outerLocal: { u: number; v: number }[] = [
    { u: cornerWingComp, v: outerCoordComp },
    { u: arcCenterLocal, v: outerCoordComp },
  ];
  for (let i = 1; i <= CORNER_ROUND_SEGMENTS; i++) {
    const a = -Math.PI * 0.5 - (Math.PI * 0.5 * i) / CORNER_ROUND_SEGMENTS;
    outerLocal.push({
      u: arcCenterLocal + rOuterComp * Math.cos(a),
      v: arcCenterLocal + rOuterComp * Math.sin(a),
    });
  }
  outerLocal.push({ u: outerCoordComp, v: cornerWingComp });

  const brassShapePoints: CorePoint2D[] = outerLocal.map((p) => frame.localToCore(p.u, p.v));
  brassShapePoints.push(frame.localToCore(brassIntB.u, cornerWingComp));

  const aStartLocal = Math.atan2(brassIntB.v - -cInset, brassIntB.u - -cInset);
  const aEndLocal = Math.atan2(brassIntA.v - -cInset, brassIntA.u - -cInset);
  let sweep = aEndLocal - aStartLocal;
  // Pass through local rear direction (angle = -3PI/4 in local u,v)
  if (sweep < 0) sweep += Math.PI * 2;
  const midLocal = aStartLocal + sweep * 0.5;
  const rearLocal = -Math.PI * 0.75;
  if (Math.abs(normalizeAngleDiff(midLocal, rearLocal)) > Math.PI * 0.5) {
    sweep -= Math.PI * 2;
  }
  for (let i = 0; i <= LEATHER_ARC_SEGMENTS; i++) {
    const a = aStartLocal + (sweep * i) / LEATHER_ARC_SEGMENTS;
    brassShapePoints.push(
      frame.localToCore(-cInset + rBrass * Math.cos(a), -cInset + rBrass * Math.sin(a)),
    );
  }
  brassShapePoints.push(frame.localToCore(cornerWingComp, brassIntA.v));

  // Uncompensated outer edge polyline for vertical outer brass lip
  const lipLocal: { u: number; v: number }[] = [
    { u: CORNER_BRASS_WING_METERS, v: -RAIL_OUTER_MARGIN_METERS },
    { u: arcCenterLocal, v: -RAIL_OUTER_MARGIN_METERS },
  ];
  for (let i = 1; i <= CORNER_ROUND_SEGMENTS; i++) {
    const a = -Math.PI * 0.5 - (Math.PI * 0.5 * i) / CORNER_ROUND_SEGMENTS;
    lipLocal.push({
      u: arcCenterLocal + RAIL_CORNER_RADIUS_METERS * Math.cos(a),
      v: arcCenterLocal + RAIL_CORNER_RADIUS_METERS * Math.sin(a),
    });
  }
  lipLocal.push({ u: -RAIL_OUTER_MARGIN_METERS, v: CORNER_BRASS_WING_METERS });

  return {
    id: pocket.id,
    kind: "corner",
    center,
    visualRadius: pocket.visualRadius,
    woodCutoutRadius: rWood,
    brassInnerRadius: rBrass,
    leatherEndNoseA: { x: frame.endNoseA.x, y: frame.endNoseA.y },
    leatherEndBackA: { x: frame.endBackA.x, y: frame.endBackA.y },
    leatherEndNoseB: { x: frame.endNoseB.x, y: frame.endNoseB.y },
    leatherEndBackB: { x: frame.endBackB.x, y: frame.endBackB.y },
    leatherTangentA: tanA.point,
    leatherTangentB: tanB.point,
    woodIntersectA,
    woodIntersectB,
    brassShapePoints,
    brassLipOuterPoints: lipLocal.map((p) => frame.localToCore(p.u, p.v)),
  };
}

function buildMiddleTrimSpec(
  pocket: Pocket3DSpec,
  table: TableDimensions,
  cushions: readonly Cushion3DSpec[],
): PocketTrimSpec {
  const id = pocket.id as "top-middle" | "bottom-middle";
  const frame = getMiddleFrame(id, table, cushions, pocket);
  const center: CorePoint2D = { x: pocket.x, y: pocket.y };
  const rWood = pocket.woodCutoutRadius;
  const rBrass = pocket.brassInnerRadius;
  const rVis = pocket.visualRadius;

  const duWood = Math.sqrt(Math.max(0, rWood * rWood - frame.vBackLine * frame.vBackLine));
  const woodIntersectA = frame.localToCore(-duWood, frame.vBackLine);
  const woodIntersectB = frame.localToCore(duWood, frame.vBackLine);

  const leatherTangentA = frame.localToCore(-rVis, 0);
  const leatherTangentB = frame.localToCore(rVis, 0);

  const b = BRASS_BEVEL_SIZE_METERS;
  const vOuterComp = frame.vOuterRail - b;
  const vInnerComp = frame.vBackLine + b;
  const duBrass = Math.sqrt(Math.max(0, rBrass * rBrass - vInnerComp * vInnerComp));
  const aStart = Math.atan2(vInnerComp, duBrass);
  const aEnd = Math.PI - aStart;

  const middleWingComp = MIDDLE_BRASS_WING_METERS - b;
  const brassShapePoints: CorePoint2D[] = [
    frame.localToCore(-middleWingComp, vOuterComp),
    frame.localToCore(middleWingComp, vOuterComp),
    frame.localToCore(middleWingComp, vInnerComp),
  ];
  for (let i = 0; i <= LEATHER_ARC_SEGMENTS; i++) {
    const a = aStart + ((aEnd - aStart) * i) / LEATHER_ARC_SEGMENTS;
    brassShapePoints.push(frame.localToCore(rBrass * Math.cos(a), rBrass * Math.sin(a)));
  }
  brassShapePoints.push(frame.localToCore(-middleWingComp, vInnerComp));

  const brassLipOuterPoints: CorePoint2D[] = [
    frame.localToCore(-MIDDLE_BRASS_WING_METERS, frame.vOuterRail),
    frame.localToCore(MIDDLE_BRASS_WING_METERS, frame.vOuterRail),
  ];

  return {
    id: pocket.id,
    kind: "middle",
    center,
    visualRadius: rVis,
    woodCutoutRadius: rWood,
    brassInnerRadius: rBrass,
    leatherEndNoseA: { x: frame.endNoseLeft.x, y: frame.endNoseLeft.y },
    leatherEndBackA: { x: frame.endBackLeft.x, y: frame.endBackLeft.y },
    leatherEndNoseB: { x: frame.endNoseRight.x, y: frame.endNoseRight.y },
    leatherEndBackB: { x: frame.endBackRight.x, y: frame.endBackRight.y },
    leatherTangentA,
    leatherTangentB,
    woodIntersectA,
    woodIntersectB,
    brassShapePoints,
    brassLipOuterPoints,
  };
}

export function getCushionNoseHeight(table: TableDimensions): number {
  return CUSHION_NOSE_HEIGHT_RATIO * table.ballRadius;
}

/**
 * Pure-math 3D snooker table layout strictly derived from core table dimensions and geometry.
 */
export function buildTable3DLayout(table: TableDimensions): Table3DLayout {
  const geometry = buildTableGeometry(table);
  const cushionNoseHeight = getCushionNoseHeight(table);
  const cushionBackDepth = Math.max(table.middleJawRadius, table.cornerJawRadius) + 0.002;

  const cushions: Cushion3DSpec[] = CUSHION_DEFS.map((def, index) => {
    const seg = geometry.segments[def.segIndex];
    const startArc = sampleJawArc(
      geometry.jaws[def.startJawIndex],
      def.startJawIndex,
      def.startAngle,
      def.startEndAngle,
      JAW_ARC_SEGMENTS,
    );
    const endArc = sampleJawArc(
      geometry.jaws[def.endJawIndex],
      def.endJawIndex,
      def.endStartAngle,
      def.endAngle,
      JAW_ARC_SEGMENTS,
    );

    const nosePolyline: CushionContourPoint[] = [
      ...startArc.slice(0, -1),
      {
        x: seg.ax,
        y: seg.ay,
        outX: seg.nx,
        outY: seg.ny,
        kind: "straight",
      },
      {
        x: seg.bx,
        y: seg.by,
        outX: seg.nx,
        outY: seg.ny,
        kind: "straight",
      },
      ...endArc.slice(1),
    ];

    const backValue = def.backValue(table.width, table.height, cushionBackDepth);
    const backEdgeCore = nosePolyline.map((pt) =>
      def.backAxis === "y"
        ? { x: pt.x, y: backValue }
        : { x: backValue, y: pt.y },
    );

    return {
      index,
      segment: seg,
      nosePolyline,
      backEdgeCore,
      backAxis: def.backAxis,
      backValue,
    };
  });

  const pockets: Pocket3DSpec[] = geometry.pockets.map((p) => {
    const [degStart, degEnd] = BRACKET_ANGLES_DEG[p.id];
    return {
      id: p.id,
      x: p.x,
      y: p.y,
      dropRadius: p.dropRadius,
      visualRadius: p.visualRadius,
      woodCutoutRadius: p.visualRadius + LEATHER_WALL_THICKNESS_METERS,
      brassInnerRadius: p.visualRadius + BRASS_EXTRA_OVER_VISUAL_METERS,
      bracketStartAngleRad: (degStart * Math.PI) / 180,
      bracketEndAngleRad: (degEnd * Math.PI) / 180,
    };
  });

  const pocketTrimSpecs: PocketTrimSpec[] = pockets.map((p) =>
    p.id === "top-middle" || p.id === "bottom-middle"
      ? buildMiddleTrimSpec(p, table, cushions)
      : buildCornerTrimSpec(p, table, cushions, cushionBackDepth),
  );

  const centerY = table.height * 0.5;
  const dZoneArc: CorePoint2D[] = [];
  for (let i = 0; i <= D_ZONE_SEGMENTS; i++) {
    const theta = Math.PI * 0.5 + (Math.PI * i) / D_ZONE_SEGMENTS;
    dZoneArc.push({
      x: table.baulkLineX + table.dZoneRadius * Math.cos(theta),
      y: centerY + table.dZoneRadius * Math.sin(theta),
    });
  }

  return {
    table,
    cushionNoseHeight,
    cushionBackDepth,
    slateBounds: {
      minX: -SLATE_OUTER_MARGIN_METERS,
      maxX: table.width + SLATE_OUTER_MARGIN_METERS,
      minY: -SLATE_OUTER_MARGIN_METERS,
      maxY: table.height + SLATE_OUTER_MARGIN_METERS,
    },
    railOuterBounds: {
      minX: -RAIL_OUTER_MARGIN_METERS,
      maxX: table.width + RAIL_OUTER_MARGIN_METERS,
      minY: -RAIL_OUTER_MARGIN_METERS,
      maxY: table.height + RAIL_OUTER_MARGIN_METERS,
      cornerRadius: RAIL_CORNER_RADIUS_METERS,
    },
    apronBounds: {
      minX: -APRON_OUTER_MARGIN_METERS,
      maxX: table.width + APRON_OUTER_MARGIN_METERS,
      minY: -APRON_OUTER_MARGIN_METERS,
      maxY: table.height + APRON_OUTER_MARGIN_METERS,
      cornerRadius: APRON_CORNER_RADIUS_METERS,
    },
    cushions,
    pockets,
    pocketTrimSpecs,
    baulkLine: {
      x: table.baulkLineX,
      yStart: 0,
      yEnd: table.height,
    },
    dZoneArc,
    spots: getTableSpots(table),
  };
}

function coreToShapeVec2(x: number, y: number, table: TableDimensions): THREE.Vector2 {
  const w = coreToWorld(x, y, table, 0);
  return new THREE.Vector2(w.x, -w.z);
}

function corePolylineToShape(pts: readonly CorePoint2D[], table: TableDimensions): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < pts.length; i++) {
    const v = coreToShapeVec2(pts[i].x, pts[i].y, table);
    if (i === 0) {
      shape.moveTo(v.x, v.y);
    } else {
      shape.lineTo(v.x, v.y);
    }
  }
  shape.closePath();
  return shape;
}

function corePolylineToPath(pts: readonly CorePoint2D[], table: TableDimensions): THREE.Path {
  const path = new THREE.Path();
  for (let i = 0; i < pts.length; i++) {
    const v = coreToShapeVec2(pts[i].x, pts[i].y, table);
    if (i === 0) {
      path.moveTo(v.x, v.y);
    } else {
      path.lineTo(v.x, v.y);
    }
  }
  path.closePath();
  return path;
}

function buildExtrudedFromShape(
  shape: THREE.Shape,
  depth: number,
  yBase: number,
  material: THREE.Material,
  name: string,
  castShadow: boolean,
  receiveShadow: boolean,
  bevel?: { thickness: number; size: number; segments: number },
): THREE.Mesh {
  const geometry = new THREE.ExtrudeGeometry(
    shape,
    bevel
      ? {
          depth,
          bevelEnabled: true,
          bevelThickness: bevel.thickness,
          bevelSize: bevel.size,
          bevelSegments: bevel.segments,
          curveSegments: POCKET_ARC_SEGMENTS,
        }
      : {
          depth,
          bevelEnabled: false,
          curveSegments: POCKET_ARC_SEGMENTS,
        },
  );
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.rotation.x = -Math.PI * 0.5;
  mesh.position.y = yBase;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

function pushOrientedTriangle(
  positions: number[],
  normals: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  desiredDir: THREE.Vector3,
  uvs?: number[],
  uvA?: readonly [number, number],
  uvB?: readonly [number, number],
  uvC?: readonly [number, number],
): void {
  const ab = new THREE.Vector3().subVectors(b, a);
  const ac = new THREE.Vector3().subVectors(c, a);
  const cross = new THREE.Vector3().crossVectors(ab, ac);
  let p1 = b;
  let p2 = c;
  let uv1 = uvB;
  let uv2 = uvC;
  if (cross.dot(desiredDir) < 0) {
    cross.negate();
    p1 = c;
    p2 = b;
    uv1 = uvC;
    uv2 = uvB;
  }
  const len = cross.length();
  const n = len > 1e-12 ? cross.multiplyScalar(1 / len) : desiredDir.clone().normalize();

  positions.push(a.x, a.y, a.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
  normals.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
  if (uvs && uvA && uv1 && uv2) {
    uvs.push(uvA[0], uvA[1], uv1[0], uv1[1], uv2[0], uv2[1]);
  }
}

function pushOrientedQuad(
  positions: number[],
  normals: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  desiredDir: THREE.Vector3,
  uvs?: number[],
  uvA?: readonly [number, number],
  uvB?: readonly [number, number],
  uvC?: readonly [number, number],
  uvD?: readonly [number, number],
): void {
  pushOrientedTriangle(positions, normals, a, b, c, desiredDir, uvs, uvA, uvB, uvC);
  pushOrientedTriangle(positions, normals, a, c, d, desiredDir, uvs, uvA, uvC, uvD);
}

function buildCushionGeometry(
  spec: Cushion3DSpec,
  table: TableDimensions,
  noseHeight: number,
): THREE.BufferGeometry {
  const n = spec.nosePolyline.length;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const bottomPts: THREE.Vector3[] = [];
  const lowNosePts: THREE.Vector3[] = [];
  const highNosePts: THREE.Vector3[] = [];
  const backTopPts: THREE.Vector3[] = [];
  const backBottomPts: THREE.Vector3[] = [];
  const outDirs: THREE.Vector3[] = [];
  const arcLengths: number[] = [];

  for (let i = 0; i < n; i++) {
    const p = spec.nosePolyline[i];
    const back = spec.backEdgeCore[i];
    const outWorld = coreDirToWorld(p.outX, p.outY, 0).normalize();
    outDirs.push(outWorld);

    if (i === 0) {
      arcLengths.push(0);
    } else {
      const prev = spec.nosePolyline[i - 1];
      arcLengths.push(arcLengths[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y));
    }

    bottomPts.push(
      coreToWorld(
        p.x - p.outX * CUSHION_UNDERCUT_RECESS_METERS,
        p.y - p.outY * CUSHION_UNDERCUT_RECESS_METERS,
        table,
        0,
      ),
    );
    lowNosePts.push(coreToWorld(p.x, p.y, table, -table.ballRadius));
    highNosePts.push(coreToWorld(p.x, p.y, table, -noseHeight));
    backTopPts.push(coreToWorld(back.x, back.y, table, -CUSHION_TOP_HEIGHT_METERS));
    backBottomPts.push(coreToWorld(back.x, back.y, table, 0));
  }

  // Long rails run along X (backAxis === "y"): (s, t) keeps wool nap aligned along X.
  // Short rails run along Y (backAxis === "x"): (t, s) rotates UV 90 deg so nap stays along X.
  const isLongRail = spec.backAxis === "y";
  const mapCushionUv = (s: number, t: number): [number, number] =>
    isLongRail ? [s, t] : [t, s];

  const backNormal = coreDirToWorld(-spec.segment.nx, -spec.segment.ny, 0).normalize();
  const topOutwardHint = coreDirToWorld(spec.segment.nx * 0.15, spec.segment.ny * 0.15, -1).normalize();

  for (let i = 0; i < n - 1; i++) {
    const avgOut = outDirs[i].clone().add(outDirs[i + 1]).normalize();
    const undercutHint = new THREE.Vector3(avgOut.x, -0.3, avgOut.z).normalize();

    const s0 = arcLengths[i];
    const s1 = arcLengths[i + 1];

    const t0_0 = 0;
    const t0_1 = t0_0 + bottomPts[i].distanceTo(lowNosePts[i]);
    const t0_2 = t0_1 + lowNosePts[i].distanceTo(highNosePts[i]);
    const t0_3 = t0_2 + highNosePts[i].distanceTo(backTopPts[i]);
    const t0_4 = t0_3 + backTopPts[i].distanceTo(backBottomPts[i]);

    const t1_0 = 0;
    const t1_1 = t1_0 + bottomPts[i + 1].distanceTo(lowNosePts[i + 1]);
    const t1_2 = t1_1 + lowNosePts[i + 1].distanceTo(highNosePts[i + 1]);
    const t1_3 = t1_2 + highNosePts[i + 1].distanceTo(backTopPts[i + 1]);
    const t1_4 = t1_3 + backTopPts[i + 1].distanceTo(backBottomPts[i + 1]);

    pushOrientedQuad(
      positions,
      normals,
      bottomPts[i],
      bottomPts[i + 1],
      lowNosePts[i + 1],
      lowNosePts[i],
      undercutHint,
      uvs,
      mapCushionUv(s0, t0_0),
      mapCushionUv(s1, t1_0),
      mapCushionUv(s1, t1_1),
      mapCushionUv(s0, t0_1),
    );
    pushOrientedQuad(
      positions,
      normals,
      lowNosePts[i],
      lowNosePts[i + 1],
      highNosePts[i + 1],
      highNosePts[i],
      avgOut,
      uvs,
      mapCushionUv(s0, t0_1),
      mapCushionUv(s1, t1_1),
      mapCushionUv(s1, t1_2),
      mapCushionUv(s0, t0_2),
    );
    pushOrientedQuad(
      positions,
      normals,
      highNosePts[i],
      highNosePts[i + 1],
      backTopPts[i + 1],
      backTopPts[i],
      topOutwardHint,
      uvs,
      mapCushionUv(s0, t0_2),
      mapCushionUv(s1, t1_2),
      mapCushionUv(s1, t1_3),
      mapCushionUv(s0, t0_3),
    );
    pushOrientedQuad(
      positions,
      normals,
      backBottomPts[i],
      backTopPts[i],
      backTopPts[i + 1],
      backBottomPts[i + 1],
      backNormal,
      uvs,
      mapCushionUv(s0, t0_4),
      mapCushionUv(s0, t0_3),
      mapCushionUv(s1, t1_3),
      mapCushionUv(s1, t1_4),
    );
  }

  const downDir = coreDirToWorld(0, 0, 1);
  for (let i = 0; i < n - 1; i++) {
    const s0 = arcLengths[i];
    const s1 = arcLengths[i + 1];
    const w0 = bottomPts[i].distanceTo(backBottomPts[i]);
    const w1 = bottomPts[i + 1].distanceTo(backBottomPts[i + 1]);
    pushOrientedQuad(
      positions,
      normals,
      bottomPts[i],
      backBottomPts[i],
      backBottomPts[i + 1],
      bottomPts[i + 1],
      downDir,
      uvs,
      mapCushionUv(s0, 0),
      mapCushionUv(s0, w0),
      mapCushionUv(s1, w1),
      mapCushionUv(s1, 0),
    );
  }

  const startCapDir = new THREE.Vector3().subVectors(highNosePts[0], highNosePts[1]).normalize();
  const startCapPts = [
    bottomPts[0],
    lowNosePts[0],
    highNosePts[0],
    backTopPts[0],
    backBottomPts[0],
  ];
  const capOrigin0 = startCapPts[0];
  const capUv = (origin: THREE.Vector3, pt: THREE.Vector3): [number, number] => [
    Math.hypot(pt.x - origin.x, pt.z - origin.z),
    pt.y - origin.y,
  ];
  for (let k = 1; k < startCapPts.length - 1; k++) {
    pushOrientedTriangle(
      positions,
      normals,
      startCapPts[0],
      startCapPts[k],
      startCapPts[k + 1],
      startCapDir,
      uvs,
      capUv(capOrigin0, startCapPts[0]),
      capUv(capOrigin0, startCapPts[k]),
      capUv(capOrigin0, startCapPts[k + 1]),
    );
  }

  const endCapDir = new THREE.Vector3().subVectors(highNosePts[n - 1], highNosePts[n - 2]).normalize();
  const endCapPts = [
    bottomPts[n - 1],
    lowNosePts[n - 1],
    highNosePts[n - 1],
    backTopPts[n - 1],
    backBottomPts[n - 1],
  ];
  const capOrigin1 = endCapPts[0];
  for (let k = 1; k < endCapPts.length - 1; k++) {
    pushOrientedTriangle(
      positions,
      normals,
      endCapPts[0],
      endCapPts[k],
      endCapPts[k + 1],
      endCapDir,
      uvs,
      capUv(capOrigin1, endCapPts[0]),
      capUv(capOrigin1, endCapPts[k]),
      capUv(capOrigin1, endCapPts[k + 1]),
    );
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();
  return geometry;
}

function buildArcSweepBetween(
  center: CorePoint2D,
  radius: number,
  startPt: CorePoint2D,
  endPt: CorePoint2D,
  rearAngle: number,
  segments: number,
): CorePoint2D[] {
  const aStart = Math.atan2(startPt.y - center.y, startPt.x - center.x);
  const aEnd = Math.atan2(endPt.y - center.y, endPt.x - center.x);
  let sweep = aEnd - aStart;
  if (sweep < 0) sweep += Math.PI * 2;
  const mid = aStart + sweep * 0.5;
  if (Math.abs(normalizeAngleDiff(mid, rearAngle)) > Math.PI * 0.5) {
    sweep -= Math.PI * 2;
  }
  return sampleArcCore(center.x, center.y, radius, aStart, aStart + sweep, segments);
}

/**
 * Expands the wood frame inner hole contour outward by `expand` meters so that
 * ExtrudeGeometry beveling restores exact cushion back lines and pocket cutout radii.
 */
function buildBeveledWoodFrameInnerHole(
  layout: Table3DLayout,
  expand: number,
): CorePoint2D[] {
  const table = layout.table;
  const dExp = layout.cushionBackDepth + expand;
  const cInset = table.cornerPocketInset;
  const pts: CorePoint2D[] = [];

  const appendPocketArc = (
    pocket: Pocket3DSpec,
    startPt: CorePoint2D,
    endPt: CorePoint2D,
    rearAngle: number,
    rExp: number,
  ): void => {
    const arc = buildArcSweepBetween(
      { x: pocket.x, y: pocket.y },
      rExp,
      startPt,
      endPt,
      rearAngle,
      LEATHER_ARC_SEGMENTS,
    );
    for (const p of arc) {
      pts.push(p);
    }
  };

  const pocketMap = new Map<PocketId, Pocket3DSpec>();
  for (const p of layout.pockets) {
    pocketMap.set(p.id, p);
  }

  const cornerEntries: readonly {
    readonly id: PocketId;
    readonly rearAngle: number;
    readonly swapBA: boolean;
  }[] = [
    { id: "top-left", rearAngle: Math.PI * 1.25, swapBA: true },
    { id: "top-middle", rearAngle: Math.PI * 1.5, swapBA: false },
    { id: "top-right", rearAngle: Math.PI * 1.75, swapBA: false },
    { id: "bottom-right", rearAngle: Math.PI * 0.25, swapBA: true },
    { id: "bottom-middle", rearAngle: Math.PI * 0.5, swapBA: true },
    { id: "bottom-left", rearAngle: Math.PI * 0.75, swapBA: false },
  ];

  for (const entry of cornerEntries) {
    const pocket = pocketMap.get(entry.id)!;
    const rExp = pocket.woodCutoutRadius + expand;
    if (entry.id === "top-middle" || entry.id === "bottom-middle") {
      const frame = getMiddleFrame(entry.id, table, layout.cushions, pocket);
      const vBackExp = frame.vBackLine + expand;
      const du = Math.sqrt(Math.max(0, rExp * rExp - vBackExp * vBackExp));
      const intA = frame.localToCore(-du, vBackExp);
      const intB = frame.localToCore(du, vBackExp);
      if (entry.swapBA) {
        appendPocketArc(pocket, intB, intA, entry.rearAngle, rExp);
      } else {
        appendPocketArc(pocket, intA, intB, entry.rearAngle, rExp);
      }
    } else {
      const frame = getCornerFrame(entry.id, table, layout.cushions);
      const delta = Math.sqrt(Math.max(0, rExp * rExp - (dExp - cInset) * (dExp - cInset)));
      const intA = frame.localToCore(-cInset + delta, -dExp);
      const intB = frame.localToCore(-dExp, -cInset + delta);
      if (entry.swapBA) {
        appendPocketArc(pocket, intB, intA, entry.rearAngle, rExp);
      } else {
        appendPocketArc(pocket, intA, intB, entry.rearAngle, rExp);
      }
    }
  }

  return pts;
}

/**
 * Builds a watertight, smoothly ramped matte leather pocket liner connecting cushion jaw ends
 * vertex-for-vertex to the mahogany frame's circular pocket cutout.
 */
function buildLeatherPocketLinerGeometry(
  spec: PocketTrimSpec,
  table: TableDimensions,
  noseHeight: number,
): THREE.BufferGeometry {
  const rearAngle =
    spec.id === "top-left"
      ? Math.PI * 1.25
      : spec.id === "top-right"
        ? Math.PI * 1.75
        : spec.id === "bottom-right"
          ? Math.PI * 0.25
          : spec.id === "bottom-left"
            ? Math.PI * 0.75
            : spec.id === "top-middle"
              ? Math.PI * 1.5
              : Math.PI * 0.5;

  const innerArc = buildArcSweepBetween(
    spec.center,
    spec.visualRadius,
    spec.leatherTangentA,
    spec.leatherTangentB,
    rearAngle,
    LEATHER_ARC_SEGMENTS,
  );
  const outerArc = buildArcSweepBetween(
    spec.center,
    spec.woodCutoutRadius,
    spec.woodIntersectA,
    spec.woodIntersectB,
    rearAngle,
    LEATHER_ARC_SEGMENTS,
  );

  const innerPts: CorePoint2D[] = [];
  const outerPts: CorePoint2D[] = [];
  const innerTopYs: number[] = [];

  // Entry wing A: cushion nose/back end -> tangent/wood intersection
  for (let i = 0; i < LEATHER_WING_SEGMENTS; i++) {
    const t = i / LEATHER_WING_SEGMENTS;
    innerPts.push(lerpPoint2D(spec.leatherEndNoseA, spec.leatherTangentA, t));
    outerPts.push(lerpPoint2D(spec.leatherEndBackA, spec.woodIntersectA, t));
    const h =
      spec.kind === "corner"
        ? noseHeight + (CUSHION_TOP_HEIGHT_METERS - noseHeight) * smoothstep01(t)
        : noseHeight;
    innerTopYs.push(h);
  }

  // Main rear pocket arc
  const midRampFrac = (15 * Math.PI) / 180 / Math.PI;
  for (let i = 0; i <= LEATHER_ARC_SEGMENTS; i++) {
    const u = i / LEATHER_ARC_SEGMENTS;
    innerPts.push(innerArc[i]);
    outerPts.push(outerArc[i]);
    let h = CUSHION_TOP_HEIGHT_METERS;
    if (spec.kind === "middle") {
      if (u < midRampFrac) {
        h = noseHeight + (CUSHION_TOP_HEIGHT_METERS - noseHeight) * smoothstep01(u / midRampFrac);
      } else if (u > 1 - midRampFrac) {
        h =
          noseHeight +
          (CUSHION_TOP_HEIGHT_METERS - noseHeight) * smoothstep01((1 - u) / midRampFrac);
      }
    }
    innerTopYs.push(h);
  }

  // Exit wing B: tangent/wood intersection -> cushion nose/back end
  for (let i = 1; i <= LEATHER_WING_SEGMENTS; i++) {
    const t = i / LEATHER_WING_SEGMENTS;
    innerPts.push(lerpPoint2D(spec.leatherTangentB, spec.leatherEndNoseB, t));
    outerPts.push(lerpPoint2D(spec.woodIntersectB, spec.leatherEndBackB, t));
    const h =
      spec.kind === "corner"
        ? CUSHION_TOP_HEIGHT_METERS + (noseHeight - CUSHION_TOP_HEIGHT_METERS) * smoothstep01(t)
        : noseHeight;
    innerTopYs.push(h);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const count = innerPts.length;
  const upHint = coreDirToWorld(0, 0, -1);
  const downHint = coreDirToWorld(0, 0, 1);

  const inBot: THREE.Vector3[] = [];
  const inTop: THREE.Vector3[] = [];
  const outBot: THREE.Vector3[] = [];
  const outTop: THREE.Vector3[] = [];
  const arcS: number[] = [];

  for (let i = 0; i < count; i++) {
    if (i === 0) {
      arcS.push(0);
    } else {
      arcS.push(
        arcS[i - 1] +
          Math.hypot(
            innerPts[i].x - innerPts[i - 1].x,
            innerPts[i].y - innerPts[i - 1].y,
          ),
      );
    }
    inBot.push(coreToWorld(innerPts[i].x, innerPts[i].y, table, 0));
    inTop.push(coreToWorld(innerPts[i].x, innerPts[i].y, table, -innerTopYs[i]));
    outBot.push(coreToWorld(outerPts[i].x, outerPts[i].y, table, 0));
    outTop.push(coreToWorld(outerPts[i].x, outerPts[i].y, table, -CUSHION_TOP_HEIGHT_METERS));
  }

  const worldUp = new THREE.Vector3(0, 1, 0);
  const pocketCenterWorld = coreToWorld(spec.center.x, spec.center.y, table, 0);

  for (let i = 0; i < count - 1; i++) {
    const innerDir = coreDirToWorld(
      spec.center.x - (innerPts[i].x + innerPts[i + 1].x) * 0.5,
      spec.center.y - (innerPts[i].y + innerPts[i + 1].y) * 0.5,
      0,
    ).normalize();

    // Compute outer wall normal directly from the outer segment tangent so middle wings stay outward-facing
    const segDir = new THREE.Vector3().subVectors(outBot[i + 1], outBot[i]);
    const outerDir = new THREE.Vector3().crossVectors(segDir, worldUp);
    if (outerDir.lengthSq() <= 1e-12) {
      outerDir.copy(innerDir).negate();
    } else {
      outerDir.normalize();
      const outerMid = outBot[i].clone().add(outBot[i + 1]).multiplyScalar(0.5);
      const fromCenter = outerMid.sub(pocketCenterWorld);
      fromCenter.y = 0;
      if (outerDir.dot(fromCenter) < 0) {
        outerDir.negate();
      }
    }

    const s0 = arcS[i];
    const s1 = arcS[i + 1];
    const hIn0 = innerTopYs[i];
    const hIn1 = innerTopYs[i + 1];
    const hOut = CUSHION_TOP_HEIGHT_METERS;
    const w0 = inBot[i].distanceTo(outBot[i]);
    const w1 = inBot[i + 1].distanceTo(outBot[i + 1]);

    // Inner pocket-facing wall
    pushOrientedQuad(
      positions,
      normals,
      inBot[i],
      inBot[i + 1],
      inTop[i + 1],
      inTop[i],
      innerDir,
      uvs,
      [s0, 0],
      [s1, 0],
      [s1, hIn1],
      [s0, hIn0],
    );
    // Outer wall against mahogany frame
    pushOrientedQuad(
      positions,
      normals,
      outBot[i],
      outTop[i],
      outTop[i + 1],
      outBot[i + 1],
      outerDir,
      uvs,
      [s0, 0],
      [s0, hOut],
      [s1, hOut],
      [s1, 0],
    );
    // Smoothly ramped top face
    pushOrientedQuad(
      positions,
      normals,
      inTop[i],
      inTop[i + 1],
      outTop[i + 1],
      outTop[i],
      upHint,
      uvs,
      [s0, 0],
      [s1, 0],
      [s1, w1],
      [s0, w0],
    );
    // Bottom face resting on slate
    pushOrientedQuad(
      positions,
      normals,
      inBot[i],
      outBot[i],
      outBot[i + 1],
      inBot[i + 1],
      downHint,
      uvs,
      [s0, 0],
      [s0, w0],
      [s1, w1],
      [s1, 0],
    );
  }

  // Watertight end caps flush with cushion jaw end sections (perpendicular to cap edge, pointing away from neighbor)
  const computeCapOutwardDir = (capIdx: number, neighborIdx: number): THREE.Vector3 => {
    const capEdge = new THREE.Vector3().subVectors(inTop[capIdx], outTop[capIdx]);
    capEdge.y = 0;
    const capNormal = new THREE.Vector3().crossVectors(capEdge, worldUp);
    const capMid = inBot[capIdx].clone().add(outBot[capIdx]).multiplyScalar(0.5);
    const neighborMid = inBot[neighborIdx].clone().add(outBot[neighborIdx]).multiplyScalar(0.5);
    const away = capMid.sub(neighborMid);
    away.y = 0;
    if (capNormal.lengthSq() <= 1e-12) {
      return away.lengthSq() > 1e-12 ? away.normalize() : coreDirToWorld(1, 0, 0);
    }
    capNormal.normalize();
    if (capNormal.dot(away) < 0) {
      capNormal.negate();
    }
    return capNormal;
  };

  const wStart = inBot[0].distanceTo(outBot[0]);
  const capStartDir = computeCapOutwardDir(0, 1);
  pushOrientedQuad(
    positions,
    normals,
    inBot[0],
    inTop[0],
    outTop[0],
    outBot[0],
    capStartDir,
    uvs,
    [0, 0],
    [0, innerTopYs[0]],
    [wStart, CUSHION_TOP_HEIGHT_METERS],
    [wStart, 0],
  );

  const last = count - 1;
  const wEnd = inBot[last].distanceTo(outBot[last]);
  const capEndDir = computeCapOutwardDir(last, last - 1);
  pushOrientedQuad(
    positions,
    normals,
    inBot[last],
    outBot[last],
    outTop[last],
    inTop[last],
    capEndDir,
    uvs,
    [0, 0],
    [wEnd, 0],
    [wEnd, CUSHION_TOP_HEIGHT_METERS],
    [0, innerTopYs[last]],
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Builds a vertical 2.2mm-thick brass skirt hugging the outer rounded mahogany edge.
 */
function buildBrassOuterLipGeometry(
  outerCorePts: readonly CorePoint2D[],
  table: TableDimensions,
  referenceCenter: CorePoint2D,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const count = outerCorePts.length;
  const upDir = coreDirToWorld(0, 0, -1);
  const downDir = coreDirToWorld(0, 0, 1);

  const innerPts: CorePoint2D[] = [];
  const outerPts: CorePoint2D[] = [];
  const arcS: number[] = [];

  for (let i = 0; i < count; i++) {
    if (i === 0) {
      arcS.push(0);
    } else {
      arcS.push(
        arcS[i - 1] +
          Math.hypot(
            outerCorePts[i].x - outerCorePts[i - 1].x,
            outerCorePts[i].y - outerCorePts[i - 1].y,
          ),
      );
    }
    const prev = outerCorePts[Math.max(0, i - 1)];
    const next = outerCorePts[Math.min(count - 1, i + 1)];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    let nx = -ty / len;
    let ny = tx / len;
    const toOutX = outerCorePts[i].x - referenceCenter.x;
    const toOutY = outerCorePts[i].y - referenceCenter.y;
    if (nx * toOutX + ny * toOutY < 0) {
      nx = -nx;
      ny = -ny;
    }

    // Tuck inner edge 0.4mm into mahogany to guarantee zero light gap
    innerPts.push({ x: outerCorePts[i].x - nx * 0.0004, y: outerCorePts[i].y - ny * 0.0004 });
    outerPts.push({
      x: outerCorePts[i].x + nx * (BRASS_LIP_THICKNESS_METERS - 0.0004),
      y: outerCorePts[i].y + ny * (BRASS_LIP_THICKNESS_METERS - 0.0004),
    });
  }

  const lipHeight = BRASS_LIP_TOP_Y_METERS - BRASS_LIP_BOTTOM_Y_METERS;
  for (let i = 0; i < count - 1; i++) {
    const iBot0 = coreToWorld(innerPts[i].x, innerPts[i].y, table, -BRASS_LIP_BOTTOM_Y_METERS);
    const iTop0 = coreToWorld(innerPts[i].x, innerPts[i].y, table, -BRASS_LIP_TOP_Y_METERS);
    const iBot1 = coreToWorld(innerPts[i + 1].x, innerPts[i + 1].y, table, -BRASS_LIP_BOTTOM_Y_METERS);
    const iTop1 = coreToWorld(innerPts[i + 1].x, innerPts[i + 1].y, table, -BRASS_LIP_TOP_Y_METERS);

    const oBot0 = coreToWorld(outerPts[i].x, outerPts[i].y, table, -BRASS_LIP_BOTTOM_Y_METERS);
    const oTop0 = coreToWorld(outerPts[i].x, outerPts[i].y, table, -BRASS_LIP_TOP_Y_METERS);
    const oBot1 = coreToWorld(outerPts[i + 1].x, outerPts[i + 1].y, table, -BRASS_LIP_BOTTOM_Y_METERS);
    const oTop1 = coreToWorld(outerPts[i + 1].x, outerPts[i + 1].y, table, -BRASS_LIP_TOP_Y_METERS);

    const s0 = arcS[i];
    const s1 = arcS[i + 1];

    const outHint = coreDirToWorld(
      outerPts[i].x - innerPts[i].x,
      outerPts[i].y - innerPts[i].y,
      0,
    ).normalize();
    pushOrientedQuad(
      positions,
      normals,
      oBot0,
      oBot1,
      oTop1,
      oTop0,
      outHint,
      uvs,
      [s0, 0],
      [s1, 0],
      [s1, lipHeight],
      [s0, lipHeight],
    );
    pushOrientedQuad(
      positions,
      normals,
      iBot0,
      iTop0,
      iTop1,
      iBot1,
      outHint.clone().negate(),
      uvs,
      [s0, 0],
      [s0, lipHeight],
      [s1, lipHeight],
      [s1, 0],
    );
    pushOrientedQuad(
      positions,
      normals,
      iTop0,
      oTop0,
      oTop1,
      iTop1,
      upDir,
      uvs,
      [s0, 0],
      [s0, BRASS_LIP_THICKNESS_METERS],
      [s1, BRASS_LIP_THICKNESS_METERS],
      [s1, 0],
    );
    pushOrientedQuad(
      positions,
      normals,
      iBot0,
      iBot1,
      oBot1,
      oBot0,
      downDir,
      uvs,
      [s0, 0],
      [s1, 0],
      [s1, BRASS_LIP_THICKNESS_METERS],
      [s0, BRASS_LIP_THICKNESS_METERS],
    );
  }

  // Cap both ends of the skirt
  const sDir = coreDirToWorld(
    outerCorePts[0].x - outerCorePts[1].x,
    outerCorePts[0].y - outerCorePts[1].y,
    0,
  ).normalize();
  pushOrientedQuad(
    positions,
    normals,
    coreToWorld(innerPts[0].x, innerPts[0].y, table, -BRASS_LIP_BOTTOM_Y_METERS),
    coreToWorld(outerPts[0].x, outerPts[0].y, table, -BRASS_LIP_BOTTOM_Y_METERS),
    coreToWorld(outerPts[0].x, outerPts[0].y, table, -BRASS_LIP_TOP_Y_METERS),
    coreToWorld(innerPts[0].x, innerPts[0].y, table, -BRASS_LIP_TOP_Y_METERS),
    sDir,
    uvs,
    [0, 0],
    [BRASS_LIP_THICKNESS_METERS, 0],
    [BRASS_LIP_THICKNESS_METERS, lipHeight],
    [0, lipHeight],
  );
  const last = count - 1;
  const eDir = coreDirToWorld(
    outerCorePts[last].x - outerCorePts[last - 1].x,
    outerCorePts[last].y - outerCorePts[last - 1].y,
    0,
  ).normalize();
  pushOrientedQuad(
    positions,
    normals,
    coreToWorld(innerPts[last].x, innerPts[last].y, table, -BRASS_LIP_BOTTOM_Y_METERS),
    coreToWorld(innerPts[last].x, innerPts[last].y, table, -BRASS_LIP_TOP_Y_METERS),
    coreToWorld(outerPts[last].x, outerPts[last].y, table, -BRASS_LIP_TOP_Y_METERS),
    coreToWorld(outerPts[last].x, outerPts[last].y, table, -BRASS_LIP_BOTTOM_Y_METERS),
    eDir,
    uvs,
    [0, 0],
    [0, lipHeight],
    [BRASS_LIP_THICKNESS_METERS, lipHeight],
    [BRASS_LIP_THICKNESS_METERS, 0],
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();
  return geometry;
}

function buildRibbonGeometry(
  polylineCore: readonly CorePoint2D[],
  table: TableDimensions,
  halfWidth: number,
  yWorld: number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const count = polylineCore.length;
  const worldPts = polylineCore.map((p) => coreToWorld(p.x, p.y, table, -yWorld));

  const leftPts: THREE.Vector3[] = [];
  const rightPts: THREE.Vector3[] = [];

  for (let i = 0; i < count; i++) {
    const prev = worldPts[Math.max(0, i - 1)];
    const next = worldPts[Math.min(count - 1, i + 1)];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len;
    const nz = tx / len;

    leftPts.push(new THREE.Vector3(worldPts[i].x + nx * halfWidth, yWorld, worldPts[i].z + nz * halfWidth));
    rightPts.push(new THREE.Vector3(worldPts[i].x - nx * halfWidth, yWorld, worldPts[i].z - nz * halfWidth));
  }

  const up = coreDirToWorld(0, 0, -1);
  for (let i = 0; i < count - 1; i++) {
    pushOrientedQuad(positions, normals, leftPts[i], leftPts[i + 1], rightPts[i + 1], rightPts[i], up);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

function buildRectMeshCore(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  table: TableDimensions,
  yBottom: number,
  yTop: number,
  material: THREE.Material,
  name: string,
  castShadow: boolean,
  receiveShadow: boolean,
): THREE.Mesh {
  const width = maxX - minX;
  const depth = maxY - minY;
  const height = yTop - yBottom;
  const geometry = new THREE.BoxGeometry(width, height, depth);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  const center = coreToWorld((minX + maxX) * 0.5, (minY + maxY) * 0.5, table, -(yBottom + yTop) * 0.5);
  mesh.position.copy(center);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

// ===== Tournament hardware & architectural detail geometry builders =====

/**
 * Shared beveled diamond mother-of-pearl aiming sight (22mm x 11mm, thickness 1.0mm).
 * Oriented in XZ plane with Y in [-0.0002, +0.0008].
 */
function buildPearlSightGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0.011, 0);
  shape.lineTo(0, 0.0055);
  shape.lineTo(-0.011, 0);
  shape.lineTo(0, -0.0055);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.0006,
    bevelEnabled: true,
    bevelThickness: 0.0002,
    bevelSize: 0.0002,
    bevelSegments: 2,
  });
  geometry.rotateX(-Math.PI * 0.5);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Shared domed brushed brass side rail bolt button (revolved around +Y).
 */
function buildBrassBoltButtonGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0072, -0.0012),
    new THREE.Vector2(0.0076, 0.0),
    new THREE.Vector2(0.0072, 0.0014),
    new THREE.Vector2(0.0056, 0.0028),
    new THREE.Vector2(0.0032, 0.0038),
    new THREE.Vector2(0.0, 0.0042),
  ];
  const geometry = new THREE.LatheGeometry(pts, 20);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Shared countersunk domed brass rivet head (peak at local Y = +0.0008 -> world Y = 0.0490m).
 */
function buildBrassRivetGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.0044, -0.0006),
    new THREE.Vector2(0.0046, 0.0),
    new THREE.Vector2(0.0041, 0.0003),
    new THREE.Vector2(0.0031, 0.00058),
    new THREE.Vector2(0.0017, 0.00074),
    new THREE.Vector2(0.0, 0.0008),
  ];
  const geometry = new THREE.LatheGeometry(pts, 16);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Builds a shield-shaped grained saddle-leather apron wrapping +-38 deg around a corner pocket outer arc.
 */
function buildCornerLeatherShieldGeometry(
  id: PocketId,
  table: TableDimensions,
  cushions: readonly Cushion3DSpec[],
): THREE.BufferGeometry {
  const frame = getCornerFrame(id, table, cushions);
  const arcCenterLocal = -RAIL_OUTER_MARGIN_METERS + RAIL_CORNER_RADIUS_METERS;
  const centerAngle = -Math.PI * 0.75;
  const rIn = APRON_CORNER_RADIUS_METERS - 0.001;
  const rOut = RAIL_CORNER_RADIUS_METERS + 0.0055;
  const yTop = 0.018;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const upDir = coreDirToWorld(0, 0, -1);
  const downDir = coreDirToWorld(0, 0, 1);

  const inTop: THREE.Vector3[] = [];
  const inBot: THREE.Vector3[] = [];
  const outTop: THREE.Vector3[] = [];
  const outBot: THREE.Vector3[] = [];
  const outDirs: THREE.Vector3[] = [];
  const arcS: number[] = [];

  for (let i = 0; i <= LEATHER_SHIELD_SEGMENTS; i++) {
    const t = (i / LEATHER_SHIELD_SEGMENTS) * 2 - 1;
    const angle = centerAngle + t * LEATHER_SHIELD_CORNER_SWEEP_RAD;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const yBot = -0.13 + 0.042 * t * t;

    const pIn = frame.localToCore(arcCenterLocal + rIn * cosA, arcCenterLocal + rIn * sinA);
    const pOut = frame.localToCore(arcCenterLocal + rOut * cosA, arcCenterLocal + rOut * sinA);

    inTop.push(coreToWorld(pIn.x, pIn.y, table, -yTop));
    inBot.push(coreToWorld(pIn.x, pIn.y, table, -yBot));
    outTop.push(coreToWorld(pOut.x, pOut.y, table, -yTop));
    outBot.push(coreToWorld(pOut.x, pOut.y, table, -yBot));
    outDirs.push(
      new THREE.Vector3(
        outTop[i].x - inTop[i].x,
        0,
        outTop[i].z - inTop[i].z,
      ).normalize(),
    );
    arcS.push(
      i === 0 ? 0 : arcS[i - 1] + outTop[i].distanceTo(outTop[i - 1]),
    );
  }

  for (let i = 0; i < LEATHER_SHIELD_SEGMENTS; i++) {
    const avgOut = outDirs[i].clone().add(outDirs[i + 1]).normalize();
    const s0 = arcS[i];
    const s1 = arcS[i + 1];
    const h0 = inTop[i].y - inBot[i].y;
    const h1 = inTop[i + 1].y - inBot[i + 1].y;
    const thick = rOut - rIn;

    pushOrientedQuad(positions, normals, outBot[i], outBot[i + 1], outTop[i + 1], outTop[i], avgOut, uvs, [s0, 0], [s1, 0], [s1, h1], [s0, h0]);
    pushOrientedQuad(positions, normals, inBot[i], inTop[i], inTop[i + 1], inBot[i + 1], avgOut.clone().negate(), uvs, [s0, 0], [s0, h0], [s1, h1], [s1, 0]);
    pushOrientedQuad(positions, normals, inTop[i], outTop[i], outTop[i + 1], inTop[i + 1], upDir, uvs, [s0, 0], [s0, thick], [s1, thick], [s1, 0]);
    pushOrientedQuad(positions, normals, inBot[i], inBot[i + 1], outBot[i + 1], outBot[i], downDir, uvs, [s0, 0], [s1, 0], [s1, thick], [s0, thick]);
  }

  const startDir = new THREE.Vector3().subVectors(outTop[0], outTop[1]).normalize();
  pushOrientedQuad(positions, normals, inBot[0], outBot[0], outTop[0], inTop[0], startDir, uvs, [0, 0], [rOut - rIn, 0], [rOut - rIn, 0.08], [0, 0.08]);
  const last = LEATHER_SHIELD_SEGMENTS;
  const endDir = new THREE.Vector3().subVectors(outTop[last], outTop[last - 1]).normalize();
  pushOrientedQuad(positions, normals, inBot[last], inTop[last], outTop[last], outBot[last], endDir, uvs, [0, 0], [0, 0.08], [rOut - rIn, 0.08], [rOut - rIn, 0]);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Builds an arched grained saddle-leather apron over a middle pocket outer rail (Y = +0.018..-0.052).
 */
function buildMiddleLeatherShieldGeometry(
  id: "top-middle" | "bottom-middle",
  table: TableDimensions,
  cushions: readonly Cushion3DSpec[],
  pocket: Pocket3DSpec,
): THREE.BufferGeometry {
  const frame = getMiddleFrame(id, table, cushions, pocket);
  const vIn = frame.vOuterRail - 0.005;
  const vOut = frame.vOuterRail + 0.0055;
  const yTop = 0.018;
  const thick = vOut - vIn;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const upDir = coreDirToWorld(0, 0, -1);
  const downDir = coreDirToWorld(0, 0, 1);

  const inTop: THREE.Vector3[] = [];
  const inBot: THREE.Vector3[] = [];
  const outTop: THREE.Vector3[] = [];
  const outBot: THREE.Vector3[] = [];
  const arcS: number[] = [];

  for (let i = 0; i <= LEATHER_SHIELD_SEGMENTS; i++) {
    const t = (i / LEATHER_SHIELD_SEGMENTS) * 2 - 1;
    const u = t * LEATHER_SHIELD_MIDDLE_HALF_WIDTH;
    const yBot = -0.052 + 0.022 * t * t;
    const pIn = frame.localToCore(u, vIn);
    const pOut = frame.localToCore(u, vOut);
    inTop.push(coreToWorld(pIn.x, pIn.y, table, -yTop));
    inBot.push(coreToWorld(pIn.x, pIn.y, table, -yBot));
    outTop.push(coreToWorld(pOut.x, pOut.y, table, -yTop));
    outBot.push(coreToWorld(pOut.x, pOut.y, table, -yBot));
    arcS.push(u + LEATHER_SHIELD_MIDDLE_HALF_WIDTH);
  }

  const outDir = new THREE.Vector3(
    outTop[0].x - inTop[0].x,
    0,
    outTop[0].z - inTop[0].z,
  ).normalize();

  for (let i = 0; i < LEATHER_SHIELD_SEGMENTS; i++) {
    const s0 = arcS[i];
    const s1 = arcS[i + 1];
    const h0 = inTop[i].y - inBot[i].y;
    const h1 = inTop[i + 1].y - inBot[i + 1].y;
    pushOrientedQuad(positions, normals, outBot[i], outBot[i + 1], outTop[i + 1], outTop[i], outDir, uvs, [s0, 0], [s1, 0], [s1, h1], [s0, h0]);
    pushOrientedQuad(positions, normals, inBot[i], inTop[i], inTop[i + 1], inBot[i + 1], outDir.clone().negate(), uvs, [s0, 0], [s0, h0], [s1, h1], [s1, 0]);
    pushOrientedQuad(positions, normals, inTop[i], outTop[i], outTop[i + 1], inTop[i + 1], upDir, uvs, [s0, 0], [s0, thick], [s1, thick], [s1, 0]);
    pushOrientedQuad(positions, normals, inBot[i], inBot[i + 1], outBot[i + 1], outBot[i], downDir, uvs, [s0, 0], [s1, 0], [s1, thick], [s0, thick]);
  }

  const startDir = new THREE.Vector3().subVectors(outTop[0], outTop[1]).normalize();
  pushOrientedQuad(positions, normals, inBot[0], outBot[0], outTop[0], inTop[0], startDir, uvs, [0, 0], [thick, 0], [thick, 0.05], [0, 0.05]);
  const last = LEATHER_SHIELD_SEGMENTS;
  const endDir = new THREE.Vector3().subVectors(outTop[last], outTop[last - 1]).normalize();
  pushOrientedQuad(positions, normals, inBot[last], inTop[last], outTop[last], outBot[last], endDir, uvs, [0, 0], [0, 0.05], [thick, 0.05], [thick, 0]);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Shared braided cotton cord pocket net hanging from Y = -0.148 down to -0.270.
 */
function buildPocketNetGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.016, -0.27),
    new THREE.Vector2(0.036, -0.262),
    new THREE.Vector2(0.047, -0.242),
    new THREE.Vector2(0.052, -0.215),
    new THREE.Vector2(0.051, -0.184),
    new THREE.Vector2(0.048, -0.148),
  ];
  const geometry = new THREE.LatheGeometry(pts, 28);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Shared U-shaped brass pocket drop rail bracket cradling the hanging net.
 */
function buildPocketDropRailGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.049, -0.148, 0),
    new THREE.Vector3(-0.056, -0.215, 0),
    new THREE.Vector3(-0.046, -0.274, 0),
    new THREE.Vector3(0, -0.286, 0),
    new THREE.Vector3(0.046, -0.274, 0),
    new THREE.Vector3(0.056, -0.215, 0),
    new THREE.Vector3(0.049, -0.148, 0),
  ]);
  const geometry = new THREE.TubeGeometry(curve, 24, 0.0042, 8, false);
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Exactly 4 shared geometries for all 8 classical turned carved snooker table legs.
 */
function buildTurnedLegGeometries(): {
  readonly capitalGeo: THREE.BoxGeometry;
  readonly shaftGeo: THREE.LatheGeometry;
  readonly footGeo: THREE.LatheGeometry;
  readonly padGeo: THREE.CylinderGeometry;
} {
  // Square capital block spanning Y = -0.250 .. -0.142
  const capitalGeo = new THREE.BoxGeometry(0.142, 0.108, 0.142);

  // 48-segment classical urn/baluster lathe shaft spanning Y = -0.768 .. -0.248
  const shaftProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.044, -0.768),
    new THREE.Vector2(0.051, -0.758),
    new THREE.Vector2(0.056, -0.742),
    new THREE.Vector2(0.052, -0.728),
    new THREE.Vector2(0.046, -0.712),
    new THREE.Vector2(0.050, -0.692),
    new THREE.Vector2(0.054, -0.674),
    new THREE.Vector2(0.059, -0.620),
    new THREE.Vector2(0.064, -0.560),
    new THREE.Vector2(0.068, -0.495),
    new THREE.Vector2(0.070, -0.435),
    new THREE.Vector2(0.068, -0.394),
    new THREE.Vector2(0.076, -0.376),
    new THREE.Vector2(0.078, -0.362),
    new THREE.Vector2(0.072, -0.346),
    new THREE.Vector2(0.059, -0.330),
    new THREE.Vector2(0.061, -0.312),
    new THREE.Vector2(0.072, -0.296),
    new THREE.Vector2(0.074, -0.280),
    new THREE.Vector2(0.069, -0.264),
    new THREE.Vector2(0.068, -0.248),
  ];
  const shaftGeo = new THREE.LatheGeometry(shaftProfile, 48);
  shaftGeo.computeVertexNormals();

  // 36-segment adjustable brass foot cup spanning Y = -0.808 .. -0.764
  const footProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.064, -0.808),
    new THREE.Vector2(0.065, -0.800),
    new THREE.Vector2(0.058, -0.790),
    new THREE.Vector2(0.052, -0.782),
    new THREE.Vector2(0.056, -0.774),
    new THREE.Vector2(0.052, -0.768),
    new THREE.Vector2(0.050, -0.764),
  ];
  const footGeo = new THREE.LatheGeometry(footProfile, 36);
  footGeo.computeVertexNormals();

  // Rubber leveling floor pad spanning Y = -0.820 .. -0.808
  const padGeo = new THREE.CylinderGeometry(0.062, 0.065, 0.012, 36);

  return { capitalGeo, shaftGeo, footGeo, padGeo };
}

/**
 * Cloth AO / light pool overlay geometry matching slate with 6 exact 64-seg pocket holes
 * and UVs normalized to [0..1] across the playing surface [0, width] x [0, height].
 */
function buildClothAoOverlayGeometry(
  layout: Table3DLayout,
  slateBounds: RoundedRectBounds,
  table: TableDimensions,
): THREE.ShapeGeometry {
  const shape = corePolylineToShape(sampleRoundedRectCore(slateBounds), table);
  for (const pocket of layout.pockets) {
    const holePts = sampleArcCore(
      pocket.x,
      pocket.y,
      pocket.visualRadius,
      0,
      Math.PI * 2,
      POCKET_ARC_SEGMENTS,
    );
    shape.holes.push(corePolylineToPath(holePts, table));
  }
  const geometry = new THREE.ShapeGeometry(shape, POCKET_ARC_SEGMENTS);
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const uvs = new Float32Array(pos.count * 2);
  const halfW = table.width * 0.5;
  const halfH = table.height * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const sx = pos.getX(i);
    const sy = pos.getY(i);
    uvs[i * 2] = (sx + halfW) / table.width;
    uvs[i * 2 + 1] = (sy + halfH) / table.height;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Builds the full 12ft WPBSA snooker table 3D mesh group matching src/core geometry 1:1.
 */
export function buildSnookerTable(
  table: TableDimensions,
  initialQuality?: QualityProfile,
  maxRendererAnisotropy = 16,
): BuiltTable3D {
  const layout = buildTable3DLayout(table);
  const group = new THREE.Group();
  group.name = "snooker-table";

  const initialProfile = initialQuality ?? getQualityProfile(DEFAULT_QUALITY_TIER);
  let activeMaxAniso = Math.max(1, maxRendererAnisotropy);
  const initialAniso = clampAniso(initialProfile.maxAnisotropy, activeMaxAniso);
  const detailNormalsEnabled = initialProfile.enableClothNormalMap;
  const detailRoughnessEnabled = initialProfile.enableClothRoughnessMap;

  const legXs = [0.24, table.width * 0.35, table.width * 0.65, table.width - 0.24];
  const legYs = [0.14, table.height - 0.14];

  let clothBundle: ClothTextureBundle | null = createClothTextureBundle(
    initialProfile.clothTextureSize,
    detailNormalsEnabled,
    detailRoughnessEnabled,
    initialAniso,
  );
  const woodBundle: WoodTextureBundle | null = createWoodTextureBundle(initialAniso);
  const brassBundle: BrassTextureBundle | null = createBrassTextureBundle(initialAniso);
  const leatherNormalMap: THREE.CanvasTexture | null = createLeatherNormalTexture(initialAniso);
  const nameplateBundle: NameplateTextureBundle | null =
    createNameplateTextureBundle(initialAniso);
  const pocketNetBundle: PocketNetTextureBundle | null =
    createPocketNetTextureBundle(initialAniso);
  const flutedLegNormalMap: THREE.CanvasTexture | null =
    createFlutedLegNormalTexture(initialAniso);
  const clothAoLightMap: THREE.CanvasTexture | null = createClothAoLightMapTexture(
    table,
    layout,
    initialAniso,
  );
  const carpetBundle: CarpetTextureBundle | null = createCarpetTextureBundle(initialAniso);
  const tableFloorShadowMap: THREE.CanvasTexture | null = createTableFloorShadowTexture(
    table,
    legXs,
    legYs,
    initialAniso,
  );

  // ===== Materials =====

  const clothMaterial = new THREE.MeshPhysicalMaterial({
    color: clothBundle ? 0xf4fff8 : 0x0e6034,
    map: clothBundle?.colorMap ?? null,
    normalMap: clothBundle?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.36, 0.36),
    roughnessMap: clothBundle?.roughnessMap ?? null,
    roughness: clothBundle?.roughnessMap ? 1.0 : 0.96,
    metalness: 0.0,
    sheen: 0.18,
    sheenRoughness: 0.88,
    sheenColor: new THREE.Color(0x1f7a4a),
    envMapIntensity: 0.08 * initialProfile.envMapIntensity,
  });

  const cushionClothMaterial = new THREE.MeshPhysicalMaterial({
    color: clothBundle ? 0xf7fff9 : 0x106a3a,
    map: clothBundle?.colorMap ?? null,
    normalMap: clothBundle?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughnessMap: clothBundle?.roughnessMap ?? null,
    roughness: clothBundle?.roughnessMap ? 0.98 : 0.94,
    metalness: 0.0,
    sheen: 0.16,
    sheenRoughness: 0.88,
    sheenColor: new THREE.Color(0x248550),
    envMapIntensity: 0.10 * initialProfile.envMapIntensity,
  });

  const useWoodNormal = detailNormalsEnabled ? (woodBundle?.normalMap ?? null) : null;
  const useWoodRough = detailRoughnessEnabled ? (woodBundle?.roughnessMap ?? null) : null;

  const mahoganyMaterial = new THREE.MeshPhysicalMaterial({
    color: woodBundle ? 0xffffff : 0x5c2214,
    map: woodBundle?.colorMap ?? null,
    normalMap: useWoodNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: useWoodRough,
    roughness: useWoodRough ? 1.0 : 0.3,
    metalness: 0.04,
    clearcoat: 0.58,
    clearcoatRoughness: 0.2,
    envMapIntensity: 0.85 * initialProfile.envMapIntensity,
  });

  const apronMaterial = new THREE.MeshStandardMaterial({
    color: woodBundle ? 0xc2a294 : 0x3b180e,
    map: woodBundle?.colorMap ?? null,
    normalMap: useWoodNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: useWoodRough,
    roughness: useWoodRough ? 1.0 : 0.42,
    metalness: 0.04,
    envMapIntensity: 0.65 * initialProfile.envMapIntensity,
  });

  const legWoodMaterial = new THREE.MeshPhysicalMaterial({
    color: woodBundle ? 0xefe0d6 : 0x4f1e12,
    map: woodBundle?.colorMap ?? null,
    normalMap: detailNormalsEnabled ? flutedLegNormalMap : null,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: useWoodRough,
    roughness: useWoodRough ? 1.0 : 0.32,
    metalness: 0.04,
    clearcoat: 0.45,
    clearcoatRoughness: 0.24,
    envMapIntensity: 0.8 * initialProfile.envMapIntensity,
  });

  const ebonyMaterial = new THREE.MeshStandardMaterial({
    color: 0x15100d,
    roughness: 0.38,
    metalness: 0.05,
    envMapIntensity: 0.55 * initialProfile.envMapIntensity,
  });

  const pearlMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xf0ede6,
    roughness: 0.18,
    metalness: 0.12,
    iridescence: 0.65,
    iridescenceIOR: 1.38,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.15 * initialProfile.envMapIntensity,
  });

  const useBrassNormal = detailNormalsEnabled ? (brassBundle?.normalMap ?? null) : null;
  const useBrassRough = detailRoughnessEnabled ? (brassBundle?.roughnessMap ?? null) : null;

  const brassMaterial = new THREE.MeshStandardMaterial({
    color: 0xc8a24b,
    normalMap: useBrassNormal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: useBrassRough,
    roughness: useBrassRough ? 1.0 : 0.24,
    metalness: 0.9,
    envMapIntensity: 1.35 * initialProfile.envMapIntensity,
  });

  const nameplateMaterial = new THREE.MeshStandardMaterial({
    color: nameplateBundle ? 0xffffff : 0xc8a24b,
    map: nameplateBundle?.colorMap ?? null,
    normalMap: detailNormalsEnabled ? (nameplateBundle?.normalMap ?? null) : null,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughness: 0.32,
    metalness: 0.78,
    envMapIntensity: 1.25 * initialProfile.envMapIntensity,
  });

  const leatherMaterial = new THREE.MeshStandardMaterial({
    color: 0x16110f,
    normalMap: detailNormalsEnabled ? leatherNormalMap : null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.76,
    metalness: 0.03,
    envMapIntensity: 0.55 * initialProfile.envMapIntensity,
  });

  const shieldLeatherMaterial = new THREE.MeshStandardMaterial({
    color: 0x3b2013,
    normalMap: detailNormalsEnabled ? leatherNormalMap : null,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.68,
    metalness: 0.04,
    envMapIntensity: 0.62 * initialProfile.envMapIntensity,
  });

  const pocketNetMaterial = new THREE.MeshStandardMaterial({
    color: pocketNetBundle ? 0xffffff : 0xdcd1bc,
    map: pocketNetBundle?.colorMap ?? null,
    alphaMap: pocketNetBundle?.alphaMap ?? null,
    alphaTest: 0.38,
    alphaToCoverage: true,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.45 * initialProfile.envMapIntensity,
  });

  const rubberMaterial = new THREE.MeshStandardMaterial({
    color: 0x111213,
    roughness: 0.94,
    metalness: 0.0,
  });

  const wellMaterial = new THREE.MeshStandardMaterial({
    color: 0x050606,
    roughness: 0.98,
    metalness: 0.0,
    side: THREE.BackSide,
  });

  const wellBottomMaterial = new THREE.MeshStandardMaterial({
    color: 0x040505,
    roughness: 1.0,
    metalness: 0.0,
  });

  const markingMaterial = new THREE.MeshStandardMaterial({
    color: 0xe2ece4,
    roughness: 0.88,
    metalness: 0.0,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const clothAoMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: clothAoLightMap,
    blending: THREE.NormalBlending,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });

  const carpetMaterial = new THREE.MeshStandardMaterial({
    color: carpetBundle ? 0xffffff : 0x111d18,
    map: carpetBundle?.colorMap ?? null,
    normalMap: detailNormalsEnabled ? (carpetBundle?.normalMap ?? null) : null,
    normalScale: new THREE.Vector2(0.45, 0.45),
    alphaMap: carpetBundle?.alphaMap ?? null,
    roughness: 0.96,
    metalness: 0.0,
    transparent: true,
    depthWrite: false,
    envMapIntensity: 0.25 * initialProfile.envMapIntensity,
  });

  const floorShadowMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: tableFloorShadowMap,
    transparent: true,
    depthWrite: false,
    opacity: initialProfile.shadowsEnabled
      ? initialProfile.tier === "high"
        ? 0.72
        : 0.78
      : 1.0,
  });

  // ===== 1. Concentric rounded slate & playing cloth with 6 true 64-seg pocket cutouts (top at Y = 0) =====
  const slateBounds: RoundedRectBounds = {
    ...layout.slateBounds,
    cornerRadius: SLATE_CORNER_RADIUS_METERS,
  };
  const slateShape = corePolylineToShape(sampleRoundedRectCore(slateBounds), table);
  for (const pocket of layout.pockets) {
    const holePts = sampleArcCore(
      pocket.x,
      pocket.y,
      pocket.visualRadius,
      0,
      Math.PI * 2,
      POCKET_ARC_SEGMENTS,
    );
    slateShape.holes.push(corePolylineToPath(holePts, table));
  }
  group.add(
    buildExtrudedFromShape(
      slateShape,
      SLATE_THICKNESS_METERS,
      -SLATE_THICKNESS_METERS,
      clothMaterial,
      "snooker-slate-cloth",
      false,
      true,
    ),
  );

  // Cloth undercut AO + overhead triple-canopy light pool overlay (Y = 0.00025 m, renderOrder = 2)
  const aoOverlayGeo = buildClothAoOverlayGeometry(layout, slateBounds, table);
  const aoOverlayMesh = new THREE.Mesh(aoOverlayGeo, clothAoMaterial);
  aoOverlayMesh.name = "snooker-cloth-ao-overlay";
  aoOverlayMesh.rotation.x = -Math.PI * 0.5;
  aoOverlayMesh.position.y = CLOTH_AO_OVERLAY_Y_METERS;
  aoOverlayMesh.renderOrder = 2;
  aoOverlayMesh.visible = clothAoLightMap !== null;
  group.add(aoOverlayMesh);

  // ===== 2. Beveled mahogany top frame + 6 ebony seam inlays + 18 pearl sights + 18 brass bolts =====
  const beveledOuterBounds: RoundedRectBounds = {
    minX: layout.railOuterBounds.minX + WOOD_BEVEL_SIZE,
    maxX: layout.railOuterBounds.maxX - WOOD_BEVEL_SIZE,
    minY: layout.railOuterBounds.minY + WOOD_BEVEL_SIZE,
    maxY: layout.railOuterBounds.maxY - WOOD_BEVEL_SIZE,
    cornerRadius: layout.railOuterBounds.cornerRadius - WOOD_BEVEL_SIZE,
  };
  const woodFrameShape = corePolylineToShape(sampleRoundedRectCore(beveledOuterBounds), table);
  woodFrameShape.holes.push(
    corePolylineToPath(buildBeveledWoodFrameInnerHole(layout, WOOD_BEVEL_SIZE), table),
  );
  group.add(
    buildExtrudedFromShape(
      woodFrameShape,
      CUSHION_TOP_HEIGHT_METERS - WOOD_BEVEL_THICKNESS * 2,
      WOOD_BEVEL_THICKNESS,
      mahoganyMaterial,
      "snooker-wood-frame",
      true,
      true,
      {
        thickness: WOOD_BEVEL_THICKNESS,
        size: WOOD_BEVEL_SIZE,
        segments: WOOD_BEVEL_SEGMENTS,
      },
    ),
  );

  // 6 ebony inlay seam strips stopping cleanly at brass wing ends
  const dBack = layout.cushionBackDepth;
  const halfW = table.width * 0.5;
  const ebonySeams: readonly {
    readonly name: string;
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
  }[] = [
    {
      name: "ebony-seam-top-left",
      minX: CORNER_BRASS_WING_METERS,
      maxX: halfW - MIDDLE_BRASS_WING_METERS,
      minY: -dBack - 0.005,
      maxY: -dBack,
    },
    {
      name: "ebony-seam-top-right",
      minX: halfW + MIDDLE_BRASS_WING_METERS,
      maxX: table.width - CORNER_BRASS_WING_METERS,
      minY: -dBack - 0.005,
      maxY: -dBack,
    },
    {
      name: "ebony-seam-bottom-left",
      minX: CORNER_BRASS_WING_METERS,
      maxX: halfW - MIDDLE_BRASS_WING_METERS,
      minY: table.height + dBack,
      maxY: table.height + dBack + 0.005,
    },
    {
      name: "ebony-seam-bottom-right",
      minX: halfW + MIDDLE_BRASS_WING_METERS,
      maxX: table.width - CORNER_BRASS_WING_METERS,
      minY: table.height + dBack,
      maxY: table.height + dBack + 0.005,
    },
    {
      name: "ebony-seam-left",
      minX: -dBack - 0.005,
      maxX: -dBack,
      minY: CORNER_BRASS_WING_METERS,
      maxY: table.height - CORNER_BRASS_WING_METERS,
    },
    {
      name: "ebony-seam-right",
      minX: table.width + dBack,
      maxX: table.width + dBack + 0.005,
      minY: CORNER_BRASS_WING_METERS,
      maxY: table.height - CORNER_BRASS_WING_METERS,
    },
  ];
  for (const seam of ebonySeams) {
    group.add(
      buildRectMeshCore(
        seam.minX,
        seam.maxX,
        seam.minY,
        seam.maxY,
        table,
        0.0422,
        0.04435,
        ebonyMaterial,
        seam.name,
        false,
        true,
      ),
    );
  }

  // 18 mother-of-pearl diamond aiming sights + 18 matching outer brushed brass bolt buttons
  const sightGeo = buildPearlSightGeometry();
  const boltGeo = buildBrassBoltButtonGeometry();
  const sightOffset = (dBack + RAIL_OUTER_MARGIN_METERS) * 0.5;
  const longSightXs = [
    table.width * 0.125,
    table.width * 0.25,
    table.width * 0.375,
    table.width * 0.625,
    table.width * 0.75,
    table.width * 0.875,
  ];
  const shortSightYs = [table.height * 0.25, table.height * 0.5, table.height * 0.75];

  let sightIdx = 0;
  for (const sx of longSightXs) {
    for (const side of ["top", "bottom"] as const) {
      const sy = side === "top" ? -sightOffset : table.height + sightOffset;
      const sight = new THREE.Mesh(sightGeo, pearlMaterial);
      sight.name = `rail-sight-${sightIdx}`;
      sight.position.copy(coreToWorld(sx, sy, table, -0.044));
      sight.receiveShadow = true;
      group.add(sight);

      const by =
        side === "top"
          ? -RAIL_OUTER_MARGIN_METERS
          : table.height + RAIL_OUTER_MARGIN_METERS;
      const bolt = new THREE.Mesh(boltGeo, brassMaterial);
      bolt.name = `rail-bolt-${sightIdx}`;
      bolt.position.copy(coreToWorld(sx, by, table, -0.022));
      bolt.rotation.x = side === "top" ? -Math.PI * 0.5 : Math.PI * 0.5;
      bolt.castShadow = true;
      bolt.receiveShadow = true;
      group.add(bolt);
      sightIdx += 1;
    }
  }
  for (const sy of shortSightYs) {
    for (const side of ["left", "right"] as const) {
      const sx = side === "left" ? -sightOffset : table.width + sightOffset;
      const sight = new THREE.Mesh(sightGeo, pearlMaterial);
      sight.name = `rail-sight-${sightIdx}`;
      sight.position.copy(coreToWorld(sx, sy, table, -0.044));
      sight.rotation.y = Math.PI * 0.5;
      sight.receiveShadow = true;
      group.add(sight);

      const bx =
        side === "left"
          ? -RAIL_OUTER_MARGIN_METERS
          : table.width + RAIL_OUTER_MARGIN_METERS;
      const bolt = new THREE.Mesh(boltGeo, brassMaterial);
      bolt.name = `rail-bolt-${sightIdx}`;
      bolt.position.copy(coreToWorld(bx, sy, table, -0.022));
      bolt.rotation.z = side === "left" ? Math.PI * 0.5 : -Math.PI * 0.5;
      bolt.castShadow = true;
      bolt.receiveShadow = true;
      group.add(bolt);
      sightIdx += 1;
    }
  }

  // ===== 3. Six custom-lofted cushion rails matching core segments & curved jaws 1:1 =====
  for (const cushion of layout.cushions) {
    const geometry = buildCushionGeometry(cushion, table, layout.cushionNoseHeight);
    const mesh = new THREE.Mesh(geometry, cushionClothMaterial);
    mesh.name = `snooker-cushion-${cushion.index}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // ===== 4. Pocket wells, leather liners, brass plates, 18 rivets, 6 leather shields, 6 nets & drop rails =====
  const wellCylinderGeoCache = new Map<number, THREE.CylinderGeometry>();
  const wellBottomGeoCache = new Map<number, THREE.CircleGeometry>();
  const rivetGeo = buildBrassRivetGeometry();
  const pocketNetGeo = buildPocketNetGeometry();
  const pocketDropRailGeo = buildPocketDropRailGeometry();

  let rivetIdx = 0;
  for (let i = 0; i < layout.pockets.length; i++) {
    const pocket = layout.pockets[i];
    const trim = layout.pocketTrimSpecs[i];
    const wellRadius = Math.max(0.001, pocket.visualRadius - 0.0006);
    const worldCenter = coreToWorld(pocket.x, pocket.y, table, 0);

    let wellGeo = wellCylinderGeoCache.get(wellRadius);
    if (!wellGeo) {
      wellGeo = new THREE.CylinderGeometry(
        wellRadius,
        wellRadius,
        POCKET_WELL_DEPTH_METERS,
        POCKET_ARC_SEGMENTS,
        1,
        true,
      );
      wellCylinderGeoCache.set(wellRadius, wellGeo);
    }
    const wellMesh = new THREE.Mesh(wellGeo, wellMaterial);
    wellMesh.name = `pocket-well-${pocket.id}`;
    wellMesh.position.set(worldCenter.x, -POCKET_WELL_DEPTH_METERS * 0.5, worldCenter.z);
    group.add(wellMesh);

    let bottomGeo = wellBottomGeoCache.get(wellRadius);
    if (!bottomGeo) {
      bottomGeo = new THREE.CircleGeometry(wellRadius, POCKET_ARC_SEGMENTS);
      wellBottomGeoCache.set(wellRadius, bottomGeo);
    }
    const bottomMesh = new THREE.Mesh(bottomGeo, wellBottomMaterial);
    bottomMesh.name = `pocket-bottom-${pocket.id}`;
    bottomMesh.rotation.x = -Math.PI * 0.5;
    bottomMesh.position.set(worldCenter.x, -POCKET_WELL_DEPTH_METERS, worldCenter.z);
    group.add(bottomMesh);

    const leatherGeo = buildLeatherPocketLinerGeometry(trim, table, layout.cushionNoseHeight);
    const leatherMesh = new THREE.Mesh(leatherGeo, leatherMaterial);
    leatherMesh.name = `pocket-leather-${pocket.id}`;
    leatherMesh.castShadow = true;
    leatherMesh.receiveShadow = true;
    group.add(leatherMesh);

    const brassShape = corePolylineToShape(trim.brassShapePoints, table);
    group.add(
      buildExtrudedFromShape(
        brassShape,
        BRASS_DEPTH_METERS,
        CUSHION_TOP_HEIGHT_METERS + BRASS_BEVEL_THICKNESS_METERS,
        brassMaterial,
        `pocket-brass-${pocket.id}`,
        true,
        true,
        {
          thickness: BRASS_BEVEL_THICKNESS_METERS,
          size: BRASS_BEVEL_SIZE_METERS,
          segments: BRASS_BEVEL_SEGMENTS,
        },
      ),
    );

    const lipGeo = buildBrassOuterLipGeometry(trim.brassLipOuterPoints, table, trim.center);
    const lipMesh = new THREE.Mesh(lipGeo, brassMaterial);
    lipMesh.name = `pocket-brass-lip-${pocket.id}`;
    lipMesh.castShadow = true;
    lipMesh.receiveShadow = true;
    group.add(lipMesh);

    // 3 countersunk brass rivets per plate (18 total, peak Y = 0.0490m)
    const rivetCores: CorePoint2D[] = [];
    if (pocket.id === "top-middle" || pocket.id === "bottom-middle") {
      const mFrame = getMiddleFrame(pocket.id, table, layout.cushions, pocket);
      const vWing = (Math.max(0, mFrame.vBackLine) + mFrame.vOuterRail) * 0.5;
      const vRear = (pocket.brassInnerRadius + mFrame.vOuterRail) * 0.5;
      rivetCores.push(
        mFrame.localToCore(-MIDDLE_BRASS_WING_METERS + 0.026, vWing),
        mFrame.localToCore(MIDDLE_BRASS_WING_METERS - 0.026, vWing),
        mFrame.localToCore(0, vRear),
      );
      const shieldGeo = buildMiddleLeatherShieldGeometry(pocket.id, table, layout.cushions, pocket);
      const shieldMesh = new THREE.Mesh(shieldGeo, shieldLeatherMaterial);
      shieldMesh.name = `pocket-leather-shield-${pocket.id}`;
      shieldMesh.castShadow = true;
      shieldMesh.receiveShadow = true;
      group.add(shieldMesh);
    } else {
      const cFrame = getCornerFrame(pocket.id, table, layout.cushions);
      const arcCenter = -RAIL_OUTER_MARGIN_METERS + RAIL_CORNER_RADIUS_METERS;
      const diagOuter = arcCenter - RAIL_CORNER_RADIUS_METERS * Math.SQRT1_2;
      const diagInner = -table.cornerPocketInset - pocket.brassInnerRadius * Math.SQRT1_2;
      const diagMid = (diagOuter + diagInner) * 0.5;
      const wingOff = (-dBack - RAIL_OUTER_MARGIN_METERS) * 0.5;
      rivetCores.push(
        cFrame.localToCore(CORNER_BRASS_WING_METERS - 0.022, wingOff),
        cFrame.localToCore(wingOff, CORNER_BRASS_WING_METERS - 0.022),
        cFrame.localToCore(diagMid, diagMid),
      );
      const shieldGeo = buildCornerLeatherShieldGeometry(pocket.id, table, layout.cushions);
      const shieldMesh = new THREE.Mesh(shieldGeo, shieldLeatherMaterial);
      shieldMesh.name = `pocket-leather-shield-${pocket.id}`;
      shieldMesh.castShadow = true;
      shieldMesh.receiveShadow = true;
      group.add(shieldMesh);
    }

    for (const rc of rivetCores) {
      const rivet = new THREE.Mesh(rivetGeo, brassMaterial);
      rivet.name = `pocket-brass-rivet-${rivetIdx}`;
      rivet.position.copy(coreToWorld(rc.x, rc.y, table, -BRASS_PLATE_TOP_Y_METERS));
      rivet.castShadow = true;
      rivet.receiveShadow = true;
      group.add(rivet);
      rivetIdx += 1;
    }

    // Hanging braided cotton pocket net + U-shaped brass drop rail bracket
    const netMesh = new THREE.Mesh(pocketNetGeo, pocketNetMaterial);
    netMesh.name = `pocket-net-${pocket.id}`;
    const netScale = pocket.visualRadius / 0.048;
    netMesh.scale.set(netScale, 1, netScale);
    netMesh.position.set(worldCenter.x, 0, worldCenter.z);
    netMesh.receiveShadow = true;
    group.add(netMesh);

    const dropRail = new THREE.Mesh(pocketDropRailGeo, brassMaterial);
    dropRail.name = `pocket-drop-rail-${pocket.id}`;
    dropRail.position.set(worldCenter.x, 0, worldCenter.z);
    if (pocket.id === "top-left" || pocket.id === "bottom-right") {
      dropRail.rotation.y = Math.PI * 0.25;
    } else if (pocket.id === "top-right" || pocket.id === "bottom-left") {
      dropRail.rotation.y = -Math.PI * 0.25;
    }
    dropRail.castShadow = true;
    dropRail.receiveShadow = true;
    group.add(dropRail);
  }

  // ===== 5. Architectural multi-panel apron + ebony reveal + lower double stepped molding + 2 nameplates =====
  const revealBounds: RoundedRectBounds = {
    minX: -EBONY_REVEAL_MARGIN_METERS,
    maxX: table.width + EBONY_REVEAL_MARGIN_METERS,
    minY: -EBONY_REVEAL_MARGIN_METERS,
    maxY: table.height + EBONY_REVEAL_MARGIN_METERS,
    cornerRadius: EBONY_REVEAL_CORNER_RADIUS_METERS,
  };
  const revealShape = corePolylineToShape(sampleRoundedRectCore(revealBounds), table);
  revealShape.holes.push(corePolylineToPath(sampleRoundedRectCore(slateBounds), table));
  group.add(
    buildExtrudedFromShape(
      revealShape,
      0.008,
      -0.008,
      ebonyMaterial,
      "snooker-apron-reveal",
      true,
      true,
    ),
  );

  const apronShape = corePolylineToShape(sampleRoundedRectCore(layout.apronBounds), table);
  apronShape.holes.push(corePolylineToPath(sampleRoundedRectCore(slateBounds), table));
  group.add(
    buildExtrudedFromShape(
      apronShape,
      -APRON_BOTTOM_Y_METERS - 0.008,
      APRON_BOTTOM_Y_METERS,
      apronMaterial,
      "snooker-apron",
      true,
      true,
    ),
  );

  const moldingUpperBounds: RoundedRectBounds = {
    minX: -LOWER_MOLDING_UPPER_MARGIN_METERS,
    maxX: table.width + LOWER_MOLDING_UPPER_MARGIN_METERS,
    minY: -LOWER_MOLDING_UPPER_MARGIN_METERS,
    maxY: table.height + LOWER_MOLDING_UPPER_MARGIN_METERS,
    cornerRadius: LOWER_MOLDING_UPPER_RADIUS_METERS,
  };
  const moldingUpperShape = corePolylineToShape(sampleRoundedRectCore(moldingUpperBounds), table);
  moldingUpperShape.holes.push(corePolylineToPath(sampleRoundedRectCore(slateBounds), table));
  group.add(
    buildExtrudedFromShape(
      moldingUpperShape,
      0.008,
      -0.15,
      mahoganyMaterial,
      "snooker-apron-molding-upper",
      true,
      true,
    ),
  );

  const moldingLowerBounds: RoundedRectBounds = {
    minX: -LOWER_MOLDING_LOWER_MARGIN_METERS,
    maxX: table.width + LOWER_MOLDING_LOWER_MARGIN_METERS,
    minY: -LOWER_MOLDING_LOWER_MARGIN_METERS,
    maxY: table.height + LOWER_MOLDING_LOWER_MARGIN_METERS,
    cornerRadius: LOWER_MOLDING_LOWER_RADIUS_METERS,
  };
  const moldingLowerShape = corePolylineToShape(sampleRoundedRectCore(moldingLowerBounds), table);
  moldingLowerShape.holes.push(corePolylineToPath(sampleRoundedRectCore(slateBounds), table));
  group.add(
    buildExtrudedFromShape(
      moldingLowerShape,
      0.008,
      -0.158,
      apronMaterial,
      "snooker-apron-molding-lower",
      true,
      true,
    ),
  );

  // Dark under-slate support frame tucked inside pocket clearance
  group.add(
    buildRectMeshCore(
      0.08,
      table.width - 0.08,
      0.065,
      table.height - 0.065,
      table,
      APRON_BOTTOM_Y_METERS,
      -SLATE_THICKNESS_METERS,
      apronMaterial,
      "snooker-under-frame",
      true,
      true,
    ),
  );

  // 12 modular 3-layer recessed mahogany panels (only 4 shared BoxGeometry objects)
  const panelLongOuterGeo = new THREE.BoxGeometry(0.58, 0.092, 0.005);
  const panelLongInnerGeo = new THREE.BoxGeometry(0.52, 0.068, 0.009);
  const panelShortOuterGeo = new THREE.BoxGeometry(0.56, 0.092, 0.005);
  const panelShortInnerGeo = new THREE.BoxGeometry(0.5, 0.068, 0.009);

  const addThreeLayerPanel = (
    name: string,
    outerGeo: THREE.BoxGeometry,
    innerGeo: THREE.BoxGeometry,
    worldPos: THREE.Vector3,
    rotY: number,
    outwardX: number,
    outwardZ: number,
  ): void => {
    const outer = new THREE.Mesh(outerGeo, ebonyMaterial);
    outer.name = `${name}-outer`;
    outer.position.set(
      worldPos.x + outwardX * 0.0005,
      worldPos.y,
      worldPos.z + outwardZ * 0.0005,
    );
    outer.rotation.y = rotY;
    outer.castShadow = true;
    outer.receiveShadow = true;
    group.add(outer);

    const mid = new THREE.Mesh(innerGeo, apronMaterial);
    mid.name = `${name}-mid`;
    mid.position.set(
      worldPos.x + outwardX * 0.0025,
      worldPos.y,
      worldPos.z + outwardZ * 0.0025,
    );
    mid.rotation.y = rotY;
    mid.scale.set(1.06, 1.14, 0.65);
    mid.castShadow = true;
    mid.receiveShadow = true;
    group.add(mid);

    const inner = new THREE.Mesh(innerGeo, mahoganyMaterial);
    inner.name = `${name}-inner`;
    inner.position.set(
      worldPos.x + outwardX * 0.003,
      worldPos.y,
      worldPos.z + outwardZ * 0.003,
    );
    inner.rotation.y = rotY;
    inner.castShadow = true;
    inner.receiveShadow = true;
    group.add(inner);
  };

  const panelY = -0.078;
  const longPanelXs = [0.48, 1.16, table.width - 1.16, table.width - 0.48];
  const shortPanelYs = [0.52, table.height - 0.52];
  let panelIdx = 0;

  for (const px of longPanelXs) {
    for (const side of ["top", "bottom"] as const) {
      const py = side === "top" ? -APRON_OUTER_MARGIN_METERS : table.height + APRON_OUTER_MARGIN_METERS;
      const outZ = side === "top" ? -1 : 1;
      addThreeLayerPanel(
        `apron-panel-${panelIdx}`,
        panelLongOuterGeo,
        panelLongInnerGeo,
        coreToWorld(px, py, table, -panelY),
        0,
        0,
        outZ,
      );
      panelIdx += 1;
    }
  }
  for (const py of shortPanelYs) {
    for (const side of ["left", "right"] as const) {
      const px = side === "left" ? -APRON_OUTER_MARGIN_METERS : table.width + APRON_OUTER_MARGIN_METERS;
      const outX = side === "left" ? -1 : 1;
      addThreeLayerPanel(
        `apron-panel-${panelIdx}`,
        panelShortOuterGeo,
        panelShortInnerGeo,
        coreToWorld(px, py, table, -panelY),
        Math.PI * 0.5,
        outX,
        0,
      );
      panelIdx += 1;
    }
  }

  // 2 central etched brass tournament nameplates (front & back, center Y = -0.095m)
  const plateBackGeo = new THREE.BoxGeometry(0.216, 0.056, 0.004);
  const plateFaceGeo = new THREE.PlaneGeometry(0.2, 0.05);
  const plateCenterY = -0.095;
  for (const side of ["front", "back"] as const) {
    const outZ = side === "front" ? 1 : -1;
    const coreY =
      side === "front"
        ? table.height + APRON_OUTER_MARGIN_METERS
        : -APRON_OUTER_MARGIN_METERS;
    const anchor = coreToWorld(halfW, coreY, table, -plateCenterY);

    const backing = new THREE.Mesh(plateBackGeo, ebonyMaterial);
    backing.name = `nameplate-backing-${side}`;
    backing.position.set(anchor.x, anchor.y, anchor.z + outZ * 0.002);
    backing.castShadow = true;
    backing.receiveShadow = true;
    group.add(backing);

    const face = new THREE.Mesh(plateFaceGeo, nameplateMaterial);
    face.name = `nameplate-face-${side}`;
    face.position.set(anchor.x, anchor.y, anchor.z + outZ * 0.0046);
    face.rotation.y = side === "front" ? 0 : Math.PI;
    face.receiveShadow = true;
    group.add(face);

    for (const rx of [-0.092, 0.092]) {
      for (const ry of [-0.019, 0.019]) {
        const pin = new THREE.Mesh(rivetGeo, brassMaterial);
        pin.name = `nameplate-rivet-${side}`;
        pin.position.set(anchor.x + rx, anchor.y + ry, anchor.z + outZ * 0.0046);
        pin.rotation.x = outZ > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        pin.scale.setScalar(0.55);
        group.add(pin);
      }
    }
  }

  // ===== 6. Eight classical turned carved wooden table legs (4 shared geometries x 8) =====
  const { capitalGeo, shaftGeo, footGeo, padGeo } = buildTurnedLegGeometries();
  let legIdx = 0;
  for (const lx of legXs) {
    for (const ly of legYs) {
      const capWorld = coreToWorld(lx, ly, table, 0.196);
      const capital = new THREE.Mesh(capitalGeo, apronMaterial);
      capital.name = `table-leg-capital-${legIdx}`;
      capital.position.copy(capWorld);
      capital.castShadow = true;
      capital.receiveShadow = true;
      group.add(capital);

      const shaftWorld = coreToWorld(lx, ly, table, 0);
      const shaft = new THREE.Mesh(shaftGeo, legWoodMaterial);
      shaft.name = `table-leg-${legIdx}`;
      shaft.position.set(shaftWorld.x, 0, shaftWorld.z);
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      const foot = new THREE.Mesh(footGeo, brassMaterial);
      foot.name = `table-leg-foot-${legIdx}`;
      foot.position.set(shaftWorld.x, 0, shaftWorld.z);
      foot.castShadow = true;
      foot.receiveShadow = true;
      group.add(foot);

      const pad = new THREE.Mesh(padGeo, rubberMaterial);
      pad.name = `table-leg-pad-${legIdx}`;
      pad.position.set(shaftWorld.x, TABLE_FLOOR_Y_METERS + 0.006, shaftWorld.z);
      pad.receiveShadow = true;
      group.add(pad);

      legIdx += 1;
    }
  }

  // ===== 7. Baulk line, D-zone semicircle, and 6 color spot markings at Y = +0.0004 m =====
  const baulkGeo = buildRibbonGeometry(
    [
      { x: layout.baulkLine.x, y: layout.baulkLine.yStart },
      { x: layout.baulkLine.x, y: layout.baulkLine.yEnd },
    ],
    table,
    MARKING_WIDTH_METERS * 0.5,
    MARKING_Y_METERS,
  );
  const baulkMesh = new THREE.Mesh(baulkGeo, markingMaterial);
  baulkMesh.name = "marking-baulk-line";
  baulkMesh.receiveShadow = true;
  group.add(baulkMesh);

  const dZoneGeo = buildRibbonGeometry(
    layout.dZoneArc,
    table,
    MARKING_WIDTH_METERS * 0.5,
    MARKING_Y_METERS,
  );
  const dZoneMesh = new THREE.Mesh(dZoneGeo, markingMaterial);
  dZoneMesh.name = "marking-d-zone";
  dZoneMesh.receiveShadow = true;
  group.add(dZoneMesh);

  const spotGeo = new THREE.CircleGeometry(SPOT_RADIUS_METERS, 24);
  const spotEntries = Object.entries(layout.spots) as [keyof TableSpots, CorePoint2D][];
  for (const [colorName, spot] of spotEntries) {
    const spotMesh = new THREE.Mesh(spotGeo, markingMaterial);
    spotMesh.name = `marking-spot-${colorName}`;
    spotMesh.rotation.x = -Math.PI * 0.5;
    spotMesh.position.copy(coreToWorld(spot.x, spot.y, table, -MARKING_Y_METERS));
    spotMesh.receiveShadow = true;
    group.add(spotMesh);
  }

  // ===== 8. Snooker hall dark carpet floor (Y = -0.820m) & soft table ground shadow (Y = -0.818m) =====
  const carpetGeo = new THREE.CircleGeometry(6.2, 64);
  carpetGeo.setAttribute("uv1", carpetGeo.attributes.uv.clone());
  const carpetMesh = new THREE.Mesh(carpetGeo, carpetMaterial);
  carpetMesh.name = "snooker-hall-carpet";
  carpetMesh.rotation.x = -Math.PI * 0.5;
  carpetMesh.position.y = TABLE_FLOOR_Y_METERS;
  carpetMesh.renderOrder = -2;
  carpetMesh.receiveShadow = true;
  group.add(carpetMesh);

  const floorShadowGeo = new THREE.PlaneGeometry(5.4, 3.6);
  const floorShadowMesh = new THREE.Mesh(floorShadowGeo, floorShadowMaterial);
  floorShadowMesh.name = "snooker-table-floor-shadow";
  floorShadowMesh.rotation.x = -Math.PI * 0.5;
  floorShadowMesh.position.y = TABLE_FLOOR_Y_METERS + 0.002;
  floorShadowMesh.renderOrder = -1;
  floorShadowMesh.visible = tableFloorShadowMap !== null;
  group.add(floorShadowMesh);

  let disposed = false;

  const updateTextureAnisotropy = (tex: THREE.Texture | null, aniso: number): void => {
    if (tex && tex.anisotropy !== aniso) {
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
    }
  };

  const toggleMaterialMap = <T extends THREE.MeshStandardMaterial>(
    mat: T,
    slot: "normalMap" | "roughnessMap",
    nextTex: THREE.Texture | null,
  ): boolean => {
    const prevHad = mat[slot] !== null;
    const nextHas = nextTex !== null;
    mat[slot] = nextTex;
    return prevHad !== nextHas;
  };

  const applyQuality = (
    profile: QualityProfile,
    nextMaxRendererAnisotropy?: number,
  ): void => {
    if (disposed) {
      return;
    }
    if (
      nextMaxRendererAnisotropy !== undefined &&
      Number.isFinite(nextMaxRendererAnisotropy)
    ) {
      activeMaxAniso = Math.max(1, nextMaxRendererAnisotropy);
    }
    const aniso = clampAniso(profile.maxAnisotropy, activeMaxAniso);
    const wantNormals = profile.enableClothNormalMap;
    const wantRoughness = profile.enableClothRoughnessMap;

    // Update environment reflection intensity across all table PBR materials
    clothMaterial.envMapIntensity = 0.08 * profile.envMapIntensity;
    cushionClothMaterial.envMapIntensity = 0.10 * profile.envMapIntensity;
    mahoganyMaterial.envMapIntensity = 0.85 * profile.envMapIntensity;
    apronMaterial.envMapIntensity = 0.65 * profile.envMapIntensity;
    legWoodMaterial.envMapIntensity = 0.8 * profile.envMapIntensity;
    ebonyMaterial.envMapIntensity = 0.55 * profile.envMapIntensity;
    pearlMaterial.envMapIntensity = 1.15 * profile.envMapIntensity;
    brassMaterial.envMapIntensity = 1.35 * profile.envMapIntensity;
    nameplateMaterial.envMapIntensity = 1.25 * profile.envMapIntensity;
    leatherMaterial.envMapIntensity = 0.55 * profile.envMapIntensity;
    shieldLeatherMaterial.envMapIntensity = 0.62 * profile.envMapIntensity;
    pocketNetMaterial.envMapIntensity = 0.45 * profile.envMapIntensity;
    carpetMaterial.envMapIntensity = 0.25 * profile.envMapIntensity;

    // Toggle detail normal/roughness slots (evaluate independently to avoid || short-circuiting)
    const nextWoodNorm = wantNormals ? (woodBundle?.normalMap ?? null) : null;
    const nextWoodRough = wantRoughness ? (woodBundle?.roughnessMap ?? null) : null;
    const mahN = toggleMaterialMap(mahoganyMaterial, "normalMap", nextWoodNorm);
    const mahR = toggleMaterialMap(mahoganyMaterial, "roughnessMap", nextWoodRough);
    mahoganyMaterial.roughness = nextWoodRough ? 1.0 : 0.3;
    if (mahN || mahR) mahoganyMaterial.needsUpdate = true;

    const apronN = toggleMaterialMap(apronMaterial, "normalMap", nextWoodNorm);
    const apronR = toggleMaterialMap(apronMaterial, "roughnessMap", nextWoodRough);
    apronMaterial.roughness = nextWoodRough ? 1.0 : 0.42;
    if (apronN || apronR) apronMaterial.needsUpdate = true;

    const legN = toggleMaterialMap(
      legWoodMaterial,
      "normalMap",
      wantNormals ? flutedLegNormalMap : null,
    );
    const legR = toggleMaterialMap(legWoodMaterial, "roughnessMap", nextWoodRough);
    legWoodMaterial.roughness = nextWoodRough ? 1.0 : 0.32;
    if (legN || legR) legWoodMaterial.needsUpdate = true;

    const nextBrassNorm = wantNormals ? (brassBundle?.normalMap ?? null) : null;
    const nextBrassRough = wantRoughness ? (brassBundle?.roughnessMap ?? null) : null;
    const brassN = toggleMaterialMap(brassMaterial, "normalMap", nextBrassNorm);
    const brassR = toggleMaterialMap(brassMaterial, "roughnessMap", nextBrassRough);
    brassMaterial.roughness = nextBrassRough ? 1.0 : 0.24;
    if (brassN || brassR) brassMaterial.needsUpdate = true;

    if (
      toggleMaterialMap(
        nameplateMaterial,
        "normalMap",
        wantNormals ? (nameplateBundle?.normalMap ?? null) : null,
      )
    ) {
      nameplateMaterial.needsUpdate = true;
    }

    const nextLeatherNorm = wantNormals ? leatherNormalMap : null;
    if (toggleMaterialMap(leatherMaterial, "normalMap", nextLeatherNorm)) {
      leatherMaterial.needsUpdate = true;
    }
    if (toggleMaterialMap(shieldLeatherMaterial, "normalMap", nextLeatherNorm)) {
      shieldLeatherMaterial.needsUpdate = true;
    }
    if (
      toggleMaterialMap(
        carpetMaterial,
        "normalMap",
        wantNormals ? (carpetBundle?.normalMap ?? null) : null,
      )
    ) {
      carpetMaterial.needsUpdate = true;
    }

    // Ground shadow deepens in performance tier where real-time directional shadows are off
    floorShadowMaterial.opacity = profile.shadowsEnabled
      ? profile.tier === "high"
        ? 0.72
        : 0.78
      : 1.0;

    // Rebuild cloth texture bundle safely: build new -> bind -> dispose old
    const needRebuildCloth =
      typeof document !== "undefined" &&
      (!clothBundle ||
        clothBundle.size !== profile.clothTextureSize ||
        clothBundle.hasNormal !== wantNormals ||
        clothBundle.hasRoughness !== wantRoughness);

    if (needRebuildCloth) {
      const nextBundle = createClothTextureBundle(
        profile.clothTextureSize,
        wantNormals,
        wantRoughness,
        aniso,
      );
      if (nextBundle) {
        const prevBundle = clothBundle;
        const hadColor = clothMaterial.map !== null;
        const hadNormal = clothMaterial.normalMap !== null;
        const hadRoughness = clothMaterial.roughnessMap !== null;

        clothMaterial.color.setHex(0xf4fff8);
        clothMaterial.map = nextBundle.colorMap;
        clothMaterial.normalMap = nextBundle.normalMap;
        clothMaterial.roughnessMap = nextBundle.roughnessMap;
        clothMaterial.roughness = nextBundle.roughnessMap ? 1.0 : 0.96;

        cushionClothMaterial.color.setHex(0xf7fff9);
        cushionClothMaterial.map = nextBundle.colorMap;
        cushionClothMaterial.normalMap = nextBundle.normalMap;
        cushionClothMaterial.roughnessMap = nextBundle.roughnessMap;
        cushionClothMaterial.roughness = nextBundle.roughnessMap ? 0.98 : 0.94;

        const slotToggled =
          hadColor !== (nextBundle.colorMap !== null) ||
          hadNormal !== (nextBundle.normalMap !== null) ||
          hadRoughness !== (nextBundle.roughnessMap !== null);
        if (slotToggled) {
          clothMaterial.needsUpdate = true;
          cushionClothMaterial.needsUpdate = true;
        }

        clothBundle = nextBundle;
        disposeClothTextureBundle(prevBundle);
      }
    } else if (clothBundle) {
      updateTextureAnisotropy(clothBundle.colorMap, aniso);
      updateTextureAnisotropy(clothBundle.normalMap, aniso);
      updateTextureAnisotropy(clothBundle.roughnessMap, aniso);
    }

    // Update anisotropy across all 10 texture bundles
    updateTextureAnisotropy(woodBundle?.colorMap ?? null, aniso);
    updateTextureAnisotropy(woodBundle?.normalMap ?? null, aniso);
    updateTextureAnisotropy(woodBundle?.roughnessMap ?? null, aniso);
    updateTextureAnisotropy(brassBundle?.roughnessMap ?? null, aniso);
    updateTextureAnisotropy(brassBundle?.normalMap ?? null, aniso);
    updateTextureAnisotropy(leatherNormalMap, aniso);
    updateTextureAnisotropy(nameplateBundle?.colorMap ?? null, aniso);
    updateTextureAnisotropy(nameplateBundle?.normalMap ?? null, aniso);
    updateTextureAnisotropy(pocketNetBundle?.colorMap ?? null, aniso);
    updateTextureAnisotropy(pocketNetBundle?.alphaMap ?? null, aniso);
    updateTextureAnisotropy(flutedLegNormalMap, aniso);
    updateTextureAnisotropy(clothAoLightMap, aniso);
    updateTextureAnisotropy(carpetBundle?.colorMap ?? null, aniso);
    updateTextureAnisotropy(carpetBundle?.normalMap ?? null, aniso);
    updateTextureAnisotropy(carpetBundle?.alphaMap ?? null, aniso);
    updateTextureAnisotropy(tableFloorShadowMap, aniso);
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    group.traverse((obj) => {
      if ("geometry" in obj && obj.geometry instanceof THREE.BufferGeometry) {
        geometries.add(obj.geometry);
      }
      if ("material" in obj && obj.material instanceof THREE.Material) {
        materials.add(obj.material);
      }
    });
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();

    // Explicitly dispose all 10 texture bundles even if unbound in performance tier
    disposeClothTextureBundle(clothBundle);
    clothBundle = null;
    disposeWoodTextureBundle(woodBundle);
    disposeBrassTextureBundle(brassBundle);
    leatherNormalMap?.dispose();
    disposeNameplateTextureBundle(nameplateBundle);
    disposePocketNetTextureBundle(pocketNetBundle);
    flutedLegNormalMap?.dispose();
    clothAoLightMap?.dispose();
    disposeCarpetTextureBundle(carpetBundle);
    tableFloorShadowMap?.dispose();
    group.clear();
  };

  return { group, layout, applyQuality, dispose };
}
