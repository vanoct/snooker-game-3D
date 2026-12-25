import { describe, expect, it } from "vitest";
import { STANDARD_TABLE_DIMENSIONS } from "../src/core/config";
import {
  CONTACT_SHADOW_DROP_FADE_RATIO,
  CONTACT_SHADOW_Y_METERS,
  computeContactShadowAlpha,
} from "../src/renderer3d/ballRenderer";
import { REALTIME_LIGHT_SPECS } from "../src/renderer3d/lightingEnv";
import {
  DEFAULT_QUALITY_TIER,
  MAX_REALTIME_LIGHTS,
  QUALITY_STORAGE_KEY,
  QUALITY_TIER_OPTIONS,
  getQualityProfile,
  loadSavedQualityTier,
  normalizeQualityTier,
  saveQualityTier,
  type StorageLike,
} from "../src/renderer3d/qualityProfile";

const R = STANDARD_TABLE_DIMENSIONS.ballRadius;

function createMockStorage(initial: Record<string, string> = {}): StorageLike & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe("qualityProfile, lighting budget, and contact shadow math", () => {
  it("defines 3 quality tiers with valid boundaries and monotonic progression", () => {
    expect(QUALITY_TIER_OPTIONS.map((o) => o.tier)).toEqual([
      "performance",
      "balanced",
      "high",
    ]);

    const perf = getQualityProfile("performance");
    const bal = getQualityProfile("balanced");
    const high = getQualityProfile("high");

    expect(DEFAULT_QUALITY_TIER).toBe("balanced");

    expect(perf.minPixelRatio).toBe(1.0);
    expect(bal.minPixelRatio).toBe(2.0);
    expect(high.minPixelRatio).toBe(2.0);
    expect(perf.minPixelRatio).toBeLessThanOrEqual(bal.minPixelRatio);
    expect(bal.minPixelRatio).toBeLessThanOrEqual(high.minPixelRatio);

    expect(perf.maxPixelRatio).toBe(1.0);
    expect(bal.maxPixelRatio).toBe(2.5);
    expect(high.maxPixelRatio).toBe(3.0);
    expect(perf.maxPixelRatio).toBeLessThan(bal.maxPixelRatio);
    expect(bal.maxPixelRatio).toBeLessThan(high.maxPixelRatio);

    expect(perf.minPixelRatio).toBeLessThanOrEqual(perf.maxPixelRatio);
    expect(bal.minPixelRatio).toBeLessThanOrEqual(bal.maxPixelRatio);
    expect(high.minPixelRatio).toBeLessThanOrEqual(high.maxPixelRatio);

    expect(perf.envMapIntensity).toBeLessThan(bal.envMapIntensity);
    expect(bal.envMapIntensity).toBeLessThan(high.envMapIntensity);

    expect(perf.maxAnisotropy).toBe(1);
    expect(bal.maxAnisotropy).toBe(16);
    expect(high.maxAnisotropy).toBe(16);
    expect(perf.maxAnisotropy).toBeLessThanOrEqual(bal.maxAnisotropy);
    expect(bal.maxAnisotropy).toBeLessThanOrEqual(high.maxAnisotropy);

    expect(perf.cueBallAnisotropy).toBe(1);
    expect(bal.cueBallAnisotropy).toBe(16);
    expect(high.cueBallAnisotropy).toBe(16);
    expect(perf.cueBallAnisotropy).toBeLessThanOrEqual(bal.cueBallAnisotropy);
    expect(bal.cueBallAnisotropy).toBeLessThanOrEqual(high.cueBallAnisotropy);

    expect(perf.ballClearcoat).toBeLessThanOrEqual(bal.ballClearcoat);
    expect(bal.ballClearcoat).toBeLessThanOrEqual(high.ballClearcoat);

    expect(perf.ballClearcoatRoughness).toBe(0.045);
    expect(bal.ballClearcoatRoughness).toBe(0.032);
    expect(high.ballClearcoatRoughness).toBe(0.025);
    expect(perf.ballClearcoatRoughness).toBeGreaterThan(bal.ballClearcoatRoughness);
    expect(bal.ballClearcoatRoughness).toBeGreaterThan(high.ballClearcoatRoughness);

    expect(perf.clothTextureSize).toBeLessThanOrEqual(bal.clothTextureSize);
    expect(bal.clothTextureSize).toBeLessThanOrEqual(high.clothTextureSize);
    expect(perf.enableClothNormalMap).toBe(false);
    expect(perf.enableClothRoughnessMap).toBe(false);
    expect(bal.enableClothNormalMap).toBe(true);
    expect(bal.enableClothRoughnessMap).toBe(true);
    expect(high.enableClothNormalMap).toBe(true);
    expect(high.enableClothRoughnessMap).toBe(true);
  });

  it("disables realtime shadow map on performance tier while deepening contact shadows", () => {
    const perf = getQualityProfile("performance");
    const bal = getQualityProfile("balanced");
    const high = getQualityProfile("high");

    expect(perf.shadowsEnabled).toBe(false);
    expect(perf.shadowMapSize).toBe(0);
    expect(perf.shadowMapType).toBe("basic");
    expect(perf.contactShadowEnabled).toBe(true);

    expect(bal.shadowsEnabled).toBe(true);
    expect(bal.shadowMapSize).toBe(1024);
    expect(bal.shadowMapType).toBe("pcf-soft");

    expect(high.shadowsEnabled).toBe(true);
    expect(high.shadowMapSize).toBe(2048);
    expect(high.shadowMapType).toBe("pcf-soft");

    expect(perf.contactShadowOpacity).toBe(0.56);
    expect(bal.contactShadowOpacity).toBe(0.34);
    expect(high.contactShadowOpacity).toBe(0.28);
    expect(perf.contactShadowOpacity).toBeGreaterThan(bal.contactShadowOpacity);
    expect(bal.contactShadowOpacity).toBeGreaterThan(high.contactShadowOpacity);
  });

  it("normalizes tiers and persists safely via StorageLike", () => {
    expect(normalizeQualityTier("performance")).toBe("performance");
    expect(normalizeQualityTier("  HIGH ")).toBe("high");
    expect(normalizeQualityTier("Balanced")).toBe("balanced");
    expect(normalizeQualityTier("ultra")).toBe(DEFAULT_QUALITY_TIER);
    expect(normalizeQualityTier(null)).toBe(DEFAULT_QUALITY_TIER);
    expect(normalizeQualityTier(undefined)).toBe(DEFAULT_QUALITY_TIER);
    expect(normalizeQualityTier(123)).toBe(DEFAULT_QUALITY_TIER);

    const mock = createMockStorage();
    expect(loadSavedQualityTier(mock)).toBe(DEFAULT_QUALITY_TIER);

    saveQualityTier("high", mock);
    expect(mock.data.get(QUALITY_STORAGE_KEY)).toBe("high");
    expect(loadSavedQualityTier(mock)).toBe("high");

    mock.data.set(QUALITY_STORAGE_KEY, "invalid-tier");
    expect(loadSavedQualityTier(mock)).toBe(DEFAULT_QUALITY_TIER);

    // Explicitly null storage falls back safely
    expect(loadSavedQualityTier(null)).toBe(DEFAULT_QUALITY_TIER);
    expect(() => saveQualityTier("performance", null)).not.toThrow();

    // Throwing storage never leaks exceptions
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    expect(loadSavedQualityTier(throwingStorage)).toBe(DEFAULT_QUALITY_TIER);
    expect(() => saveQualityTier("high", throwingStorage)).not.toThrow();
  });

  it("enforces strict <= MAX_REALTIME_LIGHTS contract with a single shadow caster", () => {
    expect(MAX_REALTIME_LIGHTS).toBe(3);
    expect(REALTIME_LIGHT_SPECS.length).toBe(3);
    expect(REALTIME_LIGHT_SPECS.length).toBeLessThanOrEqual(MAX_REALTIME_LIGHTS);

    const shadowCasters = REALTIME_LIGHT_SPECS.filter((spec) => spec.canCastShadow);
    expect(shadowCasters).toHaveLength(1);
    expect(shadowCasters[0].id).toBe("key");
    expect(shadowCasters[0].kind).toBe("directional");
  });

  it("layers contact shadows above cloth/markings and fades smoothly to 0 on pocket drop", () => {
    // Strictly above cloth (0) and baulk/D markings (0.0004m), far below ball radius
    expect(CONTACT_SHADOW_Y_METERS).toBeGreaterThan(0.0004);
    expect(CONTACT_SHADOW_Y_METERS).toBeLessThan(R * 0.1);

    const base = 0.48;
    const restingAlpha = computeContactShadowAlpha(-R, R, true, base);
    expect(restingAlpha).toBeCloseTo(base, 8);

    // Invisible or invalid inputs strictly yield 0
    expect(computeContactShadowAlpha(-R, R, false, base)).toBe(0);
    expect(computeContactShadowAlpha(-R, R, true, 0)).toBe(0);
    expect(computeContactShadowAlpha(-R, R, true, -0.2)).toBe(0);
    expect(computeContactShadowAlpha(Number.NaN, R, true, base)).toBe(0);
    expect(computeContactShadowAlpha(-R, 0, true, base)).toBe(0);

    // Quadratic fade u * u across [0, CONTACT_SHADOW_DROP_FADE_RATIO * R]
    const fadeRange = R * CONTACT_SHADOW_DROP_FADE_RATIO;
    const midAlpha = computeContactShadowAlpha(-R + fadeRange * 0.5, R, true, base);
    expect(midAlpha).toBeCloseTo(base * 0.25, 8);

    let prev = restingAlpha;
    for (let i = 1; i <= 10; i++) {
      const dropDepth = (fadeRange * i) / 10;
      const cur = computeContactShadowAlpha(-R + dropDepth, R, true, base);
      expect(cur).toBeLessThanOrEqual(prev);
      prev = cur;
    }
    expect(prev).toBe(0);

    // Deeper inside pocket remains strictly 0
    expect(computeContactShadowAlpha(-R + fadeRange * 2, R, true, base)).toBe(0);
  });
});
