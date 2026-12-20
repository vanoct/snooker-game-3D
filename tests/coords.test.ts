import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PHYSICS_CONFIG,
  getTableSpots,
  STANDARD_TABLE_DIMENSIONS,
} from "../src/core/config";
import { applyCueStrike } from "../src/core/physics";
import { IDENTITY_QUAT, integrateQuat, rotateVectorByQuat } from "../src/core/quat";
import { createRestingBall } from "../src/core/rack";
import {
  aimAngleToWorldForward,
  aimAngleToWorldRight,
  coreBallToWorld,
  coreDirToWorld,
  coreQuatToThree,
  coreToWorld,
  worldToCore,
} from "../src/renderer3d/coords";

const table = STANDARD_TABLE_DIMENSIONS;
const physics = DEFAULT_PHYSICS_CONFIG;

describe("renderer3d/coords", () => {
  it("maps core coordinates to world and back with sub-nanometer precision", () => {
    const samples = [
      { x: 0, y: 0, z: 0 },
      { x: table.width * 0.5, y: table.height * 0.5, z: 0 },
      { x: table.width, y: table.height, z: -table.ballRadius },
      { x: table.baulkLineX, y: 0.42, z: 0.14 },
    ];

    for (const s of samples) {
      const world = coreToWorld(s.x, s.y, table, s.z);
      const back = worldToCore(world, table);
      expect(back.x).toBeCloseTo(s.x, 12);
      expect(back.y).toBeCloseTo(s.y, 12);
      expect(back.z).toBeCloseTo(s.z, 12);
    }
  });

  it("places resting ball centers at Y = +ballRadius via coreBallToWorld", () => {
    const center = coreBallToWorld(table.width * 0.5, table.height * 0.5, table);
    expect(center.x).toBeCloseTo(0, 12);
    expect(center.y).toBeCloseTo(table.ballRadius, 12);
    expect(center.z).toBeCloseTo(0, 12);
  });

  it("maps core direction vectors into world space without translation via coreDirToWorld", () => {
    const d1 = coreDirToWorld(1, 0, 0);
    expect(d1.x).toBeCloseTo(1, 12);
    expect(d1.y).toBeCloseTo(0, 12);
    expect(d1.z).toBeCloseTo(0, 12);

    const d2 = coreDirToWorld(0, 1, 0);
    expect(d2.x).toBeCloseTo(0, 12);
    expect(d2.y).toBeCloseTo(0, 12);
    expect(d2.z).toBeCloseTo(1, 12);

    const d3 = coreDirToWorld(0, 0, -1);
    expect(d3.x).toBeCloseTo(0, 12);
    expect(d3.y).toBeCloseTo(1, 12);
    expect(d3.z).toBeCloseTo(0, 12);

    // Consistency with translation-cancelled difference of coreToWorld
    const a = coreToWorld(0.4, 0.7, table, 0.1);
    const b = coreToWorld(1.2, 0.2, table, -0.35);
    const expected = b.sub(a);
    const actual = coreDirToWorld(0.8, -0.5, -0.45);
    expect(actual.x).toBeCloseTo(expected.x, 12);
    expect(actual.y).toBeCloseTo(expected.y, 12);
    expect(actual.z).toBeCloseTo(expected.z, 12);
  });

  it("preserves WPBSA baulk line layout: green on left, brown in center, yellow on right", () => {
    const spots = getTableSpots(table);
    const green = coreBallToWorld(spots.green.x, spots.green.y, table);
    const brown = coreBallToWorld(spots.brown.x, spots.brown.y, table);
    const yellow = coreBallToWorld(spots.yellow.x, spots.yellow.y, table);

    // Standing behind baulk looking toward black (+X), right vector is +Z
    const forward = aimAngleToWorldForward(0);
    const right = aimAngleToWorldRight(0);
    expect(forward.x).toBeCloseTo(1, 12);
    expect(forward.z).toBeCloseTo(0, 12);
    expect(right.x).toBeCloseTo(0, 12);
    expect(right.z).toBeCloseTo(1, 12);

    const relGreen = green.clone().sub(brown).dot(right);
    const relYellow = yellow.clone().sub(brown).dot(right);
    expect(relGreen).toBeLessThan(0);
    expect(relYellow).toBeGreaterThan(0);
    expect(Math.abs(relGreen + relYellow)).toBeCloseTo(0, 12);
    expect(brown.z).toBeCloseTo(0, 12);
  });

  it("produces orthogonal horizontal unit vectors for any aiming angle", () => {
    const angles = [0, Math.PI * 0.25, Math.PI * 0.5, -Math.PI * 0.75, 2.345];
    for (const a of angles) {
      const f = aimAngleToWorldForward(a);
      const r = aimAngleToWorldRight(a);
      expect(f.y).toBeCloseTo(0, 12);
      expect(r.y).toBeCloseTo(0, 12);
      expect(f.length()).toBeCloseTo(1, 12);
      expect(r.length()).toBeCloseTo(1, 12);
      expect(f.dot(r)).toBeCloseTo(0, 12);
      // Looking from above (+Y), forward x right must point downward (-Y)
      const cross = new THREE.Vector3().crossVectors(f, r);
      expect(cross.y).toBeCloseTo(-1, 12);
    }
  });

  it("matches pure forward roll, follow, screw, left-side, and right-side spin in all 4 directions", () => {
    const angles = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
    const dt = 0.01;

    for (const angle of angles) {
      const forward = aimAngleToWorldForward(angle);
      const right = aimAngleToWorldRight(angle);

      // High follow shot: top of ball (+Y) must rotate forward (+forward)
      const followBall = createRestingBall(0, "cue", 0, 1, 0.9);
      applyCueStrike(followBall, angle, 0.6, { x: 0, y: 0.9 }, table, physics);
      const qFollowCore = integrateQuat(
        IDENTITY_QUAT,
        followBall.omegaX,
        followBall.omegaY,
        followBall.omegaZ,
        dt,
      );
      const qFollowThree = coreQuatToThree(qFollowCore);
      const topFollow = new THREE.Vector3(0, 1, 0).applyQuaternion(qFollowThree);
      expect(topFollow.dot(forward)).toBeGreaterThan(0);

      // Low screw shot: top of ball (+Y) must rotate backward (-forward)
      const screwBall = createRestingBall(0, "cue", 0, 1, 0.9);
      applyCueStrike(screwBall, angle, 0.6, { x: 0, y: -0.9 }, table, physics);
      const qScrewCore = integrateQuat(
        IDENTITY_QUAT,
        screwBall.omegaX,
        screwBall.omegaY,
        screwBall.omegaZ,
        dt,
      );
      const qScrewThree = coreQuatToThree(qScrewCore);
      const topScrew = new THREE.Vector3(0, 1, 0).applyQuaternion(qScrewThree);
      expect(topScrew.dot(forward)).toBeLessThan(0);

      // Right-side spin (hitting right side of back) turns CCW viewed from above (+Y axis):
      // the front (+forward) moves left (-right) and the back (-forward) moves right (+right).
      const rightSpinBall = createRestingBall(0, "cue", 0, 1, 0.9);
      applyCueStrike(rightSpinBall, angle, 0.6, { x: 0.9, y: 0 }, table, physics);
      const qRightCore = integrateQuat(
        IDENTITY_QUAT,
        rightSpinBall.omegaX,
        rightSpinBall.omegaY,
        rightSpinBall.omegaZ,
        dt,
      );
      const qRightThree = coreQuatToThree(qRightCore);
      const frontRight = forward.clone().applyQuaternion(qRightThree);
      expect(frontRight.dot(right)).toBeLessThan(0);

      // Left-side spin turns CW viewed from above (-Y axis):
      // the front (+forward) moves right (+right) and the back (-forward) moves left (-right).
      const leftSpinBall = createRestingBall(0, "cue", 0, 1, 0.9);
      applyCueStrike(leftSpinBall, angle, 0.6, { x: -0.9, y: 0 }, table, physics);
      const qLeftCore = integrateQuat(
        IDENTITY_QUAT,
        leftSpinBall.omegaX,
        leftSpinBall.omegaY,
        leftSpinBall.omegaZ,
        dt,
      );
      const qLeftThree = coreQuatToThree(qLeftCore);
      const frontLeft = forward.clone().applyQuaternion(qLeftThree);
      expect(frontLeft.dot(right)).toBeGreaterThan(0);

      // Pure roll kinematics check: omega = (dirY, -dirX, 0) * speed / R
      const speed = 1.2;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const qPureCore = integrateQuat(
        IDENTITY_QUAT,
        (dy * speed) / table.ballRadius,
        (-dx * speed) / table.ballRadius,
        0,
        dt,
      );
      const topPure = new THREE.Vector3(0, 1, 0).applyQuaternion(coreQuatToThree(qPureCore));
      expect(topPure.dot(forward)).toBeGreaterThan(0);
      expect(Math.abs(topPure.dot(right))).toBeCloseTo(0, 12);
    }
  });

  it("maps arbitrary compound angular-velocity rotations equivalently to core quaternions", () => {
    const cases: readonly [number, number, number, number, number, number][] = [
      [12.4, -7.8, 19.2, 0.3, -0.8, 0.5],
      [-22.1, 15.6, -9.3, -0.6, 0.2, -0.7],
      [4.5, 31.0, 2.1, 0.9, 0.1, -0.4],
      [-8.7, -14.3, -25.0, -0.2, -0.9, 0.3],
    ];

    for (const [wx, wy, wz, vx, vy, vz] of cases) {
      let qCore = IDENTITY_QUAT;
      for (let step = 0; step < 25; step++) {
        qCore = integrateQuat(qCore, wx, wy, wz, 1 / 60);
      }

      const rotatedCore = rotateVectorByQuat(qCore, vx, vy, vz);
      const expectedWorld = new THREE.Vector3(rotatedCore.x, -rotatedCore.z, rotatedCore.y);

      const qThree = coreQuatToThree(qCore);
      const inputWorld = new THREE.Vector3(vx, -vz, vy);
      const actualWorld = inputWorld.applyQuaternion(qThree);

      expect(actualWorld.x).toBeCloseTo(expectedWorld.x, 10);
      expect(actualWorld.y).toBeCloseTo(expectedWorld.y, 10);
      expect(actualWorld.z).toBeCloseTo(expectedWorld.z, 10);
    }
  });
});
