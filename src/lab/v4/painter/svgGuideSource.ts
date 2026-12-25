/**
 * SVG Silhouette & Ukiyo-e Bokashi Guide Source (`guideKind = "svg"`).
 *
 * Parses an original multi-layer seasonal SVG scene (`#far`, `#mid`, `#near`, `#outline`):
 * - Rasterizes each depth layer onto an offscreen analysis grid with semantic role IDs
 *   and flow hints (`horizontal`, `vertical`, `slope`, `radial`, `branch`).
 * - Computes a 2D Structure Tensor along silhouette boundaries so thick impasto strokes
 *   follow both contour tangents and shape main axes organically.
 * - Synthesizes Ukiyo-e *bokashi* (ぼかし) color gradients by blending offscreen sampled
 *   AIC CC0 Ukiyo-e palettes with Section 14.5 Japanese traditional colors (`WA_COLORS`).
 * - Extracts segmented calligraphic sumi-ink contour polylines from `#outline` per layer
 *   so ink outlines move in lockstep with their parallax plane and draw progressively on scroll.
 */

import {
  Simplex2D,
  createRng,
  hslToRgb,
  rgbToHsl,
  type SampledColor,
  type VortexState,
} from "./flowField";
import type { GuideKind, GuideSample, GuideSource, PainterTheme } from "./guideSources";
import { PaletteSampler, WA_COLORS } from "./paletteSampler";
import type { SceneDefinition } from "../scenes";

export type SceneLayerName = "far" | "mid" | "near";

export type OutlineInkStyle = "sumi" | "indigo" | "bark" | "vein";

export interface OutlineStrokeSegment {
  readonly layer: SceneLayerName;
  readonly ptsX: Float32Array;
  readonly ptsY: Float32Array;
  readonly count: number;
  readonly weight: number;
  /** Progress threshold 0.22..0.96 at which this ink contour segment is painted */
  readonly revealAt: number;
  /** Optional warm highlight ink style for veins on dark surfaces */
  readonly veinAccent: boolean;
  /** Semantic ink pigment tone so snowlines/bark/keyblocks read naturally */
  readonly inkStyle: OutlineInkStyle;
}

type FlowHintCode = 0 | 1 | 2 | 3 | 4 | 5 | 6;
// 0 = auto/tangent, 1 = horizontal, 2 = vertical, 3 = slope, 4 = radial, 5 = branch, 6 = leaf (sharp lobe tangent, zero swirl)

const FLOW_MAP: Record<string, FlowHintCode> = {
  auto: 0,
  horizontal: 1,
  vertical: 2,
  slope: 3,
  radial: 4,
  branch: 5,
  leaf: 6,
};

// Roles whose horizontal sky/mist washes should extend edge-to-edge on wider viewports
const FULL_BLEED_ROLES = new Set([
  "sky",
  "winter-sky",
  "bamboo-mist",
  "autumn-glow",
  "winter-range",
  "spring-range",
  "kasumi",
  "winter-mist",
  "vignette-glow",
  "tsutenkyo-sky",
  "tsutenkyo-hill-far",
  "tsutenkyo-mist",
  "otaru-sky",
  "otaru-horizon-mist",
  "otaru-water",
  "otaru-water-deep",
  "hanabi-sky",
  "hanabi-cloud-far",
  "hanabi-haze",
  "hanabi-hills",
  "hanabi-water",
  "hanabi-bank",
  "hanabi-bank-rim",
  "station-sky",
  "station-dusk",
  "station-trackbed",
  "harbor-sky",
  "harbor-dawn",
  "harbor-water",
  "trip-sky",
  "trip-dawn",
  "trip-sea",
]);

interface ParsedShape {
  d: string;
  role: string;
  flow: FlowHintCode;
  opacity: number;
  layer: SceneLayerName;
}

interface ParsedOutline {
  d: string;
  layer: SceneLayerName;
  weight: number;
  inkStyle: OutlineInkStyle;
}

interface LayerGrid {
  mask: Float32Array;
  roleId: Uint8Array;
  flowId: Uint8Array;
  tx: Float32Array;
  ty: Float32Array;
  coherence: Float32Array;
  gradMag: Float32Array;
  anchors: Float32Array;
  anchorCount: number;
  detailAnchors: Float32Array;
  detailAnchorCount: number;
}

export interface SvgSceneGuideOptions {
  scene: SceneDefinition;
  width: number;
  height: number;
  palette: PaletteSampler;
  seed: number;
  theme?: PainterTheme;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  const c = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * c),
    Math.round(a[1] + (b[1] - a[1]) * c),
    Math.round(a[2] + (b[2] - a[2]) * c),
  ];
}

function applyVortex(
  fx: number,
  fy: number,
  x: number,
  y: number,
  vortex?: VortexState,
): [number, number] {
  if (!vortex || !vortex.active) return [fx, fy];
  const dx = x - vortex.x;
  const dy = y - vortex.y;
  const distSq = dx * dx + dy * dy;
  const radSq = vortex.radius * vortex.radius;
  if (distSq >= radSq || distSq <= 0.5) return [fx, fy];
  const dist = Math.sqrt(distSq);
  const falloff = 1 - dist / vortex.radius;
  const influence = falloff * falloff * vortex.strength;
  const swirlX = -dy / dist;
  const swirlY = dx / dist;
  return [fx + swirlX * influence * 1.4, fy + swirlY * influence * 1.4];
}

type RoleColorSpec = {
  r: number;
  g: number;
  b: number;
  alphaScale: number;
  strokeScale: number;
  widthScale: number;
  secondaryRgb?: [number, number, number];
  secondaryRatio?: number;
};

/** Pigments for the 日语复习室 twilight train platform. Returns null for unknown station roles. */
function stationRoleColor(role: string, noiseT: number, ty: number, rng: () => number): RoleColorSpec | null {
  const mix = (a: [number, number, number], b: [number, number, number], t: number) => lerpRgb(a, b, clamp01(t));
  switch (role) {
    case "station-sky": {
      const rgb = noiseT < 0.52
        ? mix([19, 34, 62], [35, 58, 92], noiseT / 0.52)
        : mix([35, 58, 92], [86, 76, 98], (noiseT - 0.52) / 0.48);
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.78, strokeScale: 1.75, widthScale: 1.85, secondaryRgb: [27, 47, 78], secondaryRatio: 0.3 };
    }
    case "station-dusk": {
      const rgb = mix([172, 102, 66], [224, 152, 82], clamp01(ty * 0.72 + rng() * 0.28));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.66, strokeScale: 1.68, widthScale: 1.56, secondaryRgb: [198, 120, 68], secondaryRatio: 0.28 };
    }
    case "station-cloud": {
      const rgb = mix([72, 92, 122], [148, 112, 106], clamp01(0.3 + noiseT * 0.45 + rng() * 0.25));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.52, strokeScale: 1.6, widthScale: 1.4, secondaryRgb: [56, 74, 104], secondaryRatio: 0.25 };
    }
    case "station-moon":
      return { r: 255, g: 247, b: 224, alphaScale: 0.94, strokeScale: 0.46, widthScale: 0.52, secondaryRgb: [246, 228, 184], secondaryRatio: 0.26 };
    case "station-hills": {
      const rgb = mix([32, 48, 72], [24, 34, 54], clamp01(noiseT * 0.8));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.84, strokeScale: 1.28, widthScale: 1.15 };
    }
    case "station-town":
    case "station-mast":
      return { r: 24, g: 32, b: 48, alphaScale: 0.94, strokeScale: 0.74, widthScale: 0.56, secondaryRgb: [40, 48, 66], secondaryRatio: 0.22 };
    case "station-far-light":
      return { r: 248, g: 196, b: 106, alphaScale: 0.88, strokeScale: 0.36, widthScale: 0.4 };
    case "station-trackbed": {
      const rgb = mix([26, 28, 40], [20, 22, 32], clamp01(noiseT * 0.7));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.88, strokeScale: 1.48, widthScale: 1.35 };
    }
    case "station-train-body": {
      const rgb = mix([236, 224, 200], [216, 200, 174], clamp01(noiseT * 0.5 + rng() * 0.2));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.96, strokeScale: 0.82, widthScale: 0.72, secondaryRgb: [248, 240, 222], secondaryRatio: 0.26 };
    }
    case "station-train-roof":
      return { r: 48, g: 55, b: 69, alphaScale: 0.94, strokeScale: 0.78, widthScale: 0.54 };
    case "station-train-stripe": {
      const rgb = mix([217, 69, 39], [184, 50, 28], clamp01(noiseT * 0.45 + rng() * 0.2));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.98, strokeScale: 0.72, widthScale: 0.58, secondaryRgb: [236, 86, 48], secondaryRatio: 0.25 };
    }
    case "station-train-window": {
      const rgb = mix([255, 228, 160], [248, 194, 102], clamp01(rng() * 0.65));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.96, strokeScale: 0.54, widthScale: 0.52, secondaryRgb: [255, 246, 214], secondaryRatio: 0.35 };
    }
    case "station-train-under":
      return { r: 19, g: 22, b: 31, alphaScale: 0.96, strokeScale: 0.8, widthScale: 0.64 };
    case "station-canopy":
    case "station-pillar":
    case "station-sign-frame":
    case "station-platform-edge":
      return { r: 28, g: 22, b: 20, alphaScale: 0.96, strokeScale: 0.78, widthScale: 0.62, secondaryRgb: [48, 36, 30], secondaryRatio: 0.2 };
    case "station-canopy-lit":
    case "station-bench": {
      const rgb = mix([74, 52, 38], [108, 76, 50], clamp01(noiseT * 0.5 + rng() * 0.3));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.9, strokeScale: 0.86, widthScale: 0.68 };
    }
    case "station-lamp-glow": {
      const rgb = mix([246, 188, 96], [234, 146, 72], clamp01(rng() * 0.5));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.42, strokeScale: 1.1, widthScale: 1.15 };
    }
    case "station-lamp-core":
      return { r: 255, g: 248, b: 224, alphaScale: 0.98, strokeScale: 0.38, widthScale: 0.44 };
    case "station-sign-face":
      return { r: 251, g: 243, b: 224, alphaScale: 0.96, strokeScale: 0.52, widthScale: 0.48, secondaryRgb: [242, 230, 204], secondaryRatio: 0.2 };
    case "station-sign-band":
      return { r: 176, g: 48, b: 28, alphaScale: 0.96, strokeScale: 0.46, widthScale: 0.42 };
    case "station-rail-glint": {
      const rgb = mix([228, 174, 92], [198, 126, 68], clamp01(rng() * 0.55));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.56, strokeScale: 1.22, widthScale: 0.46 };
    }
    case "station-platform": {
      const rgb = mix([44, 40, 42], [32, 28, 30], clamp01(noiseT * 0.7));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.94, strokeScale: 1.16, widthScale: 1.04 };
    }
    case "station-platform-lit": {
      const rgb = mix([112, 86, 64], [148, 114, 78], clamp01(noiseT * 0.55 + rng() * 0.25));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.52, strokeScale: 1.24, widthScale: 1.05 };
    }
    case "station-tactile": {
      const rgb = mix([212, 162, 68], [186, 134, 52], clamp01(rng() * 0.5));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.94, strokeScale: 0.62, widthScale: 0.48 };
    }
    case "station-foliage":
      return { r: 24, g: 36, b: 38, alphaScale: 0.92, strokeScale: 0.72, widthScale: 0.58, secondaryRgb: [42, 58, 52], secondaryRatio: 0.24 };
    default:
      return null;
  }
}

/** Pigments for the 求职情报 Morning Trade Harbor scene (`career-harbor.svg`). */
function harborRoleColor(role: string, noiseT: number, ty: number, rng: () => number): RoleColorSpec | null {
  const mix = (a: [number, number, number], b: [number, number, number], t: number) => lerpRgb(a, b, clamp01(t));
  switch (role) {
    case "harbor-sky": {
      const rgb = noiseT < 0.52
        ? mix([28, 54, 86], [52, 84, 118], noiseT / 0.52)
        : mix([52, 84, 118], [108, 124, 146], (noiseT - 0.52) / 0.48);
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.8, strokeScale: 1.72, widthScale: 1.82, secondaryRgb: [36, 66, 102], secondaryRatio: 0.28 };
    }
    case "harbor-dawn": {
      const rgb = mix([204, 134, 82], [238, 182, 110], clamp01(ty * 0.68 + rng() * 0.32));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.72, strokeScale: 1.65, widthScale: 1.56, secondaryRgb: [224, 148, 92], secondaryRatio: 0.28 };
    }
    case "harbor-sun-halo": {
      const rgb = mix([248, 214, 148], [240, 178, 104], clamp01(rng() * 0.55));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.48, strokeScale: 1.25, widthScale: 1.3 };
    }
    case "harbor-sun":
      return { r: 255, g: 246, b: 216, alphaScale: 0.96, strokeScale: 0.48, widthScale: 0.54, secondaryRgb: [248, 224, 168], secondaryRatio: 0.28 };
    case "harbor-cloud": {
      const rgb = mix([112, 132, 158], [202, 162, 136], clamp01(0.32 + noiseT * 0.42 + rng() * 0.24));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.56, strokeScale: 1.52, widthScale: 1.36, secondaryRgb: [86, 108, 138], secondaryRatio: 0.24 };
    }
    case "harbor-hills": {
      const rgb = mix([46, 70, 98], [34, 52, 76], clamp01(noiseT * 0.78));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.86, strokeScale: 1.28, widthScale: 1.12 };
    }
    case "harbor-water": {
      const rgb = mix([26, 54, 84], [40, 74, 108], clamp01(noiseT * 0.65 + ty * 0.25));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.86, strokeScale: 1.58, widthScale: 1.4, secondaryRgb: [20, 42, 68], secondaryRatio: 0.3 };
    }
    case "harbor-shimmer": {
      const rgb = mix([240, 192, 108], [250, 224, 162], clamp01(rng() * 0.65));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.66, strokeScale: 1.12, widthScale: 0.52 };
    }
    case "harbor-water-reflect": {
      const rgb = mix([168, 66, 40], [198, 92, 52], clamp01(rng() * 0.5));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.44, strokeScale: 1.15, widthScale: 0.55 };
    }
    case "harbor-ship-hull":
      return { r: 24, g: 36, b: 52, alphaScale: 0.96, strokeScale: 0.84, widthScale: 0.66, secondaryRgb: [38, 52, 72], secondaryRatio: 0.22 };
    case "harbor-ship-line":
      return { r: 204, g: 64, b: 36, alphaScale: 0.96, strokeScale: 0.62, widthScale: 0.44 };
    case "harbor-ship-bridge":
    case "harbor-lighthouse": {
      const rgb = mix([246, 236, 214], [228, 214, 188], clamp01(noiseT * 0.5 + rng() * 0.2));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.96, strokeScale: 0.64, widthScale: 0.56 };
    }
    case "harbor-beacon-glow":
      return { r: 255, g: 232, b: 164, alphaScale: 0.82, strokeScale: 0.58, widthScale: 0.62 };
    case "harbor-quay": {
      const rgb = mix([42, 36, 34], [28, 24, 22], clamp01(noiseT * 0.7));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.96, strokeScale: 1.14, widthScale: 0.98 };
    }
    case "harbor-quay-lit": {
      const rgb = mix([112, 92, 72], [144, 118, 88], clamp01(noiseT * 0.55 + rng() * 0.25));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.58, strokeScale: 1.05, widthScale: 0.85 };
    }
    case "harbor-crane": {
      const rgb = mix([216, 68, 38], [186, 48, 26], clamp01(noiseT * 0.45 + rng() * 0.2));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.98, strokeScale: 0.66, widthScale: 0.52, secondaryRgb: [236, 86, 48], secondaryRatio: 0.24 };
    }
    case "harbor-crane-deep":
      return { r: 158, g: 44, b: 24, alphaScale: 0.94, strokeScale: 0.62, widthScale: 0.48 };
    case "harbor-box-ochre": {
      const rgb = mix([214, 156, 56], [190, 134, 44], clamp01(rng() * 0.45));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.96, strokeScale: 0.66, widthScale: 0.58 };
    }
    case "harbor-box-vermilion": {
      const rgb = mix([206, 62, 34], [176, 46, 24], clamp01(rng() * 0.45));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.96, strokeScale: 0.66, widthScale: 0.58 };
    }
    case "harbor-box-prussian": {
      const rgb = mix([36, 70, 106], [26, 54, 86], clamp01(rng() * 0.45));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.96, strokeScale: 0.66, widthScale: 0.58 };
    }
    case "harbor-box-cypress": {
      const rgb = mix([56, 94, 72], [42, 74, 56], clamp01(rng() * 0.45));
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.96, strokeScale: 0.66, widthScale: 0.58 };
    }
    default:
      return null;
  }
}

/** Pigments for the 万里云程 dawn cloud sea (`trip-clouds.svg`). Returns null for unknown trip roles. */
function tripRoleColor(role: string, noiseT: number, ty: number, rng: () => number): RoleColorSpec | null {
  type Rgb = [number, number, number];
  const spec = (a: Rgb, b: Rgb, t: number, alphaScale: number, strokeScale: number, widthScale: number): RoleColorSpec => {
    const [r, g, bl] = lerpRgb(a, b, clamp01(t));
    return { r, g, b: bl, alphaScale, strokeScale, widthScale };
  };
  switch (role) {
    case "trip-sky":
      return spec([66, 112, 146], [146, 180, 190], ty * 0.72 + noiseT * 0.28, 0.68, 1.5, 1.5);
    case "trip-dawn":
      return spec([226, 190, 164], [240, 170, 118], ty * 0.6 + noiseT * 0.4, 0.68, 1.4, 1.3);
    case "trip-trail":
      return spec([255, 249, 237], [248, 232, 212], rng(), 0.68, 1, 0.55);
    case "trip-sun":
      return spec([233, 73, 42], [222, 92, 58], rng(), 0.92, 0.55, 0.6);
    case "trip-sea":
      return spec([196, 200, 210], [238, 214, 198], noiseT * 0.7 + rng() * 0.3, 0.68, 1.4, 1.2);
    case "trip-isle-far":
      return spec([112, 146, 168], [142, 164, 178], noiseT, 0.84, 0.9, 0.8);
    case "trip-isle":
      return spec([43, 74, 111], [58, 98, 122], noiseT * 0.8 + rng() * 0.2, 0.92, 0.85, 0.75);
    case "trip-isle-lit":
      return spec([196, 122, 96], [222, 158, 122], rng(), 0.84, 0.8, 0.62);
    case "trip-plane":
      return spec([255, 250, 238], [240, 230, 214], rng() * 0.6, 0.98, 0.6, 0.55);
    case "trip-tail":
      return spec([233, 73, 42], [196, 50, 28], rng() * 0.6, 0.98, 0.5, 0.5);
    case "trip-wing":
      return spec([44, 76, 108], [70, 102, 130], rng() * 0.6, 0.96, 0.6, 0.5);
    case "trip-cloud-veil":
    case "trip-cloud-deep":
    case "trip-cloud-shade":
      return spec([160, 176, 198], [198, 198, 208], noiseT, 0.68, 1.15, 1);
    case "trip-cloud":
      return spec([255, 249, 237], [250, 234, 216], noiseT * 0.6 + rng() * 0.4, 0.9, 0.95, 0.95);
    case "trip-cloud-warm":
      return spec([240, 190, 160], [248, 214, 188], rng(), 0.66, 1.1, 0.75);
    default:
      return null;
  }
}

/** Pigments for the 一刻花火 night river. Returns null for unknown hanabi roles. */
function hanabiRoleColor(role: string, noiseT: number, ty: number, rng: () => number): RoleColorSpec | null {
  const mix = (a: [number, number, number], b: [number, number, number], t: number) => lerpRgb(a, b, clamp01(t));
  switch (role) {
    case "hanabi-sky": {
      // Deep velvety midnight indigo zenith -> rich Prussian blue -> warm dusky horizon
      // Keep alphaScale = 0.70 so broad night-sky oil brushwork stays velvety without harsh white ridges
      const rgb = noiseT < 0.56
        ? mix([10, 18, 46], [22, 36, 76], noiseT / 0.56)
        : mix([22, 36, 76], [48, 50, 90], (noiseT - 0.56) / 0.44);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.70,
        strokeScale: 1.96,
        widthScale: 2.08,
        secondaryRgb: [16, 26, 58],
        secondaryRatio: 0.34,
      };
    }
    case "hanabi-cloud-far": {
      const rgb = mix([22, 32, 66], [46, 50, 90], clamp01(0.25 + noiseT * 0.55 + rng() * 0.2));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.46,
        strokeScale: 1.76,
        widthScale: 1.66,
        secondaryRgb: [16, 24, 52],
        secondaryRatio: 0.28,
      };
    }
    case "hanabi-haze": {
      // Soft dusky plum-amber horizon mist (translucent glaze, never muddy blobs)
      const rgb = mix([54, 46, 82], [116, 76, 94], clamp01(ty * 0.65 + rng() * 0.35));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.44,
        strokeScale: 1.76,
        widthScale: 1.64,
        secondaryRgb: [78, 58, 86],
        secondaryRatio: 0.26,
      };
    }
    case "hanabi-hills": {
      const rgb = mix([24, 34, 62], [14, 20, 44], clamp01(noiseT * 0.85));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.68,
        strokeScale: 1.38,
        widthScale: 1.18,
        secondaryRgb: [18, 26, 52],
        secondaryRatio: 0.26,
      };
    }
    case "hanabi-town-far":
    case "hanabi-skyline":
      return {
        r: 13,
        g: 17,
        b: 32,
        alphaScale: 0.96,
        strokeScale: 0.84,
        widthScale: 0.66,
        secondaryRgb: [28, 32, 52],
        secondaryRatio: 0.22,
      };
    case "hanabi-distant-light": {
      const rgb: [number, number, number] = rng() < 0.62 ? [255, 214, 124] : [248, 166, 76];
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.68, strokeScale: 0.40, widthScale: 0.44 };
    }
    case "hanabi-water": {
      // Calm reflective night river: twilight slate-indigo horizon -> deep river navy -> near-bank obsidian
      const rgb = noiseT < 0.45
        ? mix([34, 48, 86], [19, 32, 66], noiseT / 0.45)
        : mix([19, 32, 66], [10, 17, 38], (noiseT - 0.45) / 0.55);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.70,
        strokeScale: 1.88,
        widthScale: 1.80,
        secondaryRgb: [28, 44, 80],
        secondaryRatio: 0.30,
      };
    }
    case "hanabi-water-sheen": {
      const rgb = mix([54, 72, 116], [84, 86, 128], clamp01(0.25 + rng() * 0.55));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.44,
        strokeScale: 1.66,
        widthScale: 0.74,
        secondaryRgb: [38, 54, 92],
        secondaryRatio: 0.26,
      };
    }
    case "hanabi-water-shadow":
      return {
        r: 10,
        g: 16,
        b: 34,
        alphaScale: 0.66,
        strokeScale: 1.24,
        widthScale: 0.88,
      };
    case "hanabi-bridge-pier":
      return {
        r: 22,
        g: 18,
        b: 28,
        alphaScale: 1.02,
        strokeScale: 0.70,
        widthScale: 0.48,
        secondaryRgb: [46, 36, 44],
        secondaryRatio: 0.22,
      };
    case "hanabi-bridge-deck":
    case "hanabi-bridge":
      return {
        r: 32,
        g: 24,
        b: 32,
        alphaScale: 1.02,
        strokeScale: 0.84,
        widthScale: 0.56,
        secondaryRgb: [68, 48, 44],
        secondaryRatio: 0.24,
      };
    case "hanabi-bridge-lit": {
      // Warm amber lantern glow grazing the arched wooden bridge fascia
      const rgb = mix([128, 76, 44], [192, 122, 62], rng() * 0.75);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.68,
        strokeScale: 0.82,
        widthScale: 0.44,
        secondaryRgb: [228, 158, 80],
        secondaryRatio: 0.28,
      };
    }
    case "hanabi-bridge-rail":
      return {
        r: 28,
        g: 22,
        b: 32,
        alphaScale: 1.02,
        strokeScale: 0.60,
        widthScale: 0.40,
        secondaryRgb: [72, 56, 60],
        secondaryRatio: 0.24,
      };
    case "hanabi-lantern-glow": {
      const rgb = mix([252, 178, 80], [234, 114, 48], rng() * 0.68);
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.60, strokeScale: 0.66, widthScale: 0.74 };
    }
    case "hanabi-lantern-core":
    case "hanabi-lantern": {
      const roll = rng();
      const rgb: [number, number, number] =
        roll < 0.42 ? [255, 246, 206] : roll < 0.82 ? [255, 198, 92] : [244, 126, 58];
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.68, strokeScale: 0.44, widthScale: 0.48 };
    }
    case "hanabi-reflect-gold":
    case "hanabi-reflect": {
      // Shimmering horizontal golden lantern & yakatabune reflections (alphaScale <= 0.68 -> no dark grooves)
      const roll = rng();
      const rgb: [number, number, number] =
        roll < 0.34 ? [255, 228, 142] : roll < 0.78 ? [246, 178, 68] : [214, 120, 46];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: lerp(0.68, 0.38, clamp01(ty * 0.85)),
        strokeScale: 0.96,
        widthScale: 0.48,
        secondaryRgb: [255, 238, 176],
        secondaryRatio: 0.32,
      };
    }
    case "hanabi-boat-hull":
    case "hanabi-boat":
      return {
        r: 20,
        g: 15,
        b: 22,
        alphaScale: 1.04,
        strokeScale: 0.76,
        widthScale: 0.52,
        secondaryRgb: [56, 40, 42],
        secondaryRatio: 0.22,
      };
    case "hanabi-boat-roof":
      return {
        r: 32,
        g: 26,
        b: 40,
        alphaScale: 1.02,
        strokeScale: 0.76,
        widthScale: 0.48,
        secondaryRgb: [64, 56, 78],
        secondaryRatio: 0.24,
      };
    case "hanabi-boat-window": {
      const roll = rng();
      const rgb: [number, number, number] =
        roll < 0.40 ? [255, 234, 154] : roll < 0.82 ? [248, 184, 76] : [224, 132, 48];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.68,
        strokeScale: 0.52,
        widthScale: 0.46,
        secondaryRgb: [255, 248, 212],
        secondaryRatio: 0.34,
      };
    }
    case "hanabi-bank":
      return {
        r: 8,
        g: 10,
        b: 18,
        alphaScale: 0.98,
        strokeScale: 1.62,
        widthScale: 1.56,
        secondaryRgb: [16, 20, 34],
        secondaryRatio: 0.24,
      };
    case "hanabi-bank-rim":
      return {
        r: 36,
        g: 46,
        b: 74,
        alphaScale: 0.64,
        strokeScale: 1.06,
        widthScale: 0.48,
        secondaryRgb: [58, 66, 94],
        secondaryRatio: 0.22,
      };
    case "hanabi-crowd":
      return {
        r: 6,
        g: 7,
        b: 14,
        alphaScale: 1.08,
        strokeScale: 0.64,
        widthScale: 0.96,
        secondaryRgb: [20, 20, 34],
        secondaryRatio: 0.20,
      };
    case "hanabi-crowd-rim": {
      // Warm firelight/lantern rim catchlight separating dark yukata silhouettes from river
      const rgb = mix([172, 104, 80], [236, 168, 102], rng() * 0.78);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.70,
        strokeScale: 0.62,
        widthScale: 0.48,
        secondaryRgb: [248, 194, 132],
        secondaryRatio: 0.28,
      };
    }
    case "hanabi-fan": {
      const roll = rng();
      const rgb: [number, number, number] =
        roll < 0.56 ? [216, 72, 50] : roll < 0.84 ? [238, 124, 78] : [248, 226, 194];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.96,
        strokeScale: 0.46,
        widthScale: 0.94,
        secondaryRgb: [252, 224, 186],
        secondaryRatio: 0.22,
      };
    }
    case "hanabi-willow-bough":
      return {
        r: 18,
        g: 24,
        b: 22,
        alphaScale: 1.02,
        strokeScale: 0.82,
        widthScale: 0.56,
        secondaryRgb: [36, 44, 36],
        secondaryRatio: 0.22,
      };
    case "hanabi-willow-leaf":
    case "hanabi-willow": {
      const roll = rng();
      const rgb = roll < 0.22
        ? ([78, 110, 74] as [number, number, number])
        : mix([20, 56, 40], [48, 90, 62], rng());
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.96,
        strokeScale: 0.78,
        widthScale: 0.54,
        secondaryRgb: [14, 36, 26],
        secondaryRatio: 0.24,
      };
    }
    default:
      return null;
  }
}

function parseSvgDocument(svgString: string): {
  shapes: ParsedShape[];
  outlines: ParsedOutline[];
} {
  const shapes: ParsedShape[] = [];
  const outlines: ParsedOutline[] = [];

  if (typeof DOMParser === "undefined") {
    return { shapes, outlines };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, "image/svg+xml");

  const layerNames: SceneLayerName[] = ["far", "mid", "near"];
  for (const layerName of layerNames) {
    const group = doc.getElementById(layerName);
    if (!group) continue;
    const paths = group.querySelectorAll("path");
    for (const el of Array.from(paths)) {
      const d = el.getAttribute("d");
      if (!d) continue;
      const role = el.getAttribute("data-role") || layerName;
      const flowKey = el.getAttribute("data-flow") || "auto";
      const opacityRaw = parseFloat(el.getAttribute("opacity") ?? "1");
      shapes.push({
        d,
        role,
        flow: FLOW_MAP[flowKey] ?? 0,
        opacity: Number.isFinite(opacityRaw) ? clamp01(opacityRaw) : 1,
        layer: layerName,
      });
    }
  }

  const outlineGroup = doc.getElementById("outline");
  if (outlineGroup) {
    const paths = outlineGroup.querySelectorAll("path");
    for (const el of Array.from(paths)) {
      const d = el.getAttribute("d");
      if (!d) continue;
      const layerAttr = el.getAttribute("data-layer");
      const layer: SceneLayerName =
        layerAttr === "far" || layerAttr === "near" ? layerAttr : "mid";
      const wRaw = parseFloat(el.getAttribute("data-weight") ?? "1");
      const inkRaw = el.getAttribute("data-ink");
      const inkStyle: OutlineInkStyle =
        inkRaw === "indigo" || inkRaw === "bark" || inkRaw === "vein" ? inkRaw : "sumi";
      outlines.push({
        d,
        layer,
        weight: Number.isFinite(wRaw) ? Math.max(0.28, Math.min(2.2, wRaw)) : 1,
        inkStyle,
      });
    }
  }

  return { shapes, outlines };
}

function splitSvgSubpaths(d: string): string[] {
  const parts = d
    .trim()
    .split(/(?=[Mm]\s*-?\d)/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [d];
}

export class SvgSceneGuideSource implements GuideSource {
  readonly kind: GuideKind = "svg";
  readonly scene: SceneDefinition;
  readonly width: number;
  readonly height: number;
  readonly priming: string;
  readonly theme: PainterTheme;
  primaryAnchors!: Float32Array;
  primaryAnchorCount!: number;
  detailAnchors!: Float32Array;
  detailAnchorCount!: number;

  private readonly palette: PaletteSampler;
  private readonly simplex: Simplex2D;
  private readonly colorNoise: Simplex2D;
  private readonly gw: number;
  private readonly gh: number;
  private readonly scale: number;
  private readonly offsetX: number;
  private readonly offsetY: number;
  private readonly tileCountY: number;
  private readonly tileHeightCanvas: number;

  private readonly rolesById: string[] = [""]; // index 0 = empty
  private readonly roleIdMap = new Map<string, number>();
  private readonly roleYBounds = new Map<number, [number, number]>();
  private layers!: Record<SceneLayerName, LayerGrid>;
  private outlineSegments!: Record<SceneLayerName, OutlineStrokeSegment[]>;

  /**
   * Build a guide across several tasks so the analysis (SVG parse, three layer rasters,
   * outline extraction) never blocks one frame for 50–100 ms while the page is scrolling.
   * The result is identical to the synchronous constructor.
   */
  static async createAsync(
    options: SvgSceneGuideOptions,
    pause: () => Promise<void>,
  ): Promise<SvgSceneGuideSource> {
    const guide = new SvgSceneGuideSource(options, true);
    for (const _ of guide.buildPhases(options.seed)) await pause();
    return guide;
  }

  constructor(options: SvgSceneGuideOptions, deferBuild = false) {
    this.scene = options.scene;
    this.width = Math.max(64, options.width);
    this.height = Math.max(64, options.height);
    this.palette = options.palette;
    this.theme = options.theme ?? options.scene.theme;
    this.priming = options.scene.priming;

    this.simplex = new Simplex2D(options.seed);
    this.colorNoise = new Simplex2D((options.seed + 5381) >>> 0);

    // Compute aspect-preserving viewBox -> canvas framing transform
    const vw = options.scene.viewBoxWidth;
    const vh = options.scene.viewBoxHeight;
    const scaleX = this.width / vw;
    const scaleY = this.height / vh;
    const containScale = Math.min(scaleX, scaleY);
    const coverScale = Math.max(scaleX, scaleY);

    if (options.scene.fitMode === "vertical-tile") {
      this.scale = scaleX;
      this.tileHeightCanvas = Math.max(64, vh * this.scale);
      this.tileCountY = Math.max(1, Math.ceil(this.height / this.tileHeightCanvas));
      this.offsetX = 0;
      this.offsetY = 0;
    } else {
      if (options.scene.fitMode === "cover") {
        this.scale = coverScale;
      } else if (options.scene.fitMode === "contain") {
        this.scale = containScale;
      } else {
        // "contain-cover": fill gracefully without cropping the hero subject on 1280..1600px screens
        this.scale = Math.min(coverScale, containScale * 1.18);
      }
      const drawnW = vw * this.scale;
      const drawnH = vh * this.scale;
      this.offsetX = (this.width - drawnW) * options.scene.anchorX;
      this.offsetY = (this.height - drawnH) * options.scene.anchorY;
      this.tileCountY = 1;
      this.tileHeightCanvas = drawnH;
    }

    // Analysis grid resolution (higher precision for botanical 7-lobed maple leaves, tall bamboo strips & summer-hanabi architecture)
    const isHighResScene =
      options.scene.id === "autumn-tsutenkyo" ||
      options.scene.id.startsWith("maple-") ||
      options.scene.id === "summer-hanabi";
    const maxDim = this.tileCountY > 1 || isHighResScene ? 640 : 440;
    const gScale = Math.min(1, maxDim / Math.max(this.width, this.height));
    this.gw = Math.max(96, Math.round(this.width * gScale));
    this.gh = Math.max(64, Math.round(this.height * gScale));

    if (!deferBuild) {
      for (const _ of this.buildPhases(options.seed)) {
        // Run every phase synchronously.
      }
    }
  }

  private *buildPhases(seed: number): Generator<void> {
    const { shapes, outlines } = parseSvgDocument(this.scene.svg);

    // Assign deterministic role IDs
    for (const s of shapes) {
      if (!this.roleIdMap.has(s.role)) {
        const id = this.rolesById.length;
        this.rolesById.push(s.role);
        this.roleIdMap.set(s.role, id);
      }
    }

    yield;
    const far = this.rasterizeLayer(shapes.filter((s) => s.layer === "far"));
    yield;
    const mid = this.rasterizeLayer(shapes.filter((s) => s.layer === "mid"));
    yield;
    const near = this.rasterizeLayer(shapes.filter((s) => s.layer === "near"));
    this.layers = { far, mid, near };
    yield;

    this.outlineSegments = this.extractOutlineSegments(outlines, seed + 911);

    // Expose combined mid+far anchors for generic GuideSource consumers
    this.primaryAnchors = this.layers.mid.anchors;
    this.primaryAnchorCount = this.layers.mid.anchorCount;
    this.detailAnchors = this.layers.mid.detailAnchors;
    this.detailAnchorCount = this.layers.mid.detailAnchorCount;
  }

  getLayerAnchors(layer: SceneLayerName): {
    anchors: Float32Array;
    anchorCount: number;
    detailAnchors: Float32Array;
    detailAnchorCount: number;
  } {
    const g = this.layers[layer];
    return {
      anchors: g.anchors,
      anchorCount: g.anchorCount,
      detailAnchors: g.detailAnchors,
      detailAnchorCount: g.detailAnchorCount,
    };
  }

  getOutlineSegments(layer: SceneLayerName): readonly OutlineStrokeSegment[] {
    return this.outlineSegments[layer];
  }

  getRoleName(roleId: number): string {
    return this.rolesById[roleId] ?? "";
  }

  getTransform(): {
    scale: number;
    offsetX: number;
    offsetY: number;
    width: number;
    height: number;
    viewBoxWidth: number;
    viewBoxHeight: number;
  } {
    return {
      scale: this.scale,
      offsetX: this.offsetX,
      offsetY: this.offsetY,
      width: this.width,
      height: this.height,
      viewBoxWidth: this.scene.viewBoxWidth,
      viewBoxHeight: this.scene.viewBoxHeight,
    };
  }

  /**
   * Look up the semantic SVG role name at canvas coordinate (x, y) on a specific depth layer.
   */
  getRoleAt(layer: SceneLayerName, x: number, y: number): string {
    if (x < 0 || y < 0 || x > this.width || y > this.height) return "";
    const g = this.layers[layer];
    const idx = this.gridIdx(x, y);
    if (g.mask[idx] < 0.12) return "";
    return this.rolesById[g.roleId[idx]] ?? "";
  }

  /**
   * Sample the front-most visible local pigment at (x, y) across near -> mid -> far
   * for cursor wet-paint drag trails and interactive leaf/snow effects.
   */
  sampleLocalPigment(
    x: number,
    y: number,
    rng: () => number,
  ): { r: number; g: number; b: number; role: string; layer: SceneLayerName } | null {
    if (x < 0 || y < 0 || x > this.width || y > this.height) return null;
    for (const layer of ["near", "mid", "far"] as const) {
      const s = this.sampleLayer(layer, x, y, rng, undefined, 1);
      if (s.roleId > 0 && s.alphaScale > 0.08) {
        return {
          r: s.r,
          g: s.g,
          b: s.b,
          role: this.getRoleName(s.roleId),
          layer,
        };
      }
    }
    return null;
  }

  private rasterizeLayer(shapes: ParsedShape[]): LayerGrid {
    const w = this.gw;
    const h = this.gh;
    const size = w * h;
    const mask = new Float32Array(size);
    const roleId = new Uint8Array(size);
    const flowId = new Uint8Array(size);
    const tx = new Float32Array(size);
    const ty = new Float32Array(size);
    const coherence = new Float32Array(size);
    const gradMag = new Float32Array(size);

    if (shapes.length === 0 || typeof document === "undefined") {
      return {
        mask,
        roleId,
        flowId,
        tx,
        ty,
        coherence,
        gradMag,
        anchors: new Float32Array(0),
        anchorCount: 0,
        detailAnchors: new Float32Array(0),
        detailAnchorCount: 0,
      };
    }

    const idCanvas = document.createElement("canvas");
    idCanvas.width = w;
    idCanvas.height = h;
    const idCtx = idCanvas.getContext("2d", { willReadFrequently: true });

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = w;
    maskCanvas.height = h;
    const maskCtx = maskCanvas.getContext("2d", { willReadFrequently: true });

    if (!idCtx || !maskCtx) {
      return {
        mask,
        roleId,
        flowId,
        tx,
        ty,
        coherence,
        gradMag,
        anchors: new Float32Array(0),
        anchorCount: 0,
        detailAnchors: new Float32Array(0),
        detailAnchorCount: 0,
      };
    }

    const gToCanvasX = w / this.width;
    const gToCanvasY = h / this.height;
    const sx = this.scale * gToCanvasX;
    const sy = this.scale * gToCanvasY;
    const ox = this.offsetX * gToCanvasX;
    const oy = this.offsetY * gToCanvasY;

    const drawShapeOn = (ctx: CanvasRenderingContext2D, shape: ParsedShape, fill: string, alpha: number) => {
      const p2d = new Path2D(shape.d);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      for (let tile = 0; tile < this.tileCountY; tile++) {
        const tileOy = oy + tile * this.tileHeightCanvas * gToCanvasY;
        // Full-bleed sky/mist roles stretch cleanly across horizontal bleed when canvas is wider than viewBox
        if (FULL_BLEED_ROLES.has(shape.role) && this.offsetX > 2) {
          const stretchX = w / Math.max(1, this.scene.viewBoxWidth);
          ctx.setTransform(stretchX, 0, 0, sy, 0, tileOy);
        } else {
          ctx.setTransform(sx, 0, 0, sy, ox, tileOy);
        }
        ctx.fill(p2d);
      }
      ctx.restore();
    };

    // Pass A: Exact semantic Role + Flow ID buffer (no anti-aliasing blending of IDs!)
    idCtx.clearRect(0, 0, w, h);
    idCtx.imageSmoothingEnabled = false;
    maskCtx.clearRect(0, 0, w, h);

    for (const shape of shapes) {
      const rid = this.roleIdMap.get(shape.role) ?? 1;
      // Encode roleId in R, flowId*32 in G, alpha=255
      drawShapeOn(idCtx, shape, `rgb(${rid}, ${shape.flow * 32}, 255)`, 1);
      drawShapeOn(maskCtx, shape, "#ffffff", Math.max(0.45, shape.opacity));
    }

    const idData = idCtx.getImageData(0, 0, w, h).data;
    const maskData = maskCtx.getImageData(0, 0, w, h).data;

    const idAlphaCutoff = this.scene.id === "summer-hanabi" ? 255 : 240;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const a = maskData[i * 4 + 3] / 255;
        mask[i] = a;
        if (idData[i * 4 + 3] >= idAlphaCutoff && a > 0.08) {
          const rid = idData[i * 4];
          const fid = Math.min(6, Math.round(idData[i * 4 + 1] / 32));
          roleId[i] = rid;
          flowId[i] = fid;

          const bounds = this.roleYBounds.get(rid);
          const ny = y / h;
          if (!bounds) {
            this.roleYBounds.set(rid, [ny, ny]);
          } else {
            if (ny < bounds[0]) bounds[0] = ny;
            if (ny > bounds[1]) bounds[1] = ny;
          }
        }
      }
    }

    // Separable 3x3 blur helper for smooth Structure Tensor & edge tangents
    const blur = (src: Float32Array, passes: number, stride = 1): Float32Array => {
      let cur = new Float32Array(src);
      let nxt = new Float32Array(size);
      for (let p = 0; p < passes; p++) {
        for (let y = 0; y < h; y++) {
          const y0 = Math.max(0, y - stride);
          const y2 = Math.min(h - 1, y + stride);
          for (let x = 0; x < w; x++) {
            const x0 = Math.max(0, x - stride);
            const x2 = Math.min(w - 1, x + stride);
            nxt[y * w + x] =
              (cur[y0 * w + x0] + 2 * cur[y0 * w + x] + cur[y0 * w + x2] +
                2 * cur[y * w + x0] + 4 * cur[y * w + x] + 2 * cur[y * w + x2] +
                cur[y2 * w + x0] + 2 * cur[y2 * w + x] + cur[y2 * w + x2]) / 16;
          }
        }
        const tmp = cur;
        cur = nxt;
        nxt = tmp;
      }
      return cur;
    };

    const softMask = blur(mask, 2, 1);
    const Jxx = new Float32Array(size);
    const Jxy = new Float32Array(size);
    const Jyy = new Float32Array(size);
    let maxMag = 0.0001;

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const tl = softMask[(y - 1) * w + (x - 1)];
        const tc = softMask[(y - 1) * w + x];
        const tr = softMask[(y - 1) * w + (x + 1)];
        const ml = softMask[y * w + (x - 1)];
        const mr = softMask[y * w + (x + 1)];
        const bl = softMask[(y + 1) * w + (x - 1)];
        const bc = softMask[(y + 1) * w + x];
        const br = softMask[(y + 1) * w + (x + 1)];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const m = Math.hypot(gx, gy);
        const idx = y * w + x;
        gradMag[idx] = m;
        if (m > maxMag) maxMag = m;
        Jxx[idx] = gx * gx;
        Jxy[idx] = gx * gy;
        Jyy[idx] = gy * gy;
      }
    }

    for (let i = 0; i < size; i++) {
      gradMag[i] = Math.min(1, gradMag[i] / (maxMag * 0.55));
    }

    const sJxx = blur(Jxx, 3, 2);
    const sJxy = blur(Jxy, 3, 2);
    const sJyy = blur(Jyy, 3, 2);

    const rawAnchors: number[] = [];
    const rawDetail: number[] = [];

    const DETAIL_ROLES = new Set([
      "fuji-snow",
      "fuji-snow-shadow",
      "torii-cap",
      "torii-plaque",
      "torii-base",
      "sakura-blossom",
      "sakura-petal",
      "bamboo-node",
      "bamboo-leaf",
      "bamboo-leaf-near",
      "kiyomizu-pagoda-shu",
      "kiyomizu-pagoda-roof",
      "kiyomizu-pagoda-spire",
      "kiyomizu-roof-ridge",
      "kiyomizu-stage-wood",
      "kiyomizu-pillar",
      "kiyomizu-beam",
      "kiyomizu-foliage-sunlit",
      "maple-highlight",
      "maple-gold",
      "vignette-water",
      "winter-fuji-snow",
      "winter-fuji-shadow",
      "winter-pine-snow",
      "winter-moon",
      "spring-sun",
      "tsutenkyo-roof-ridge",
      "tsutenkyo-railing",
      "tsutenkyo-pillar",
      "tsutenkyo-pier",
      "tsutenkyo-truss-beam",
      "tsutenkyo-deck-beam",
      "tsutenkyo-stream-reflect",
      "tsutenkyo-stream-reflect-gold",
      "tsutenkyo-leaf-deep",
      "tsutenkyo-leaf-crimson",
      "tsutenkyo-leaf-shu",
      "tsutenkyo-leaf-orange",
      "tsutenkyo-leaf-gold",
      "tsutenkyo-branch-mid",
      "tsutenkyo-branch-near",
      "tsutenkyo-maple-gold",
      "tsutenkyo-maple-near-shu",
      "tsutenkyo-maple-near-gold",
      "tsutenkyo-falling-leaf",
      "otaru-window-warm",
      "otaru-snow-roof",
      "otaru-snow-warm",
      "otaru-water-reflect-gold",
      "otaru-water-reflect-warm",
      "otaru-lamp-glow",
      "otaru-lamp-post",
      "otaru-lamp-core",
      "otaru-lamp-far",
      "otaru-bollard",
      "hanabi-lantern",
      "hanabi-lantern-glow",
      "hanabi-lantern-core",
      "hanabi-distant-light",
      "hanabi-bridge-lit",
      "hanabi-bridge-rail",
      "hanabi-boat-roof",
      "hanabi-boat-window",
      "hanabi-reflect-gold",
      "hanabi-crowd-rim",
      "hanabi-fan",
      "hanabi-willow-leaf",
      "fence-rail",
      "fence-knot",
      "fence-branch",
      "fence-bamboo-leaf",
      "chime-cord",
      "chime-glass",
      "chime-motif",
      "chime-highlight",
      "chime-clapper",
      "chime-tanzaku",
      "chime-tanzaku-accent",
      "station-moon",
      "station-far-light",
      "station-train-body",
      "station-train-stripe",
      "station-train-window",
      "station-lamp-glow",
      "station-lamp-core",
      "station-sign-face",
      "station-sign-band",
      "station-rail-glint",
      "station-tactile",
      "harbor-sun",
      "harbor-shimmer",
      "harbor-ship-hull",
      "harbor-ship-line",
      "harbor-ship-bridge",
      "harbor-lighthouse",
      "harbor-beacon-glow",
      "harbor-crane",
      "harbor-crane-deep",
      "harbor-box-ochre",
      "harbor-box-vermilion",
      "harbor-box-prussian",
      "harbor-box-cypress",
      "trip-sun",
      "trip-trail",
      "trip-plane",
      "trip-tail",
      "trip-wing",
    ]);

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const xx = sJxx[i];
        const xy = sJxy[i];
        const yy = sJyy[i];
        const trace = xx + yy;
        const diff = xx - yy;
        const disc = Math.hypot(diff, 2 * xy);

        if (trace > 1e-6) {
          const tangentAngle = 0.5 * Math.atan2(2 * xy, diff) + Math.PI * 0.5;
          tx[i] = Math.cos(tangentAngle);
          ty[i] = Math.sin(tangentAngle);
          coherence[i] = clamp01(disc / (trace + 1e-6));
        } else {
          tx[i] = 1;
          ty[i] = 0;
          coherence[i] = 0;
        }

        const rid = roleId[i];
        if (rid === 0 || mask[i] < 0.14) continue;

        const role = this.rolesById[rid];
        const nx = (x + 0.5) / w;
        const ny = (y + 0.5) / h;

        // Weight background sky/glow/snowfall slightly sparser so iconic foreground forms get dense lush brushwork!
        if (role === "otaru-snowfall") {
          if (x % 4 === 0 && y % 4 === 0) {
            rawAnchors.push(nx, ny);
          }
        } else if (
          role === "sky" ||
          role === "winter-sky" ||
          role === "bamboo-mist" ||
          role === "kiyomizu-sky" ||
          role === "kiyomizu-hill-far" ||
          role === "autumn-glow" ||
          role === "vignette-glow" ||
          role === "spring-range" ||
          role === "tsutenkyo-sky" ||
          role === "tsutenkyo-hill-far" ||
          role === "otaru-sky" ||
          role === "hanabi-sky" ||
          role === "hanabi-water" ||
          role === "hanabi-bank" ||
          role === "station-sky" ||
          role === "station-trackbed" ||
          role === "harbor-sky" ||
          role === "harbor-water" ||
          role === "trip-sky" ||
          role === "trip-sea"
        ) {
          if ((x + y) % 2 === 0) {
            rawAnchors.push(nx, ny);
          }
        } else {
          rawAnchors.push(nx, ny);
          // Give key focal subjects extra anchor weight for solid lush impasto fill
          if (
            role === "torii-wood" ||
            role === "torii-cap" ||
            role === "torii-base" ||
            role === "fuji-snow" ||
            role === "fuji-body" ||
            role === "sakura-blossom" ||
            role === "bamboo-culm" ||
            role === "bamboo-leaf" ||
            role === "bamboo-leaf-near" ||
            role === "kiyomizu-pagoda-shu" ||
            role === "kiyomizu-pagoda-roof" ||
            role === "kiyomizu-roof" ||
            role === "kiyomizu-roof-light" ||
            role === "kiyomizu-roof-ridge" ||
            role === "kiyomizu-stage-wood" ||
            role === "kiyomizu-pillar" ||
            role === "kiyomizu-beam" ||
            role === "kiyomizu-foliage-near" ||
            role === "kiyomizu-foliage-sunlit" ||
            role === "maple-leaf" ||
            role === "maple-highlight" ||
            role === "maple-gold" ||
            role === "winter-fuji-snow" ||
            role === "winter-pine-wood" ||
            role === "winter-pine-snow" ||
            role === "tsutenkyo-roof" ||
            role === "tsutenkyo-roof-light" ||
            role === "tsutenkyo-roof-ridge" ||
            role === "tsutenkyo-corridor-dark" ||
            role === "tsutenkyo-ravine-shade" ||
            role === "tsutenkyo-stream" ||
            role === "tsutenkyo-railing" ||
            role === "tsutenkyo-pillar" ||
            role === "tsutenkyo-pier" ||
            role === "tsutenkyo-truss-beam" ||
            role === "tsutenkyo-deck-beam" ||
            role === "tsutenkyo-stream-reflect" ||
            role === "tsutenkyo-stream-reflect-gold" ||
            role === "tsutenkyo-leaf-deep" ||
            role === "tsutenkyo-leaf-crimson" ||
            role === "tsutenkyo-leaf-shu" ||
            role === "tsutenkyo-leaf-orange" ||
            role === "tsutenkyo-leaf-gold" ||
            role === "tsutenkyo-branch-mid" ||
            role === "tsutenkyo-branch-near" ||
            role === "tsutenkyo-maple-vermilion" ||
            role === "tsutenkyo-maple-gold" ||
            role === "tsutenkyo-maple-near-shu" ||
            role === "tsutenkyo-maple-near-gold" ||
            role === "tsutenkyo-falling-leaf" ||
            role === "otaru-snow-roof" ||
            role === "otaru-window-warm" ||
            role === "otaru-window-dark" ||
            role === "otaru-stone-course" ||
            role === "otaru-snow-bank" ||
            role === "otaru-snow-warm" ||
            role === "otaru-water-reflect-gold" ||
            role === "otaru-lamp-glow" ||
            role === "otaru-lamp-post" ||
            role === "otaru-lamp-core" ||
            role === "otaru-lamp-far" ||
            role === "fence-rail" ||
            role === "fence-knot" ||
            role === "fence-post" ||
            role === "fence-branch" ||
            role === "fence-bamboo-leaf" ||
            role === "chime-cord" ||
            role === "chime-glass" ||
            role === "chime-motif" ||
            role === "chime-highlight" ||
            role === "chime-clapper" ||
            role === "chime-tanzaku" ||
            role === "chime-tanzaku-accent" ||
            role === "hanabi-distant-light" ||
            role === "hanabi-bridge-pier" ||
            role === "hanabi-bridge-deck" ||
            role === "hanabi-bridge-lit" ||
            role === "hanabi-bridge-rail" ||
            role === "hanabi-boat-hull" ||
            role === "hanabi-boat-roof" ||
            role === "hanabi-boat-window" ||
            role === "hanabi-reflect-gold" ||
            role === "hanabi-lantern-glow" ||
            role === "hanabi-lantern-core" ||
            role === "hanabi-crowd" ||
            role === "hanabi-crowd-rim" ||
            role === "hanabi-fan" ||
            role === "hanabi-willow-bough" ||
            role === "hanabi-willow-leaf"
          ) {
            rawAnchors.push(nx, ny);
            // Extra jewel-like density on small architectural/luminous details so they read crisply
            if (
              role === "kiyomizu-pagoda-shu" ||
              role === "kiyomizu-pagoda-roof" ||
              role === "tsutenkyo-railing" ||
              role === "tsutenkyo-truss-beam" ||
              role === "tsutenkyo-leaf-deep" ||
              role === "tsutenkyo-leaf-crimson" ||
              role === "tsutenkyo-leaf-shu" ||
              role === "tsutenkyo-leaf-orange" ||
              role === "tsutenkyo-leaf-gold" ||
              role === "tsutenkyo-falling-leaf" ||
              role === "maple-leaf" ||
              role === "maple-highlight" ||
              role === "maple-gold" ||
              role === "otaru-window-warm" ||
              role === "otaru-lamp-core" ||
              role === "otaru-lamp-post" ||
              role === "fence-knot" ||
              role === "chime-motif" ||
              role === "chime-highlight" ||
              role === "chime-tanzaku-accent" ||
              role === "hanabi-distant-light" ||
              role === "hanabi-bridge-rail" ||
              role === "hanabi-boat-hull" ||
              role === "hanabi-boat-window" ||
              role === "hanabi-lantern-core" ||
              role === "hanabi-crowd" ||
              role === "hanabi-crowd-rim" ||
              role === "hanabi-fan" ||
              role === "hanabi-willow-leaf"
            ) {
              rawAnchors.push(nx, ny);
            }
          }
        }

        if (gradMag[i] > 0.25 || DETAIL_ROLES.has(role)) {
          rawDetail.push(nx, ny);
        }
      }
    }

    return {
      mask,
      roleId,
      flowId,
      tx,
      ty,
      coherence,
      gradMag,
      anchors: new Float32Array(rawAnchors),
      anchorCount: rawAnchors.length >> 1,
      detailAnchors: new Float32Array(rawDetail),
      detailAnchorCount: rawDetail.length >> 1,
    };
  }

  private extractOutlineSegments(
    outlines: ParsedOutline[],
    seed: number,
  ): Record<SceneLayerName, OutlineStrokeSegment[]> {
    const result: Record<SceneLayerName, OutlineStrokeSegment[]> = {
      far: [],
      mid: [],
      near: [],
    };

    if (outlines.length === 0 || typeof document === "undefined") {
      return result;
    }

    const svgNS = "http://www.w3.org/2000/svg";
    const rng = createRng(seed);
    const stepPx = Math.max(4, Math.min(7, this.width / 220));
    const segLenCanvas = Math.max(46, Math.min(96, this.width * 0.068));

    for (const outline of outlines) {
      const subpaths = splitSvgSubpaths(outline.d);
      const isVeinAccent = outline.inkStyle === "vein" || (this.theme === "dark" && outline.weight < 1.0);

      for (const subD of subpaths) {
        let totalLen = 0;
        const pathEl = document.createElementNS(svgNS, "path");
        pathEl.setAttribute("d", subD);
        try {
          totalLen = pathEl.getTotalLength();
        } catch {
          continue;
        }
        if (!Number.isFinite(totalLen) || totalLen < 4) continue;

        const canvasLen = totalLen * this.scale;
        const numSamples = Math.max(5, Math.ceil(canvasLen / stepPx));
        const baseX: number[] = [];
        const baseY: number[] = [];

        for (let i = 0; i <= numSamples; i++) {
          const pt = pathEl.getPointAtLength((i / numSamples) * totalLen);
          baseX.push(pt.x * this.scale + this.offsetX);
          baseY.push(pt.y * this.scale + this.offsetY);
        }

        const margin = 2;
        const inBounds = (px: number, py: number) =>
          px >= margin && px <= this.width - margin && py >= margin && py <= this.height - margin;

        for (let tile = 0; tile < this.tileCountY; tile++) {
          const yShift = tile * this.tileHeightCanvas;
          const rawX = baseX;
          const rawY = tile === 0 ? baseY : baseY.map((y) => y + yShift);

          // Split into organic brush stroke segments, skipping out-of-bounds or disconnected jumps
          const pointsPerSeg = Math.max(6, Math.round(segLenCanvas / stepPx));
          let start = 0;
          while (start < rawX.length - 1) {
            // Advance past any out-of-bounds lead points so ink never pokes out of canvas
            while (start < rawX.length - 1 && !inBounds(rawX[start], rawY[start])) {
              start++;
            }
            if (start >= rawX.length - 1) break;

            let end = Math.min(rawX.length, start + pointsPerSeg + 1);
            for (let j = start + 1; j < end; j++) {
              if (
                !inBounds(rawX[j], rawY[j]) ||
                Math.hypot(rawX[j] - rawX[j - 1], rawY[j] - rawY[j - 1]) > stepPx * 3.2
              ) {
                end = j;
                break;
              }
            }
            const count = end - start;
            if (count >= 2) {
              const ptsX = new Float32Array(count);
              const ptsY = new Float32Array(count);
              for (let k = 0; k < count; k++) {
                ptsX[k] = rawX[start + k];
                ptsY[k] = rawY[start + k];
              }
              const isVignetteMaple = this.scene.id.startsWith("maple-");
              const revealAt = isVignetteMaple
                ? 0.14 + rng() * 0.52
                : 0.24 + rng() * 0.70;
              result[outline.layer].push({
                layer: outline.layer,
                ptsX,
                ptsY,
                count,
                weight: outline.weight,
                revealAt,
                veinAccent: isVeinAccent,
                inkStyle: isVeinAccent ? "vein" : outline.inkStyle,
              });
            }
            start = end >= rawX.length ? rawX.length : Math.max(start + 1, end - 1);
          }
        }
      }
    }

    // Sort segments by revealAt so engine can sweep through them in O(1) amortized time!
    for (const layer of ["far", "mid", "near"] as const) {
      result[layer].sort((a, b) => a.revealAt - b.revealAt);
    }

    return result;
  }

  private gridIdx(x: number, y: number): number {
    const gx = Math.max(0, Math.min(this.gw - 1, Math.floor((x / this.width) * this.gw)));
    const gy = Math.max(0, Math.min(this.gh - 1, Math.floor((y / this.height) * this.gh)));
    return gy * this.gw + gx;
  }

  private roleProgressY(rid: number, ny: number): number {
    const b = this.roleYBounds.get(rid);
    if (!b || b[1] <= b[0] + 0.001) return clamp01(ny);
    return clamp01((ny - b[0]) / (b[1] - b[0]));
  }

  sampleLayerAngle(
    layer: SceneLayerName,
    x: number,
    y: number,
    vortex?: VortexState,
  ): number {
    const g = this.layers[layer];
    const idx = this.gridIdx(x, y);
    const fid = g.flowId[idx];
    const coh = g.coherence[idx];
    const gMag = g.gradMag[idx];
    const nx = x / this.width;
    const ny = y / this.height;

    const microWave = this.simplex.fbm(nx * 2.4, ny * 2.4) * 0.26;

    // 1. Canonical directional axis per semantic flow hint
    let ax = 1;
    let ay = 0;

    if (fid === 1) {
      // horizontal (sky bokashi, kasumi mist, torii beams, bamboo nodes)
      ax = Math.cos(microWave * 0.45);
      ay = Math.sin(microWave * 0.45);
    } else if (fid === 2) {
      // vertical (torii pillars, bamboo culms)
      const angle = Math.PI * 0.5 + microWave * 0.22;
      ax = Math.cos(angle);
      ay = Math.sin(angle);
    } else if (fid === 3) {
      // slope (Mount Fuji sweeping radial catenary gullies, or Kiyomizu curved hinoki roof pitch)
      const apexX =
        this.offsetX +
        this.scene.viewBoxWidth *
          (this.scene.id === "summer-kiyomizu" ? 0.66 : 0.5) *
          this.scale;
      const apexY =
        this.offsetY +
        (this.scene.id === "winter-fuji"
          ? 42
          : this.scene.id === "summer-kiyomizu"
            ? 215
            : this.scene.id === "autumn-tsutenkyo"
              ? 104
              : 292) *
          this.scale;
      const dx = x - apexX;
      const dy = Math.max(24, y - apexY);
      const radialAngle = Math.atan2(dy, dx * 1.18);
      const a = radialAngle + microWave * 0.28;
      ax = Math.cos(a);
      ay = Math.sin(a);
    } else if (fid === 4) {
      // radial (blossoms, maple leaves, sun/moon)
      const a = this.simplex.fbm(nx * 3.8, ny * 3.8) * Math.PI * 0.85;
      ax = Math.cos(a);
      ay = Math.sin(a);
    } else if (fid === 5) {
      // branch / leaf blade: strongly follow Structure Tensor skeleton tangent!
      ax = g.tx[idx];
      ay = g.ty[idx];
    } else if (fid === 6) {
      // botanical 7-lobed maple leaf: hug lobe contours & veins sharply with zero vortex swirl!
      const jitter = microWave * 0.12;
      const ca = Math.cos(jitter);
      const sa = Math.sin(jitter);
      ax = g.tx[idx] * ca - g.ty[idx] * sa;
      ay = g.tx[idx] * sa + g.ty[idx] * ca;
    } else {
      ax = Math.cos(-0.18 + microWave);
      ay = Math.sin(-0.18 + microWave);
    }

    // 2. Blend cleanly with 2D Structure Tensor tangent near shape edges so brushwork hugs silhouettes
    let ttx = g.tx[idx];
    let tty = g.ty[idx];
    if (ttx * ax + tty * ay < 0) {
      ttx = -ttx;
      tty = -tty;
    }

    const edgeWeight =
      fid === 6 ? 0.94 : fid === 5 ? 0.85 : clamp01(gMag * 0.78 + coh * 0.28);
    let fx = ax * (1 - edgeWeight) + ttx * edgeWeight;
    let fy = ay * (1 - edgeWeight) + tty * edgeWeight;

    const len = Math.hypot(fx, fy) || 1;
    fx /= len;
    fy /= len;

    [fx, fy] = applyVortex(fx, fy, x, y, vortex);
    return Math.atan2(fy, fx);
  }

  /**
   * Sample seasonal Ukiyo-e + Traditional Japanese pigment color with authentic *bokashi* gradation.
   */
  private sampleRoleColor(
    role: string,
    rid: number,
    nx: number,
    ny: number,
    gMag: number,
    rng: () => number,
    passIndex: 0 | 1 | 2,
  ): {
    r: number;
    g: number;
    b: number;
    alphaScale: number;
    strokeScale: number;
    widthScale: number;
    secondaryRgb?: [number, number, number];
    secondaryRatio?: number;
  } {
    const ty = this.roleProgressY(rid, ny);
    const n = this.colorNoise.fbm(nx * 2.8 + 1.7, ny * 2.8 - 1.1);
    const noiseT = clamp01(ty + n * 0.14);

    // ----- SPRING HERO (Torii + Fuji + Sakura) -----
    if (role === "sky") {
      // Silky Hiroshige ichimonji bokashi: serene slate-indigo top -> soft spring mist -> warm linen paper
      const topBlue: [number, number, number] = this.palette.sampleNear([76, 110, 146], 0.34, rng);
      const midMist: [number, number, number] = [184, 200, 212];
      const paperWarm: [number, number, number] = [245, 239, 226];
      const rgb =
        noiseT < 0.44
          ? lerpRgb(topBlue, midMist, noiseT / 0.44)
          : lerpRgb(midMist, paperWarm, (noiseT - 0.44) / 0.56);
      // Graceful fade toward bottom AND soft feather along far-left inscription edge so there is no hard box cliff
      const leftFeather = clamp01(nx / 0.08);
      const alphaScale = lerp(0.52, 0.10, Math.pow(clamp01(ty), 1.1)) * (0.28 + 0.72 * leftFeather);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale,
        strokeScale: 1.72,
        widthScale: 1.78,
        secondaryRgb: paperWarm,
        secondaryRatio: 0.38,
      };
    }

    if (role === "spring-sun") {
      const rgb = lerpRgb([248, 224, 192], WA_COLORS.gofun, 0.42 + rng() * 0.36);
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.78, strokeScale: 0.76, widthScale: 0.86 };
    }

    if (role === "spring-range") {
      const rgb = this.palette.sampleNear([154, 174, 192], 0.34, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.42,
        strokeScale: 1.38,
        widthScale: 1.15,
        secondaryRgb: [238, 234, 224],
        secondaryRatio: 0.32,
      };
    }

    if (role === "fuji-body") {
      // Monumental Hokusai indigo bokashi: deep --wa-ai below snowline -> soft misty blue-grey at foothills
      const deepAi = this.palette.sampleNear(WA_COLORS.ai, 0.32, rng);
      const midIndigo = this.palette.sampleNear([70, 102, 136], 0.30, rng);
      const foothillMist: [number, number, number] = [174, 189, 200];
      const rgb =
        noiseT < 0.56
          ? lerpRgb(deepAi, midIndigo, noiseT / 0.56)
          : lerpRgb(midIndigo, foothillMist, (noiseT - 0.56) / 0.44);
      // Subtle sunlight from upper-left: slightly richer shadow on right flank
      const rightShade = nx > 0.51 ? 0.87 : 1.05;
      return {
        r: Math.min(255, Math.round(rgb[0] * rightShade)),
        g: Math.min(255, Math.round(rgb[1] * rightShade)),
        b: Math.min(255, Math.round(rgb[2] * rightShade)),
        alphaScale: 0.98,
        strokeScale: 1.08,
        widthScale: 0.96,
        secondaryRgb: this.palette.sampleNear([34, 58, 90], 0.28, rng),
        secondaryRatio: 0.26,
      };
    }

    if (role === "fuji-snow") {
      const lit = nx < 0.51;
      const base = lit ? WA_COLORS.gofun : ([236, 242, 248] as const);
      const rgb = this.palette.sampleNear(base, 0.12, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.06,
        strokeScale: 0.94,
        widthScale: 0.90,
        secondaryRgb: [248, 243, 232],
        secondaryRatio: 0.24,
      };
    }

    if (role === "fuji-snow-shadow") {
      const rgb = this.palette.sampleNear([138, 166, 196], 0.30, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.82,
        strokeScale: 0.92,
        widthScale: 0.82,
        secondaryRgb: [204, 218, 234],
        secondaryRatio: 0.26,
      };
    }

    if (role === "kasumi") {
      const rgb = lerpRgb([246, 240, 228], WA_COLORS.gofun, 0.48 + rng() * 0.42);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.72,
        strokeScale: 1.48,
        widthScale: 1.28,
      };
    }

    if (role === "torii-wood") {
      // Iconic --wa-shu vermilion lacquer harmonized with spring ukiyoe cinnabar — crisp, solid, luminous
      const vividShu = this.palette.sampleNear(WA_COLORS.shu, 0.22, rng);
      const deepCinnabar = this.palette.sampleNear([190, 44, 24], 0.26, rng);
      const highlightShu: [number, number, number] = [246, 98, 56];
      const roll = rng();
      const rgb =
        passIndex === 2 && roll < 0.24
          ? highlightShu
          : roll < 0.74
            ? vividShu
            : deepCinnabar;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.10,
        strokeScale: 0.86,
        widthScale: 0.72,
        secondaryRgb: deepCinnabar,
        secondaryRatio: 0.24,
      };
    }

    if (role === "torii-cap" || role === "torii-base" || role === "torii-plaque") {
      const lift = Math.round(rng() * 16);
      const isPlaqueGold = role === "torii-plaque" && passIndex === 2 && gMag > 0.25 && rng() < 0.36;
      if (isPlaqueGold) {
        return { r: 222, g: 168, b: 74, alphaScale: 0.94, strokeScale: 0.56, widthScale: 0.52 };
      }
      return {
        r: WA_COLORS.sumi[0] + lift,
        g: WA_COLORS.sumi[1] + Math.round(lift * 0.85),
        b: WA_COLORS.sumi[2] + Math.round(lift * 0.8),
        alphaScale: 1.08,
        strokeScale: 0.80,
        widthScale: 0.68,
        secondaryRgb: [48, 38, 32],
        secondaryRatio: 0.22,
      };
    }

    if (role === "sakura-branch") {
      const rgb = this.palette.sampleNear([54, 38, 32], 0.26, rng);
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.98, strokeScale: 0.82, widthScale: 0.56 };
    }

    if (role === "sakura-blossom" || role === "sakura-petal") {
      const roll = rng();
      const target =
        roll < 0.48
          ? WA_COLORS.sakura
          : roll < 0.82
            ? ([252, 236, 240] as const)
            : ([236, 164, 178] as const);
      const rgb = this.palette.sampleNear(target, 0.20, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.94,
        strokeScale: 0.48,
        widthScale: 0.52,
        secondaryRgb: [255, 251, 240],
        secondaryRatio: 0.36,
      };
    }

    // ----- SUMMER BAMBOO (Mishima Morning Mist + --wa-take) -----
    if (role === "bamboo-mist") {
      const topMist = this.palette.sampleNear([172, 190, 174], 0.42, rng);
      const paper: [number, number, number] = [245, 239, 226];
      const rgb = lerpRgb(topMist, paper, Math.pow(noiseT, 1.15));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: lerp(0.72, 0.2, ty),
        strokeScale: 1.35,
        widthScale: 1.25,
      };
    }

    if (role === "bamboo-far") {
      const rgb = this.palette.sampleNear([152, 172, 146], 0.42, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.56,
        strokeScale: 1.16,
        widthScale: 0.84,
        secondaryRgb: [212, 220, 206],
        secondaryRatio: 0.28,
      };
    }

    if (role === "bamboo-culm") {
      const midTake = this.palette.sampleNear(WA_COLORS.take, 0.34, rng);
      const sunlit: [number, number, number] = [126, 154, 102];
      const deepShade: [number, number, number] = [56, 84, 48];
      const roll = rng();
      const rgb = roll < 0.26 ? sunlit : roll < 0.78 ? midTake : deepShade;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.98,
        strokeScale: 1.15,
        widthScale: 0.84,
        secondaryRgb: sunlit,
        secondaryRatio: 0.26,
      };
    }

    if (role === "bamboo-node" || role === "bamboo-twig") {
      const rgb = this.palette.sampleNear([40, 58, 36], 0.28, rng);
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 1.0, strokeScale: 0.68, widthScale: 0.55 };
    }

    if (role === "bamboo-leaf" || role === "bamboo-leaf-near") {
      const isNear = role === "bamboo-leaf-near";
      const base = isNear ? ([64, 96, 56] as const) : WA_COLORS.take;
      const rgb = this.palette.sampleNear(base, 0.32, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: isNear ? 1.0 : 0.94,
        strokeScale: 0.94,
        widthScale: 0.68,
        secondaryRgb: [122, 152, 98],
        secondaryRatio: 0.25,
      };
    }

    // ----- SUMMER KIYOMIZU-DERA (Cliffside Stage + Vermilion Pagoda + Bamboo-Green Forest) -----
    if (role === "kiyomizu-sky") {
      // Airy Hiroshige summer morning sky bokashi feathering softly into warm linen paper on all borders
      const topMist = this.palette.sampleNear([134, 166, 174], 0.36, rng);
      const paleCeladon: [number, number, number] = [194, 210, 206];
      const paperWarm: [number, number, number] = [245, 239, 226];
      const rgb =
        noiseT < 0.48
          ? lerpRgb(topMist, paleCeladon, noiseT / 0.48)
          : lerpRgb(paleCeladon, paperWarm, (noiseT - 0.48) / 0.52);
      const edgeFeatherX = clamp01(Math.min(nx, 1 - nx) / 0.11);
      const topFeather = clamp01(ny / 0.08);
      const alphaScale =
        lerp(0.50, 0.12, Math.pow(clamp01(ty), 1.08)) *
        (0.24 + 0.76 * edgeFeatherX) *
        (0.35 + 0.65 * topFeather);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale,
        strokeScale: 1.56,
        widthScale: 1.48,
        secondaryRgb: paperWarm,
        secondaryRatio: 0.38,
      };
    }

    if (role === "kiyomizu-hill-far") {
      const rgb = this.palette.sampleNear([124, 150, 122], 0.38, rng);
      const paperHaze: [number, number, number] = [220, 224, 212];
      const blended = lerpRgb(rgb, paperHaze, clamp01(noiseT * 0.42));
      return {
        r: blended[0],
        g: blended[1],
        b: blended[2],
        alphaScale: 0.54,
        strokeScale: 1.24,
        widthScale: 1.12,
        secondaryRgb: paperHaze,
        secondaryRatio: 0.28,
      };
    }

    if (role === "kiyomizu-pagoda-shu") {
      // Jewel-like distant --wa-shu vermilion lacquer tower echoing the spring Torii
      const vividShu = this.palette.sampleNear(WA_COLORS.shu, 0.16, rng);
      const deepCinnabar: [number, number, number] = [192, 46, 26];
      const sunlitShu: [number, number, number] = [246, 98, 56];
      const roll = rng();
      const rgb =
        passIndex === 2 && roll < 0.26
          ? sunlitShu
          : roll < 0.72
            ? vividShu
            : deepCinnabar;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.12,
        strokeScale: 0.58,
        widthScale: 0.56,
        secondaryRgb: deepCinnabar,
        secondaryRatio: 0.22,
      };
    }

    if (role === "kiyomizu-pagoda-roof") {
      const base = this.palette.sampleNear([64, 56, 51], 0.22, rng);
      const lift = passIndex === 2 && rng() < 0.28 ? 22 : 0;
      return {
        r: Math.min(255, base[0] + lift),
        g: Math.min(255, base[1] + Math.round(lift * 0.9)),
        b: Math.min(255, base[2] + Math.round(lift * 0.85)),
        alphaScale: 1.06,
        strokeScale: 0.60,
        widthScale: 0.54,
        secondaryRgb: [40, 34, 30],
        secondaryRatio: 0.24,
      };
    }

    if (role === "kiyomizu-pagoda-spire") {
      const goldGlint = passIndex === 2 && rng() < 0.34;
      return goldGlint
        ? { r: 214, g: 162, b: 74, alphaScale: 0.96, strokeScale: 0.50, widthScale: 0.48 }
        : { r: 44, g: 36, b: 30, alphaScale: 1.02, strokeScale: 0.54, widthScale: 0.48 };
    }

    if (role === "kiyomizu-roof") {
      // Monumental Hinoki-bark roof (桧皮葺) in deep warm grey-brown
      const upperTaupe = this.palette.sampleNear([80, 70, 64], 0.24, rng);
      const deepEave: [number, number, number] = [50, 43, 39];
      const rgb = lerpRgb(upperTaupe, deepEave, clamp01(noiseT * 0.82));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.08,
        strokeScale: 0.92,
        widthScale: 0.78,
        secondaryRgb: [38, 32, 28],
        secondaryRatio: 0.26,
      };
    }

    if (role === "kiyomizu-roof-light") {
      // Sunlit warm slate-taupe sweep across upper hinoki roof slope
      const sunlitRoof = this.palette.sampleNear([114, 102, 92], 0.26, rng);
      const midBark: [number, number, number] = [88, 78, 70];
      const rgb = lerpRgb(sunlitRoof, midBark, noiseT * 0.65);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.92,
        strokeScale: 0.88,
        widthScale: 0.74,
        secondaryRgb: [142, 128, 114],
        secondaryRatio: 0.24,
      };
    }

    if (role === "kiyomizu-roof-ridge") {
      const lift = Math.round(rng() * 14);
      return {
        r: 44 + lift,
        g: 38 + Math.round(lift * 0.9),
        b: 34 + Math.round(lift * 0.85),
        alphaScale: 1.08,
        strokeScale: 0.72,
        widthScale: 0.60,
        secondaryRgb: [86, 76, 68],
        secondaryRatio: 0.20,
      };
    }

    if (role === "kiyomizu-hall-wall") {
      // Shadowed sanctuary timber interior with occasional subtle warm ochre lantern gleam
      const lanternSpark = passIndex === 2 && rng() < 0.16;
      if (lanternSpark) {
        return { r: 204, g: 138, b: 62, alphaScale: 0.86, strokeScale: 0.56, widthScale: 0.52 };
      }
      const deepWall = this.palette.sampleNear([62, 38, 24], 0.20, rng);
      return {
        r: deepWall[0],
        g: deepWall[1],
        b: deepWall[2],
        alphaScale: 1.02,
        strokeScale: 0.76,
        widthScale: 0.68,
        secondaryRgb: [36, 22, 14],
        secondaryRatio: 0.28,
      };
    }

    if (role === "kiyomizu-stage-wood") {
      // Warm sunlit ochre & burnt sienna timber along the iconic Kiyomizu veranda & balustrade
      const warmOchre: [number, number, number] = [194, 124, 58];
      const richSienna = this.palette.sampleNear([154, 86, 42], 0.22, rng);
      const roll = rng();
      const rgb =
        passIndex === 2 && roll < 0.34
          ? [216, 150, 74] as [number, number, number]
          : roll < 0.56
            ? warmOchre
            : richSienna;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.08,
        strokeScale: 0.74,
        widthScale: 0.60,
        secondaryRgb: [118, 62, 30],
        secondaryRatio: 0.24,
      };
    }

    if (role === "kiyomizu-pillar") {
      // Soaring zelkova cliffside stilts: sunlit ochre-sienna top fading gently toward deep umber in ravine
      const sunlitTimber: [number, number, number] = [176, 102, 48];
      const midTimber = this.palette.sampleNear([142, 76, 38], 0.20, rng);
      const lowerUmber: [number, number, number] = [94, 48, 26];
      const baseRgb =
        noiseT < 0.55
          ? lerpRgb(sunlitTimber, midTimber, noiseT / 0.55)
          : lerpRgb(midTimber, lowerUmber, (noiseT - 0.55) / 0.45);
      const rgb =
        passIndex === 2 && rng() < 0.28
          ? ([202, 132, 66] as [number, number, number])
          : baseRgb;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.10,
        strokeScale: 0.80,
        widthScale: 0.52,
        secondaryRgb: [78, 40, 22],
        secondaryRatio: 0.26,
      };
    }

    if (role === "kiyomizu-beam") {
      // Interlocking horizontal nuki tie-beams in burnt ochre & chestnut
      const litBeam: [number, number, number] = [168, 96, 46];
      const deepBeam: [number, number, number] = [112, 60, 30];
      const rgb = lerpRgb(litBeam, deepBeam, clamp01(noiseT * 0.75 + rng() * 0.2));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.08,
        strokeScale: 0.76,
        widthScale: 0.50,
        secondaryRgb: [76, 40, 22],
        secondaryRatio: 0.22,
      };
    }

    if (role === "kiyomizu-wood-dark") {
      // Deep umber recessed timber stilts & under-deck shadow structure
      const umber = this.palette.sampleNear([68, 38, 22], 0.18, rng);
      const lift = Math.round(rng() * 14);
      return {
        r: Math.max(24, umber[0] - 8 + lift),
        g: Math.max(16, umber[1] - 6 + Math.round(lift * 0.8)),
        b: Math.max(12, umber[2] - 4 + Math.round(lift * 0.7)),
        alphaScale: 1.04,
        strokeScale: 0.74,
        widthScale: 0.54,
        secondaryRgb: [40, 22, 14],
        secondaryRatio: 0.28,
      };
    }

    if (role === "kiyomizu-ravine-shade") {
      // Cool deep cedar-green & umber ravine shadow behind scaffolding so wooden stilts stand out
      const deepCedar = this.palette.sampleNear([40, 58, 38], 0.28, rng);
      const shadowUmber: [number, number, number] = [44, 34, 24];
      const rgb = lerpRgb(shadowUmber, deepCedar, clamp01(noiseT * 0.85));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.94,
        strokeScale: 1.06,
        widthScale: 1.08,
        secondaryRgb: [28, 38, 26],
        secondaryRatio: 0.26,
      };
    }

    if (role === "kiyomizu-forest-far") {
      const mistyTake = this.palette.sampleNear([104, 134, 96], 0.36, rng);
      const deepSlope: [number, number, number] = [78, 108, 72];
      const rgb = lerpRgb(mistyTake, deepSlope, noiseT * 0.65);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.76,
        strokeScale: 1.04,
        widthScale: 0.92,
        secondaryRgb: [154, 178, 142],
        secondaryRatio: 0.24,
      };
    }

    if (role === "kiyomizu-foliage-mid" || role === "kiyomizu-foliage-near") {
      const isNear = role === "kiyomizu-foliage-near";
      const midTake = this.palette.sampleNear(WA_COLORS.take, 0.30, rng);
      const deepCanopy: [number, number, number] = isNear ? [48, 76, 44] : [58, 88, 52];
      const brightLeaf: [number, number, number] = [112, 144, 88];
      const roll = rng();
      const rgb = roll < 0.24 ? brightLeaf : roll < 0.72 ? midTake : deepCanopy;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: isNear ? 1.02 : 0.94,
        strokeScale: isNear ? 0.82 : 0.90,
        widthScale: isNear ? 0.74 : 0.82,
        secondaryRgb: isNear ? [126, 156, 94] : [72, 102, 62],
        secondaryRatio: 0.28,
      };
    }

    if (role === "kiyomizu-foliage-sunlit") {
      // Sun-dappled fresh summer young leaves harmonizing with bamboo-green
      const sunlitGreen = this.palette.sampleNear([132, 162, 98], 0.28, rng);
      const warmOlive: [number, number, number] = [156, 180, 108];
      const rgb = rng() < 0.36 ? warmOlive : sunlitGreen;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.96,
        strokeScale: 0.70,
        widthScale: 0.66,
        secondaryRgb: WA_COLORS.take as unknown as [number, number, number],
        secondaryRatio: 0.24,
      };
    }

    if (role === "kiyomizu-branch-near") {
      const bark = this.palette.sampleNear([54, 38, 28], 0.22, rng);
      return {
        r: bark[0],
        g: bark[1],
        b: bark[2],
        alphaScale: 0.98,
        strokeScale: 0.72,
        widthScale: 0.50,
      };
    }

    if (role === "kiyomizu-mist" || role === "kiyomizu-mist-low") {
      const rgb = lerpRgb([246, 240, 228], WA_COLORS.gofun, 0.45 + rng() * 0.45);
      const isLow = role === "kiyomizu-mist-low";
      // Keep alphaScale <= 0.68 so soft luminous mist never triggers dark impasto shadow grooves
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: isLow ? lerp(0.50, 0.68, ty) : 0.66,
        strokeScale: 1.42,
        widthScale: 1.24,
      };
    }

    // ----- AUTUMN MAPLE (Harunobu Burning Maple on Charcoal #16110E) -----
    if ((role === "autumn-glow" || role === "vignette-glow") && this.theme === "light") {
      // V4.8: autumn now sits on warm paper — a soft apricot wash fading into the ground.
      const apricot = this.palette.sampleNear([232, 178, 128], 0.22, rng);
      const paper: [number, number, number] = [244, 234, 220];
      const centerDist = Math.abs(ny - 0.5) * 2;
      const rgb = lerpRgb(apricot, paper, clamp01(centerDist * 1.1 + n * 0.2));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: lerp(0.42, 0.1, centerDist),
        strokeScale: 1.35,
        widthScale: 1.22,
      };
    }

    if (role === "autumn-glow" || role === "vignette-glow") {
      const ember = this.palette.sampleNear([86, 38, 22], 0.36, rng);
      const charcoal: [number, number, number] = [24, 18, 15];
      const centerDist = Math.abs(ny - 0.5) * 2;
      const rgb = lerpRgb(ember, charcoal, clamp01(centerDist * 1.15 + n * 0.2));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: lerp(0.58, 0.16, centerDist),
        strokeScale: 1.35,
        widthScale: 1.22,
      };
    }

    if (role === "vignette-water") {
      const deepWater = this.palette.sampleNear([38, 56, 78], 0.32, rng);
      const emberReflect: [number, number, number] = [138, 52, 34];
      const rgb = rng() < 0.28 ? lerpRgb(deepWater, emberReflect, 0.48) : deepWater;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.66,
        strokeScale: 1.22,
        widthScale: 0.82,
        secondaryRgb: [176, 86, 52],
        secondaryRatio: 0.24,
      };
    }

    if (role === "maple-far-branch") {
      return { r: 54, g: 38, b: 30, alphaScale: 0.68, strokeScale: 0.95, widthScale: 0.72 };
    }

    if (role === "maple-far-leaf") {
      const rgb = this.palette.sampleNear(
        this.theme === "light" ? [196, 108, 86] : [112, 34, 28],
        0.30,
        rng,
      );
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.56, strokeScale: 0.44, widthScale: 0.48 };
    }

    if (role === "maple-branch") {
      const bark = this.palette.sampleNear(
        this.theme === "light" ? [74, 48, 34] : [86, 58, 44],
        0.26,
        rng,
      );
      return {
        r: bark[0],
        g: bark[1],
        b: bark[2],
        alphaScale: 0.98,
        strokeScale: 0.88,
        widthScale: 0.58,
        secondaryRgb: [116, 78, 52],
        secondaryRatio: 0.24,
      };
    }

    if (role === "maple-leaf" || role === "maple-highlight" || role === "maple-gold") {
      const target =
        role === "maple-gold"
          ? ([234, 168, 52] as const)
          : role === "maple-highlight"
            ? WA_COLORS.shu
            : WA_COLORS.momiji;
      const rgb = this.palette.sampleNear(target, 0.22, rng);
      const secondary: [number, number, number] =
        role === "maple-gold"
          ? [248, 212, 104]
          : role === "maple-highlight"
            ? [242, 128, 48]
            : [224, 66, 40];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.06,
        strokeScale: 0.46,
        widthScale: 0.56,
        secondaryRgb: secondary,
        secondaryRatio: 0.30,
      };
    }

    // ----- WINTER FUJI (Hokusai Snow Cranes + --wa-ai + --wa-gofun) -----
    if (role === "winter-sky") {
      // Soft indigo-mist winter bokashi harmonizing with gofun top -> ai Colophon bottom
      const midAi = this.palette.sampleNear([72, 102, 134], 0.34, rng);
      const frostyHorizon: [number, number, number] = [242, 244, 246];
      const rgb = lerpRgb(midAi, frostyHorizon, Math.pow(noiseT, 0.85));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: lerp(0.46, 0.16, Math.pow(ty, 1.05)),
        strokeScale: 1.62,
        widthScale: 1.72,
        secondaryRgb: frostyHorizon,
        secondaryRatio: 0.34,
      };
    }

    if (role === "winter-moon") {
      return { r: 255, g: 251, b: 240, alphaScale: 0.92, strokeScale: 0.72, widthScale: 0.82 };
    }

    if (role === "winter-range") {
      const rgb = this.palette.sampleNear([76, 104, 134], 0.36, rng);
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.66, strokeScale: 1.18, widthScale: 1.04 };
    }

    if (role === "winter-fuji-base") {
      const deepAi = this.palette.sampleNear(WA_COLORS.ai, 0.34, rng);
      const mistBlue: [number, number, number] = [144, 168, 192];
      const rgb = lerpRgb(deepAi, mistBlue, noiseT * 0.78);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.98,
        strokeScale: 1.12,
        widthScale: 1.02,
        secondaryRgb: [30, 52, 82],
        secondaryRatio: 0.26,
      };
    }

    if (role === "winter-fuji-snow") {
      const rgb = this.palette.sampleNear(WA_COLORS.gofun, 0.12, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.04,
        strokeScale: 1.0,
        widthScale: 0.96,
        secondaryRgb: [232, 240, 248],
        secondaryRatio: 0.24,
      };
    }

    if (role === "winter-fuji-shadow") {
      const rgb = this.palette.sampleNear([128, 158, 190], 0.32, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.84,
        strokeScale: 0.92,
        widthScale: 0.84,
        secondaryRgb: [198, 214, 232],
        secondaryRatio: 0.25,
      };
    }

    if (role === "winter-mist") {
      const rgb = lerpRgb([242, 245, 248], WA_COLORS.gofun, 0.45 + rng() * 0.4);
      return { r: rgb[0], g: rgb[1], b: rgb[2], alphaScale: 0.72, strokeScale: 1.4, widthScale: 1.2 };
    }

    if (role === "winter-pine-wood") {
      const lift = Math.round(rng() * 16);
      return { r: 34 + lift, g: 28 + lift, b: 24 + lift, alphaScale: 1.0, strokeScale: 0.88, widthScale: 0.72 };
    }

    if (role === "winter-pine-needle") {
      const rgb = this.palette.sampleNear([38, 62, 48], 0.34, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.98,
        strokeScale: 0.76,
        widthScale: 0.76,
        secondaryRgb: [62, 92, 68],
        secondaryRatio: 0.24,
      };
    }

    if (role === "winter-pine-snow") {
      return {
        r: 255,
        g: 251,
        b: 242,
        alphaScale: 1.04,
        strokeScale: 0.82,
        widthScale: 0.84,
        secondaryRgb: [224, 236, 248],
        secondaryRatio: 0.22,
      };
    }

    // ----- AUTUMN TSUTENKYO BRIDGE (v2: Bright Airy Maple-First Kyoto Tofuku-ji Composition) -----
    if (role === "tsutenkyo-sky") {
      // Airy bright autumn morning sky wash feathering softly into warm ivory paper
      const topWarm: [number, number, number] = [234, 214, 192];
      const paleApricot: [number, number, number] = [244, 228, 206];
      const paperWarm: [number, number, number] = [246, 239, 226];
      const rgb =
        noiseT < 0.45
          ? lerpRgb(topWarm, paleApricot, noiseT / 0.45)
          : lerpRgb(paleApricot, paperWarm, (noiseT - 0.45) / 0.55);
      const edgeX = clamp01(Math.min(nx, 1 - nx) / 0.08);
      const topF = clamp01(ny / 0.06);
      const alphaScale =
        lerp(0.32, 0.08, Math.pow(clamp01(ty), 1.05)) *
        (0.28 + 0.72 * edgeX) *
        (0.4 + 0.6 * topF);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale,
        strokeScale: 1.66,
        widthScale: 1.58,
        secondaryRgb: paperWarm,
        secondaryRatio: 0.42,
      };
    }

    if (role === "tsutenkyo-hill-far") {
      // Delicate pale sunlit Kyoto autumn ridges (soft warm apricot-ochre mist, ZERO heavy grey-purple!)
      const paleOchre = this.palette.sampleNear([216, 188, 162], 0.20, rng);
      const warmMist: [number, number, number] = [236, 218, 198];
      const rgb = lerpRgb(paleOchre, warmMist, clamp01(noiseT * 0.72));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.36,
        strokeScale: 1.44,
        widthScale: 1.28,
        secondaryRgb: [244, 234, 218],
        secondaryRatio: 0.36,
      };
    }

    if (
      role === "tsutenkyo-maple-far" ||
      role === "tsutenkyo-maple-far-gold" ||
      role === "tsutenkyo-tree-far" ||
      role === "tsutenkyo-tree-far-gold"
    ) {
      // Far temperature tier: distinct sunlit autumn maple tree crowns (dappled vertical brushwork, zero swirls!)
      const isGold = role === "tsutenkyo-maple-far-gold" || role === "tsutenkyo-tree-far-gold";
      const base = isGold
        ? this.palette.sampleNear([238, 194, 118], 0.20, rng)
        : this.palette.sampleNear([222, 136, 102], 0.22, rng);
      const mistyCrown: [number, number, number] = isGold ? [246, 214, 146] : [234, 162, 126];
      const rgb = lerpRgb(base, mistyCrown, rng() * 0.45);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.68,
        strokeScale: 0.58,
        widthScale: 0.72,
        secondaryRgb: [244, 224, 198],
        secondaryRatio: 0.26,
      };
    }

    if (role === "tsutenkyo-tree-mid" || role === "tsutenkyo-tree-mid-gold") {
      // Mid-valley lush autumn tree-crown backdrop beneath individual 7-lobed maple leaves
      const isGold = role === "tsutenkyo-tree-mid-gold";
      const base = isGold
        ? this.palette.sampleNear([234, 166, 62], 0.20, rng)
        : this.palette.sampleNear([214, 84, 52], 0.22, rng);
      const warmDapple: [number, number, number] = isGold ? [246, 202, 92] : [234, 118, 56];
      const rgb = lerpRgb(base, warmDapple, rng() * 0.48);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.84,
        strokeScale: 0.52,
        widthScale: 0.74,
        secondaryRgb: isGold ? [250, 218, 120] : [178, 48, 38],
        secondaryRatio: 0.30,
      };
    }

    if (role === "tsutenkyo-mist" || role === "tsutenkyo-mist-low") {
      const isLow = role === "tsutenkyo-mist-low";
      const rgb = lerpRgb([248, 242, 230], WA_COLORS.gofun, 0.46 + rng() * 0.44);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: isLow ? lerp(0.46, 0.64, ty) : 0.60,
        strokeScale: 1.52,
        widthScale: 1.30,
      };
    }

    if (role === "tsutenkyo-ravine-shade") {
      // Light translucent warm cedar & sunlit sage valley depth (never a heavy black pit!)
      const warmShade: [number, number, number] = [148, 122, 98];
      const softSage: [number, number, number] = [128, 134, 112];
      const rgb = lerpRgb(warmShade, softSage, clamp01(noiseT * 0.65 + (rng() - 0.5) * 0.2));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.48,
        strokeScale: 1.24,
        widthScale: 1.20,
        secondaryRgb: [212, 184, 150],
        secondaryRatio: 0.30,
      };
    }

    if (role === "tsutenkyo-stream") {
      // Light, sparkling sky-celadon Sengyokukan creek reflecting bright autumn sky
      const lightTeal: [number, number, number] = [112, 154, 178];
      const paleSkyWater: [number, number, number] = [164, 194, 210];
      const rgb = lerpRgb(lightTeal, paleSkyWater, clamp01(noiseT * 0.72));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.80,
        strokeScale: 1.22,
        widthScale: 0.78,
        secondaryRgb: [218, 230, 236],
        secondaryRatio: 0.28,
      };
    }

    if (role === "tsutenkyo-stream-reflect" || role === "tsutenkyo-stream-reflect-gold") {
      // Cheerful shimmering vermilion & golden autumn reflections rippling on the bright creek
      const isGold = role === "tsutenkyo-stream-reflect-gold";
      const target = isGold ? ([246, 198, 86] as const) : ([240, 112, 56] as const);
      const rgb = this.palette.sampleNear(target, 0.18, rng);
      const glint: [number, number, number] = isGold ? [255, 244, 196] : [250, 166, 82];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.78,
        strokeScale: 1.12,
        widthScale: 0.58,
        secondaryRgb: glint,
        secondaryRatio: 0.36,
      };
    }

    if (role === "tsutenkyo-stream-rock") {
      const rock: [number, number, number] = [124, 112, 102];
      const moss: [number, number, number] = [126, 134, 98];
      const rgb = rng() < 0.35 ? moss : rock;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.84,
        strokeScale: 0.68,
        widthScale: 0.64,
        secondaryRgb: [168, 156, 142],
        secondaryRatio: 0.24,
      };
    }

    if (role === "tsutenkyo-roof") {
      // Warm dark-brown cedar/walnut wooden bridge eaves (深棕木色，不要灰黑！)
      const warmChestnut: [number, number, number] = [112, 70, 44];
      const deepCedar: [number, number, number] = [82, 49, 30];
      const rgb = lerpRgb(warmChestnut, deepCedar, clamp01(noiseT * 0.78));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.02,
        strokeScale: 0.88,
        widthScale: 0.64,
        secondaryRgb: [142, 92, 58],
        secondaryRatio: 0.24,
      };
    }

    if (role === "tsutenkyo-roof-light") {
      // Sunlit warm honey-walnut upper eaves slope
      const sunlitCedar: [number, number, number] = [156, 104, 68];
      const midWalnut: [number, number, number] = [124, 78, 49];
      const rgb = lerpRgb(sunlitCedar, midWalnut, noiseT * 0.6);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.90,
        strokeScale: 0.84,
        widthScale: 0.58,
        secondaryRgb: [184, 132, 86],
        secondaryRatio: 0.28,
      };
    }

    if (role === "tsutenkyo-roof-ridge") {
      const lift = Math.round(rng() * 14);
      return {
        r: 72 + lift,
        g: 44 + Math.round(lift * 0.85),
        b: 28 + Math.round(lift * 0.75),
        alphaScale: 1.0,
        strokeScale: 0.70,
        widthScale: 0.46,
        secondaryRgb: [126, 82, 52],
        secondaryRatio: 0.22,
      };
    }

    if (role === "tsutenkyo-corridor-dark") {
      // Airy warm sunlit amber-sienna corridor depth letting autumn maple glow peek through
      const maplePeek = passIndex === 2 && rng() < 0.28;
      if (maplePeek) {
        return { r: 234, g: 162, b: 82, alphaScale: 0.66, strokeScale: 0.54, widthScale: 0.48 };
      }
      return {
        r: 122,
        g: 76,
        b: 46,
        alphaScale: 0.64,
        strokeScale: 0.78,
        widthScale: 0.58,
        secondaryRgb: [164, 106, 62],
        secondaryRatio: 0.28,
      };
    }

    if (role === "tsutenkyo-railing" || role === "tsutenkyo-deck-beam") {
      // Sunlit warm honey-cedar & golden-ochre wooden bridge balustrade & deck girder
      const isRailing = role === "tsutenkyo-railing";
      const litCedar: [number, number, number] = isRailing ? [224, 156, 82] : [204, 130, 66];
      const warmSienna: [number, number, number] = [174, 102, 52];
      const roll = rng();
      const rgb =
        passIndex === 2 && roll < 0.36
          ? ([240, 184, 104] as [number, number, number])
          : roll < 0.68
            ? litCedar
            : warmSienna;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.06,
        strokeScale: 0.74,
        widthScale: isRailing ? 0.44 : 0.52,
        secondaryRgb: [138, 78, 40],
        secondaryRatio: 0.22,
      };
    }

    if (role === "tsutenkyo-pillar" || role === "tsutenkyo-pier" || role === "tsutenkyo-truss-beam") {
      // Warm sunlit zelkova/cedar piers, corridor columns & delicate X-truss bracing
      const sunlitWood: [number, number, number] = [196, 122, 62];
      const midCedar: [number, number, number] = [162, 92, 48];
      const lowerCedar: [number, number, number] = [124, 68, 36];
      const baseRgb =
        noiseT < 0.55
          ? lerpRgb(sunlitWood, midCedar, noiseT / 0.55)
          : lerpRgb(midCedar, lowerCedar, (noiseT - 0.55) / 0.45);
      const rgb =
        passIndex === 2 && rng() < 0.30
          ? ([220, 152, 82] as [number, number, number])
          : baseRgb;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.04,
        strokeScale: 0.76,
        widthScale: role === "tsutenkyo-truss-beam" ? 0.42 : 0.46,
        secondaryRgb: [104, 58, 32],
        secondaryRatio: 0.22,
      };
    }

    if (role === "tsutenkyo-truss-dark") {
      const lift = Math.round(rng() * 14);
      return {
        r: 98 + lift,
        g: 58 + Math.round(lift * 0.8),
        b: 34 + Math.round(lift * 0.65),
        alphaScale: 0.88,
        strokeScale: 0.72,
        widthScale: 0.48,
        secondaryRgb: [72, 42, 26],
        secondaryRatio: 0.24,
      };
    }

    if (
      role === "tsutenkyo-maple-crimson" ||
      role === "tsutenkyo-maple-vermilion" ||
      role === "tsutenkyo-maple-orange" ||
      role === "tsutenkyo-maple-gold"
    ) {
      // Mid temperature tier: vivid Kyoto koyo crimson, blazing vermilion, persimmon orange & glowing gold
      const target =
        role === "tsutenkyo-maple-gold"
          ? ([236, 178, 56] as const)
          : role === "tsutenkyo-maple-orange"
            ? ([234, 118, 42] as const)
            : role === "tsutenkyo-maple-vermilion"
              ? WA_COLORS.shu
              : WA_COLORS.momiji;
      const rgb = this.palette.sampleNear(target, 0.22, rng);
      const secondary: [number, number, number] =
        role === "tsutenkyo-maple-gold"
          ? [252, 218, 110]
          : role === "tsutenkyo-maple-orange"
            ? [244, 162, 58]
            : role === "tsutenkyo-maple-vermilion"
              ? [238, 116, 44]
              : [142, 28, 32];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.0,
        strokeScale: 0.48,
        widthScale: 0.66,
        secondaryRgb: secondary,
        secondaryRatio: 0.32,
      };
    }

    if (
      role === "tsutenkyo-maple-near-deep" ||
      role === "tsutenkyo-maple-near-shu" ||
      role === "tsutenkyo-maple-near-gold"
    ) {
      // Near temperature tier: rich high-contrast foreground lacquer crimson, radiant shu & sunlit gold
      const target =
        role === "tsutenkyo-maple-near-gold"
          ? ([242, 188, 62] as const)
          : role === "tsutenkyo-maple-near-shu"
            ? ([238, 76, 40] as const)
            : ([158, 28, 34] as const);
      const rgb = this.palette.sampleNear(target, 0.18, rng);
      const secondary: [number, number, number] =
        role === "tsutenkyo-maple-near-gold"
          ? [255, 228, 128]
          : role === "tsutenkyo-maple-near-shu"
            ? [246, 134, 52]
            : [204, 46, 38];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.04,
        strokeScale: role === "tsutenkyo-maple-near-deep" ? 0.50 : 0.44,
        widthScale: role === "tsutenkyo-maple-near-deep" ? 0.78 : 0.68,
        secondaryRgb: secondary,
        secondaryRatio: 0.34,
      };
    }

    if (
      role === "tsutenkyo-leaf-deep" ||
      role === "tsutenkyo-leaf-crimson" ||
      role === "tsutenkyo-leaf-shu" ||
      role === "tsutenkyo-leaf-orange" ||
      role === "tsutenkyo-leaf-gold"
    ) {
      // Botanical 7-lobed Japanese Momiji leaf brushwork: crisp short lobe-hugging impasto strokes!
      const target =
        role === "tsutenkyo-leaf-gold"
          ? ([242, 188, 60] as const)
          : role === "tsutenkyo-leaf-orange"
            ? ([238, 124, 42] as const)
            : role === "tsutenkyo-leaf-shu"
              ? ([235, 74, 40] as const)
              : role === "tsutenkyo-leaf-crimson"
                ? ([196, 42, 46] as const)
                : ([158, 28, 34] as const);
      const rgb = this.palette.sampleNear(target, 0.16, rng);
      const secondary: [number, number, number] =
        role === "tsutenkyo-leaf-gold"
          ? [255, 226, 120]
          : role === "tsutenkyo-leaf-orange"
            ? [248, 168, 68]
            : role === "tsutenkyo-leaf-shu"
              ? [246, 128, 52]
              : role === "tsutenkyo-leaf-crimson"
                ? [232, 76, 46]
                : [198, 44, 38];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.08,
        strokeScale: 0.42,
        widthScale: 0.52,
        secondaryRgb: secondary,
        secondaryRatio: 0.30,
      };
    }

    if (role === "tsutenkyo-branch-near" || role === "tsutenkyo-branch-mid") {
      const bark = this.palette.sampleNear([62, 40, 28], 0.20, rng);
      return {
        r: bark[0],
        g: bark[1],
        b: bark[2],
        alphaScale: 1.0,
        strokeScale: 0.72,
        widthScale: 0.44,
        secondaryRgb: [96, 62, 42],
        secondaryRatio: 0.22,
      };
    }

    if (role === "tsutenkyo-falling-leaf") {
      // Crisp tumbling autumn momiji leaves in crimson, vermilion, tangerine & gold
      const roll = rng();
      const rgb: [number, number, number] =
        roll < 0.34
          ? [233, 73, 42]
          : roll < 0.62
            ? [194, 40, 42]
            : roll < 0.84
              ? [238, 126, 44]
              : [242, 184, 62];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.96,
        strokeScale: 0.50,
        widthScale: 0.50,
      };
    }

    // ----- WINTER OTARU CANAL SNOWY NIGHT (Hokkaido Stone Warehouses + Warm Gas Lamps + Canal Reflections) -----
    if (role === "otaru-sky") {
      // Deep luminous Hokkaido blue-hour winter night sky (Prussian midnight -> snowy indigo horizon)
      const midnight: [number, number, number] = [16, 32, 58];
      const midNight = this.palette.sampleNear([26, 50, 84], 0.22, rng);
      const snowHorizon: [number, number, number] = [42, 72, 110];
      const rgb =
        noiseT < 0.55
          ? lerpRgb(midnight, midNight, noiseT / 0.55)
          : lerpRgb(midNight, snowHorizon, (noiseT - 0.55) / 0.45);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.98,
        strokeScale: 1.56,
        widthScale: 1.54,
        secondaryRgb: [22, 42, 72],
        secondaryRatio: 0.30,
      };
    }

    if (role === "otaru-hill-far") {
      const rgb = lerpRgb([28, 52, 84], [52, 80, 114], clamp01(noiseT * 0.65));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.86,
        strokeScale: 1.32,
        widthScale: 1.16,
        secondaryRgb: [78, 108, 140],
        secondaryRatio: 0.22,
      };
    }

    if (role === "otaru-horizon-mist") {
      // Soft snowy twilight town glow above the distant canal bend
      const rgb = lerpRgb([46, 78, 116], [88, 118, 152], clamp01(0.35 + rng() * 0.45));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.60,
        strokeScale: 1.48,
        widthScale: 1.34,
        secondaryRgb: [142, 166, 194],
        secondaryRatio: 0.24,
      };
    }

    if (role === "otaru-bridge-far") {
      return {
        r: 34,
        g: 54,
        b: 82,
        alphaScale: 0.96,
        strokeScale: 0.88,
        widthScale: 0.68,
        secondaryRgb: [56, 78, 108],
        secondaryRatio: 0.24,
      };
    }

    if (role === "otaru-lamp-far") {
      return {
        r: 252,
        g: 204,
        b: 102,
        alphaScale: 0.66,
        strokeScale: 0.52,
        widthScale: 0.56,
      };
    }

    if (role === "otaru-water") {
      // Reflective Otaru Canal water transitioning smoothly down to --wa-ai (#2B4A6F = rgb(43, 74, 111))
      const darkCanal: [number, number, number] = [20, 44, 76];
      const midCanal: [number, number, number] = [32, 58, 94];
      const waAi: [number, number, number] = [43, 74, 111];
      const rgb =
        noiseT < 0.42
          ? lerpRgb(darkCanal, midCanal, noiseT / 0.42)
          : noiseT < 0.80
            ? lerpRgb(midCanal, waAi, (noiseT - 0.42) / 0.38)
            : waAi;
      const inSeam = ty > 0.74;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: inSeam ? 0.68 : 0.98,
        strokeScale: 1.62,
        widthScale: 1.44,
        secondaryRgb: inSeam ? waAi : [52, 84, 122],
        secondaryRatio: inSeam ? 0.45 : 0.24,
      };
    }

    if (role === "otaru-water-deep") {
      // Exact seamless transition band into Colophon's --wa-ai (#2B4A6F)
      const waAi: [number, number, number] = [43, 74, 111];
      const slightDeep: [number, number, number] = [38, 68, 104];
      const rgb = lerpRgb(slightDeep, waAi, clamp01(ty * 0.85 + 0.15));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.68,
        strokeScale: 1.66,
        widthScale: 1.48,
        secondaryRgb: waAi,
        secondaryRatio: 0.45,
      };
    }

    if (role === "otaru-stone-wall") {
      // Cool Sapporo soft-stone masonry walls in slate-blue & weathered charcoal granite
      const upperStone: [number, number, number] = [56, 70, 90];
      const deepStone: [number, number, number] = [42, 54, 72];
      const rgb = lerpRgb(upperStone, deepStone, clamp01(noiseT * 0.72 + (rng() - 0.5) * 0.24));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.04,
        strokeScale: 0.82,
        widthScale: 0.70,
        secondaryRgb: [78, 92, 112],
        secondaryRatio: 0.26,
      };
    }

    if (role === "otaru-stone-lit") {
      // Lower stone masonry catching warm amber-ochre glow from the nearby canal gas lamps!
      const warmStone: [number, number, number] = [108, 94, 86];
      const coolStone: [number, number, number] = [68, 72, 84];
      const lampAmber: [number, number, number] = [148, 112, 74];
      const roll = rng();
      const rgb = roll < 0.24 ? lampAmber : lerpRgb(coolStone, warmStone, clamp01(noiseT * 0.85));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.02,
        strokeScale: 0.80,
        widthScale: 0.68,
        secondaryRgb: [134, 106, 76],
        secondaryRatio: 0.26,
      };
    }

    if (role === "otaru-stone-course") {
      // Recessed horizontal stone block course grooves & mortar shadow bands
      return {
        r: 34,
        g: 44,
        b: 58,
        alphaScale: 1.02,
        strokeScale: 0.78,
        widthScale: 0.48,
        secondaryRgb: [58, 68, 82],
        secondaryRatio: 0.22,
      };
    }

    if (role === "otaru-roof-dark") {
      return {
        r: 30,
        g: 39,
        b: 52,
        alphaScale: 1.06,
        strokeScale: 0.84,
        widthScale: 0.62,
      };
    }

    if (role === "otaru-snow-roof" || role === "otaru-snow-bank") {
      // Crisp luminous --wa-gofun snow blankets with cool icy-blue twilight shadow undertone
      const isBank = role === "otaru-snow-bank";
      const litSnow: [number, number, number] = [248, 246, 240];
      const blueSnow: [number, number, number] = [202, 220, 238];
      const rgb = lerpRgb(litSnow, blueSnow, clamp01((isBank ? noiseT * 0.6 : noiseT * 0.48) + rng() * 0.16));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.02,
        strokeScale: 0.88,
        widthScale: 0.68,
        secondaryRgb: [255, 251, 240],
        secondaryRatio: 0.34,
      };
    }

    if (role === "otaru-snow-warm") {
      // Snow illuminated into warm cream-apricot & pale honey directly beneath each gas lamp
      const warmSnow: [number, number, number] = [252, 222, 152];
      const amberPool: [number, number, number] = [244, 186, 98];
      const rgb = lerpRgb(warmSnow, amberPool, rng() * 0.55);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.68,
        strokeScale: 0.92,
        widthScale: 0.76,
        secondaryRgb: [255, 244, 210],
        secondaryRatio: 0.36,
      };
    }

    if (role === "otaru-canal-wall") {
      // Dark wet-stone quay wall above the canal waterline
      const wetStone: [number, number, number] = [36, 52, 72];
      const mossySlate: [number, number, number] = [52, 66, 82];
      const rgb = lerpRgb(mossySlate, wetStone, clamp01(noiseT * 0.85));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.04,
        strokeScale: 0.96,
        widthScale: 0.66,
        secondaryRgb: [24, 36, 54],
        secondaryRatio: 0.28,
      };
    }

    if (role === "otaru-window-warm") {
      // Glowing warm amber-gold Otaru warehouse windows inviting against the snowy night
      const brightGlass: [number, number, number] = [255, 224, 134];
      const warmAmber: [number, number, number] = [244, 174, 72];
      const deepOrange: [number, number, number] = [218, 124, 46];
      const roll = rng();
      const rgb = roll < 0.38 ? brightGlass : roll < 0.82 ? warmAmber : deepOrange;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.68,
        strokeScale: 0.56,
        widthScale: 0.52,
        secondaryRgb: [255, 244, 198],
        secondaryRatio: 0.34,
      };
    }

    if (role === "otaru-window-dark") {
      const rgb: [number, number, number] = rng() < 0.25 ? [46, 70, 102] : [22, 34, 52];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.04,
        strokeScale: 0.58,
        widthScale: 0.52,
      };
    }

    if (role === "otaru-water-shadow") {
      return {
        r: 18,
        g: 36,
        b: 62,
        alphaScale: 0.68,
        strokeScale: 1.24,
        widthScale: 0.92,
      };
    }

    if (role === "otaru-water-reflect-gold" || role === "otaru-water-reflect-warm") {
      // Shimmering horizontal golden-amber gas lamp & window reflections across the canal water
      const isGold = role === "otaru-water-reflect-gold";
      const ivoryGold: [number, number, number] = [255, 230, 146];
      const richGold: [number, number, number] = [246, 180, 68];
      const burntAmber: [number, number, number] = [214, 122, 46];
      const roll = rng();
      const rgb = isGold
        ? roll < 0.34
          ? ivoryGold
          : roll < 0.78
            ? richGold
            : burntAmber
        : roll < 0.55
          ? burntAmber
          : richGold;
      // Keep alphaScale <= 0.68 so glowing water reflections stay bright without dark impasto grooves
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: lerp(0.68, 0.42, clamp01(ty * 0.85)),
        strokeScale: 1.05,
        widthScale: 0.54,
        secondaryRgb: isGold ? ivoryGold : [242, 166, 74],
        secondaryRatio: 0.34,
      };
    }

    if (role === "otaru-water-ripple") {
      const rgb = lerpRgb([96, 134, 174], [166, 194, 222], rng() * 0.55);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.54,
        strokeScale: 1.32,
        widthScale: 0.46,
      };
    }

    if (role === "otaru-lamp-glow") {
      // Dedicated luminous warm golden-amber gas lamp halo (rendered via soft glow helper in BrushEngine)
      const coreGold: [number, number, number] = [255, 212, 114];
      const outerAmber: [number, number, number] = [238, 150, 56];
      const rgb = lerpRgb(coreGold, outerAmber, rng() * 0.68);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.60,
        strokeScale: 0.72,
        widthScale: 0.82,
      };
    }

    if (role === "otaru-lamp-post" || role === "otaru-bollard") {
      const isBollard = role === "otaru-bollard";
      const lift = Math.round(rng() * 14);
      return {
        r: (isBollard ? 38 : 22) + lift,
        g: (isBollard ? 48 : 28) + lift,
        b: (isBollard ? 64 : 38) + lift,
        alphaScale: 1.06,
        strokeScale: 0.68,
        widthScale: isBollard ? 0.58 : 0.44,
        secondaryRgb: [54, 66, 84],
        secondaryRatio: 0.22,
      };
    }

    if (role === "otaru-lamp-core") {
      // Bright incandescent ivory-gold gas mantle heart inside each Victorian streetlamp
      const rgb: [number, number, number] = rng() < 0.55 ? [255, 250, 224] : [255, 222, 126];
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.68,
        strokeScale: 0.48,
        widthScale: 0.52,
      };
    }

    if (role === "otaru-snowfall") {
      // Gentle snowflakes falling across the night sky & canal
      return {
        r: 255,
        g: 251,
        b: 242,
        alphaScale: 0.64,
        strokeScale: 0.40,
        widthScale: 0.40,
      };
    }

    // ----- SUMMER BAMBOO FENCE (Kyoto Kenninji-gaki 建仁寺垣 + Edo Glass Wind Chime 江戸風鈴) -----
    if (role === "fence-mist-ground") {
      const mist: [number, number, number] = [236, 232, 218];
      const paper: [number, number, number] = [245, 239, 226];
      const rgb = lerpRgb(mist, paper, clamp01(noiseT * 0.65));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.62,
        strokeScale: 1.42,
        widthScale: 1.28,
      };
    }

    if (role === "fence-moss-shadow") {
      const moss = this.palette.sampleNear([96, 118, 82], 0.30, rng);
      const deepMoss: [number, number, number] = [66, 86, 56];
      const rgb = lerpRgb(moss, deepMoss, clamp01(noiseT * 0.72));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.76,
        strokeScale: 1.24,
        widthScale: 1.12,
        secondaryRgb: [134, 154, 108],
        secondaryRatio: 0.24,
      };
    }

    if (role === "fence-branch") {
      const rgb = this.palette.sampleNear([60, 88, 52], 0.26, rng);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.0,
        strokeScale: 0.78,
        widthScale: 0.56,
        secondaryRgb: [42, 62, 36],
        secondaryRatio: 0.24,
      };
    }

    if (role === "fence-bamboo-leaf") {
      const midTake = this.palette.sampleNear(WA_COLORS.take, 0.30, rng);
      const sunlit: [number, number, number] = [118, 150, 92];
      const rgb = rng() < 0.34 ? sunlit : midTake;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.96,
        strokeScale: 0.84,
        widthScale: 0.64,
        secondaryRgb: [72, 102, 58],
        secondaryRatio: 0.26,
      };
    }

    if (role === "fence-slat-warm" || role === "fence-slat-sage") {
      // Kyoto Kenninji-gaki split-bamboo vertical slats: aged sunlit straw-gold & muted celadon bamboo
      const isWarm = role === "fence-slat-warm";
      const litBamboo: [number, number, number] = isWarm ? [206, 184, 124] : [164, 174, 126];
      const midBamboo: [number, number, number] = isWarm ? [182, 158, 102] : [138, 150, 104];
      const baseShade: [number, number, number] = isWarm ? [146, 126, 78] : [112, 126, 86];
      const rgb =
        noiseT < 0.55
          ? lerpRgb(litBamboo, midBamboo, noiseT / 0.55)
          : lerpRgb(midBamboo, baseShade, (noiseT - 0.55) / 0.45);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.0,
        strokeScale: 0.96,
        widthScale: 0.76,
        secondaryRgb: isWarm ? [222, 204, 148] : [188, 196, 148],
        secondaryRatio: 0.26,
      };
    }

    if (role === "fence-post") {
      const post = this.palette.sampleNear([124, 134, 88], 0.24, rng);
      const shade: [number, number, number] = [94, 104, 68];
      const rgb = lerpRgb(post, shade, clamp01(noiseT * 0.7));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.02,
        strokeScale: 0.92,
        widthScale: 0.68,
        secondaryRgb: [158, 166, 114],
        secondaryRatio: 0.24,
      };
    }

    if (role === "fence-rail") {
      // Rounded horizontal bamboo coping pole & cross-rails catching warm summer sunlight on top
      const topSun: [number, number, number] = [212, 190, 128];
      const midBamboo: [number, number, number] = [176, 154, 96];
      const lowerShade: [number, number, number] = [134, 118, 74];
      const rgb =
        noiseT < 0.45
          ? lerpRgb(topSun, midBamboo, noiseT / 0.45)
          : lerpRgb(midBamboo, lowerShade, (noiseT - 0.45) / 0.55);
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 1.04,
        strokeScale: 0.94,
        widthScale: 0.62,
        secondaryRgb: [230, 212, 158],
        secondaryRatio: 0.26,
      };
    }

    if (role === "fence-knot") {
      // Traditional black shuro-nawa hemp-palm twine X-knots
      const lift = Math.round(rng() * 16);
      return {
        r: 28 + lift,
        g: 24 + Math.round(lift * 0.9),
        b: 20 + Math.round(lift * 0.8),
        alphaScale: 1.06,
        strokeScale: 0.52,
        widthScale: 0.54,
        secondaryRgb: [58, 48, 40],
        secondaryRatio: 0.22,
      };
    }

    if (role === "fence-moss-stone") {
      const moss: [number, number, number] = [94, 122, 76];
      const sunlitMoss: [number, number, number] = [132, 156, 98];
      const stone: [number, number, number] = [118, 116, 108];
      const roll = rng();
      const rgb = roll < 0.5 ? moss : roll < 0.8 ? sunlitMoss : stone;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.96,
        strokeScale: 0.78,
        widthScale: 0.74,
        secondaryRgb: [72, 96, 62],
        secondaryRatio: 0.24,
      };
    }

    if (role === "chime-cord") {
      return {
        r: 158,
        g: 46,
        b: 34,
        alphaScale: 0.96,
        strokeScale: 0.56,
        widthScale: 0.42,
      };
    }

    if (role === "chime-glass") {
      // Translucent hand-blown summer Edo glass bell (keep alphaScale <= 0.62 so glass stays airy & luminous!)
      const aquaGlass: [number, number, number] = [176, 222, 232];
      const paleIce: [number, number, number] = [226, 246, 248];
      const rimBlue: [number, number, number] = [126, 184, 206];
      const roll = rng();
      const rgb = roll < 0.45 ? aquaGlass : roll < 0.8 ? paleIce : rimBlue;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.58,
        strokeScale: 0.70,
        widthScale: 0.72,
        secondaryRgb: [248, 252, 252],
        secondaryRatio: 0.36,
      };
    }

    if (role === "chime-motif") {
      // Vivid --wa-shu vermilion summer goldfish/floral brushwork painted inside the glass bell
      const vividShu: [number, number, number] = [233, 73, 42];
      const coral: [number, number, number] = [244, 118, 72];
      const rgb = rng() < 0.65 ? vividShu : coral;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.96,
        strokeScale: 0.48,
        widthScale: 0.54,
        secondaryRgb: [192, 42, 28],
        secondaryRatio: 0.24,
      };
    }

    if (role === "chime-highlight" || role === "chime-clapper") {
      return {
        r: 255,
        g: 252,
        b: 244,
        alphaScale: 0.68,
        strokeScale: 0.54,
        widthScale: 0.48,
      };
    }

    if (role === "chime-tanzaku") {
      // Crisp warm creamy --wa-gofun washi paper slip
      const washi: [number, number, number] = [255, 250, 238];
      const warmEdge: [number, number, number] = [244, 234, 212];
      const rgb = lerpRgb(washi, warmEdge, clamp01(noiseT * 0.45 + rng() * 0.2));
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.96,
        strokeScale: 0.72,
        widthScale: 0.64,
        secondaryRgb: [255, 253, 246],
        secondaryRatio: 0.34,
      };
    }

    if (role === "chime-tanzaku-accent") {
      const shu: [number, number, number] = [233, 73, 42];
      const rose: [number, number, number] = [218, 92, 68];
      const rgb = rng() < 0.68 ? shu : rose;
      return {
        r: rgb[0],
        g: rgb[1],
        b: rgb[2],
        alphaScale: 0.94,
        strokeScale: 0.56,
        widthScale: 0.52,
      };
    }

    // ----- 一刻花火 SUMMER NIGHT RIVER (focus timer; fireworks are painted on top separately) -----
    if (role.startsWith("hanabi-")) {
      const spec = hanabiRoleColor(role, noiseT, ty, rng);
      if (spec) return spec;
    }

    // ----- 日语复习室 TWILIGHT TRAIN PLATFORM -----
    if (role.startsWith("station-")) {
      const spec = stationRoleColor(role, noiseT, ty, rng);
      if (spec) return spec;
    }

    // ----- 求职情报 MORNING TRADE HARBOR -----
    if (role.startsWith("harbor-")) {
      const spec = harborRoleColor(role, noiseT, ty, rng);
      if (spec) return spec;
    }

    // ----- 万里云程 DAWN CLOUD SEA -----
    if (role.startsWith("trip-")) {
      const spec = tripRoleColor(role, noiseT, ty, rng);
      if (spec) return spec;
    }

    // Default seasonal swatch fallback
    const sw = this.palette.sampleWeighted(rng);
    return { r: sw.r, g: sw.g, b: sw.b, alphaScale: 0.92, strokeScale: 1, widthScale: 1 };
  }

  sampleLayer(
    layer: SceneLayerName,
    x: number,
    y: number,
    rng: () => number,
    vortex?: VortexState,
    passIndex: 0 | 1 | 2 = 1,
  ): GuideSample & { roleId: number; alphaScale: number } {
    const g = this.layers[layer];
    const idx = this.gridIdx(x, y);
    const rid = g.roleId[idx];
    const m = g.mask[idx];
    const gMag = g.gradMag[idx];

    if (rid === 0 || m < 0.12) {
      return {
        r: 245,
        g: 239,
        b: 226,
        lum: 0.94,
        gradMag: 0,
        angle: 0,
        region: "ambient",
        maskValue: 0,
        roleId: 0,
        alphaScale: 0,
      };
    }

    const role = this.rolesById[rid];
    const nx = x / this.width;
    const ny = y / this.height;
    const spec = this.sampleRoleColor(role, rid, nx, ny, gMag, rng, passIndex);
    const lum = (spec.r * 0.299 + spec.g * 0.587 + spec.b * 0.114) / 255;

    return {
      r: spec.r,
      g: spec.g,
      b: spec.b,
      lum,
      gradMag: gMag,
      angle: this.sampleLayerAngle(layer, x, y, vortex),
      region: "primary",
      maskValue: m,
      secondaryRgb: spec.secondaryRgb,
      secondaryRatio: spec.secondaryRatio,
      strokeScale: spec.strokeScale,
      widthScale: spec.widthScale,
      coherence: g.coherence[idx],
      roleId: rid,
      alphaScale: spec.alphaScale,
    };
  }

  shouldTerminateLayerStroke(
    layer: SceneLayerName,
    x: number,
    y: number,
    originRoleId: number,
    rng: () => number,
  ): boolean {
    const g = this.layers[layer];
    const idx = this.gridIdx(x, y);
    const rid = g.roleId[idx];
    const m = g.mask[idx];

    const originRole = this.rolesById[originRoleId] ?? "";
    const isBotanicalLeaf =
      originRole.startsWith("tsutenkyo-leaf-") ||
      originRole === "maple-leaf" ||
      originRole === "maple-highlight" ||
      originRole === "maple-gold" ||
      originRole === "maple-far-leaf";

    // Terminate crisply when leaving the SVG silhouette (extra razor-sharp on 7-lobed maple leaves!)
    if (rid === 0 || m < (isBotanicalLeaf ? 0.16 : 0.10)) {
      return rng() < (isBotanicalLeaf ? 0.98 : 0.84);
    }
    // Keep different semantic zones sharp (e.g., overlapping crimson vs gold maple leaves!)
    if (originRoleId > 0 && rid !== originRoleId) {
      return rng() < (isBotanicalLeaf ? 0.95 : 0.78);
    }
    return false;
  }

  // ---- Generic GuideSource interface implementation (defaults to mid layer) ----

  sampleAmbientAngle(x: number, y: number, vortex?: VortexState): number {
    return this.sampleLayerAngle("far", x, y, vortex);
  }

  sampleAngle(x: number, y: number, vortex?: VortexState): number {
    return this.sampleLayerAngle("mid", x, y, vortex);
  }

  sampleColor(x: number, y: number, rng: () => number, passIndex: 0 | 1 | 2 = 1): SampledColor {
    const s = this.sampleLayer("mid", x, y, rng, undefined, passIndex);
    return { r: s.r, g: s.g, b: s.b, lum: s.lum, gradMag: s.gradMag };
  }

  sample(
    x: number,
    y: number,
    rng: () => number,
    vortex?: VortexState,
    passIndex: 0 | 1 | 2 = 1,
  ): GuideSample {
    return this.sampleLayer("mid", x, y, rng, vortex, passIndex);
  }

  shouldTerminateStroke(
    x: number,
    y: number,
    origin: GuideSample,
    _edgeColorTolerance: number,
    rng: () => number,
  ): boolean {
    const rid = (origin as GuideSample & { roleId?: number }).roleId ?? 0;
    return this.shouldTerminateLayerStroke("mid", x, y, rid, rng);
  }

  tonePigment(
    sample: GuideSample,
    rng: () => number,
    interactiveAccent = false,
  ): [number, number, number] {
    let { r, g, b } = sample;
    if (interactiveAccent) {
      const accent: readonly [number, number, number] =
        this.scene.season === "winter"
          ? WA_COLORS.gofun
          : this.scene.season === "summer"
            ? WA_COLORS.take
            : WA_COLORS.shu;
      const mix = 0.28;
      r = r * (1 - mix) + accent[0] * mix;
      g = g * (1 - mix) + accent[1] * mix;
      b = b * (1 - mix) + accent[2] * mix;
    }

    const [h, s, l] = rgbToHsl(r, g, b);
    const hueJitter = 2.6;
    const lightJitter = 0.032;
    return hslToRgb(
      h + (rng() * 2 - 1) * hueJitter,
      Math.max(0, Math.min(1, s * 1.04 + (rng() - 0.5) * 0.04)),
      Math.max(0.03, Math.min(0.98, l + (rng() * 2 - 1) * lightJitter)),
    );
  }
}
