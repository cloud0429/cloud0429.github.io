/**
 * V4.4 Seasonal Ukiyo-e Scene & Autumn Maple Vignette Registry.
 *
 * - Four full seasonal scenes (`spring-hero`, `summer-bamboo`, `autumn-maple`, `winter-fuji`)
 *   organized by depth layers (`#far`, `#mid`, `#near`, `#outline`) and paired with
 *   AIC CC0 Ukiyo-e palette references (`src/lab/v4/data/ukiyoe.ts`) + Japanese traditional colors.
 * - Four distinct autumn project exhibition maple vignettes (`maple-1`..`maple-4`, Section 15.1)
 *   harmonized with `autumn-maple` on the charcoal gallery wall (`#16110E`).
 */

import type { Season } from "../data/ukiyoe";
import springHeroSvg from "./spring-hero.svg?raw";
import summerBambooSvg from "./summer-bamboo.svg?raw";
import summerChimeSvg from "./summer-chime.svg?raw";
import summerFenceSvg from "./summer-fence.svg?raw";
import summerKiyomizuSvg from "./summer-kiyomizu.svg?raw";
import autumnMapleSvg from "./autumn-maple.svg?raw";
import autumnTsutenkyoSvg from "./autumn-tsutenkyo.svg?raw";
import winterFujiSvg from "./winter-fuji.svg?raw";
import winterOtaruSvg from "./winter-otaru.svg?raw";
import maple1Svg from "./maple-1.svg?raw";
import maple2Svg from "./maple-2.svg?raw";
import maple3Svg from "./maple-3.svg?raw";
import maple4Svg from "./maple-4.svg?raw";
import summerHanabiSvg from "./summer-hanabi.svg?raw";
import nihongoStationSvg from "./nihongo-station.svg?raw";
import careerHarborSvg from "./career-harbor.svg?raw";
import tripCloudsSvg from "./trip-clouds.svg?raw";

export type SceneId =
  | "spring-hero"
  | "summer-bamboo"
  | "summer-chime"
  | "summer-fence"
  | "summer-kiyomizu"
  | "autumn-maple"
  | "autumn-tsutenkyo"
  | "winter-fuji"
  | "winter-otaru";
export type VignetteId = "maple-1" | "maple-2" | "maple-3" | "maple-4";
export type FocusSceneId = "summer-hanabi" | "nihongo-station" | "career-harbor" | "trip-clouds";

export type SceneFitMode = "contain-cover" | "cover" | "contain" | "vertical-tile";

export interface SceneDefinition {
  readonly id: SceneId | VignetteId | FocusSceneId;
  readonly season: Season;
  readonly svg: string;
  readonly viewBoxWidth: number;
  readonly viewBoxHeight: number;
  readonly theme: "light" | "dark";
  readonly priming: string;
  readonly seed: number;
  /** Framing strategy when container aspect differs slightly from viewBox */
  readonly fitMode: SceneFitMode;
  /** Normalized focal point [0..1, 0..1] preserved during framing */
  readonly anchorX: number;
  readonly anchorY: number;
  /** Default depth layer stroke budgets (desktop) */
  readonly strokeCounts: {
    readonly far: number;
    readonly mid: number;
    readonly near: number;
  };
  /** Static desktop WebP fallback path */
  readonly fallbackSrc: string;
}

export const SCENES: Record<SceneId, SceneDefinition> = {
  "spring-hero": {
    id: "spring-hero",
    season: "spring",
    svg: springHeroSvg,
    viewBoxWidth: 1440,
    viewBoxHeight: 900,
    theme: "light",
    priming: "#F5EFE2",
    seed: 183104,
    fitMode: "contain-cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: {
      far: 1520,
      mid: 1320,
      near: 680,
    },
    fallbackSrc: "/lab/v4/scenes/spring-hero.webp",
  },
  "summer-bamboo": {
    id: "summer-bamboo",
    season: "summer",
    svg: summerBambooSvg,
    viewBoxWidth: 800,
    viewBoxHeight: 1200,
    theme: "light",
    priming: "#F5EFE2",
    seed: 183305,
    fitMode: "vertical-tile",
    anchorX: 0.5,
    anchorY: 0,
    strokeCounts: {
      far: 760,
      mid: 1380,
      near: 540,
    },
    fallbackSrc: "/lab/v4/scenes/summer-bamboo.webp",
  },
  "summer-chime": {
    id: "summer-chime",
    season: "summer",
    svg: summerChimeSvg,
    viewBoxWidth: 800,
    viewBoxHeight: 720,
    theme: "light",
    priming: "#F5EFE2",
    seed: 183351,
    fitMode: "contain",
    anchorX: 0.5,
    anchorY: 0,
    strokeCounts: {
      far: 0,
      mid: 420,
      near: 480,
    },
    fallbackSrc: "/lab/v4/scenes/summer-chime.webp",
  },
  "summer-fence": {
    id: "summer-fence",
    season: "summer",
    svg: summerFenceSvg,
    viewBoxWidth: 800,
    viewBoxHeight: 460,
    theme: "light",
    priming: "#F5EFE2",
    seed: 183349,
    fitMode: "contain",
    anchorX: 0.5,
    anchorY: 1,
    strokeCounts: {
      far: 260,
      mid: 1220,
      near: 180,
    },
    fallbackSrc: "/lab/v4/scenes/summer-fence.webp",
  },
  "summer-kiyomizu": {
    id: "summer-kiyomizu",
    season: "summer",
    svg: summerKiyomizuSvg,
    viewBoxWidth: 800,
    viewBoxHeight: 1000,
    theme: "light",
    priming: "#F5EFE2",
    seed: 183378,
    fitMode: "contain",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: {
      far: 1080,
      mid: 1620,
      near: 640,
    },
    fallbackSrc: "/lab/v4/scenes/summer-kiyomizu.webp",
  },
  "autumn-maple": {
    id: "autumn-maple",
    season: "autumn",
    svg: autumnMapleSvg,
    viewBoxWidth: 1440,
    viewBoxHeight: 240,
    theme: "dark",
    priming: "#16110E",
    seed: 176809,
    fitMode: "contain-cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: {
      far: 540,
      mid: 1120,
      near: 420,
    },
    fallbackSrc: "/lab/v4/scenes/autumn-maple.webp",
  },
  "autumn-tsutenkyo": {
    id: "autumn-tsutenkyo",
    season: "autumn",
    svg: autumnTsutenkyoSvg,
    viewBoxWidth: 1440,
    viewBoxHeight: 560,
    theme: "light",
    priming: "#F6EFE2",
    seed: 176882,
    fitMode: "contain-cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: {
      far: 1720,
      mid: 3560,
      near: 2880,
    },
    fallbackSrc: "/lab/v4/scenes/autumn-tsutenkyo.webp",
  },
  "winter-fuji": {
    id: "winter-fuji",
    season: "winter",
    svg: winterFujiSvg,
    viewBoxWidth: 1440,
    viewBoxHeight: 420,
    theme: "light",
    priming: "#F3EFE7",
    seed: 183412,
    fitMode: "contain-cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: {
      far: 1120,
      mid: 1180,
      near: 480,
    },
    fallbackSrc: "/lab/v4/scenes/winter-fuji.webp",
  },
  "winter-otaru": {
    id: "winter-otaru",
    season: "winter",
    svg: winterOtaruSvg,
    viewBoxWidth: 1440,
    viewBoxHeight: 420,
    theme: "dark",
    priming: "#1B314C",
    seed: 183496,
    fitMode: "contain-cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: {
      far: 1460,
      mid: 2260,
      near: 1120,
    },
    fallbackSrc: "/lab/v4/scenes/winter-otaru.webp",
  },
};

export const VIGNETTES: Record<VignetteId, SceneDefinition> = {
  "maple-1": {
    id: "maple-1",
    season: "autumn",
    svg: maple1Svg,
    viewBoxWidth: 640,
    viewBoxHeight: 240,
    theme: "light",
    priming: "#F4EADC",
    seed: 176901,
    fitMode: "cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: { far: 210, mid: 640, near: 220 },
    fallbackSrc: "/lab/v4/scenes/autumn-maple.webp",
  },
  "maple-2": {
    id: "maple-2",
    season: "autumn",
    svg: maple2Svg,
    viewBoxWidth: 640,
    viewBoxHeight: 240,
    theme: "light",
    priming: "#F4EADC",
    seed: 176902,
    fitMode: "cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: { far: 190, mid: 660, near: 240 },
    fallbackSrc: "/lab/v4/scenes/autumn-maple.webp",
  },
  "maple-3": {
    id: "maple-3",
    season: "autumn",
    svg: maple3Svg,
    viewBoxWidth: 640,
    viewBoxHeight: 240,
    theme: "light",
    priming: "#F4EADC",
    seed: 176903,
    fitMode: "cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: { far: 200, mid: 650, near: 220 },
    fallbackSrc: "/lab/v4/scenes/autumn-maple.webp",
  },
  "maple-4": {
    id: "maple-4",
    season: "autumn",
    svg: maple4Svg,
    viewBoxWidth: 640,
    viewBoxHeight: 240,
    theme: "light",
    priming: "#F4EADC",
    seed: 176904,
    fitMode: "cover",
    anchorX: 0.5,
    anchorY: 0.5,
    strokeCounts: { far: 230, mid: 640, near: 230 },
    fallbackSrc: "/lab/v4/scenes/autumn-maple.webp",
  },
};

export function isSceneId(value: string | undefined | null): value is SceneId {
  return (
    value === "spring-hero" ||
    value === "summer-bamboo" ||
    value === "summer-chime" ||
    value === "summer-fence" ||
    value === "summer-kiyomizu" ||
    value === "autumn-maple" ||
    value === "autumn-tsutenkyo" ||
    value === "winter-fuji" ||
    value === "winter-otaru"
  );
}

export function isVignetteId(value: string | undefined | null): value is VignetteId {
  return (
    value === "maple-1" ||
    value === "maple-2" ||
    value === "maple-3" ||
    value === "maple-4"
  );
}

export function getSceneDefinition(id: string | undefined | null): SceneDefinition | null {
  if (!isSceneId(id)) return null;
  return SCENES[id];
}

export function getVignetteDefinition(id: string | undefined | null): SceneDefinition | null {
  if (!isVignetteId(id)) return null;
  return VIGNETTES[id];
}

/** 一刻花火: the focus-timer night river (fireworks are painted on top by hanabiPainter.ts). */
export const FOCUS_SCENE: SceneDefinition = {
  id: "summer-hanabi",
  season: "summer",
  svg: summerHanabiSvg,
  viewBoxWidth: 1440,
  viewBoxHeight: 900,
  theme: "dark",
  priming: "#0B1432",
  seed: 184211,
  fitMode: "cover",
  anchorX: 0.5,
  anchorY: 0.62,
  strokeCounts: { far: 1500, mid: 1800, near: 900 },
  fallbackSrc: "",
};

/** 日语复习室: twilight commuter train platform (夕暮れの駅). */
export const NIHONGO_SCENE: SceneDefinition = {
  id: "nihongo-station",
  season: "winter",
  svg: nihongoStationSvg,
  viewBoxWidth: 1200,
  viewBoxHeight: 340,
  theme: "dark",
  priming: "#192A44",
  seed: 185409,
  fitMode: "cover",
  anchorX: 0.5,
  anchorY: 0.55,
  strokeCounts: { far: 1120, mid: 1560, near: 980 },
  fallbackSrc: "/lab/v4/scenes/nihongo-station.webp",
};

/** 求职情报: morning trade harbor with container vessel & vermilion gantry cranes (朝の港). */
export const CAREER_SCENE: SceneDefinition = {
  id: "career-harbor",
  season: "winter",
  svg: careerHarborSvg,
  viewBoxWidth: 1200,
  viewBoxHeight: 340,
  theme: "dark",
  priming: "#1F3B58",
  seed: 186214,
  fitMode: "cover",
  anchorX: 0.5,
  anchorY: 0.55,
  strokeCounts: { far: 1160, mid: 1480, near: 1140 },
  fallbackSrc: "/lab/v4/scenes/career-harbor.webp",
};

/** 万里云程: dawn sea of clouds with a small vermilion-tailed plane (雲海の朝). Composed 16:10 for the entry frame. */
export const TRIP_SCENE: SceneDefinition = {
  id: "trip-clouds",
  season: "spring",
  svg: tripCloudsSvg,
  viewBoxWidth: 960,
  viewBoxHeight: 600,
  theme: "light",
  priming: "#C9CCCB",
  seed: 187025,
  fitMode: "cover",
  anchorX: 0.5,
  anchorY: 0.5,
  strokeCounts: { far: 2700, mid: 1900, near: 1100 },
  fallbackSrc: "/lab/v4/scenes/trip-clouds.webp",
};
