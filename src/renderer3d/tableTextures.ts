import * as THREE from "three";
import type { TableDimensions } from "../core/types";
import { coreToWorld } from "./coords";
import type { CorePoint2D, Table3DLayout } from "./tableBuilder";

// ===== Deterministic math & seamless periodic noise helpers (zero Math.random) =====

export function smoothstep01(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

function smootherstep01(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

function clamp01(t: number): number {
  return Math.min(1, Math.max(0, t));
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function wrapMod(n: number, period: number): number {
  const m = n % period;
  return m < 0 ? m + period : m;
}

function periodicHash(ix: number, iy: number, px: number, py: number, seed: number): number {
  const x = wrapMod(ix, px);
  const y = wrapMod(iy, py);
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function periodicValueNoise(
  u: number,
  v: number,
  px: number,
  py: number,
  seed: number,
): number {
  const fx = u * px;
  const fy = v * py;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const n00 = periodicHash(x0, y0, px, py, seed);
  const n10 = periodicHash(x0 + 1, y0, px, py, seed);
  const n01 = periodicHash(x0, y0 + 1, px, py, seed);
  const n11 = periodicHash(x0 + 1, y0 + 1, px, py, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

export function clampAniso(requested: number, maxRendererAnisotropy: number): number {
  if (!Number.isFinite(maxRendererAnisotropy) || maxRendererAnisotropy < 1) {
    return 1;
  }
  if (!Number.isFinite(requested) || requested < 1) {
    return 1;
  }
  return Math.max(1, Math.min(requested, maxRendererAnisotropy));
}

function configureTileableTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function configureClampedTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function heightFieldToNormalTextureWH(
  heights: Float32Array,
  width: number,
  height: number,
  strength: number,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
  clampEdges = false,
): THREE.CanvasTexture | null {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }
  const img = ctx.createImageData(width, height);
  const data = img.data;

  for (let y = 0; y < height; y++) {
    const ym = clampEdges ? Math.max(0, y - 1) : (y - 1 + height) % height;
    const yp = clampEdges ? Math.min(height - 1, y + 1) : (y + 1) % height;
    for (let x = 0; x < width; x++) {
      const xm = clampEdges ? Math.max(0, x - 1) : (x - 1 + width) % width;
      const xp = clampEdges ? Math.min(width - 1, x + 1) : (x + 1) % width;
      const dhdx = (heights[y * width + xp] - heights[y * width + xm]) * strength;
      // Canvas row y grows downward while UV v grows upward: +v maps to ym, -v maps to yp.
      const dhdy = (heights[ym * width + x] - heights[yp * width + x]) * strength;
      const invLen = 1 / Math.hypot(dhdx, dhdy, 1);
      const nx = -dhdx * invLen;
      const ny = -dhdy * invLen;
      const nz = invLen;
      const idx = (y * width + x) * 4;
      data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return clampEdges
    ? configureClampedTexture(canvas, THREE.NoColorSpace, anisotropy)
    : configureTileableTexture(canvas, THREE.NoColorSpace, repeatX, repeatY, anisotropy);
}

function heightFieldToNormalTexture(
  heights: Float32Array,
  size: number,
  strength: number,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
): THREE.CanvasTexture | null {
  return heightFieldToNormalTextureWH(heights, size, size, strength, repeatX, repeatY, anisotropy);
}

// ===== 1. Strachan 6811 Worsted Wool Cloth PBR Bundle =====

export interface ClothTextureBundle {
  readonly size: number;
  readonly hasNormal: boolean;
  readonly hasRoughness: boolean;
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture | null;
  readonly roughnessMap: THREE.CanvasTexture | null;
}

export function createClothTextureBundle(
  size: number,
  includeNormal: boolean,
  includeRoughness: boolean,
  anisotropy: number,
): ClothTextureBundle | null {
  if (typeof document === "undefined") {
    return null;
  }
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext("2d");
  if (!colorCtx) {
    return null;
  }
  const colorImg = colorCtx.createImageData(size, size);
  const cData = colorImg.data;
  const heights = includeNormal ? new Float32Array(size * size) : null;

  let roughCanvas: HTMLCanvasElement | null = null;
  let roughCtx: CanvasRenderingContext2D | null = null;
  let roughImg: ImageData | null = null;
  if (includeRoughness) {
    roughCanvas = document.createElement("canvas");
    roughCanvas.width = size;
    roughCanvas.height = size;
    roughCtx = roughCanvas.getContext("2d");
    if (roughCtx) {
      roughImg = roughCtx.createImageData(size, size);
    }
  }

  const REPEAT = 11.0;

  // Layer 2: deterministic short wool pile hair strokes (seamless modulo wrap around size)
  const fiberDelta = new Float32Array(size * size);
  const strokeCount = Math.round(size * size * 0.045);
  const maxTiltRad = (14 * Math.PI) / 180;
  let rngState = (0x6811c107 ^ size) >>> 0;
  const nextRand = (): number => {
    rngState = (rngState + 0x6d2b79f5) >>> 0;
    let t = rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = 0; i < strokeCount; i++) {
    const x0 = nextRand() * size;
    const y0 = nextRand() * size;
    const len = 2 + nextRand() * 4;
    const angle = (nextRand() * 2 - 1) * maxTiltRad;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const isTip = (i & 1) === 0;
    const amp = isTip ? 0.12 + nextRand() * 0.08 : -(0.10 + nextRand() * 0.06);
    const steps = Math.max(2, Math.round(len));

    for (let s = 0; s < steps; s++) {
      const t = steps > 1 ? s / (steps - 1) : 0.5;
      const taper = 0.55 + 0.45 * Math.sin(t * Math.PI);
      const px = wrapMod(Math.round(x0 + dx * s), size);
      const py = wrapMod(Math.round(y0 + dy * s), size);
      fiberDelta[py * size + px] += amp * taper;
    }
  }

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Layer 1: fine worsted wool bed (4:1 nap aligned along X + diagonal micro-twill + pixel grain)
      const napUltra = periodicValueNoise(u, v, 32, 128, 101);
      const napFine = periodicValueNoise(u, v, 16, 64, 202);
      const twill = Math.sin((u * 80 + v * 80) * Math.PI * 2) * 0.5 + 0.5;
      const microGrain = periodicHash(x, y, size, size, 404);

      const baseFiber = napUltra * 0.36 + napFine * 0.22 + twill * 0.16 + microGrain * 0.26;
      const baseDelta = (baseFiber - 0.5) * 0.10;

      const pIdx = y * size + x;
      // Soft-saturate overlapping hair strokes so local contrast stays natural (~±7.5%..9%)
      const strokeDelta = Math.tanh(fiberDelta[pIdx] / 0.22) * 0.22;
      const shade = 1.0 + baseDelta * 0.45 + strokeDelta * 0.42;
      const tip = Math.max(0, strokeDelta);

      // Tournament Strachan 6811 deep emerald base rgb(14, 96, 52) with subtle pale emerald wool-tip sheen
      const idx = pIdx * 4;
      cData[idx] = Math.min(255, Math.max(0, Math.round(14 * shade + tip * 34)));
      cData[idx + 1] = Math.min(255, Math.max(0, Math.round(96 * shade + tip * 52)));
      cData[idx + 2] = Math.min(255, Math.max(0, Math.round(52 * shade + tip * 38)));
      cData[idx + 3] = 255;

      if (heights) {
        // Pure micro-scale height field (zero low-frequency blotches/undulations)
        heights[pIdx] = clamp01(0.5 + baseDelta * 0.7 + strokeDelta * 1.45);
      }
      if (roughImg) {
        // Strictly within [238..254] (~0.933..0.996 true deep matte worsted wool)
        const h = clamp01(0.5 + baseDelta * 1.2 + strokeDelta * 2.1);
        const rVal = Math.min(254, Math.max(238, Math.round(254 - h * 16)));
        roughImg.data[idx] = rVal;
        roughImg.data[idx + 1] = rVal;
        roughImg.data[idx + 2] = rVal;
        roughImg.data[idx + 3] = 255;
      }
    }
  }

  let colorMap: THREE.CanvasTexture | null = null;
  let normalMap: THREE.CanvasTexture | null = null;
  let roughnessMap: THREE.CanvasTexture | null = null;
  try {
    colorCtx.putImageData(colorImg, 0, 0);
    colorMap = configureTileableTexture(
      colorCanvas,
      THREE.SRGBColorSpace,
      REPEAT,
      REPEAT,
      anisotropy,
    );

    normalMap = heights
      ? heightFieldToNormalTexture(heights, size, 1.15, REPEAT, REPEAT, anisotropy)
      : null;

    if (roughCanvas && roughCtx && roughImg) {
      roughCtx.putImageData(roughImg, 0, 0);
      roughnessMap = configureTileableTexture(
        roughCanvas,
        THREE.NoColorSpace,
        REPEAT,
        REPEAT,
        anisotropy,
      );
    }
  } catch {
    colorMap?.dispose();
    normalMap?.dispose();
    roughnessMap?.dispose();
    return null;
  }

  return {
    size,
    hasNormal: normalMap !== null,
    hasRoughness: roughnessMap !== null,
    colorMap,
    normalMap,
    roughnessMap,
  };
}

export function disposeClothTextureBundle(bundle: ClothTextureBundle | null): void {
  if (!bundle) {
    return;
  }
  bundle.colorMap.dispose();
  bundle.normalMap?.dispose();
  bundle.roughnessMap?.dispose();
}

// ===== 2. 512x512 Honduras Mahogany PBR Trio =====

export interface WoodTextureBundle {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture | null;
  readonly roughnessMap: THREE.CanvasTexture | null;
}

export function createWoodTextureBundle(anisotropy: number): WoodTextureBundle | null {
  if (typeof document === "undefined") {
    return null;
  }
  const size = 512;
  const repeat = 1.6;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext("2d");
  if (!colorCtx) {
    return null;
  }
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext("2d");

  const colorImg = colorCtx.createImageData(size, size);
  const cData = colorImg.data;
  const roughImg = roughCtx ? roughCtx.createImageData(size, size) : null;
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // Domain-warped annual growth rings flowing lengthwise along the U axis
      const warp1 = periodicValueNoise(u, v, 2, 4, 511) * 0.28;
      const warp2 = periodicValueNoise(u, v, 5, 12, 523) * 0.11;
      const warp3 = periodicValueNoise(u, v, 10, 24, 537) * 0.04;
      const ringCoord = v * 9.0 + warp1 + warp2 + warp3;
      const ringWave = Math.sin(ringCoord * Math.PI * 2) * 0.5 + 0.5;
      const rings = Math.pow(ringWave, 1.25);

      // Dark heartwood bands & warm amber cat's-eye luster (chatoyance)
      const heartwood =
        smoothstep01(1 - rings) * (0.45 + 0.55 * periodicValueNoise(u, v, 3, 6, 547));
      const chatoyance =
        Math.pow(Math.sin((u * 2.0 + warp1 * 1.4) * Math.PI * 2) * 0.5 + 0.5, 2.0) *
        (0.35 + 0.65 * rings);

      // Elongated mahogany vessel pores aligned along U axis
      const poreRaw =
        periodicValueNoise(u, v, 6, 96, 563) * 0.62 +
        periodicValueNoise(u, v, 14, 160, 577) * 0.38;
      const poreMask = smoothstep01((0.36 - poreRaw) / 0.2);
      const fineFiber = periodicValueNoise(u, v, 12, 128, 593);

      // Base mahogany rgb(92, 34, 20), heartwood rgb(56, 18, 11), amber luster rgb(120, 48, 26)
      let r = 92 + (56 - 92) * heartwood * 0.85 + (120 - 92) * chatoyance * 0.68;
      let g = 34 + (18 - 34) * heartwood * 0.85 + (48 - 34) * chatoyance * 0.68;
      let b = 20 + (11 - 20) * heartwood * 0.85 + (26 - 20) * chatoyance * 0.68;
      const fiberTone = 0.94 + fineFiber * 0.12;
      r = r * fiberTone - poreMask * 24;
      g = g * fiberTone - poreMask * 11;
      b = b * fiberTone - poreMask * 7;

      const pIdx = y * size + x;
      const idx = pIdx * 4;
      cData[idx] = Math.min(255, Math.max(0, Math.round(r)));
      cData[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
      cData[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
      cData[idx + 3] = 255;

      heights[pIdx] = rings * 0.28 + fineFiber * 0.16 - poreMask * 0.72;

      if (roughImg) {
        // French semi-gloss lacquer [56..108] (~0.22 dense rings .. ~0.42 open pores)
        const roughT = clamp01(
          0.14 + (1 - rings) * 0.28 + fineFiber * 0.10 + poreMask * 0.66,
        );
        const rVal = Math.min(108, Math.max(56, Math.round(56 + roughT * 52)));
        roughImg.data[idx] = rVal;
        roughImg.data[idx + 1] = rVal;
        roughImg.data[idx + 2] = rVal;
        roughImg.data[idx + 3] = 255;
      }
    }
  }

  let colorMap: THREE.CanvasTexture | null = null;
  let normalMap: THREE.CanvasTexture | null = null;
  let roughnessMap: THREE.CanvasTexture | null = null;
  try {
    colorCtx.putImageData(colorImg, 0, 0);
    colorMap = configureTileableTexture(
      colorCanvas,
      THREE.SRGBColorSpace,
      repeat,
      repeat,
      anisotropy,
    );
    normalMap = heightFieldToNormalTexture(heights, size, 0.95, repeat, repeat, anisotropy);
    if (roughCtx && roughImg) {
      roughCtx.putImageData(roughImg, 0, 0);
      roughnessMap = configureTileableTexture(
        roughCanvas,
        THREE.NoColorSpace,
        repeat,
        repeat,
        anisotropy,
      );
    }
  } catch {
    colorMap?.dispose();
    normalMap?.dispose();
    roughnessMap?.dispose();
    return null;
  }

  return { colorMap, normalMap, roughnessMap };
}

export function disposeWoodTextureBundle(bundle: WoodTextureBundle | null): void {
  if (!bundle) {
    return;
  }
  bundle.colorMap.dispose();
  bundle.normalMap?.dispose();
  bundle.roughnessMap?.dispose();
}

// ===== 3. 256x256 Brushed Brass Dual Maps =====

export interface BrassTextureBundle {
  readonly roughnessMap: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture | null;
}

export function createBrassTextureBundle(anisotropy: number): BrassTextureBundle | null {
  if (typeof document === "undefined") {
    return null;
  }
  const size = 256;
  const repeat = 4.0;
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext("2d");
  if (!roughCtx) {
    return null;
  }
  const roughImg = roughCtx.createImageData(size, size);
  const data = roughImg.data;
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Same-phase directional hairline brushing streaks
      const streak = periodicValueNoise(u, v, 4, 96, 607);
      const fine = periodicValueNoise(u, v, 12, 160, 619);
      const micro = periodicHash(x, y, size, size, 631);
      const brush = streak * 0.64 + fine * 0.26 + micro * 0.10;

      const pIdx = y * size + x;
      heights[pIdx] = brush;

      const rVal = Math.min(92, Math.max(41, Math.round(41 + brush * 51)));
      const idx = pIdx * 4;
      data[idx] = rVal;
      data[idx + 1] = rVal;
      data[idx + 2] = rVal;
      data[idx + 3] = 255;
    }
  }

  let roughnessMap: THREE.CanvasTexture | null = null;
  let normalMap: THREE.CanvasTexture | null = null;
  try {
    roughCtx.putImageData(roughImg, 0, 0);
    roughnessMap = configureTileableTexture(
      roughCanvas,
      THREE.NoColorSpace,
      repeat,
      repeat,
      anisotropy,
    );
    normalMap = heightFieldToNormalTexture(heights, size, 0.42, repeat, repeat, anisotropy);
  } catch {
    roughnessMap?.dispose();
    normalMap?.dispose();
    return null;
  }

  return { roughnessMap, normalMap };
}

export function disposeBrassTextureBundle(bundle: BrassTextureBundle | null): void {
  if (!bundle) {
    return;
  }
  bundle.roughnessMap.dispose();
  bundle.normalMap?.dispose();
}

// ===== 4. 128x128 Pebble Grain Leather Normal Map =====

export function createLeatherNormalTexture(anisotropy: number): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const size = 128;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const pebble = periodicValueNoise(u, v, 16, 16, 709);
      const fine = periodicValueNoise(u, v, 32, 32, 727);
      const crease = periodicValueNoise(u, v, 6, 12, 743);
      heights[y * size + x] = pebble * 0.58 + fine * 0.27 + crease * 0.15;
    }
  }
  return heightFieldToNormalTexture(heights, size, 1.8, 6.0, 6.0, anisotropy);
}

// ===== 5. 512x128 Etched Brass Tournament Nameplate =====

export interface NameplateTextureBundle {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture | null;
}

function drawNameplateGraphics(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strokeStyle: string,
  fillStyle: string,
  offsetX = 0,
  offsetY = 0,
): void {
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.strokeStyle = strokeStyle;
  ctx.fillStyle = fillStyle;

  // Double fine etched border
  ctx.lineWidth = 3;
  ctx.strokeRect(10, 10, width - 20, height - 20);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(17, 17, width - 34, height - 34);

  // Corner diamond flourishes
  const corners: readonly [number, number][] = [
    [34, 34],
    [width - 34, 34],
    [34, height - 34],
    [width - 34, height - 34],
  ];
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 8);
    ctx.lineTo(cx + 8, cy);
    ctx.lineTo(cx, cy + 8);
    ctx.lineTo(cx - 8, cy);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle decorative divider line under main title
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(width * 0.24, 76);
  ctx.lineTo(width * 0.76, 76);
  ctx.stroke();

  // Centered etched serif typography
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = 'bold 31px Georgia, "Times New Roman", serif';
  ctx.fillText("CHAMPIONSHIP 12FT", width * 0.5, 51);
  ctx.font = '600 15px Georgia, "Times New Roman", serif';
  ctx.fillText("TOURNAMENT EDITION", width * 0.5, 95);

  ctx.restore();
}

export function createNameplateTextureBundle(anisotropy: number): NameplateTextureBundle | null {
  if (typeof document === "undefined") {
    return null;
  }
  const width = 512;
  const height = 128;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = width;
  colorCanvas.height = height;
  const colorCtx = colorCanvas.getContext("2d");
  if (!colorCtx) {
    return null;
  }

  const heightCanvas = document.createElement("canvas");
  heightCanvas.width = width;
  heightCanvas.height = height;
  const heightCtx = heightCanvas.getContext("2d");

  let colorMap: THREE.CanvasTexture | null = null;
  let normalMap: THREE.CanvasTexture | null = null;
  try {
    // Warm brushed gold brass gradient background
    const grad = colorCtx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, "#d8b45c");
    grad.addColorStop(0.5, "#caa046");
    grad.addColorStop(1, "#ad8432");
    colorCtx.fillStyle = grad;
    colorCtx.fillRect(0, 0, width, height);

    // Deterministic horizontal hairline brushing streaks
    const img = colorCtx.getImageData(0, 0, width, height);
    const d = img.data;
    for (let y = 0; y < height; y++) {
      const v = y / height;
      const band = periodicValueNoise(0.25, v, 2, 72, 809) - 0.5;
      for (let x = 0; x < width; x++) {
        const u = x / width;
        const fine = periodicValueNoise(u, v, 6, 96, 821) - 0.5;
        const delta = (band * 0.65 + fine * 0.35) * 26;
        const idx = (y * width + x) * 4;
        d[idx] = Math.min(255, Math.max(0, Math.round(d[idx] + delta)));
        d[idx + 1] = Math.min(255, Math.max(0, Math.round(d[idx + 1] + delta * 0.85)));
        d[idx + 2] = Math.min(255, Math.max(0, Math.round(d[idx + 2] + delta * 0.45)));
      }
    }
    colorCtx.putImageData(img, 0, 0);

    // Crisp rim highlight behind recessed etching + deep antique bronze etched text/border
    drawNameplateGraphics(
      colorCtx,
      width,
      height,
      "rgba(255, 232, 168, 0.45)",
      "rgba(255, 232, 168, 0.45)",
      1,
      1,
    );
    drawNameplateGraphics(colorCtx, width, height, "#2e1c08", "#2b1907", 0, 0);

    colorMap = configureClampedTexture(colorCanvas, THREE.SRGBColorSpace, anisotropy);

    if (heightCtx) {
      heightCtx.fillStyle = "#c8c8c8";
      heightCtx.fillRect(0, 0, width, height);
      drawNameplateGraphics(heightCtx, width, height, "#202020", "#202020", 0, 0);
      const hImg = heightCtx.getImageData(0, 0, width, height).data;
      const heights = new Float32Array(width * height);
      for (let i = 0; i < width * height; i++) {
        heights[i] = hImg[i * 4] / 255;
      }
      normalMap = heightFieldToNormalTextureWH(
        heights,
        width,
        height,
        1.4,
        1,
        1,
        anisotropy,
        true,
      );
    }
  } catch {
    colorMap?.dispose();
    normalMap?.dispose();
    return null;
  }

  return { colorMap, normalMap };
}

export function disposeNameplateTextureBundle(bundle: NameplateTextureBundle | null): void {
  if (!bundle) {
    return;
  }
  bundle.colorMap.dispose();
  bundle.normalMap?.dispose();
}

// ===== 6. 256x256 Braided Cotton Cord Pocket Net =====

export interface PocketNetTextureBundle {
  readonly colorMap: THREE.CanvasTexture;
  readonly alphaMap: THREE.CanvasTexture;
}

export function createPocketNetTextureBundle(anisotropy: number): PocketNetTextureBundle | null {
  if (typeof document === "undefined") {
    return null;
  }
  const size = 256;
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext("2d");
  const alphaCanvas = document.createElement("canvas");
  alphaCanvas.width = size;
  alphaCanvas.height = size;
  const alphaCtx = alphaCanvas.getContext("2d");
  if (!colorCtx || !alphaCtx) {
    return null;
  }

  const colorImg = colorCtx.createImageData(size, size);
  const alphaImg = alphaCtx.createImageData(size, size);
  const cData = colorImg.data;
  const aData = alphaImg.data;

  const cols = 10;
  const rows = 8;
  const cordHalfWidth = 0.095;
  const knotRadius = 0.145;

  for (let y = 0; y < size; y++) {
    // Flip so UV v = 1 corresponds to canvas row 0 (top collar rim)
    const v = 1 - (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;

      const fa = fract(u * cols + v * rows);
      const fb = fract(u * cols - v * rows);
      const da = Math.min(fa, 1 - fa);
      const db = Math.min(fb, 1 - fb);

      const cordMask = Math.max(
        1 - smoothstep01((da - cordHalfWidth + 0.018) / 0.036),
        1 - smoothstep01((db - cordHalfWidth + 0.018) / 0.036),
      );
      const knotDist = Math.hypot(da, db);
      const knotMask = 1 - smoothstep01((knotDist - knotRadius + 0.022) / 0.044);

      // Braided top collar rim (v near 1) and gathered bottom ring (v near 0)
      const rimMask = smoothstep01((v - 0.90) / 0.025) + (1 - smoothstep01((v - 0.07) / 0.025));
      const rawAlpha = clamp01(Math.max(cordMask, knotMask, rimMask));
      // Crisp binary-friendly cutout for alphaTest: 0.38
      const alphaByte = rawAlpha > 0.5 ? 255 : Math.round(rawAlpha * 160);

      // Natural off-white cotton cord #dcd1bc (220,209,188) + knot shadow #9b8e78 (155,142,120)
      const twist = Math.sin((u * 40 + v * 32) * Math.PI * 2) * 0.5 + 0.5;
      const noise = periodicValueNoise(u, v, 24, 24, 907);
      const edgeDark = clamp01(Math.min(da, db) / cordHalfWidth);
      const shadowMix = clamp01(knotMask * 0.58 + (1 - edgeDark) * 0.14 + (1 - twist) * 0.16);

      const baseR = 220 + (155 - 220) * shadowMix + (noise - 0.5) * 14;
      const baseG = 209 + (142 - 209) * shadowMix + (noise - 0.5) * 12;
      const baseB = 188 + (120 - 188) * shadowMix + (noise - 0.5) * 10;

      const idx = (y * size + x) * 4;
      cData[idx] = Math.min(255, Math.max(0, Math.round(baseR)));
      cData[idx + 1] = Math.min(255, Math.max(0, Math.round(baseG)));
      cData[idx + 2] = Math.min(255, Math.max(0, Math.round(baseB)));
      cData[idx + 3] = 255;

      aData[idx] = alphaByte;
      aData[idx + 1] = alphaByte;
      aData[idx + 2] = alphaByte;
      aData[idx + 3] = 255;
    }
  }

  let colorMap: THREE.CanvasTexture | null = null;
  let alphaMap: THREE.CanvasTexture | null = null;
  try {
    colorCtx.putImageData(colorImg, 0, 0);
    alphaCtx.putImageData(alphaImg, 0, 0);
    colorMap = configureTileableTexture(colorCanvas, THREE.SRGBColorSpace, 1, 1, anisotropy);
    colorMap.wrapT = THREE.ClampToEdgeWrapping;
    alphaMap = configureTileableTexture(alphaCanvas, THREE.NoColorSpace, 1, 1, anisotropy);
    alphaMap.wrapT = THREE.ClampToEdgeWrapping;
  } catch {
    colorMap?.dispose();
    alphaMap?.dispose();
    return null;
  }

  return { colorMap, alphaMap };
}

export function disposePocketNetTextureBundle(bundle: PocketNetTextureBundle | null): void {
  if (!bundle) {
    return;
  }
  bundle.colorMap.dispose();
  bundle.alphaMap.dispose();
}

// ===== 7. 256x256 Classical Fluted Table Leg Normal Map =====

export function createFlutedLegNormalTexture(anisotropy: number): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const size = 256;
  const heights = new Float32Array(size * size);
  const fluteCount = 16;

  for (let y = 0; y < size; y++) {
    // v = 0 at bottom of lathe profile, v = 1 at top of lathe profile
    const v = 1 - (y + 0.5) / size;
    const bandEnv =
      v >= 0.18 && v <= 0.72
        ? smoothstep01((v - 0.18) / 0.055) * smoothstep01((0.72 - v) / 0.055)
        : 0;

    for (let x = 0; x < size; x++) {
      if (bandEnv <= 0) {
        heights[y * size + x] = 0;
        continue;
      }
      const u = (x + 0.5) / size;
      const cell = fract(u * fluteCount) - 0.5;
      const xNorm = cell / 0.37;
      const fluteGroove = Math.abs(xNorm) < 1 ? -Math.sqrt(Math.max(0, 1 - xNorm * xNorm)) : 0;
      heights[y * size + x] = fluteGroove * bandEnv;
    }
  }

  const tex = heightFieldToNormalTexture(heights, size, 1.85, 1, 1, anisotropy);
  if (tex) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  return tex;
}

// ===== 8. 512x256 Cloth Undercut AO + Triple Canopy Light Pool =====

interface Segment2D {
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
  readonly dx: number;
  readonly dy: number;
  readonly lenSq: number;
}

interface CushionAoAccel {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly segments: readonly Segment2D[];
}

function distToSegmentSq(px: number, py: number, s: Segment2D): number {
  const vx = px - s.ax;
  const vy = py - s.ay;
  const t = s.lenSq > 1e-12 ? clamp01((vx * s.dx + vy * s.dy) / s.lenSq) : 0;
  const cx = s.ax + t * s.dx - px;
  const cy = s.ay + t * s.dy - py;
  return cx * cx + cy * cy;
}

export function createClothAoLightMapTexture(
  table: TableDimensions,
  layout: Table3DLayout,
  anisotropy: number,
): THREE.CanvasTexture | null {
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
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const AO_RADIUS = 0.068;
  const AO_RADIUS_SQ = AO_RADIUS * AO_RADIUS;

  // Build AABB-accelerated cushion nose polyline segment lists (straight rails + 12 jaw arcs)
  const cushionAccels: CushionAoAccel[] = layout.cushions.map((c) => {
    const poly = c.nosePolyline;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const segments: Segment2D[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (i < poly.length - 1) {
        const q = poly[i + 1];
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        segments.push({
          ax: p.x,
          ay: p.y,
          bx: q.x,
          by: q.y,
          dx,
          dy,
          lenSq: dx * dx + dy * dy,
        });
      }
    }
    return {
      minX: minX - AO_RADIUS,
      maxX: maxX + AO_RADIUS,
      minY: minY - AO_RADIUS,
      maxY: maxY + AO_RADIUS,
      segments,
    };
  });

  const worldTmp = new THREE.Vector3();

  for (let y = 0; y < height; y++) {
    const cy = ((y + 0.5) / height) * table.height;
    for (let x = 0; x < width; x++) {
      const cx = ((x + 0.5) / width) * table.width;

      let minDistSq = AO_RADIUS_SQ;
      for (let i = 0; i < cushionAccels.length; i++) {
        const acc = cushionAccels[i];
        if (cx < acc.minX || cx > acc.maxX || cy < acc.minY || cy > acc.maxY) {
          continue;
        }
        const segs = acc.segments;
        for (let j = 0; j < segs.length; j++) {
          const dSq = distToSegmentSq(cx, cy, segs[j]);
          if (dSq < minDistSq) {
            minDistSq = dSq;
          }
        }
      }

      const minDist = Math.sqrt(minDistSq);
      const ao = 0.54 + 0.46 * smoothstep01(Math.pow(clamp01(minDist / AO_RADIUS), 0.72));

      coreToWorld(cx, cy, table, 0, worldTmp);
      const dx = Math.max(0, Math.abs(worldTmp.x) - 0.95) / 1.15;
      const dz = worldTmp.z / 1.05;
      const pool = 0.88 + 0.12 * Math.exp(-(dx * dx + dz * dz) * 1.35);

      const m = Math.min(1.0, Math.max(0.48, ao * pool));
      const shadowAlpha = Math.min(0.55, Math.max(0, (1 - m) * 0.92));
      const idx = (y * width + x) * 4;
      data[idx] = 3;
      data[idx + 1] = 20;
      data[idx + 2] = 11;
      data[idx + 3] = Math.round(shadowAlpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureClampedTexture(canvas, THREE.SRGBColorSpace, anisotropy);
}

// ===== 9. Snooker Hall Dark Carpet Floor Bundle =====

export interface CarpetTextureBundle {
  readonly colorMap: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture | null;
  readonly alphaMap: THREE.CanvasTexture | null;
}

export function createCarpetTextureBundle(anisotropy: number): CarpetTextureBundle | null {
  if (typeof document === "undefined") {
    return null;
  }
  const colorSize = 512;
  const normalSize = 256;
  const alphaSize = 256;
  const repeat = 22;

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = colorSize;
  colorCanvas.height = colorSize;
  const colorCtx = colorCanvas.getContext("2d");
  if (!colorCtx) {
    return null;
  }
  const colorImg = colorCtx.createImageData(colorSize, colorSize);
  const cData = colorImg.data;

  for (let y = 0; y < colorSize; y++) {
    const v = y / colorSize;
    for (let x = 0; x < colorSize; x++) {
      const u = x / colorSize;
      // Fine loop-pile carpet tufts + subtle classical diamond jacquard motif
      const tuft = periodicHash(x, y, colorSize, colorSize, 1009);
      const pile = periodicValueNoise(u, v, 48, 48, 1013);
      const da = Math.abs(fract(u * 2 + v * 2) - 0.5);
      const db = Math.abs(fract(u * 2 - v * 2) - 0.5);
      const motifLine = Math.max(
        1 - smoothstep01((Math.abs(da - 0.5) - 0.025) / 0.02),
        1 - smoothstep01((Math.abs(db - 0.5) - 0.025) / 0.02),
      );
      const diamondDot = 1 - smoothstep01((Math.hypot(da, db) - 0.08) / 0.04);
      const motif = Math.max(motifLine * 0.55, diamondDot * 0.75);

      const shade = 0.88 + tuft * 0.16 + pile * 0.14 + motif * 0.18;
      const idx = (y * colorSize + x) * 4;
      cData[idx] = Math.min(255, Math.max(0, Math.round(17 * shade)));
      cData[idx + 1] = Math.min(255, Math.max(0, Math.round(29 * shade)));
      cData[idx + 2] = Math.min(255, Math.max(0, Math.round(24 * shade)));
      cData[idx + 3] = 255;
    }
  }

  const heights = new Float32Array(normalSize * normalSize);
  for (let y = 0; y < normalSize; y++) {
    const v = y / normalSize;
    for (let x = 0; x < normalSize; x++) {
      const u = x / normalSize;
      const n1 = periodicValueNoise(u, v, 48, 48, 1031);
      const n2 = periodicHash(x, y, normalSize, normalSize, 1049);
      heights[y * normalSize + x] = n1 * 0.62 + n2 * 0.38;
    }
  }

  const alphaCanvas = document.createElement("canvas");
  alphaCanvas.width = alphaSize;
  alphaCanvas.height = alphaSize;
  const alphaCtx = alphaCanvas.getContext("2d");

  let colorMap: THREE.CanvasTexture | null = null;
  let normalMap: THREE.CanvasTexture | null = null;
  let alphaMap: THREE.CanvasTexture | null = null;
  try {
    colorCtx.putImageData(colorImg, 0, 0);
    colorMap = configureTileableTexture(
      colorCanvas,
      THREE.SRGBColorSpace,
      repeat,
      repeat,
      anisotropy,
    );
    colorMap.channel = 0;

    normalMap = heightFieldToNormalTexture(heights, normalSize, 0.55, repeat, repeat, anisotropy);
    if (normalMap) {
      normalMap.channel = 0;
    }

    if (alphaCtx) {
      const alphaImg = alphaCtx.createImageData(alphaSize, alphaSize);
      const aData = alphaImg.data;
      for (let y = 0; y < alphaSize; y++) {
        const v = (y + 0.5) / alphaSize;
        for (let x = 0; x < alphaSize; x++) {
          const u = (x + 0.5) / alphaSize;
          const r = Math.hypot(u - 0.5, v - 0.5) * 2.0;
          let a = 1.0;
          if (r >= 0.98) {
            a = 0.0;
          } else if (r > 0.54) {
            a = 1.0 - smootherstep01((r - 0.54) / 0.44);
          }
          const byte = Math.round(a * 255);
          const idx = (y * alphaSize + x) * 4;
          aData[idx] = byte;
          aData[idx + 1] = byte;
          aData[idx + 2] = byte;
          aData[idx + 3] = 255;
        }
      }
      alphaCtx.putImageData(alphaImg, 0, 0);
      alphaMap = configureClampedTexture(alphaCanvas, THREE.NoColorSpace, anisotropy);
      alphaMap.channel = 1;
    }
  } catch {
    colorMap?.dispose();
    normalMap?.dispose();
    alphaMap?.dispose();
    return null;
  }

  return { colorMap, normalMap, alphaMap };
}

export function disposeCarpetTextureBundle(bundle: CarpetTextureBundle | null): void {
  if (!bundle) {
    return;
  }
  bundle.colorMap.dispose();
  bundle.normalMap?.dispose();
  bundle.alphaMap?.dispose();
}

// ===== 10. 256x128 Under-Table Ground Shadow + 8 Leg Contact Halos =====

export function createTableFloorShadowTexture(
  table: TableDimensions,
  legXs: readonly number[],
  legYs: readonly number[],
  anisotropy: number,
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }
  const width = 256;
  const height = 128;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }
  const img = ctx.createImageData(width, height);
  const data = img.data;

  // Plane covers 5.4 x 3.6 m centered beneath the table
  const planeW = 5.4;
  const planeD = 3.6;
  const rectHalfW = 3.865 * 0.5;
  const rectHalfD = 2.074 * 0.5;
  const cornerR = 0.1;

  const legWorlds: CorePoint2D[] = [];
  const tmp = new THREE.Vector3();
  for (const lx of legXs) {
    for (const ly of legYs) {
      coreToWorld(lx, ly, table, 0, tmp);
      legWorlds.push({ x: tmp.x, y: tmp.z });
    }
  }

  for (let y = 0; y < height; y++) {
    const wz = ((y + 0.5) / height - 0.5) * planeD;
    for (let x = 0; x < width; x++) {
      const wx = ((x + 0.5) / width - 0.5) * planeW;

      const qx = Math.abs(wx) - (rectHalfW - cornerR);
      const qz = Math.abs(wz) - (rectHalfD - cornerR);
      const sdf =
        Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - cornerR;
      const mainAlpha = 0.72 * (1 - smoothstep01(clamp01((sdf + 0.08) / 0.62)));

      let footComplement = 1.0;
      for (let i = 0; i < legWorlds.length; i++) {
        const lw = legWorlds[i];
        const dist = Math.hypot(wx - lw.x, wz - lw.y);
        if (dist < 0.15) {
          const fa = 0.58 * Math.pow(1 - smoothstep01(dist / 0.15), 1.4);
          footComplement *= 1 - fa;
        }
      }

      const alpha = Math.min(0.92, 1 - (1 - mainAlpha) * footComplement);
      const idx = (y * width + x) * 4;
      data[idx] = 0;
      data[idx + 1] = 0;
      data[idx + 2] = 0;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return configureClampedTexture(canvas, THREE.SRGBColorSpace, anisotropy);
}
