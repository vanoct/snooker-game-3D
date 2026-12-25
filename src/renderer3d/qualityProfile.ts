export type QualityTier = "performance" | "balanced" | "high";

export type ShadowMapTypeName = "basic" | "pcf-soft";

export const QUALITY_STORAGE_KEY = "snooker3d.qualityTier";
export const DEFAULT_QUALITY_TIER: QualityTier = "balanced";
export const MAX_REALTIME_LIGHTS = 3;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface QualityProfile {
  readonly tier: QualityTier;
  readonly label: string;
  readonly description: string;
  readonly minPixelRatio: number;
  readonly maxPixelRatio: number;
  readonly shadowsEnabled: boolean;
  readonly shadowMapSize: number;
  readonly shadowMapType: ShadowMapTypeName;
  readonly envMapIntensity: number;
  readonly clothTextureSize: number;
  readonly enableClothNormalMap: boolean;
  readonly enableClothRoughnessMap: boolean;
  readonly maxAnisotropy: number;
  readonly contactShadowEnabled: boolean;
  readonly contactShadowOpacity: number;
  readonly ballClearcoat: number;
  readonly ballClearcoatRoughness: number;
  readonly cueBallAnisotropy: number;
}

const QUALITY_PROFILES: Readonly<Record<QualityTier, QualityProfile>> = {
  performance: {
    tier: "performance",
    label: "流畅",
    description: "关闭实时阴影，保留贴地接触阴影，适合核显或高帧率",
    minPixelRatio: 1.0,
    maxPixelRatio: 1.0,
    shadowsEnabled: false,
    shadowMapSize: 0,
    shadowMapType: "basic",
    envMapIntensity: 0.85,
    clothTextureSize: 256,
    enableClothNormalMap: false,
    enableClothRoughnessMap: false,
    maxAnisotropy: 1,
    contactShadowEnabled: true,
    contactShadowOpacity: 0.56,
    ballClearcoat: 0.85,
    ballClearcoatRoughness: 0.045,
    cueBallAnisotropy: 1,
  },
  balanced: {
    tier: "balanced",
    label: "均衡",
    description: "16x 等效抗锯齿 · 1024 柔光阴影 · 16x 纹理过滤",
    minPixelRatio: 2.0,
    maxPixelRatio: 2.5,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    shadowMapType: "pcf-soft",
    envMapIntensity: 1.0,
    clothTextureSize: 512,
    enableClothNormalMap: true,
    enableClothRoughnessMap: true,
    maxAnisotropy: 16,
    contactShadowEnabled: true,
    contactShadowOpacity: 0.34,
    ballClearcoat: 1.0,
    ballClearcoatRoughness: 0.032,
    cueBallAnisotropy: 16,
  },
  high: {
    tier: "high",
    label: "精细",
    description: "16x+ 超采抗锯齿 · 2048 精细阴影 · 16x 纹理过滤",
    minPixelRatio: 2.0,
    maxPixelRatio: 3.0,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowMapType: "pcf-soft",
    envMapIntensity: 1.15,
    clothTextureSize: 512,
    enableClothNormalMap: true,
    enableClothRoughnessMap: true,
    maxAnisotropy: 16,
    contactShadowEnabled: true,
    contactShadowOpacity: 0.28,
    ballClearcoat: 1.0,
    ballClearcoatRoughness: 0.025,
    cueBallAnisotropy: 16,
  },
};

export const QUALITY_TIER_OPTIONS: readonly QualityProfile[] = [
  QUALITY_PROFILES.performance,
  QUALITY_PROFILES.balanced,
  QUALITY_PROFILES.high,
];

export function normalizeQualityTier(raw: unknown): QualityTier {
  if (typeof raw !== "string") {
    return DEFAULT_QUALITY_TIER;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "performance") {
    return "performance";
  }
  if (normalized === "balanced") {
    return "balanced";
  }
  if (normalized === "high") {
    return "high";
  }
  return DEFAULT_QUALITY_TIER;
}

export function getQualityProfile(tier: QualityTier): QualityProfile {
  return QUALITY_PROFILES[normalizeQualityTier(tier)];
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return null;
    }
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadSavedQualityTier(storage?: StorageLike | null): QualityTier {
  try {
    const target = storage === undefined ? resolveDefaultStorage() : storage;
    if (!target) {
      return DEFAULT_QUALITY_TIER;
    }
    return normalizeQualityTier(target.getItem(QUALITY_STORAGE_KEY));
  } catch {
    return DEFAULT_QUALITY_TIER;
  }
}

export function saveQualityTier(
  tier: QualityTier,
  storage?: StorageLike | null,
): void {
  try {
    const target = storage === undefined ? resolveDefaultStorage() : storage;
    if (!target) {
      return;
    }
    target.setItem(QUALITY_STORAGE_KEY, normalizeQualityTier(tier));
  } catch {
    // Ignore storage quota or restricted context errors
  }
}
