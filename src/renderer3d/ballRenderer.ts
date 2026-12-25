import * as THREE from "three";
import type { BallKind, BallSnapshot, TableDimensions } from "../core/types";
import type { PocketDropZone } from "../core/pockets";
import { BallDropController } from "./ballDropState";
import { coreQuatToThree, coreToWorld } from "./coords";
import {
  DEFAULT_QUALITY_TIER,
  getQualityProfile,
  type QualityProfile,
} from "./qualityProfile";

export type CueBallStyle = "pro-cup" | "plain";

export const PRO_CUP_DOT_ANGULAR_RADIUS = 0.155;
const PRO_CUP_FEATHER_RADIANS = 0.014;
const PRO_CUP_TEXTURE_WIDTH = 1024;
const PRO_CUP_TEXTURE_HEIGHT = 512;

export const CONTACT_SHADOW_Y_METERS = 0.0007;
export const CONTACT_SHADOW_SIZE_RATIO = 2.05;
export const CONTACT_SHADOW_RENDER_ORDER = 6;
export const CONTACT_SHADOW_DROP_FADE_RATIO = 0.75;
const CONTACT_SHADOW_TEXTURE_SIZE = 128;

const IVORY_HEX = 0xf8f4e6;
const PRO_CUP_DOT_RGB = [0xd8, 0x19, 0x20] as const;
const PRO_CUP_BASE_RGB = [0xf8, 0xf4, 0xe6] as const;

const BALL_COLORS: Readonly<Record<BallKind, number>> = {
  cue: IVORY_HEX,
  red: 0xd81920,
  yellow: 0xf9ce16,
  green: 0x109c4c,
  brown: 0x763b16,
  blue: 0x166ef0,
  pink: 0xff8ab4,
  black: 0x14161c,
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

/**
 * Computes contact shadow opacity for a ball at core height `coreZ` (resting at `-ballRadius`).
 * Fades smoothly via quadratic curve to 0 as drop depth reaches `CONTACT_SHADOW_DROP_FADE_RATIO * ballRadius`.
 */
export function computeContactShadowAlpha(
  coreZ: number,
  ballRadius: number,
  visible: boolean,
  baseOpacity: number,
): number {
  if (
    !visible ||
    !Number.isFinite(coreZ) ||
    !Number.isFinite(ballRadius) ||
    ballRadius <= 0 ||
    !Number.isFinite(baseOpacity) ||
    baseOpacity <= 0
  ) {
    return 0;
  }
  const clampedBase = Math.min(1, baseOpacity);
  const dropDepth = coreZ - -ballRadius;
  if (dropDepth <= 0) {
    return clampedBase;
  }
  const fadeRange = ballRadius * CONTACT_SHADOW_DROP_FADE_RATIO;
  const u = Math.max(0, 1 - dropDepth / fadeRange);
  return clampedBase * (u * u);
}

function clampAnisotropy(requested: number, maxRendererAnisotropy: number): number {
  if (!Number.isFinite(maxRendererAnisotropy) || maxRendererAnisotropy < 1) {
    return 1;
  }
  if (!Number.isFinite(requested) || requested < 1) {
    return 1;
  }
  return Math.max(1, Math.min(requested, maxRendererAnisotropy));
}

function createProCupTexture(anisotropy: number): THREE.CanvasTexture {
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
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = CONTACT_SHADOW_TEXTURE_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to acquire 2D canvas context for ball contact shadow texture");
  }

  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, "rgba(2, 16, 9, 0.86)");
  grad.addColorStop(0.22, "rgba(2, 16, 9, 0.52)");
  grad.addColorStop(0.48, "rgba(2, 16, 9, 0.16)");
  grad.addColorStop(0.74, "rgba(2, 16, 9, 0.03)");
  grad.addColorStop(1.0, "rgba(2, 16, 9, 0.0)");

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

interface BallRenderEntry {
  readonly mesh: THREE.Mesh;
  readonly shadowMesh: THREE.Mesh;
  readonly shadowMaterial: THREE.MeshBasicMaterial;
  lastCoreZ: number;
  lastVisible: boolean;
}

export class BallRenderer {
  public readonly group: THREE.Group;

  private readonly table: TableDimensions;
  private readonly sharedGeometry: THREE.SphereGeometry;
  private readonly contactShadowGeometry: THREE.PlaneGeometry;
  private readonly contactShadowTexture: THREE.CanvasTexture;
  private readonly materials = new Map<BallKind, THREE.MeshPhysicalMaterial>();
  private readonly entries = new Map<number, BallRenderEntry>();
  private readonly dropController: BallDropController;
  private readonly proCupTexture: THREE.CanvasTexture;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  private cueBallStyle: CueBallStyle;
  private quality: QualityProfile;
  private maxRendererAnisotropy: number;
  private disposed = false;

  constructor(
    table: TableDimensions,
    pockets: readonly PocketDropZone[],
    initialCueBallStyle: CueBallStyle = "pro-cup",
    initialQuality?: QualityProfile,
    maxRendererAnisotropy = 16,
  ) {
    this.table = table;
    this.cueBallStyle = initialCueBallStyle;
    this.quality = initialQuality ?? getQualityProfile(DEFAULT_QUALITY_TIER);
    this.maxRendererAnisotropy = Math.max(1, maxRendererAnisotropy);
    this.group = new THREE.Group();
    this.group.name = "snooker-balls";

    this.sharedGeometry = new THREE.SphereGeometry(table.ballRadius, 64, 48);
    const shadowSize = table.ballRadius * CONTACT_SHADOW_SIZE_RATIO;
    this.contactShadowGeometry = new THREE.PlaneGeometry(shadowSize, shadowSize);
    this.contactShadowGeometry.rotateX(-Math.PI * 0.5);

    this.proCupTexture = createProCupTexture(
      clampAnisotropy(this.quality.cueBallAnisotropy, this.maxRendererAnisotropy),
    );
    this.contactShadowTexture = createContactShadowTexture();
    this.dropController = new BallDropController(pockets);

    for (const [kind, color] of Object.entries(BALL_COLORS) as [BallKind, number][]) {
      const isCue = kind === "cue";
      const material = new THREE.MeshPhysicalMaterial({
        color: isCue && this.cueBallStyle === "pro-cup" ? 0xffffff : color,
        map: isCue && this.cueBallStyle === "pro-cup" ? this.proCupTexture : null,
        roughness: 0.06,
        metalness: 0.0,
        ior: 1.56,
        reflectivity: 0.9,
        clearcoat: this.quality.ballClearcoat,
        clearcoatRoughness: this.quality.ballClearcoatRoughness,
        envMapIntensity: 1.45 * this.quality.envMapIntensity,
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

  public applyQuality(profile: QualityProfile, maxRendererAnisotropy?: number): void {
    if (this.disposed) {
      return;
    }
    this.quality = profile;
    if (maxRendererAnisotropy !== undefined && Number.isFinite(maxRendererAnisotropy)) {
      this.maxRendererAnisotropy = Math.max(1, maxRendererAnisotropy);
    }

    const envIntensity = 1.45 * profile.envMapIntensity;
    for (const material of this.materials.values()) {
      material.clearcoat = profile.ballClearcoat;
      material.clearcoatRoughness = profile.ballClearcoatRoughness;
      material.envMapIntensity = envIntensity;
    }

    const targetAniso = clampAnisotropy(
      profile.cueBallAnisotropy,
      this.maxRendererAnisotropy,
    );
    if (this.proCupTexture.anisotropy !== targetAniso) {
      this.proCupTexture.anisotropy = targetAniso;
      this.proCupTexture.needsUpdate = true;
    }

    const baseOpacity = profile.contactShadowEnabled ? profile.contactShadowOpacity : 0;
    for (const entry of this.entries.values()) {
      const alpha = computeContactShadowAlpha(
        entry.lastCoreZ,
        this.table.ballRadius,
        entry.lastVisible,
        baseOpacity,
      );
      entry.shadowMesh.visible = alpha > 1e-3;
      entry.shadowMaterial.opacity = alpha;
    }
  }

  public resetDropState(): void {
    this.dropController.reset();
  }

  public sync(balls: readonly BallSnapshot[], dtSeconds: number): void {
    if (this.disposed) {
      return;
    }
    const transforms = this.dropController.sync(balls, dtSeconds, this.table);
    const baseOpacity = this.quality.contactShadowEnabled
      ? this.quality.contactShadowOpacity
      : 0;

    for (const ball of balls) {
      let entry = this.entries.get(ball.id);
      if (!entry) {
        const material = this.materials.get(ball.kind);
        if (!material) {
          continue;
        }
        const mesh = new THREE.Mesh(this.sharedGeometry, material);
        mesh.name = `ball-${ball.kind}-${ball.id}`;
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        const shadowMaterial = new THREE.MeshBasicMaterial({
          color: 0xffffff,
          map: this.contactShadowTexture,
          transparent: true,
          opacity: baseOpacity,
          depthWrite: false,
        });
        const shadowMesh = new THREE.Mesh(this.contactShadowGeometry, shadowMaterial);
        shadowMesh.name = `contact-shadow-${ball.kind}-${ball.id}`;
        shadowMesh.renderOrder = CONTACT_SHADOW_RENDER_ORDER;
        shadowMesh.castShadow = false;
        shadowMesh.receiveShadow = false;

        entry = {
          mesh,
          shadowMesh,
          shadowMaterial,
          lastCoreZ: -this.table.ballRadius,
          lastVisible: false,
        };
        this.entries.set(ball.id, entry);
        this.group.add(shadowMesh);
        this.group.add(mesh);
      }

      const transform = transforms.get(ball.id);
      if (!transform) {
        continue;
      }

      entry.lastCoreZ = transform.coreZ;
      entry.lastVisible = transform.visible;

      entry.mesh.visible = transform.visible;
      if (transform.visible) {
        coreToWorld(transform.x, transform.y, this.table, transform.coreZ, this.tmpPos);
        entry.mesh.position.copy(this.tmpPos);
        coreQuatToThree(transform.quat, this.tmpQuat);
        entry.mesh.quaternion.copy(this.tmpQuat);

        coreToWorld(
          transform.x,
          transform.y,
          this.table,
          -CONTACT_SHADOW_Y_METERS,
          this.tmpPos,
        );
        entry.shadowMesh.position.copy(this.tmpPos);
      }

      const shadowAlpha = computeContactShadowAlpha(
        transform.coreZ,
        this.table.ballRadius,
        transform.visible,
        baseOpacity,
      );
      entry.shadowMesh.visible = shadowAlpha > 1e-3;
      entry.shadowMaterial.opacity = shadowAlpha;
    }
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.dropController.reset();
    this.sharedGeometry.dispose();
    this.contactShadowGeometry.dispose();
    for (const material of this.materials.values()) {
      material.dispose();
    }
    this.materials.clear();
    for (const entry of this.entries.values()) {
      entry.shadowMaterial.dispose();
    }
    this.entries.clear();
    this.proCupTexture.dispose();
    this.contactShadowTexture.dispose();
    this.group.clear();
  }
}
