import * as THREE from "three";
import { getTableSpots } from "../core/config";
import { buildTableGeometry, type CushionSegment, type PocketJaw } from "../core/pockets";
import type { PocketId, TableDimensions, TableSpots } from "../core/types";
import { coreDirToWorld, coreToWorld } from "./coords";

export const CUSHION_NOSE_HEIGHT_RATIO = 1.38;
export const JAW_ARC_SEGMENTS = 32;
export const POCKET_ARC_SEGMENTS = 64;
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
const BRASS_BEVEL_SEGMENTS = 4;
const BRASS_EXTRA_OVER_VISUAL_METERS = 0.0065;
const BRASS_LIP_THICKNESS_METERS = 0.0022;
const BRASS_LIP_BOTTOM_Y_METERS = 0.016;
const BRASS_LIP_TOP_Y_METERS = 0.0455;
const CORNER_BRASS_WING_METERS = 0.058;
const MIDDLE_BRASS_WING_METERS = 0.095;
const CORNER_ROUND_SEGMENTS = 24;
const LEATHER_ARC_SEGMENTS = 48;
const LEATHER_WING_SEGMENTS = 8;
const MARKING_Y_METERS = 0.0004;
const MARKING_WIDTH_METERS = 0.0026;
const SPOT_RADIUS_METERS = 0.004;
const D_ZONE_SEGMENTS = 64;
const TABLE_FLOOR_Y_METERS = -0.82;
const APRON_BOTTOM_Y_METERS = -0.115;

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

function smoothstep01(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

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
): void {
  const ab = new THREE.Vector3().subVectors(b, a);
  const ac = new THREE.Vector3().subVectors(c, a);
  const cross = new THREE.Vector3().crossVectors(ab, ac);
  let p1 = b;
  let p2 = c;
  if (cross.dot(desiredDir) < 0) {
    cross.negate();
    p1 = c;
    p2 = b;
  }
  const len = cross.length();
  const n = len > 1e-12 ? cross.multiplyScalar(1 / len) : desiredDir.clone().normalize();

  positions.push(a.x, a.y, a.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
  normals.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z);
}

function pushOrientedQuad(
  positions: number[],
  normals: number[],
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  desiredDir: THREE.Vector3,
): void {
  pushOrientedTriangle(positions, normals, a, b, c, desiredDir);
  pushOrientedTriangle(positions, normals, a, c, d, desiredDir);
}

function buildCushionGeometry(
  spec: Cushion3DSpec,
  table: TableDimensions,
  noseHeight: number,
): THREE.BufferGeometry {
  const n = spec.nosePolyline.length;
  const positions: number[] = [];
  const normals: number[] = [];

  const bottomPts: THREE.Vector3[] = [];
  const lowNosePts: THREE.Vector3[] = [];
  const highNosePts: THREE.Vector3[] = [];
  const backTopPts: THREE.Vector3[] = [];
  const backBottomPts: THREE.Vector3[] = [];
  const outDirs: THREE.Vector3[] = [];

  for (let i = 0; i < n; i++) {
    const p = spec.nosePolyline[i];
    const back = spec.backEdgeCore[i];
    const outWorld = coreDirToWorld(p.outX, p.outY, 0).normalize();
    outDirs.push(outWorld);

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

  const backNormal = coreDirToWorld(-spec.segment.nx, -spec.segment.ny, 0).normalize();
  const topOutwardHint = coreDirToWorld(spec.segment.nx * 0.15, spec.segment.ny * 0.15, -1).normalize();

  for (let i = 0; i < n - 1; i++) {
    const avgOut = outDirs[i].clone().add(outDirs[i + 1]).normalize();
    const undercutHint = new THREE.Vector3(avgOut.x, -0.3, avgOut.z).normalize();

    pushOrientedQuad(
      positions,
      normals,
      bottomPts[i],
      bottomPts[i + 1],
      lowNosePts[i + 1],
      lowNosePts[i],
      undercutHint,
    );
    pushOrientedQuad(
      positions,
      normals,
      lowNosePts[i],
      lowNosePts[i + 1],
      highNosePts[i + 1],
      highNosePts[i],
      avgOut,
    );
    pushOrientedQuad(
      positions,
      normals,
      highNosePts[i],
      highNosePts[i + 1],
      backTopPts[i + 1],
      backTopPts[i],
      topOutwardHint,
    );
    pushOrientedQuad(
      positions,
      normals,
      backBottomPts[i],
      backTopPts[i],
      backTopPts[i + 1],
      backBottomPts[i + 1],
      backNormal,
    );
  }

  const downDir = coreDirToWorld(0, 0, 1);
  for (let i = 0; i < n - 1; i++) {
    pushOrientedQuad(
      positions,
      normals,
      bottomPts[i],
      backBottomPts[i],
      backBottomPts[i + 1],
      bottomPts[i + 1],
      downDir,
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
  for (let k = 1; k < startCapPts.length - 1; k++) {
    pushOrientedTriangle(positions, normals, startCapPts[0], startCapPts[k], startCapPts[k + 1], startCapDir);
  }

  const endCapDir = new THREE.Vector3().subVectors(highNosePts[n - 1], highNosePts[n - 2]).normalize();
  const endCapPts = [
    bottomPts[n - 1],
    lowNosePts[n - 1],
    highNosePts[n - 1],
    backTopPts[n - 1],
    backBottomPts[n - 1],
  ];
  for (let k = 1; k < endCapPts.length - 1; k++) {
    pushOrientedTriangle(positions, normals, endCapPts[0], endCapPts[k], endCapPts[k + 1], endCapDir);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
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
 * Builds the continuous inner-hole contour for the single-piece rounded mahogany top frame.
 * Follows the 4 cushion back lines and seamlessly detours around all 6 pocket wood cutout arcs.
 */
function buildWoodFrameInnerHole(
  layout: Table3DLayout,
): CorePoint2D[] {
  const d = layout.cushionBackDepth;
  const w = layout.table.width;
  const h = layout.table.height;
  const trim = new Map<PocketId, PocketTrimSpec>();
  for (const t of layout.pocketTrimSpecs) {
    trim.set(t.id, t);
  }
  const tl = trim.get("top-left")!;
  const tm = trim.get("top-middle")!;
  const tr = trim.get("top-right")!;
  const br = trim.get("bottom-right")!;
  const bm = trim.get("bottom-middle")!;
  const bl = trim.get("bottom-left")!;

  const pts: CorePoint2D[] = [];
  const appendArc = (
    spec: PocketTrimSpec,
    startPt: CorePoint2D,
    endPt: CorePoint2D,
    rearAngle: number,
  ): void => {
    const arc = buildArcSweepBetween(spec.center, spec.woodCutoutRadius, startPt, endPt, rearAngle, LEATHER_ARC_SEGMENTS);
    for (const p of arc) {
      pts.push(p);
    }
  };

  // Top rail (-d), left -> right
  appendArc(tl, tl.woodIntersectB, tl.woodIntersectA, Math.PI * 1.25);
  appendArc(tm, tm.woodIntersectA, tm.woodIntersectB, Math.PI * 1.5);
  appendArc(tr, tr.woodIntersectA, tr.woodIntersectB, Math.PI * 1.75);

  // Right rail (w + d), top -> bottom
  appendArc(br, br.woodIntersectB, br.woodIntersectA, Math.PI * 0.25);

  // Bottom rail (h + d), right -> left
  appendArc(bm, bm.woodIntersectB, bm.woodIntersectA, Math.PI * 0.5);
  appendArc(bl, bl.woodIntersectA, bl.woodIntersectB, Math.PI * 0.75);

  // Guard unused locals cleanly
  void d;
  void w;
  void h;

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
  const count = innerPts.length;
  const upHint = coreDirToWorld(0, 0, -1);
  const downHint = coreDirToWorld(0, 0, 1);

  const inBot: THREE.Vector3[] = [];
  const inTop: THREE.Vector3[] = [];
  const outBot: THREE.Vector3[] = [];
  const outTop: THREE.Vector3[] = [];

  for (let i = 0; i < count; i++) {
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

    // Inner pocket-facing wall
    pushOrientedQuad(positions, normals, inBot[i], inBot[i + 1], inTop[i + 1], inTop[i], innerDir);
    // Outer wall against mahogany frame
    pushOrientedQuad(positions, normals, outBot[i], outTop[i], outTop[i + 1], outBot[i + 1], outerDir);
    // Smoothly ramped top face
    pushOrientedQuad(positions, normals, inTop[i], inTop[i + 1], outTop[i + 1], outTop[i], upHint);
    // Bottom face resting on slate
    pushOrientedQuad(positions, normals, inBot[i], outBot[i], outBot[i + 1], inBot[i + 1], downHint);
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

  const capStartDir = computeCapOutwardDir(0, 1);
  pushOrientedQuad(positions, normals, inBot[0], inTop[0], outTop[0], outBot[0], capStartDir);

  const last = count - 1;
  const capEndDir = computeCapOutwardDir(last, last - 1);
  pushOrientedQuad(
    positions,
    normals,
    inBot[last],
    outBot[last],
    outTop[last],
    inTop[last],
    capEndDir,
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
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
  const count = outerCorePts.length;
  const upDir = coreDirToWorld(0, 0, -1);
  const downDir = coreDirToWorld(0, 0, 1);

  const innerPts: CorePoint2D[] = [];
  const outerPts: CorePoint2D[] = [];

  for (let i = 0; i < count; i++) {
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

  for (let i = 0; i < count - 1; i++) {
    const iBot0 = coreToWorld(innerPts[i].x, innerPts[i].y, table, -BRASS_LIP_BOTTOM_Y_METERS);
    const iTop0 = coreToWorld(innerPts[i].x, innerPts[i].y, table, -BRASS_LIP_TOP_Y_METERS);
    const iBot1 = coreToWorld(innerPts[i + 1].x, innerPts[i + 1].y, table, -BRASS_LIP_BOTTOM_Y_METERS);
    const iTop1 = coreToWorld(innerPts[i + 1].x, innerPts[i + 1].y, table, -BRASS_LIP_TOP_Y_METERS);

    const oBot0 = coreToWorld(outerPts[i].x, outerPts[i].y, table, -BRASS_LIP_BOTTOM_Y_METERS);
    const oTop0 = coreToWorld(outerPts[i].x, outerPts[i].y, table, -BRASS_LIP_TOP_Y_METERS);
    const oBot1 = coreToWorld(outerPts[i + 1].x, outerPts[i + 1].y, table, -BRASS_LIP_BOTTOM_Y_METERS);
    const oTop1 = coreToWorld(outerPts[i + 1].x, outerPts[i + 1].y, table, -BRASS_LIP_TOP_Y_METERS);

    const outHint = coreDirToWorld(
      outerPts[i].x - innerPts[i].x,
      outerPts[i].y - innerPts[i].y,
      0,
    ).normalize();
    pushOrientedQuad(positions, normals, oBot0, oBot1, oTop1, oTop0, outHint);
    pushOrientedQuad(positions, normals, iBot0, iTop0, iTop1, iBot1, outHint.clone().negate());
    pushOrientedQuad(positions, normals, iTop0, oTop0, oTop1, iTop1, upDir);
    pushOrientedQuad(positions, normals, iBot0, iBot1, oBot1, oBot0, downDir);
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
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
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

/**
 * Builds the full 12ft WPBSA snooker table 3D mesh group matching src/core geometry 1:1.
 */
export function buildSnookerTable(table: TableDimensions): BuiltTable3D {
  const layout = buildTable3DLayout(table);
  const group = new THREE.Group();
  group.name = "snooker-table";

  const clothMaterial = new THREE.MeshStandardMaterial({
    color: 0x0f5c35,
    roughness: 0.9,
    metalness: 0.0,
  });

  const cushionClothMaterial = new THREE.MeshStandardMaterial({
    color: 0x136a3d,
    roughness: 0.86,
    metalness: 0.0,
  });

  const mahoganyMaterial = new THREE.MeshStandardMaterial({
    color: 0x4b2416,
    roughness: 0.34,
    metalness: 0.05,
  });

  const apronMaterial = new THREE.MeshStandardMaterial({
    color: 0x35180e,
    roughness: 0.42,
    metalness: 0.04,
  });

  const brassMaterial = new THREE.MeshStandardMaterial({
    color: 0xc8a24b,
    roughness: 0.24,
    metalness: 0.88,
  });

  const leatherMaterial = new THREE.MeshStandardMaterial({
    color: 0x16110f,
    roughness: 0.78,
    metalness: 0.03,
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
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  // 1. Concentric rounded slate & playing cloth with 6 true 64-seg pocket cutouts (top at Y = 0)
  const slateBounds: RoundedRectBounds = {
    ...layout.slateBounds,
    cornerRadius: SLATE_CORNER_RADIUS_METERS,
  };
  const slateShape = corePolylineToShape(sampleRoundedRectCore(slateBounds), table);
  for (const pocket of layout.pockets) {
    const holePts = sampleArcCore(pocket.x, pocket.y, pocket.visualRadius, 0, Math.PI * 2, POCKET_ARC_SEGMENTS);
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

  // 2. Single-piece continuous rounded mahogany top frame wrapping all 6 pocket rears seamlessly
  const woodFrameShape = corePolylineToShape(sampleRoundedRectCore(layout.railOuterBounds), table);
  woodFrameShape.holes.push(corePolylineToPath(buildWoodFrameInnerHole(layout), table));
  group.add(
    buildExtrudedFromShape(
      woodFrameShape,
      CUSHION_TOP_HEIGHT_METERS,
      0,
      mahoganyMaterial,
      "snooker-wood-frame",
      true,
      true,
    ),
  );

  // 3. Six custom-lofted cushion rails matching core segments & curved jaws 1:1
  for (const cushion of layout.cushions) {
    const geometry = buildCushionGeometry(cushion, table, layout.cushionNoseHeight);
    const mesh = new THREE.Mesh(geometry, cushionClothMaterial);
    mesh.name = `snooker-cushion-${cushion.index}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 4. Six deep pocket wells, seamless ramped leather liners, and beveled brass plates with skirts
  const wellCylinderGeoCache = new Map<number, THREE.CylinderGeometry>();
  const wellBottomGeoCache = new Map<number, THREE.CircleGeometry>();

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
  }

  // 5. Continuous rounded mahogany apron skirt concentric with slate and top frame
  const apronShape = corePolylineToShape(sampleRoundedRectCore(layout.apronBounds), table);
  apronShape.holes.push(corePolylineToPath(sampleRoundedRectCore(slateBounds), table));
  group.add(
    buildExtrudedFromShape(
      apronShape,
      -APRON_BOTTOM_Y_METERS,
      APRON_BOTTOM_Y_METERS,
      apronMaterial,
      "snooker-apron",
      true,
      true,
    ),
  );

  // Dark under-slate support frame tucked inside pocket clearance
  group.add(
    buildRectMeshCore(
      0.08,
      table.width - 0.08,
      0.08,
      table.height - 0.08,
      table,
      APRON_BOTTOM_Y_METERS,
      -SLATE_THICKNESS_METERS,
      apronMaterial,
      "snooker-under-frame",
      true,
      true,
    ),
  );

  // 6. Eight sturdy 12ft table legs down to Y = -0.82 m with brass foot cups
  const legHeight = APRON_BOTTOM_Y_METERS - TABLE_FLOOR_Y_METERS;
  const footHeight = 0.04;
  const legShaftHeight = legHeight - footHeight;
  const legGeo = new THREE.CylinderGeometry(0.068, 0.052, legShaftHeight, 20);
  const footGeo = new THREE.CylinderGeometry(0.056, 0.062, footHeight, 20);
  const legXs = [0.24, table.width * 0.35, table.width * 0.65, table.width - 0.24];
  const legYs = [0.14, table.height - 0.14];

  let legIdx = 0;
  for (const lx of legXs) {
    for (const ly of legYs) {
      const shaftWorld = coreToWorld(lx, ly, table, -(TABLE_FLOOR_Y_METERS + footHeight + legShaftHeight * 0.5));
      const shaft = new THREE.Mesh(legGeo, apronMaterial);
      shaft.name = `table-leg-${legIdx}`;
      shaft.position.copy(shaftWorld);
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      group.add(shaft);

      const footWorld = coreToWorld(lx, ly, table, -(TABLE_FLOOR_Y_METERS + footHeight * 0.5));
      const foot = new THREE.Mesh(footGeo, brassMaterial);
      foot.name = `table-leg-foot-${legIdx}`;
      foot.position.copy(footWorld);
      foot.castShadow = true;
      foot.receiveShadow = true;
      group.add(foot);
      legIdx += 1;
    }
  }

  // 7. Baulk line, D-zone semicircle, and 6 color spot markings at Y = +0.0004 m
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

  let disposed = false;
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
    group.clear();
  };

  return { group, layout, dispose };
}
