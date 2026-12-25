import { describe, expect, it } from "vitest";
import { getTableSpots, STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import { buildTableGeometry } from "../src/core/pockets";
import {
  APRON_CORNER_RADIUS_METERS,
  APRON_OUTER_MARGIN_METERS,
  buildTable3DLayout,
  CUSHION_NOSE_HEIGHT_RATIO,
  getCushionNoseHeight,
  JAW_ARC_SEGMENTS,
  LEATHER_WALL_THICKNESS_METERS,
  POCKET_ARC_SEGMENTS,
  RAIL_CORNER_RADIUS_METERS,
  RAIL_OUTER_MARGIN_METERS,
  SLATE_CORNER_RADIUS_METERS,
  SLATE_OUTER_MARGIN_METERS,
} from "../src/renderer3d/tableBuilder";

const table = STANDARD_TABLE_DIMENSIONS;
const coreGeom = buildTableGeometry(table);
const layout = buildTable3DLayout(table);

describe("renderer3d/tableBuilder layout", () => {
  it("sets cushion nose height to 1.38 * ballRadius", () => {
    expect(CUSHION_NOSE_HEIGHT_RATIO).toBe(1.38);
    expect(getCushionNoseHeight(table)).toBeCloseTo(1.38 * table.ballRadius, 12);
    expect(layout.cushionNoseHeight).toBeCloseTo(1.38 * table.ballRadius, 12);
  });

  it("matches all 6 straight cushion segment endpoints within 0.001 mm", () => {
    expect(layout.cushions).toHaveLength(6);

    for (const cushion of layout.cushions) {
      const straightPts = cushion.nosePolyline.filter((p) => p.kind === "straight");
      expect(straightPts).toHaveLength(2);
      const [start, end] = straightPts;
      const seg = coreGeom.segments[cushion.index];

      expect(Math.hypot(start.x - seg.ax, start.y - seg.ay)).toBeLessThan(1e-6);
      expect(Math.hypot(end.x - seg.bx, end.y - seg.by)).toBeLessThan(1e-6);
      expect(start.outX).toBeCloseTo(seg.nx, 12);
      expect(start.outY).toBeCloseTo(seg.ny, 12);
    }
  });

  it("matches all 12 jaw arcs at vertices and chord midpoints within 0.1 mm", () => {
    expect(JAW_ARC_SEGMENTS).toBe(48);

    const seenJaws = new Set<number>();

    for (const cushion of layout.cushions) {
      const poly = cushion.nosePolyline;

      for (let i = 0; i < poly.length; i++) {
        const pt = poly[i];
        if (pt.kind === "jaw" && pt.jawIndex !== undefined) {
          seenJaws.add(pt.jawIndex);
          const jaw = coreGeom.jaws[pt.jawIndex];
          const radialDist = Math.hypot(pt.x - jaw.x, pt.y - jaw.y);
          expect(Math.abs(radialDist - jaw.radius)).toBeLessThan(1e-9);
        }

        if (i < poly.length - 1) {
          const next = poly[i + 1];
          if (
            pt.kind === "jaw" &&
            next.kind === "jaw" &&
            pt.jawIndex === next.jawIndex &&
            pt.jawIndex !== undefined
          ) {
            const jaw = coreGeom.jaws[pt.jawIndex];
            const mx = (pt.x + next.x) * 0.5;
            const my = (pt.y + next.y) * 0.5;
            const midDist = Math.hypot(mx - jaw.x, my - jaw.y);
            expect(Math.abs(jaw.radius - midDist)).toBeLessThan(0.0001);
          }
        }
      }

      const straightStartIdx = poly.findIndex((p) => p.kind === "straight");
      const straightEndIdx = straightStartIdx + 1;
      const startJawPt = poly[straightStartIdx - 1];
      const endJawPt = poly[straightEndIdx + 1];
      expect(startJawPt.kind).toBe("jaw");
      expect(endJawPt.kind).toBe("jaw");
      if (startJawPt.jawIndex !== undefined) {
        const jaw = coreGeom.jaws[startJawPt.jawIndex];
        const segStart = poly[straightStartIdx];
        expect(Math.abs(Math.hypot(segStart.x - jaw.x, segStart.y - jaw.y) - jaw.radius)).toBeLessThan(1e-9);
      }
      if (endJawPt.jawIndex !== undefined) {
        const jaw = coreGeom.jaws[endJawPt.jawIndex];
        const segEnd = poly[straightEndIdx];
        expect(Math.abs(Math.hypot(segEnd.x - jaw.x, segEnd.y - jaw.y) - jaw.radius)).toBeLessThan(1e-9);
      }
    }

    expect(seenJaws.size).toBe(12);
  });

  it("keeps all 6 pocket cutouts strictly inside the slate outer rectangle", () => {
    expect(layout.pockets).toHaveLength(6);
    const { minX, maxX, minY, maxY } = layout.slateBounds;

    for (let i = 0; i < layout.pockets.length; i++) {
      const p3d = layout.pockets[i];
      const pCore = coreGeom.pockets[i];
      expect(p3d.id).toBe(pCore.id);
      expect(p3d.x).toBeCloseTo(pCore.x, 12);
      expect(p3d.y).toBeCloseTo(pCore.y, 12);
      expect(p3d.visualRadius).toBeCloseTo(pCore.visualRadius, 12);
      expect(p3d.dropRadius).toBeCloseTo(pCore.dropRadius, 12);
      expect(p3d.woodCutoutRadius).toBeCloseTo(pCore.visualRadius + LEATHER_WALL_THICKNESS_METERS, 12);

      expect(p3d.x - p3d.visualRadius).toBeGreaterThan(minX);
      expect(p3d.x + p3d.visualRadius).toBeLessThan(maxX);
      expect(p3d.y - p3d.visualRadius).toBeGreaterThan(minY);
      expect(p3d.y + p3d.visualRadius).toBeLessThan(maxY);
    }
  });

  it("discretizes all 6 pocket circles with chord midpoint sagitta strictly below 0.1 mm", () => {
    expect(POCKET_ARC_SEGMENTS).toBe(96);
    for (const pocket of layout.pockets) {
      const r = pocket.visualRadius;
      for (let i = 0; i < POCKET_ARC_SEGMENTS; i++) {
        const a0 = (i / POCKET_ARC_SEGMENTS) * Math.PI * 2;
        const a1 = ((i + 1) / POCKET_ARC_SEGMENTS) * Math.PI * 2;
        const mx = pocket.x + r * (Math.cos(a0) + Math.cos(a1)) * 0.5;
        const my = pocket.y + r * (Math.sin(a0) + Math.sin(a1)) * 0.5;
        const radialErr = Math.abs(r - Math.hypot(mx - pocket.x, my - pocket.y));
        expect(radialErr).toBeLessThan(0.0001);
      }
    }
  });

  it("keeps slate, apron, and mahogany top frame strictly concentric with nested containment", () => {
    const railOffset = RAIL_OUTER_MARGIN_METERS - RAIL_CORNER_RADIUS_METERS;
    const apronOffset = APRON_OUTER_MARGIN_METERS - APRON_CORNER_RADIUS_METERS;
    const slateOffset = SLATE_OUTER_MARGIN_METERS - SLATE_CORNER_RADIUS_METERS;

    expect(railOffset).toBeCloseTo(0.048, 12);
    expect(apronOffset).toBeCloseTo(railOffset, 12);
    expect(slateOffset).toBeCloseTo(railOffset, 12);

    expect(layout.slateBounds.minX).toBeGreaterThan(layout.apronBounds.minX);
    expect(layout.apronBounds.minX).toBeGreaterThan(layout.railOuterBounds.minX);
    expect(layout.slateBounds.maxX).toBeLessThan(layout.apronBounds.maxX);
    expect(layout.apronBounds.maxX).toBeLessThan(layout.railOuterBounds.maxX);
    expect(layout.slateBounds.minY).toBeGreaterThan(layout.apronBounds.minY);
    expect(layout.apronBounds.minY).toBeGreaterThan(layout.railOuterBounds.minY);
    expect(layout.slateBounds.maxY).toBeLessThan(layout.apronBounds.maxY);
    expect(layout.apronBounds.maxY).toBeLessThan(layout.railOuterBounds.maxY);

    // Every pocket wood cutout lies strictly within the mahogany outer boundary
    for (const p of layout.pockets) {
      expect(p.x - p.woodCutoutRadius).toBeGreaterThan(layout.railOuterBounds.minX);
      expect(p.x + p.woodCutoutRadius).toBeLessThan(layout.railOuterBounds.maxX);
      expect(p.y - p.woodCutoutRadius).toBeGreaterThan(layout.railOuterBounds.minY);
      expect(p.y + p.woodCutoutRadius).toBeLessThan(layout.railOuterBounds.maxY);
    }
  });

  it("joins all 6 leather liners flush to cushion ends with orthogonal corner tangents and non-intruding brass plates", () => {
    expect(layout.pocketTrimSpecs).toHaveLength(6);

    const isInsideAnyCushionTop = (x: number, y: number): boolean => {
      const d = layout.cushionBackDepth;
      const inTopStrip = y > -d && y < 0;
      const inBottomStrip = y > table.height && y < table.height + d;
      const inLeftStrip = x > -d && x < 0;
      const inRightStrip = x > table.width && x < table.width + d;
      if (inTopStrip || inBottomStrip) {
        return x > 0.041 && x < table.width - 0.041;
      }
      if (inLeftStrip || inRightStrip) {
        return y > 0.041 && y < table.height - 0.041;
      }
      return false;
    };

    const allJawEnds = layout.cushions.flatMap((c) => [
      { nose: c.nosePolyline[0], back: c.backEdgeCore[0] },
      {
        nose: c.nosePolyline[c.nosePolyline.length - 1],
        back: c.backEdgeCore[c.backEdgeCore.length - 1],
      },
    ]);

    for (const spec of layout.pocketTrimSpecs) {
      // Leather endpoints coincide with cushion jaw ends within 0.1 mm
      const minDistA = Math.min(
        ...allJawEnds.map(
          (e) =>
            Math.hypot(e.nose.x - spec.leatherEndNoseA.x, e.nose.y - spec.leatherEndNoseA.y) +
            Math.hypot(e.back.x - spec.leatherEndBackA.x, e.back.y - spec.leatherEndBackA.y),
        ),
      );
      const minDistB = Math.min(
        ...allJawEnds.map(
          (e) =>
            Math.hypot(e.nose.x - spec.leatherEndNoseB.x, e.nose.y - spec.leatherEndNoseB.y) +
            Math.hypot(e.back.x - spec.leatherEndBackB.x, e.back.y - spec.leatherEndBackB.y),
        ),
      );
      expect(minDistA).toBeLessThan(0.0001);
      expect(minDistB).toBeLessThan(0.0001);

      // Corner tangents are orthogonal to the pocket circle radius
      if (spec.kind === "corner") {
        for (const [ext, tan] of [
          [spec.leatherEndNoseA, spec.leatherTangentA],
          [spec.leatherEndNoseB, spec.leatherTangentB],
        ] as const) {
          const rVecX = tan.x - spec.center.x;
          const rVecY = tan.y - spec.center.y;
          const tVecX = ext.x - tan.x;
          const tVecY = ext.y - tan.y;
          expect(Math.hypot(rVecX, rVecY)).toBeCloseTo(spec.visualRadius, 10);
          expect(Math.abs(rVecX * tVecX + rVecY * tVecY)).toBeLessThan(1e-9);
        }
      }

      // Brass plate vertices stay strictly outside the green cushion top strip
      for (const pt of spec.brassShapePoints) {
        expect(isInsideAnyCushionTop(pt.x, pt.y)).toBe(false);
      }

      // Brass outer lip stays aligned with mahogany rail outer bounds
      for (const pt of spec.brassLipOuterPoints) {
        expect(pt.x).toBeGreaterThanOrEqual(layout.railOuterBounds.minX - 1e-9);
        expect(pt.x).toBeLessThanOrEqual(layout.railOuterBounds.maxX + 1e-9);
        expect(pt.y).toBeGreaterThanOrEqual(layout.railOuterBounds.minY - 1e-9);
        expect(pt.y).toBeLessThanOrEqual(layout.railOuterBounds.maxY + 1e-9);
      }
    }
  });

  it("builds accurate baulk line, D-zone semicircle bulging toward baulk, and 6 color spots", () => {
    expect(layout.baulkLine.x).toBeCloseTo(table.baulkLineX, 12);
    expect(layout.baulkLine.yStart).toBeCloseTo(0, 12);
    expect(layout.baulkLine.yEnd).toBeCloseTo(table.height, 12);

    const centerY = table.height * 0.5;
    expect(layout.dZoneArc).toHaveLength(129);
    for (const pt of layout.dZoneArc) {
      expect(pt.x).toBeLessThanOrEqual(table.baulkLineX + 1e-12);
      const dist = Math.hypot(pt.x - table.baulkLineX, pt.y - centerY);
      expect(dist).toBeCloseTo(table.dZoneRadius, 12);
    }

    const coreSpots = getTableSpots(table);
    expect(layout.spots).toEqual(coreSpots);
  });
});
