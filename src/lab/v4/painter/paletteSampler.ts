/**
 * Offscreen Painting Palette Sampler & Curated Oil Pigment Harmonies.
 *
 * Reads one or more same-origin paintings from `public/lab/v4/art/` into an offscreen
 * Canvas 2D and extracts pigment swatches organized by temperature & luminance role
 * (vermilions, ochres, siennas, cools, lights, darks).
 * Paintings are never rendered to the DOM — they serve strictly as oil color palettes.
 */

import type { Season } from "../data/ukiyoe";

export interface PigmentSwatch {
  r: number;
  g: number;
  b: number;
  lum: number;
  sat: number;
  weight: number; // normalized frequency 0..1
}

export interface PaletteOptions {
  /** Emphasize V4 warm editorial pigments (vermilion, sienna, ochre) with cool blues/greens as sparse complements */
  warmEditorialBias?: boolean;
}

export type PreviewToneName = "haystacks" | "apples" | "venice";

export interface PreviewPaletteSpec {
  name: PreviewToneName;
  label: string;
  artworkSrc: string;
  ground: string;
  swatches: ReadonlyArray<readonly [number, number, number]>;
  accents: ReadonlyArray<readonly [number, number, number]>;
  flowAngle: number;
  swirlX: number;
  swirlY: number;
}

/** Curated palettes matching Monet's Haystacks, Cézanne's Basket of Apples, and Turner's Venice */
export const PREVIEW_PALETTES: Record<PreviewToneName, PreviewPaletteSpec> = {
  haystacks: {
    name: "haystacks",
    label: "MONET · HAYSTACKS",
    artworkSrc: "/lab/v4/art/pub-01-haystacks.webp",
    ground: "#F2E6D2",
    swatches: [
      [219, 98, 56],  // sunset vermilion-apricot
      [182, 74, 46],  // autumn terracotta
      [226, 166, 72], // golden hay ochre
      [148, 86, 74],  // haystack rose-umber
      [242, 212, 152], // late-sun cream
      [96, 62, 72],   // twilight plum shadow
    ],
    accents: [
      [233, 73, 42],  // vivid vermilion spark
      [246, 224, 174], // warm sky highlight
      [62, 72, 92],   // distant dusk blue-violet
    ],
    flowAngle: -0.18,
    swirlX: 0.62,
    swirlY: 0.56,
  },
  apples: {
    name: "apples",
    label: "CÉZANNE · APPLES",
    artworkSrc: "/lab/v4/art/pub-02-apples.webp",
    ground: "#EFE5D4",
    swatches: [
      [188, 56, 36],  // crimson apple red
      [158, 76, 42],  // burnt sienna table
      [218, 156, 58], // warm ochre fruit
      [124, 62, 34],  // deep walnut wood
      [242, 232, 210], // folded linen cloth
      [78, 98, 92],   // cool sage-slate shadow
    ],
    accents: [
      [233, 73, 42],  // vermilion apple skin
      [44, 78, 58],   // viridian leaf
      [29, 59, 86],   // Prussian shadow fold
    ],
    flowAngle: 0.34,
    swirlX: 0.44,
    swirlY: 0.48,
  },
  venice: {
    name: "venice",
    label: "TURNER · VENICE",
    artworkSrc: "/lab/v4/art/pub-03-venice.webp",
    ground: "#F4ECDC",
    swatches: [
      [238, 218, 174], // luminous Venetian marble
      [216, 166, 86],  // golden canal reflection
      [178, 114, 62],  // warm ochre masonry
      [112, 152, 178], // Adriatic cerulean mist
      [246, 238, 220], // sunlit cloud ivory
      [68, 102, 126],  // lagoon slate blue
    ],
    accents: [
      [224, 78, 44],   // Venetian vermilion awning
      [32, 66, 94],    // deep Prussian canal shadow
      [236, 186, 84],  // sunlit dome gold
    ],
    flowAngle: -0.06,
    swirlX: 0.55,
    swirlY: 0.38,
  },
};

/** Japanese traditional pigment constants (Section 14.5) */
export const WA_COLORS = {
  shu: [233, 73, 42] as const,     // --wa-shu 朱 #E9492A
  sakura: [243, 198, 207] as const, // --wa-sakura 樱色 #F3C6CF
  take: [90, 122, 78] as const,    // --wa-take 竹青 #5A7A4E
  ai: [43, 74, 111] as const,      // --wa-ai 藍 #2B4A6F
  momiji: [183, 40, 46] as const,  // --wa-momiji 紅葉 #B7282E
  gofun: [255, 251, 240] as const, // --wa-gofun 胡粉 #FFFBF0
  sumi: [22, 17, 14] as const,     // --wa-sumi 墨 #16110E
} as const;

const SEASONAL_WA_ANCHORS: Record<Season, ReadonlyArray<PigmentSwatch>> = {
  spring: [
    { r: 233, g: 73, b: 42, lum: 0.46, sat: 0.81, weight: 0.16 },  // --wa-shu
    { r: 243, g: 198, b: 207, lum: 0.83, sat: 0.65, weight: 0.14 }, // --wa-sakura
    { r: 43, g: 74, b: 111, lum: 0.27, sat: 0.44, weight: 0.16 },  // --wa-ai
    { r: 96, g: 132, b: 164, lum: 0.49, sat: 0.29, weight: 0.12 }, // spring sky bokashi blue
    { r: 255, g: 251, b: 240, lum: 0.98, sat: 0.88, weight: 0.14 }, // --wa-gofun
    { r: 22, g: 17, b: 14, lum: 0.07, sat: 0.22, weight: 0.08 },   // --wa-sumi
  ],
  summer: [
    { r: 90, g: 122, b: 78, lum: 0.42, sat: 0.22, weight: 0.22 },  // --wa-take
    { r: 64, g: 94, b: 56, lum: 0.32, sat: 0.25, weight: 0.16 },   // deep bamboo green
    { r: 138, g: 162, b: 124, lum: 0.59, sat: 0.17, weight: 0.14 }, // misty sage
    { r: 196, g: 206, b: 188, lum: 0.79, sat: 0.13, weight: 0.12 }, // Mishima morning fog
    { r: 255, g: 251, b: 240, lum: 0.98, sat: 0.88, weight: 0.10 }, // --wa-gofun
    { r: 22, g: 17, b: 14, lum: 0.07, sat: 0.22, weight: 0.08 },   // --wa-sumi
  ],
  autumn: [
    { r: 183, g: 40, b: 46, lum: 0.33, sat: 0.64, weight: 0.24 },  // --wa-momiji
    { r: 233, g: 73, b: 42, lum: 0.46, sat: 0.81, weight: 0.18 },  // --wa-shu
    { r: 214, g: 138, b: 48, lum: 0.59, sat: 0.67, weight: 0.15 }, // Harunobu autumn gold
    { r: 126, g: 42, b: 28, lum: 0.26, sat: 0.64, weight: 0.12 },  // deep lacquer crimson
    { r: 255, g: 251, b: 240, lum: 0.98, sat: 0.88, weight: 0.06 }, // --wa-gofun spark
    { r: 22, g: 17, b: 14, lum: 0.07, sat: 0.22, weight: 0.10 },   // --wa-sumi
  ],
  winter: [
    { r: 43, g: 74, b: 111, lum: 0.27, sat: 0.44, weight: 0.22 },  // --wa-ai
    { r: 28, g: 51, b: 82, lum: 0.19, sat: 0.49, weight: 0.16 },   // deep Hokusai Prussian blue
    { r: 126, g: 156, b: 188, lum: 0.60, sat: 0.28, weight: 0.14 }, // frosty ice-blue
    { r: 255, g: 251, b: 240, lum: 0.98, sat: 0.88, weight: 0.24 }, // --wa-gofun snow
    { r: 42, g: 64, b: 52, lum: 0.22, sat: 0.21, weight: 0.08 },   // snow-pine needle green
    { r: 22, g: 17, b: 14, lum: 0.07, sat: 0.22, weight: 0.10 },   // --wa-sumi
  ],
};

// Warm-dominant editorial oil pigment set (Vermilion, Burnt Sienna, Yellow Ochre + sparse Prussian/Cypress complements)
const WARM_EDITORIAL_SWATCHES: PigmentSwatch[] = [
  { r: 233, g: 73, b: 42, lum: 0.46, sat: 0.81, weight: 0.18 },   // Vermilion (Primary)
  { r: 212, g: 58, b: 32, lum: 0.39, sat: 0.74, weight: 0.13 },   // Deep Cinnabar
  { r: 174, g: 76, b: 40, lum: 0.40, sat: 0.63, weight: 0.14 },   // Burnt Sienna
  { r: 214, g: 156, b: 54, lum: 0.64, sat: 0.65, weight: 0.16 },  // Yellow Ochre
  { r: 234, g: 186, b: 84, lum: 0.75, sat: 0.72, weight: 0.11 },  // Sunflower Gold
  { r: 196, g: 112, b: 64, lum: 0.52, sat: 0.53, weight: 0.08 },  // Haystack Terracotta
  { r: 244, g: 232, b: 206, lum: 0.91, sat: 0.61, weight: 0.08 }, // Titanium Ivory
  { r: 102, g: 54, b: 34, lum: 0.26, sat: 0.50, weight: 0.04 },   // Raw Umber
  { r: 29, g: 59, b: 86, lum: 0.21, sat: 0.50, weight: 0.045 },   // Prussian Blue (Complement)
  { r: 47, g: 79, b: 59, lum: 0.26, sat: 0.25, weight: 0.035 },   // Viridian Cypress (Complement)
];

function computeLumSatHue(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const lum = rn * 0.299 + gn * 0.587 + bn * 0.114;
  const d = max - min;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(max + min - 1) || 1);
  let hue = 0;
  if (d > 0) {
    if (max === rn) hue = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) hue = ((bn - rn) / d + 2) * 60;
    else hue = ((rn - gn) / d + 4) * 60;
  }
  return [lum, Math.min(1, sat), hue];
}

function isWarmHue(r: number, g: number, b: number): boolean {
  const [, sat, hue] = computeLumSatHue(r, g, b);
  if (sat < 0.08) return r >= b;
  return hue <= 62 || hue >= 330;
}

function isCoolHue(r: number, g: number, b: number): boolean {
  const [, sat, hue] = computeLumSatHue(r, g, b);
  return sat >= 0.12 && hue >= 105 && hue <= 265;
}

export class PaletteSampler {
  readonly swatches: PigmentSwatch[];
  readonly darks: PigmentSwatch[];
  readonly mids: PigmentSwatch[];
  readonly lights: PigmentSwatch[];
  readonly accents: PigmentSwatch[];
  readonly vermilions: PigmentSwatch[];
  readonly ochres: PigmentSwatch[];
  readonly siennas: PigmentSwatch[];
  readonly cools: PigmentSwatch[];
  private readonly cumulativeWeights: Float32Array;

  constructor(swatches: PigmentSwatch[]) {
    const valid = swatches.length > 0 ? swatches : WARM_EDITORIAL_SWATCHES;
    // Sort by luminance so continuous band lookups transition organically
    this.swatches = [...valid].sort((a, b) => a.lum - b.lum);

    const totalW = this.swatches.reduce((acc, s) => acc + s.weight, 0) || 1;
    this.cumulativeWeights = new Float32Array(this.swatches.length);
    let running = 0;
    for (let i = 0; i < this.swatches.length; i++) {
      running += this.swatches[i].weight / totalW;
      this.cumulativeWeights[i] = running;
    }

    this.darks = this.swatches.filter((s) => s.lum < 0.36);
    this.mids = this.swatches.filter((s) => s.lum >= 0.28 && s.lum <= 0.72);
    this.lights = this.swatches.filter((s) => s.lum > 0.66);
    this.accents = [...this.swatches]
      .sort((a, b) => b.sat - a.sat)
      .slice(0, Math.min(5, this.swatches.length));

    this.vermilions = this.swatches.filter((s) => {
      const [, sat, hue] = computeLumSatHue(s.r, s.g, s.b);
      return sat > 0.35 && (hue <= 24 || hue >= 342) && s.lum > 0.25 && s.lum < 0.72;
    });
    this.ochres = this.swatches.filter((s) => {
      const [, sat, hue] = computeLumSatHue(s.r, s.g, s.b);
      return sat > 0.25 && hue > 28 && hue <= 62 && s.lum > 0.42;
    });
    this.siennas = this.swatches.filter((s) => {
      const [, sat, hue] = computeLumSatHue(s.r, s.g, s.b);
      return sat > 0.22 && hue >= 10 && hue <= 42 && s.lum <= 0.56;
    });
    this.cools = this.swatches.filter((s) => isCoolHue(s.r, s.g, s.b) && s.lum < 0.55);

    if (this.darks.length === 0) this.darks = this.swatches.slice(0, 3);
    if (this.mids.length === 0) this.mids = this.swatches;
    if (this.lights.length === 0) this.lights = this.swatches.slice(-3);
    if (this.vermilions.length === 0) {
      this.vermilions = [
        { r: 233, g: 73, b: 42, lum: 0.46, sat: 0.81, weight: 0.5 },
        { r: 204, g: 56, b: 30, lum: 0.38, sat: 0.74, weight: 0.5 },
      ];
    }
    if (this.ochres.length === 0) {
      this.ochres = [
        { r: 214, g: 156, b: 54, lum: 0.64, sat: 0.65, weight: 0.6 },
        { r: 234, g: 186, b: 84, lum: 0.75, sat: 0.72, weight: 0.4 },
      ];
    }
    if (this.siennas.length === 0) {
      this.siennas = [
        { r: 170, g: 76, b: 42, lum: 0.40, sat: 0.60, weight: 0.6 },
        { r: 138, g: 62, b: 34, lum: 0.32, sat: 0.60, weight: 0.4 },
      ];
    }
    if (this.cools.length === 0) {
      this.cools = [
        { r: 29, g: 59, b: 86, lum: 0.21, sat: 0.50, weight: 0.6 },
        { r: 47, g: 79, b: 59, lum: 0.26, sat: 0.25, weight: 0.4 },
      ];
    }
  }

  static fallback(): PaletteSampler {
    return new PaletteSampler(WARM_EDITORIAL_SWATCHES);
  }

  /**
   * Extract a pigment distribution from a single HTMLImageElement offscreen.
   */
  static fromImage(
    image: HTMLImageElement,
    maxSwatches = 16,
    options?: PaletteOptions,
  ): PaletteSampler {
    return PaletteSampler.fromImages([image], maxSwatches, options);
  }

  /**
   * Blend pigment distributions from multiple offscreen paintings (e.g., Wheatfield + Sunflowers + Haystacks).
   * Trims outer 4% museum border so archival black mat frames never pollute the palette.
   */
  static fromImages(
    images: HTMLImageElement[],
    maxSwatches = 18,
    options: PaletteOptions = {},
  ): PaletteSampler {
    if (images.length === 0) return PaletteSampler.fallback();

    const sampleSize = 84;
    const canvas = document.createElement("canvas");
    canvas.width = sampleSize;
    canvas.height = sampleSize;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return PaletteSampler.fallback();

    interface Bucket {
      rSum: number;
      gSum: number;
      bSum: number;
      weightSum: number;
    }
    const buckets = new Map<number, Bucket>();
    let totalWeight = 0;

    for (const image of images) {
      const iw = image.naturalWidth || image.width || sampleSize;
      const ih = image.naturalHeight || image.height || sampleSize;
      const trim = 0.04;
      ctx.clearRect(0, 0, sampleSize, sampleSize);
      ctx.drawImage(
        image,
        iw * trim,
        ih * trim,
        iw * (1 - 2 * trim),
        ih * (1 - 2 * trim),
        0,
        0,
        sampleSize,
        sampleSize,
      );

      const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;

      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        // When warm editorial bias is on, suppress dull pale grey-blue / grey-green wallpaper tones
        // while keeping rich warm ochres, terracotta, sienna, and deep Prussian/Cypress shadows
        let w = 1.0;
        if (options.warmEditorialBias) {
          const [lum, sat, hue] = computeLumSatHue(r, g, b);
          if (isWarmHue(r, g, b)) {
            w = sat > 0.25 ? 2.4 : 1.1;
            // Reward rich terracotta, sienna, gold ochre
            if (hue <= 48 && sat > 0.35) w *= 1.55;
          } else if (isCoolHue(r, g, b)) {
            // Suppress washed-out pale grey-blue / sage-green sky wallpaper
            if (lum > 0.48 || sat < 0.24) {
              w = 0.06;
            } else {
              // Keep deep Prussian / Cypress strictly as sparse complementary accents
              w = 0.38;
            }
          } else {
            w = 0.25;
          }
        }

        const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
        const existing = buckets.get(key);
        if (existing) {
          existing.rSum += r * w;
          existing.gSum += g * w;
          existing.bSum += b * w;
          existing.weightSum += w;
        } else {
          buckets.set(key, { rSum: r * w, gSum: g * w, bSum: b * w, weightSum: w });
        }
        totalWeight += w;
      }
    }

    if (totalWeight <= 0 || buckets.size === 0) {
      return PaletteSampler.fallback();
    }

    const sorted = Array.from(buckets.values()).sort((a, b) => b.weightSum - a.weightSum);
    const chosen: PigmentSwatch[] = [];

    for (const bucket of sorted) {
      const r = Math.round(bucket.rSum / bucket.weightSum);
      const g = Math.round(bucket.gSum / bucket.weightSum);
      const b = Math.round(bucket.bSum / bucket.weightSum);

      let tooClose = false;
      for (const prev of chosen) {
        const dist = Math.hypot(r - prev.r, g - prev.g, b - prev.b);
        if (dist < 26) {
          prev.weight += bucket.weightSum / totalWeight;
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const [lum, sat] = computeLumSatHue(r, g, b);
      chosen.push({ r, g, b, lum, sat, weight: bucket.weightSum / totalWeight });
      if (chosen.length >= maxSwatches) break;
    }

    // Anchor V4's signature Vermilion + Burnt Sienna + Ochre + deep Prussian complement into the palette
    if (options.warmEditorialBias) {
      const editorialAnchors: PigmentSwatch[] = [
        { r: 233, g: 73, b: 42, lum: 0.46, sat: 0.81, weight: 0.22 },   // V4 Vermilion
        { r: 208, g: 56, b: 28, lum: 0.38, sat: 0.76, weight: 0.14 },   // Deep Cinnabar
        { r: 172, g: 76, b: 40, lum: 0.40, sat: 0.62, weight: 0.12 },   // Burnt Sienna
        { r: 222, g: 162, b: 56, lum: 0.67, sat: 0.70, weight: 0.12 },  // Sunflower Ochre
        { r: 244, g: 232, b: 204, lum: 0.91, sat: 0.62, weight: 0.08 }, // Warm Titanium Ivory
        { r: 29, g: 59, b: 86, lum: 0.21, sat: 0.50, weight: 0.05 },    // Prussian Blue complement
        { r: 47, g: 79, b: 59, lum: 0.26, sat: 0.25, weight: 0.04 },    // Cypress Green complement
      ];
      for (const anchor of editorialAnchors) {
        const match = chosen.find(
          (c) => Math.hypot(c.r - anchor.r, c.g - anchor.g, c.b - anchor.b) < 28,
        );
        if (match) {
          match.weight += anchor.weight;
        } else {
          chosen.push({ ...anchor });
        }
      }
    }

    return new PaletteSampler(chosen);
  }

  /**
   * Sample offscreen AIC CC0 Ukiyo-e reference prints for a given season (`src/lab/v4/data/ukiyoe.ts`)
   * and harmonize them with Section 14.5 Japanese traditional color anchors (`WA_COLORS`).
   */
  static fromSeasonImages(
    season: Season,
    images: HTMLImageElement[],
    maxSwatches = 18,
  ): PaletteSampler {
    const anchors = SEASONAL_WA_ANCHORS[season];
    if (images.length === 0) {
      return new PaletteSampler(anchors.map((a) => ({ ...a })));
    }

    // Sample ukiyoe prints without warmEditorialBias so cool blues/greens are faithfully preserved
    const sampled = PaletteSampler.fromImages(images, maxSwatches, { warmEditorialBias: false });
    const merged: PigmentSwatch[] = sampled.swatches.map((s) => ({
      ...s,
      weight: s.weight * 0.65,
    }));

    for (const anchor of anchors) {
      const existing = merged.find(
        (c) => Math.hypot(c.r - anchor.r, c.g - anchor.g, c.b - anchor.b) < 24,
      );
      if (existing) {
        // Gently pull matching ukiyoe swatch toward the traditional wa-color while keeping mineral pigment character
        existing.r = Math.round(existing.r * 0.55 + anchor.r * 0.45);
        existing.g = Math.round(existing.g * 0.55 + anchor.g * 0.45);
        existing.b = Math.round(existing.b * 0.55 + anchor.b * 0.45);
        existing.weight += anchor.weight;
      } else {
        merged.push({ ...anchor });
      }
    }

    return new PaletteSampler(merged);
  }

  /**
   * Pick a harmonic pigment near `targetRgb` by blending the target traditional color
   * with the closest swatches extracted from the offscreen Ukiyo-e print.
   */
  sampleNear(
    targetRgb: readonly [number, number, number],
    ukiyoeMix: number,
    rng: () => number,
  ): [number, number, number] {
    if (this.swatches.length === 0 || ukiyoeMix <= 0.001) {
      return [targetRgb[0], targetRgb[1], targetRgb[2]];
    }

    // Select among the top-3 closest swatches in Euclidean RGB space for natural mineral variation
    let best1 = this.swatches[0];
    let best2 = this.swatches[0];
    let best3 = this.swatches[0];
    let d1 = Infinity;
    let d2 = Infinity;
    let d3 = Infinity;

    for (const sw of this.swatches) {
      const d = Math.hypot(sw.r - targetRgb[0], sw.g - targetRgb[1], sw.b - targetRgb[2]);
      if (d < d1) {
        d3 = d2;
        best3 = best2;
        d2 = d1;
        best2 = best1;
        d1 = d;
        best1 = sw;
      } else if (d < d2) {
        d3 = d2;
        best3 = best2;
        d2 = d;
        best2 = sw;
      } else if (d < d3) {
        d3 = d;
        best3 = sw;
      }
    }

    const rRoll = rng();
    const chosen = rRoll < 0.58 ? best1 : rRoll < 0.86 ? best2 : best3;
    // Scale mix gently if the closest ukiyoe swatch is somewhat distant so semantic colors never turn muddy
    const proximityFactor = Math.max(0.28, 1 - d1 / 280);
    const mix = Math.min(0.62, ukiyoeMix * proximityFactor);
    return [
      Math.round(targetRgb[0] * (1 - mix) + chosen.r * mix),
      Math.round(targetRgb[1] * (1 - mix) + chosen.g * mix),
      Math.round(targetRgb[2] * (1 - mix) + chosen.b * mix),
    ];
  }

  /** Sample a swatch following the source painting's weighted pigment distribution */
  sampleWeighted(rng: () => number): PigmentSwatch {
    const t = rng();
    for (let i = 0; i < this.cumulativeWeights.length; i++) {
      if (t <= this.cumulativeWeights[i]) {
        return this.swatches[i];
      }
    }
    return this.swatches[this.swatches.length - 1];
  }

  /** Map a normalized 0..1 field value onto the luminance-sorted palette */
  sampleByBand(value01: number, rng: () => number): PigmentSwatch {
    const clamped = Math.max(0, Math.min(0.999, value01 + (rng() - 0.5) * 0.16));
    const idx = Math.min(
      this.swatches.length - 1,
      Math.max(0, Math.floor(clamped * this.swatches.length)),
    );
    return this.swatches[idx];
  }

  samplePool(
    pool: "darks" | "mids" | "lights" | "accents" | "vermilions" | "ochres" | "siennas" | "cools",
    rng: () => number,
  ): PigmentSwatch {
    const list = this[pool];
    return list[Math.floor(rng() * list.length)] ?? this.swatches[0];
  }
}
