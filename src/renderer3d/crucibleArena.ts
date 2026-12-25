import * as THREE from "three";
import {
  DEFAULT_QUALITY_TIER,
  getQualityProfile,
  type QualityProfile,
} from "./qualityProfile";
import { clampAniso } from "./tableTextures";

export const CRUCIBLE_FLOOR_Y = -0.82;

const BARRIER_HALF_X = 4.6;
const BARRIER_HALF_Z = 3.5;
const BARRIER_TOP_Y = 0.18;
const BARRIER_HEIGHT = BARRIER_TOP_Y - CRUCIBLE_FLOOR_Y; // 1.00m
const BARRIER_THICKNESS = 0.08;

const TIER_ELEVATIONS: readonly number[] = [-0.42, 0.08, 0.58, 1.08];
const TIER_DEPTH = 0.95; // 4 * 0.95 = 3.80m -> halfX: 4.6..8.4, halfZ: 3.5..7.3

const WALL_HALF_X = 9.6;
const WALL_HALF_Z = 8.5;
const WALL_TOP_Y = 3.4;
const WALL_HEIGHT = WALL_TOP_Y - CRUCIBLE_FLOOR_Y; // 4.22m

export interface BuiltCrucibleArena {
  readonly group: THREE.Group;
  applyQuality(profile: QualityProfile, maxRendererAnisotropy?: number): void;
  dispose(): void;
}

// ===== Deterministic hash & value helpers (zero Math.random) =====

function hash2D(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

// ===== Deterministic procedural Canvas textures (Node-safe) =====

/**
 * 1024x128 sponsorship / arena barrier texture:
 * deep burgundy-charcoal velvet ground, muted antique gold double borders,
 * and understated classic serif typography.
 */
function createBarrierBannerTexture(anisotropy: number): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const width = 1024;
  const height = 128;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  // Deep burgundy to charcoal velvet vertical gradient
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, "#1c090e");
  bgGrad.addColorStop(0.28, "#2a0e16");
  bgGrad.addColorStop(0.72, "#220b12");
  bgGrad.addColorStop(1, "#12070a");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle horizontal spotlight vignette (brighter slightly near center)
  const radGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.48,
    height * 0.3,
    width * 0.5,
    height * 0.5,
    width * 0.52,
  );
  radGrad.addColorStop(0, "rgba(110, 42, 52, 0.22)");
  radGrad.addColorStop(0.55, "rgba(38, 12, 18, 0.08)");
  radGrad.addColorStop(1, "rgba(5, 3, 5, 0.48)");
  ctx.fillStyle = radGrad;
  ctx.fillRect(0, 0, width, height);

  // Deterministic fine velvet weave grain
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const grain = (hash2D(x, y, 71) - 0.5) * 9;
      const weave = ((x + y) & 1) === 0 ? 1.5 : -1.5;
      const idx = (y * width + x) * 4;
      data[idx] = clampByte(data[idx] + grain + weave);
      data[idx + 1] = clampByte(data[idx + 1] + grain * 0.65 + weave * 0.5);
      data[idx + 2] = clampByte(data[idx + 2] + grain * 0.7 + weave * 0.5);
    }
  }
  ctx.putImageData(imgData, 0, 0);

  // Antique gold double hairline borders
  ctx.strokeStyle = "rgba(164, 130, 74, 0.62)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 11);
  ctx.lineTo(width, 11);
  ctx.moveTo(0, height - 11);
  ctx.lineTo(width, height - 11);
  ctx.stroke();

  ctx.strokeStyle = "rgba(128, 98, 52, 0.38)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 17);
  ctx.lineTo(width, 17);
  ctx.moveTo(0, height - 17);
  ctx.lineTo(width, height - 17);
  ctx.stroke();

  // Subtle side decorative corner flourishes
  ctx.fillStyle = "rgba(156, 122, 68, 0.38)";
  ctx.fillRect(28, 30, 2, height - 60);
  ctx.fillRect(width - 30, 30, 2, height - 60);
  ctx.beginPath();
  ctx.arc(46, height * 0.5, 3, 0, Math.PI * 2);
  ctx.arc(width - 46, height * 0.5, 3, 0, Math.PI * 2);
  ctx.fill();

  // Low-contrast classic serif championship inscription
  ctx.font = '500 28px Georgia, "Times New Roman", serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(10, 4, 6, 0.55)";
  ctx.fillText("THE CRUCIBLE  ·  WORLD SNOOKER CHAMPIONSHIP", width * 0.5, height * 0.5 + 1.5);
  ctx.fillStyle = "rgba(196, 168, 114, 0.68)";
  ctx.fillText("THE CRUCIBLE  ·  WORLD SNOOKER CHAMPIONSHIP", width * 0.5, height * 0.5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 512x256 dark pleated theatre velvet curtain texture (seamless horizontal repeat).
 */
function createVelvetCurtainTexture(anisotropy: number): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const width = 512;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  const imgData = ctx.createImageData(width, height);
  const data = imgData.data;

  for (let y = 0; y < height; y++) {
    const v = y / height;
    // Slight darkening toward top & bottom so walls blend gracefully into dark background
    const verticalShade = 0.62 + 0.38 * Math.sin(v * Math.PI);
    const hemDarken = v < 0.08 ? 0.55 + (v / 0.08) * 0.45 : v > 0.88 ? 1 - ((v - 0.88) / 0.12) * 0.45 : 1.0;

    for (let x = 0; x < width; x++) {
      const u = x / width;
      const tau = Math.PI * 2;
      // Seamless multi-harmonic vertical velvet pleats
      const foldPrimary = 0.5 + 0.5 * Math.sin(u * tau * 8);
      const foldSecondary = 0.5 + 0.5 * Math.sin(u * tau * 16 + 0.9);
      const foldWave = 0.5 + 0.5 * Math.sin(u * tau * 4 + v * 0.6);

      const pleat = Math.pow(foldPrimary, 1.35) * 0.68 + foldSecondary * 0.22 + foldWave * 0.1;
      const grain = (hash2D(x, y, 211) - 0.5) * 5;

      // Deep charcoal-navy blended with subtle Crucible burgundy undertones
      const baseR = 14 + pleat * 20;
      const baseG = 12 + pleat * 13;
      const baseB = 18 + pleat * 17;

      const shade = verticalShade * hemDarken;
      const idx = (y * width + x) * 4;
      data[idx] = clampByte(baseR * shade + grain);
      data[idx + 1] = clampByte(baseG * shade + grain * 0.8);
      data[idx + 2] = clampByte(baseB * shade + grain);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 128x128 soft warm-amber radial glow texture for theatre wall sconces (zero real-time lights).
 */
function createSconceGlowTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    2,
    size * 0.5,
    size * 0.5,
    size * 0.48,
  );
  grad.addColorStop(0, "rgba(255, 198, 122, 0.92)");
  grad.addColorStop(0.22, "rgba(220, 146, 68, 0.46)");
  grad.addColorStop(0.55, "rgba(130, 74, 28, 0.14)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// ===== Helper builders =====

function buildPlayerArmchairGroup(
  leatherMat: THREE.Material,
  woodMat: THREE.Material,
  name: string,
): THREE.Group {
  const chair = new THREE.Group();
  chair.name = name;

  // Base plinth touching local Y = 0
  const plinthGeo = new THREE.BoxGeometry(0.68, 0.12, 0.66);
  const plinth = new THREE.Mesh(plinthGeo, woodMat);
  plinth.position.set(0, 0.06, 0);
  plinth.receiveShadow = true;
  chair.add(plinth);

  // Lower seat body
  const baseGeo = new THREE.BoxGeometry(0.66, 0.24, 0.62);
  const base = new THREE.Mesh(baseGeo, leatherMat);
  base.position.set(0, 0.24, 0.02);
  base.receiveShadow = true;
  chair.add(base);

  // Plush seat cushion
  const cushionGeo = new THREE.BoxGeometry(0.52, 0.12, 0.56);
  const cushion = new THREE.Mesh(cushionGeo, leatherMat);
  cushion.position.set(0, 0.41, 0.05);
  cushion.receiveShadow = true;
  chair.add(cushion);

  // Reclined leather backrest (+Z is front, -Z is rear)
  const backGeo = new THREE.BoxGeometry(0.66, 0.52, 0.14);
  const back = new THREE.Mesh(backGeo, leatherMat);
  back.position.set(0, 0.62, -0.23);
  back.rotation.x = -0.17;
  back.receiveShadow = true;
  chair.add(back);

  // Soft headrest roll along top edge
  const headRollGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.58, 16);
  headRollGeo.rotateZ(Math.PI * 0.5);
  const headRoll = new THREE.Mesh(headRollGeo, leatherMat);
  headRoll.position.set(0, 0.85, -0.27);
  headRoll.receiveShadow = true;
  chair.add(headRoll);

  // Left and right armrests with side panels
  const sideGeo = new THREE.BoxGeometry(0.11, 0.42, 0.62);
  const armCapGeo = new THREE.BoxGeometry(0.14, 0.08, 0.64);
  for (const sign of [-1, 1]) {
    const side = new THREE.Mesh(sideGeo, leatherMat);
    side.position.set(sign * 0.31, 0.36, 0.02);
    side.receiveShadow = true;
    chair.add(side);

    const cap = new THREE.Mesh(armCapGeo, leatherMat);
    cap.position.set(sign * 0.315, 0.59, 0.03);
    cap.receiveShadow = true;
    chair.add(cap);
  }

  return chair;
}

function buildSideTableWithGlass(
  woodMat: THREE.Material,
  glassMat: THREE.Material,
  waterMat: THREE.Material,
  detailTarget: THREE.Object3D[],
  name: string,
): THREE.Group {
  const tableGroup = new THREE.Group();
  tableGroup.name = name;

  // Foot disc touching local Y = 0
  const footGeo = new THREE.CylinderGeometry(0.15, 0.165, 0.028, 24);
  const foot = new THREE.Mesh(footGeo, woodMat);
  foot.position.y = 0.014;
  foot.receiveShadow = true;
  tableGroup.add(foot);

  // Center pedestal stem
  const stemGeo = new THREE.CylinderGeometry(0.028, 0.036, 0.44, 16);
  const stem = new THREE.Mesh(stemGeo, woodMat);
  stem.position.y = 0.245;
  stem.receiveShadow = true;
  tableGroup.add(stem);

  // Round mahogany tabletop
  const topGeo = new THREE.CylinderGeometry(0.20, 0.19, 0.028, 28);
  const top = new THREE.Mesh(topGeo, woodMat);
  top.position.y = 0.478;
  top.receiveShadow = true;
  tableGroup.add(top);

  // Minimalist glass water tumbler outline (toggled in performance tier)
  const glassGeo = new THREE.CylinderGeometry(0.034, 0.027, 0.105, 18, 1, true);
  const glass = new THREE.Mesh(glassGeo, glassMat);
  glass.name = `${name}-glass`;
  glass.position.set(0.03, 0.492 + 0.0525, -0.02);
  tableGroup.add(glass);
  detailTarget.push(glass);

  const waterGeo = new THREE.CylinderGeometry(0.030, 0.026, 0.062, 16);
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.name = `${name}-water`;
  water.position.set(0.03, 0.492 + 0.032, -0.02);
  tableGroup.add(water);
  detailTarget.push(water);

  const rimGeo = new THREE.TorusGeometry(0.034, 0.0022, 8, 20);
  rimGeo.rotateX(Math.PI * 0.5);
  const rim = new THREE.Mesh(rimGeo, glassMat);
  rim.name = `${name}-glass-rim`;
  rim.position.set(0.03, 0.492 + 0.104, -0.02);
  tableGroup.add(rim);
  detailTarget.push(rim);

  return tableGroup;
}

interface SeatPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

function generateCrucibleSeatPlacements(): SeatPlacement[] {
  const seats: SeatPlacement[] = [];

  // Long sides (+Z / -Z): facing inward along Z toward table center
  const longSideCounts: readonly number[] = [13, 15, 17, 19];
  const longSideSpacing = 0.65;

  // Short sides (+X / -X): facing inward along X toward table center
  const shortSideConfigs: readonly { readonly count: number; readonly spacing: number }[] = [
    { count: 8, spacing: 0.70 },
    { count: 10, spacing: 0.70 },
    { count: 10, spacing: 0.72 },
    { count: 12, spacing: 0.76 },
  ];

  for (let tier = 0; tier < TIER_ELEVATIONS.length; tier++) {
    const tierY = TIER_ELEVATIONS[tier];
    const centerOffsetZ = BARRIER_HALF_Z + (tier + 0.58) * TIER_DEPTH;
    const centerOffsetX = BARRIER_HALF_X + (tier + 0.58) * TIER_DEPTH;

    const longCount = longSideCounts[tier];
    const halfSpanX = (longCount - 1) * 0.5 * longSideSpacing;
    for (const zSign of [-1, 1]) {
      for (let i = 0; i < longCount; i++) {
        seats.push({
          x: -halfSpanX + i * longSideSpacing,
          y: tierY,
          z: zSign * centerOffsetZ,
        });
      }
    }

    const { count: shortCount, spacing: shortSpacing } = shortSideConfigs[tier];
    const halfSpanZ = (shortCount - 1) * 0.5 * shortSpacing;
    for (const xSign of [-1, 1]) {
      for (let i = 0; i < shortCount; i++) {
        seats.push({
          x: xSign * centerOffsetX,
          y: tierY,
          z: -halfSpanZ + i * shortSpacing,
        });
      }
    }
  }

  // Total: (13+15+17+19)*2 + (8+10+10+12)*2 = 128 + 80 = 208 seats
  return seats;
}

// ===== Main builder =====

/**
 * Builds the procedural 3D Crucible Theatre arena surrounding the snooker table:
 * - ZERO real-time lights (strictly emissive / MeshBasicMaterial accents)
 * - ZERO ceiling/beams over the clear play zone |X|<3.4, |Z|<2.4, Y>0.06
 * - ZERO external images, ZERO Math.random()
 * - Node/Vitest safe (canvas helpers return null when document is undefined)
 */
export function buildCrucibleArena(
  initialQuality?: QualityProfile,
  maxRendererAnisotropy = 4,
): BuiltCrucibleArena {
  const quality = initialQuality ?? getQualityProfile(DEFAULT_QUALITY_TIER);
  let activeMaxAniso = Math.max(1, maxRendererAnisotropy);
  const initialAniso = clampAniso(quality.maxAnisotropy, activeMaxAniso);

  const group = new THREE.Group();
  group.name = "crucible-theatre-arena";

  const detailObjects: THREE.Object3D[] = [];

  // ----- Procedural textures -----
  const bannerTex = createBarrierBannerTexture(initialAniso);
  const curtainTex = createVelvetCurtainTexture(initialAniso);
  const sconceGlowTex = createSconceGlowTexture();

  // ----- Shared materials (zero real-time lights) -----
  const outerFloorMat = new THREE.MeshStandardMaterial({
    color: 0x07080a,
    roughness: 0.98,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  const barrierOuterMat = new THREE.MeshStandardMaterial({
    color: 0x111216,
    roughness: 0.88,
    metalness: 0.06,
    envMapIntensity: 0.2 * quality.envMapIntensity,
  });

  const barrierBannerMat = new THREE.MeshStandardMaterial({
    color: bannerTex ? 0xffffff : 0x260c14,
    map: bannerTex,
    roughness: 0.84,
    metalness: 0.05,
    envMapIntensity: 0.22 * quality.envMapIntensity,
  });

  const mahoganyTrimMat = new THREE.MeshStandardMaterial({
    color: 0x3a1c12,
    roughness: 0.42,
    metalness: 0.08,
    envMapIntensity: 0.52 * quality.envMapIntensity,
  });

  const brassAccentMat = new THREE.MeshStandardMaterial({
    color: 0x7b5d2e,
    roughness: 0.36,
    metalness: 0.72,
    envMapIntensity: 0.7 * quality.envMapIntensity,
  });

  const riserMat = new THREE.MeshStandardMaterial({
    color: 0x0c0e12,
    roughness: 0.95,
    metalness: 0.02,
    envMapIntensity: 0.18 * quality.envMapIntensity,
  });

  const stepLightMat = new THREE.MeshBasicMaterial({
    color: 0x6b4b26,
  });

  const seatMat = new THREE.MeshStandardMaterial({
    color: 0x2c0e15,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.25 * quality.envMapIntensity,
  });

  const playerLeatherMat = new THREE.MeshStandardMaterial({
    color: 0x1c1412,
    roughness: 0.56,
    metalness: 0.04,
    envMapIntensity: 0.45 * quality.envMapIntensity,
  });

  const sideTableWoodMat = new THREE.MeshStandardMaterial({
    color: 0x2c160f,
    roughness: 0.46,
    metalness: 0.05,
    envMapIntensity: 0.48 * quality.envMapIntensity,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xcfdce0,
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x9ab8c4,
    roughness: 0.18,
    metalness: 0.0,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });

  const curtainMat = new THREE.MeshStandardMaterial({
    color: curtainTex ? 0xffffff : 0x141016,
    map: curtainTex,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.14 * quality.envMapIntensity,
  });

  const pilasterMat = new THREE.MeshStandardMaterial({
    color: 0x24140e,
    roughness: 0.58,
    metalness: 0.06,
    envMapIntensity: 0.35 * quality.envMapIntensity,
  });

  const sconceGlowMat = new THREE.MeshBasicMaterial({
    map: sconceGlowTex,
    color: 0xffb866,
    transparent: true,
    opacity: 0.46,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // ===== 0. Deep dark theatre sub-floor (just below table carpet at -0.820m) =====
  const outerFloorGeo = new THREE.PlaneGeometry(WALL_HALF_X * 2 + 0.4, WALL_HALF_Z * 2 + 0.4);
  const outerFloor = new THREE.Mesh(outerFloorGeo, outerFloorMat);
  outerFloor.name = "crucible-sub-floor";
  outerFloor.rotation.x = -Math.PI * 0.5;
  outerFloor.position.y = CRUCIBLE_FLOOR_Y - 0.006;
  outerFloor.renderOrder = -3;
  outerFloor.receiveShadow = true;
  group.add(outerFloor);

  // ===== 1. Low arena barrier & sponsorship hoardings (halfX=4.6, halfZ=3.5, Y=-0.82..+0.18) =====
  const barrierGroup = new THREE.Group();
  barrierGroup.name = "crucible-barrier-ring";
  const barrierCenterY = CRUCIBLE_FLOOR_Y + BARRIER_HEIGHT * 0.5;
  const trimHeight = 0.036;
  const trimWidth = 0.115;

  const longLen = BARRIER_HALF_X * 2 + BARRIER_THICKNESS;
  const shortLen = BARRIER_HALF_Z * 2 + BARRIER_THICKNESS;

  const longWallGeo = new THREE.BoxGeometry(longLen, BARRIER_HEIGHT, BARRIER_THICKNESS);
  const shortWallGeo = new THREE.BoxGeometry(BARRIER_THICKNESS, BARRIER_HEIGHT, shortLen);
  const longTrimGeo = new THREE.BoxGeometry(longLen + 0.04, trimHeight, trimWidth);
  const shortTrimGeo = new THREE.BoxGeometry(trimWidth, trimHeight, shortLen + 0.04);
  const bannerLongGeo = new THREE.PlaneGeometry(BARRIER_HALF_X * 2 - 0.24, 0.56);
  const bannerShortGeo = new THREE.PlaneGeometry(BARRIER_HALF_Z * 2 - 0.24, 0.56);

  // North (-Z) and South (+Z) barriers
  for (const zSign of [-1, 1]) {
    const wall = new THREE.Mesh(longWallGeo, barrierOuterMat);
    wall.name = zSign < 0 ? "crucible-barrier-north" : "crucible-barrier-south";
    wall.position.set(0, barrierCenterY, zSign * (BARRIER_HALF_Z + BARRIER_THICKNESS * 0.5));
    wall.receiveShadow = true;
    barrierGroup.add(wall);

    const trim = new THREE.Mesh(longTrimGeo, mahoganyTrimMat);
    trim.name = zSign < 0 ? "crucible-barrier-trim-north" : "crucible-barrier-trim-south";
    trim.position.set(0, BARRIER_TOP_Y + trimHeight * 0.5, zSign * (BARRIER_HALF_Z + BARRIER_THICKNESS * 0.5));
    trim.receiveShadow = true;
    barrierGroup.add(trim);

    // Inner-facing championship banner
    const banner = new THREE.Mesh(bannerLongGeo, barrierBannerMat);
    banner.name = zSign < 0 ? "crucible-banner-north" : "crucible-banner-south";
    banner.position.set(0, barrierCenterY + 0.14, zSign * (BARRIER_HALF_Z - 0.004));
    banner.rotation.y = zSign < 0 ? 0 : Math.PI;
    banner.receiveShadow = true;
    barrierGroup.add(banner);
  }

  // West (-X, baulk end) and East (+X, top end) barriers
  for (const xSign of [-1, 1]) {
    const wall = new THREE.Mesh(shortWallGeo, barrierOuterMat);
    wall.name = xSign < 0 ? "crucible-barrier-west" : "crucible-barrier-east";
    wall.position.set(xSign * (BARRIER_HALF_X + BARRIER_THICKNESS * 0.5), barrierCenterY, 0);
    wall.receiveShadow = true;
    barrierGroup.add(wall);

    const trim = new THREE.Mesh(shortTrimGeo, mahoganyTrimMat);
    trim.name = xSign < 0 ? "crucible-barrier-trim-west" : "crucible-barrier-trim-east";
    trim.position.set(xSign * (BARRIER_HALF_X + BARRIER_THICKNESS * 0.5), BARRIER_TOP_Y + trimHeight * 0.5, 0);
    trim.receiveShadow = true;
    barrierGroup.add(trim);

    const banner = new THREE.Mesh(bannerShortGeo, barrierBannerMat);
    banner.name = xSign < 0 ? "crucible-banner-west" : "crucible-banner-east";
    banner.position.set(xSign * (BARRIER_HALF_X - 0.004), barrierCenterY + 0.14, 0);
    banner.rotation.y = xSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    banner.receiveShadow = true;
    barrierGroup.add(banner);
  }

  // Corner mahogany posts with subtle brass caps
  const postGeo = new THREE.BoxGeometry(0.14, BARRIER_HEIGHT + 0.06, 0.14);
  const capGeo = new THREE.BoxGeometry(0.155, 0.018, 0.155);
  for (const xSign of [-1, 1]) {
    for (const zSign of [-1, 1]) {
      const px = xSign * (BARRIER_HALF_X + BARRIER_THICKNESS * 0.5);
      const pz = zSign * (BARRIER_HALF_Z + BARRIER_THICKNESS * 0.5);

      const post = new THREE.Mesh(postGeo, mahoganyTrimMat);
      post.position.set(px, barrierCenterY + 0.03, pz);
      post.receiveShadow = true;
      barrierGroup.add(post);

      const cap = new THREE.Mesh(capGeo, brassAccentMat);
      cap.position.set(px, BARRIER_TOP_Y + 0.068, pz);
      barrierGroup.add(cap);
      detailObjects.push(cap);
    }
  }

  group.add(barrierGroup);

  // ===== 2. Four-tier Crucible stepped seating risers + warm amber aisle step strips =====
  const risersGroup = new THREE.Group();
  risersGroup.name = "crucible-tiered-risers";

  for (let i = 0; i < TIER_ELEVATIONS.length; i++) {
    const topY = TIER_ELEVATIONS[i];
    const bottomY = CRUCIBLE_FLOOR_Y;
    const h = topY - bottomY;
    const centerY = bottomY + h * 0.5;

    const innerX = BARRIER_HALF_X + i * TIER_DEPTH;
    const outerX = innerX + TIER_DEPTH;
    const innerZ = BARRIER_HALF_Z + i * TIER_DEPTH;

    // North & South full-width slabs
    const nsSlabGeo = new THREE.BoxGeometry(outerX * 2, h, TIER_DEPTH);
    for (const zSign of [-1, 1]) {
      const slab = new THREE.Mesh(nsSlabGeo, riserMat);
      slab.name = `crucible-riser-t${i}-z${zSign < 0 ? "n" : "s"}`;
      slab.position.set(0, centerY, zSign * (innerZ + TIER_DEPTH * 0.5));
      slab.receiveShadow = true;
      risersGroup.add(slab);
    }

    // West & East slabs tucked seamlessly between N & S slabs
    const weSlabGeo = new THREE.BoxGeometry(TIER_DEPTH, h, innerZ * 2);
    for (const xSign of [-1, 1]) {
      const slab = new THREE.Mesh(weSlabGeo, riserMat);
      slab.name = `crucible-riser-t${i}-x${xSign < 0 ? "w" : "e"}`;
      slab.position.set(xSign * (innerX + TIER_DEPTH * 0.5), centerY, 0);
      slab.receiveShadow = true;
      risersGroup.add(slab);
    }

    // Thin warm-amber step edge strip (1.2cm wide, MeshBasicMaterial, zero real-time lights)
    const stripSize = 0.012;
    const stripY = topY - stripSize * 0.4;
    const nsStripGeo = new THREE.BoxGeometry(innerX * 2 + 0.02, stripSize, stripSize);
    const weStripGeo = new THREE.BoxGeometry(stripSize, stripSize, innerZ * 2 + 0.02);

    for (const zSign of [-1, 1]) {
      const strip = new THREE.Mesh(nsStripGeo, stepLightMat);
      strip.name = `crucible-step-light-t${i}-z${zSign < 0 ? "n" : "s"}`;
      strip.position.set(0, stripY, zSign * (innerZ - 0.004));
      risersGroup.add(strip);
    }
    for (const xSign of [-1, 1]) {
      const strip = new THREE.Mesh(weStripGeo, stepLightMat);
      strip.name = `crucible-step-light-t${i}-x${xSign < 0 ? "w" : "e"}`;
      strip.position.set(xSign * (innerX - 0.004), stripY, 0);
      risersGroup.add(strip);
    }
  }
  group.add(risersGroup);

  // ===== 3. Instanced deep-burgundy velvet theatre seats (strictly 2 Draw Calls) =====
  const seatPlacements = generateCrucibleSeatPlacements();
  const seatCount = seatPlacements.length;

  const seatGeo = new THREE.BoxGeometry(0.48, 0.36, 0.42);
  const backGeo = new THREE.BoxGeometry(0.48, 0.48, 0.09);

  const seatInstanced = new THREE.InstancedMesh(seatGeo, seatMat, seatCount);
  seatInstanced.name = "crucible-seat-instanced";
  seatInstanced.receiveShadow = true;
  seatInstanced.castShadow = false;

  const backInstanced = new THREE.InstancedMesh(backGeo, seatMat, seatCount);
  backInstanced.name = "crucible-back-instanced";
  backInstanced.receiveShadow = true;
  backInstanced.castShadow = false;

  const chairDummy = new THREE.Object3D();
  const seatLocalMat = new THREE.Matrix4().makeTranslation(0, 0.18, 0.04);
  const backLocalRot = new THREE.Matrix4().makeRotationX(-0.14);
  const backLocalTrans = new THREE.Matrix4().makeTranslation(0, 0.56, -0.17);
  const backLocalMat = new THREE.Matrix4().multiplyMatrices(backLocalTrans, backLocalRot);
  const finalMat = new THREE.Matrix4();

  for (let i = 0; i < seatCount; i++) {
    const p = seatPlacements[i];
    chairDummy.position.set(p.x, p.y, p.z);
    // Object3D.lookAt orients local +Z toward table center (0, tierY, 0)
    chairDummy.lookAt(0, p.y, 0);
    chairDummy.updateMatrix();

    finalMat.multiplyMatrices(chairDummy.matrix, seatLocalMat);
    seatInstanced.setMatrixAt(i, finalMat);

    finalMat.multiplyMatrices(chairDummy.matrix, backLocalMat);
    backInstanced.setMatrixAt(i, finalMat);
  }
  seatInstanced.instanceMatrix.needsUpdate = true;
  backInstanced.instanceMatrix.needsUpdate = true;

  group.add(seatInstanced);
  group.add(backInstanced);

  // ===== 4. Crucible player seating corners (baulk-end left & right, X=-3.75, Z=±2.55, Y=-0.82) =====
  const playersGroup = new THREE.Group();
  playersGroup.name = "crucible-player-corners";

  for (const zSign of [-1, 1]) {
    const chair = buildPlayerArmchairGroup(
      playerLeatherMat,
      sideTableWoodMat,
      zSign < 0 ? "crucible-player-chair-left" : "crucible-player-chair-right",
    );
    chair.position.set(-3.75, CRUCIBLE_FLOOR_Y, zSign * 2.55);
    // Face diagonally inward toward the table (~±35 deg from +X)
    const yawDeg = zSign < 0 ? 55 : 125;
    chair.rotation.y = THREE.MathUtils.degToRad(yawDeg);
    playersGroup.add(chair);

    const sideTable = buildSideTableWithGlass(
      sideTableWoodMat,
      glassMat,
      waterMat,
      detailObjects,
      zSign < 0 ? "crucible-player-table-left" : "crucible-player-table-right",
    );
    sideTable.position.set(-3.72, CRUCIBLE_FLOOR_Y, zSign * 3.12);
    playersGroup.add(sideTable);
  }
  group.add(playersGroup);

  // ===== 5. Outer pleated velvet curtain walls, walnut pilasters & soft sconce glows (open top) =====
  const wallsGroup = new THREE.Group();
  wallsGroup.name = "crucible-theatre-walls";

  const wallCenterY = CRUCIBLE_FLOOR_Y + WALL_HEIGHT * 0.5;
  const nsWallGeo = new THREE.PlaneGeometry(WALL_HALF_X * 2, WALL_HEIGHT);
  const weWallGeo = new THREE.PlaneGeometry(WALL_HALF_Z * 2, WALL_HEIGHT);

  const nsCurtainMat = curtainMat.clone();
  const weCurtainMat = curtainMat.clone();
  if (curtainTex) {
    const nsTex = curtainTex.clone();
    nsTex.repeat.set(6, 1);
    nsTex.anisotropy = initialAniso;
    nsTex.needsUpdate = true;
    nsCurtainMat.map = nsTex;

    const weTex = curtainTex.clone();
    weTex.repeat.set(5, 1);
    weTex.anisotropy = initialAniso;
    weTex.needsUpdate = true;
    weCurtainMat.map = weTex;
  }

  // Track cloned maps explicitly so dispose() cleans every texture handle
  const extraTextures: THREE.Texture[] = [];
  if (nsCurtainMat.map && nsCurtainMat.map !== curtainTex) {
    extraTextures.push(nsCurtainMat.map);
  }
  if (weCurtainMat.map && weCurtainMat.map !== curtainTex) {
    extraTextures.push(weCurtainMat.map);
  }

  for (const zSign of [-1, 1]) {
    const curtain = new THREE.Mesh(nsWallGeo, nsCurtainMat);
    curtain.name = zSign < 0 ? "crucible-curtain-north" : "crucible-curtain-south";
    curtain.position.set(0, wallCenterY, zSign * WALL_HALF_Z);
    curtain.rotation.y = zSign < 0 ? 0 : Math.PI;
    wallsGroup.add(curtain);
  }
  for (const xSign of [-1, 1]) {
    const curtain = new THREE.Mesh(weWallGeo, weCurtainMat);
    curtain.name = xSign < 0 ? "crucible-curtain-west" : "crucible-curtain-east";
    curtain.position.set(xSign * WALL_HALF_X, wallCenterY, 0);
    curtain.rotation.y = xSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    wallsGroup.add(curtain);
  }

  // Decorative perimeter crown cornice hugging the walls (open sky directly over table!)
  const nsCorniceGeo = new THREE.BoxGeometry(WALL_HALF_X * 2 + 0.3, 0.22, 0.22);
  const weCorniceGeo = new THREE.BoxGeometry(0.22, 0.22, WALL_HALF_Z * 2 + 0.3);
  for (const zSign of [-1, 1]) {
    const cornice = new THREE.Mesh(nsCorniceGeo, pilasterMat);
    cornice.position.set(0, WALL_TOP_Y - 0.11, zSign * (WALL_HALF_Z - 0.08));
    wallsGroup.add(cornice);
  }
  for (const xSign of [-1, 1]) {
    const cornice = new THREE.Mesh(weCorniceGeo, pilasterMat);
    cornice.position.set(xSign * (WALL_HALF_X - 0.08), WALL_TOP_Y - 0.11, 0);
    wallsGroup.add(cornice);
  }

  // Walnut pilasters + soft MeshBasicMaterial wall sconce glows (zero real-time lights)
  const pilasterGeo = new THREE.BoxGeometry(0.32, WALL_HEIGHT, 0.18);
  const pilasterCapGeo = new THREE.BoxGeometry(0.42, 0.18, 0.26);
  const sconceHousingGeo = new THREE.BoxGeometry(0.11, 0.18, 0.06);
  const sconceGlowGeo = new THREE.PlaneGeometry(1.15, 1.35);

  const addPilaster = (
    x: number,
    z: number,
    rotY: number,
    withSconce: boolean,
  ): void => {
    const pGroup = new THREE.Group();
    pGroup.position.set(x, wallCenterY, z);
    pGroup.rotation.y = rotY;

    const shaft = new THREE.Mesh(pilasterGeo, pilasterMat);
    pGroup.add(shaft);

    const topCap = new THREE.Mesh(pilasterCapGeo, mahoganyTrimMat);
    topCap.position.y = WALL_HEIGHT * 0.5 - 0.22;
    pGroup.add(topCap);

    if (withSconce) {
      const sconceY = 2.08 - wallCenterY;
      const housing = new THREE.Mesh(sconceHousingGeo, brassAccentMat);
      housing.position.set(0, sconceY, 0.12);
      pGroup.add(housing);
      detailObjects.push(housing);

      if (sconceGlowTex) {
        const glow = new THREE.Mesh(sconceGlowGeo, sconceGlowMat);
        glow.position.set(0, sconceY + 0.08, 0.16);
        pGroup.add(glow);
        detailObjects.push(glow);
      }
    }
    wallsGroup.add(pGroup);
  };

  // North & South pilasters (5 per side)
  const nsXs: readonly number[] = [-7.2, -3.6, 0, 3.6, 7.2];
  for (const zSign of [-1, 1]) {
    const rotY = zSign < 0 ? 0 : Math.PI;
    const pz = zSign * (WALL_HALF_Z - 0.09);
    for (let i = 0; i < nsXs.length; i++) {
      addPilaster(nsXs[i], pz, rotY, i % 2 === 1 || i === 2);
    }
  }

  // West & East pilasters (4 per side)
  const weZs: readonly number[] = [-5.4, -1.8, 1.8, 5.4];
  for (const xSign of [-1, 1]) {
    const rotY = xSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    const px = xSign * (WALL_HALF_X - 0.09);
    for (let i = 0; i < weZs.length; i++) {
      addPilaster(px, weZs[i], rotY, i === 1 || i === 2);
    }
  }

  // Corner pilasters
  for (const xSign of [-1, 1]) {
    for (const zSign of [-1, 1]) {
      const cornerShaft = new THREE.Mesh(pilasterGeo, pilasterMat);
      cornerShaft.position.set(
        xSign * (WALL_HALF_X - 0.1),
        wallCenterY,
        zSign * (WALL_HALF_Z - 0.1),
      );
      cornerShaft.rotation.y = xSign * zSign * Math.PI * 0.25;
      wallsGroup.add(cornerShaft);
    }
  }

  group.add(wallsGroup);

  // ----- Quality synchronization & idempotent cleanup -----
  let disposed = false;

  const updateAnisotropy = (tex: THREE.Texture | null, aniso: number): void => {
    if (tex && tex.anisotropy !== aniso) {
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
    }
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
    const isHighOrBalanced = profile.tier !== "performance";

    seatInstanced.visible = isHighOrBalanced;
    backInstanced.visible = isHighOrBalanced;
    for (const obj of detailObjects) {
      obj.visible = isHighOrBalanced;
    }

    barrierOuterMat.envMapIntensity = 0.2 * profile.envMapIntensity;
    barrierBannerMat.envMapIntensity = 0.22 * profile.envMapIntensity;
    mahoganyTrimMat.envMapIntensity = 0.52 * profile.envMapIntensity;
    brassAccentMat.envMapIntensity = 0.7 * profile.envMapIntensity;
    riserMat.envMapIntensity = 0.18 * profile.envMapIntensity;
    seatMat.envMapIntensity = 0.25 * profile.envMapIntensity;
    playerLeatherMat.envMapIntensity = 0.45 * profile.envMapIntensity;
    sideTableWoodMat.envMapIntensity = 0.48 * profile.envMapIntensity;
    curtainMat.envMapIntensity = 0.14 * profile.envMapIntensity;
    nsCurtainMat.envMapIntensity = 0.14 * profile.envMapIntensity;
    weCurtainMat.envMapIntensity = 0.14 * profile.envMapIntensity;
    pilasterMat.envMapIntensity = 0.35 * profile.envMapIntensity;

    updateAnisotropy(bannerTex, aniso);
    updateAnisotropy(curtainTex, aniso);
    for (const tex of extraTextures) {
      updateAnisotropy(tex, aniso);
    }
  };

  // Apply initial quality state immediately so performance tier starts light
  applyQuality(quality, activeMaxAniso);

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
      if ("material" in obj) {
        const mat = obj.material;
        if (mat instanceof THREE.Material) {
          materials.add(mat);
        } else if (Array.isArray(mat)) {
          for (const item of mat) {
            if (item instanceof THREE.Material) {
              materials.add(item);
            }
          }
        }
      }
    });

    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    curtainMat.dispose();
    sconceGlowMat.dispose();

    bannerTex?.dispose();
    curtainTex?.dispose();
    sconceGlowTex?.dispose();
    for (const tex of extraTextures) {
      tex.dispose();
    }

    detailObjects.length = 0;
    group.clear();
  };

  return { group, applyQuality, dispose };
}
