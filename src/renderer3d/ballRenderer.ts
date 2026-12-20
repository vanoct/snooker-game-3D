import * as THREE from "three";
import type { BallKind, BallSnapshot, TableDimensions } from "../core/types";
import type { PocketDropZone } from "../core/pockets";
import { BallDropController } from "./ballDropState";
import { coreQuatToThree, coreToWorld } from "./coords";

export type CueBallStyle = "pro-cup" | "plain";

export const PRO_CUP_DOT_ANGULAR_RADIUS = 0.155;
const PRO_CUP_FEATHER_RADIANS = 0.014;
const PRO_CUP_TEXTURE_WIDTH = 1024;
const PRO_CUP_TEXTURE_HEIGHT = 512;

const IVORY_HEX = 0xf5f2e8;
const PRO_CUP_DOT_RGB = [0xc8, 0x1d, 0x25] as const;
const PRO_CUP_BASE_RGB = [0xf5, 0xf2, 0xe8] as const;

const BALL_COLORS: Readonly<Record<BallKind, number>> = {
  cue: IVORY_HEX,
  red: 0xc4161c,
  yellow: 0xf2c414,
  green: 0x0e8a42,
  brown: 0x85451b,
  blue: 0x1464d8,
  pink: 0xf57fa6,
  black: 0x181a1f,
};

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) <= 1e-12) {
    return x >= edge1 ? 1 : 0;
  }
  const t = Math.min(1, Math.max(0, (x - edge0) / denom));
  return t * t * (3 - 2 * t);
}

/**
 * Pure-math signed coverage in [0, 1] for the 6 mutually orthogonal Aramith Pro-Cup dots
 * positioned at (+/-1, 0, 0), (0, +/-1, 0), and (0, 0, +/-1) on the unit sphere.
 */
export function evaluateProCupDotCoverage(
  nx: number,
  ny: number,
  nz: number,
  dotAngularRadius = PRO_CUP_DOT_ANGULAR_RADIUS,
  featherRadians = PRO_CUP_FEATHER_RADIANS,
): number {
  const len = Math.hypot(nx, ny, nz);
  if (len <= 1e-12) {
    return 0;
  }
  const x = nx / len;
  const y = ny / len;
  const z = nz / len;
  const maxAbs = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
  const alpha = Math.acos(Math.min(1, maxAbs));
  const halfFeather = Math.max(0, featherRadians) * 0.5;
  return 1 - smoothstep(dotAngularRadius - halfFeather, dotAngularRadius + halfFeather, alpha);
}

function createProCupTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = PRO_CUP_TEXTURE_WIDTH;
  canvas.height = PRO_CUP_TEXTURE_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to acquire 2D canvas context for Pro-Cup cue ball texture");
  }

  const image = ctx.createImageData(PRO_CUP_TEXTURE_WIDTH, PRO_CUP_TEXTURE_HEIGHT);
  const data = image.data;

  for (let row = 0; row < PRO_CUP_TEXTURE_HEIGHT; row++) {
    const v = (row + 0.5) / PRO_CUP_TEXTURE_HEIGHT;
    const theta = v * Math.PI;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);

    for (let col = 0; col < PRO_CUP_TEXTURE_WIDTH; col++) {
      const u = (col + 0.5) / PRO_CUP_TEXTURE_WIDTH;
      const phi = u * Math.PI * 2;
      const nx = -Math.cos(phi) * sinTheta;
      const ny = cosTheta;
      const nz = Math.sin(phi) * sinTheta;

      const coverage = evaluateProCupDotCoverage(nx, ny, nz);
      const idx = (row * PRO_CUP_TEXTURE_WIDTH + col) * 4;
      data[idx] = Math.round(
        PRO_CUP_BASE_RGB[0] + (PRO_CUP_DOT_RGB[0] - PRO_CUP_BASE_RGB[0]) * coverage,
      );
      data[idx + 1] = Math.round(
        PRO_CUP_BASE_RGB[1] + (PRO_CUP_DOT_RGB[1] - PRO_CUP_BASE_RGB[1]) * coverage,
      );
      data[idx + 2] = Math.round(
        PRO_CUP_BASE_RGB[2] + (PRO_CUP_DOT_RGB[2] - PRO_CUP_BASE_RGB[2]) * coverage,
      );
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export class BallRenderer {
  public readonly group: THREE.Group;

  private readonly table: TableDimensions;
  private readonly sharedGeometry: THREE.SphereGeometry;
  private readonly materials = new Map<BallKind, THREE.MeshPhysicalMaterial>();
  private readonly meshes = new Map<number, THREE.Mesh>();
  private readonly dropController: BallDropController;
  private readonly proCupTexture: THREE.CanvasTexture;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  private cueBallStyle: CueBallStyle;
  private disposed = false;

  constructor(
    table: TableDimensions,
    pockets: readonly PocketDropZone[],
    initialCueBallStyle: CueBallStyle = "pro-cup",
  ) {
    this.table = table;
    this.cueBallStyle = initialCueBallStyle;
    this.group = new THREE.Group();
    this.group.name = "snooker-balls";

    this.sharedGeometry = new THREE.SphereGeometry(table.ballRadius, 36, 24);
    this.proCupTexture = createProCupTexture();
    this.dropController = new BallDropController(pockets);

    for (const [kind, color] of Object.entries(BALL_COLORS) as [BallKind, number][]) {
      const isCue = kind === "cue";
      const material = new THREE.MeshPhysicalMaterial({
        color: isCue && this.cueBallStyle === "pro-cup" ? 0xffffff : color,
        map: isCue && this.cueBallStyle === "pro-cup" ? this.proCupTexture : null,
        roughness: 0.14,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
      });
      this.materials.set(kind, material);
    }
  }

  public getCueBallStyle(): CueBallStyle {
    return this.cueBallStyle;
  }

  public setCueBallStyle(style: CueBallStyle): void {
    if (this.disposed || this.cueBallStyle === style) {
      return;
    }
    this.cueBallStyle = style;
    const cueMat = this.materials.get("cue");
    if (!cueMat) {
      return;
    }
    if (style === "pro-cup") {
      cueMat.color.setHex(0xffffff);
      cueMat.map = this.proCupTexture;
    } else {
      cueMat.color.setHex(IVORY_HEX);
      cueMat.map = null;
    }
    cueMat.needsUpdate = true;
  }

  public resetDropState(): void {
    this.dropController.reset();
  }

  public sync(balls: readonly BallSnapshot[], dtSeconds: number): void {
    if (this.disposed) {
      return;
    }
    const transforms = this.dropController.sync(balls, dtSeconds, this.table);

    for (const ball of balls) {
      let mesh = this.meshes.get(ball.id);
      if (!mesh) {
        const material = this.materials.get(ball.kind);
        if (!material) {
          continue;
        }
        mesh = new THREE.Mesh(this.sharedGeometry, material);
        mesh.name = `ball-${ball.kind}-${ball.id}`;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.meshes.set(ball.id, mesh);
        this.group.add(mesh);
      }

      const transform = transforms.get(ball.id);
      if (!transform) {
        continue;
      }

      mesh.visible = transform.visible;
      if (transform.visible) {
        coreToWorld(transform.x, transform.y, this.table, transform.coreZ, this.tmpPos);
        mesh.position.copy(this.tmpPos);
        coreQuatToThree(transform.quat, this.tmpQuat);
        mesh.quaternion.copy(this.tmpQuat);
      }
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.dropController.reset();
    this.sharedGeometry.dispose();
    for (const material of this.materials.values()) {
      material.dispose();
    }
    this.materials.clear();
    this.proCupTexture.dispose();
    this.meshes.clear();
    this.group.clear();
  }
}
