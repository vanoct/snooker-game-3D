/**
 * Pure, zero-DOM, zero-Three.js guideline difficulty tier types and policy logic.
 * Shared cleanly across app, components, and renderer3d layers without reverse dependencies.
 */

export type GuidelineLevel = "novice" | "practice" | "standard" | "hardcore";

export type MatchGuidelineLevel = "practice" | "standard" | "hardcore";

export interface GuidelinePolicyOptions {
  readonly competitive?: boolean;
}

export interface GuidelinePolicy {
  readonly level: GuidelineLevel;
  readonly primaryMaxMeters: number | null;
  readonly showGhostBall: boolean;
  readonly showObjectLine: boolean;
  readonly showPocketHighlight: boolean;
  readonly showCueTangent: boolean;
  readonly showCushionReflect: boolean;
  readonly showPostImpactTrail: boolean;
  readonly showStunGuide: boolean;
  readonly showEscapeHints: boolean;
}

export interface GuidelineLevelOption {
  readonly value: GuidelineLevel;
  readonly label: string;
}

export interface MatchGuidelineLevelOption {
  readonly value: MatchGuidelineLevel;
  readonly label: string;
}

export const DEFAULT_GUIDELINE_LEVEL: GuidelineLevel = "practice";

export const STANDARD_GUIDE_MAX_METERS = 0.45;

export const GUIDELINE_LEVEL_OPTIONS: readonly GuidelineLevelOption[] = [
  { value: "novice", label: "新手" },
  { value: "practice", label: "练习" },
  { value: "standard", label: "标准" },
  { value: "hardcore", label: "硬核" },
];

export const MATCH_GUIDELINE_LEVEL_OPTIONS: readonly MatchGuidelineLevelOption[] = [
  { value: "practice", label: "练习" },
  { value: "standard", label: "标准" },
  { value: "hardcore", label: "硬核" },
];

export function sanitizeMatchGuidelineLevel(level: GuidelineLevel): MatchGuidelineLevel {
  return level === "novice" ? "practice" : level;
}

export function resolveGuidelinePolicy(
  level: GuidelineLevel,
  options?: GuidelinePolicyOptions,
): GuidelinePolicy {
  const competitive = options?.competitive === true;
  const effectiveLevel = competitive ? sanitizeMatchGuidelineLevel(level) : level;
  let base: GuidelinePolicy;
  switch (effectiveLevel) {
    case "novice":
      base = {
        level: "novice",
        primaryMaxMeters: null,
        showGhostBall: true,
        showObjectLine: true,
        showPocketHighlight: true,
        showCueTangent: false,
        showCushionReflect: true,
        showPostImpactTrail: true,
        showStunGuide: true,
        showEscapeHints: true,
      };
      break;
    case "practice":
      base = {
        level: "practice",
        primaryMaxMeters: null,
        showGhostBall: true,
        showObjectLine: true,
        showPocketHighlight: true,
        showCueTangent: true,
        showCushionReflect: true,
        showPostImpactTrail: false,
        showStunGuide: true,
        showEscapeHints: true,
      };
      break;
    case "standard":
      base = {
        level: "standard",
        primaryMaxMeters: STANDARD_GUIDE_MAX_METERS,
        showGhostBall: true,
        showObjectLine: false,
        showPocketHighlight: false,
        showCueTangent: false,
        showCushionReflect: false,
        showPostImpactTrail: false,
        showStunGuide: true,
        showEscapeHints: true,
      };
      break;
    case "hardcore":
      base = {
        level: "hardcore",
        primaryMaxMeters: 0,
        showGhostBall: false,
        showObjectLine: false,
        showPocketHighlight: false,
        showCueTangent: false,
        showCushionReflect: false,
        showPostImpactTrail: false,
        showStunGuide: false,
        showEscapeHints: false,
      };
      break;
  }
  if (!competitive) {
    return base;
  }
  return {
    ...base,
    showPostImpactTrail: false,
    showStunGuide: false,
    showEscapeHints: false,
  };
}
