/**
 * Pluggable Guide Sources for the V4 Oil-Paint Brush Engine.
 *
 * Three interchangeable guides share a single `GuideSource` contract:
 * 1. `TextMaskGuideSource`     — Songti glyph mask + 2D Structure Tensor skeleton tangent + compositional warm oil background
 * 2. `ImageGuideSource`        — Photo/portrait cover-crop + Sobel edge tangent + exact pixel color sampling
 * 3. `AbstractFlowGuideSource` — Composed abstract oil study (supports "portrait" figurative silhouette study & "flow" landscape)
 */

import {
  FlowField,
  Simplex2D,
  hslToRgb,
  rgbToHsl,
  type PainterPreset,
  type SampledColor,
  type VortexState,
} from "./flowField";
import { PaletteSampler } from "./paletteSampler";

export type GuideKind = "text" | "image" | "abstract" | "svg";
export type PainterTheme = "light" | "dark";

export interface GuideSample extends SampledColor {
  angle: number;
  region: "primary" | "ambient";
  /** 0..1 mask intensity (for text guide: 1 = glyph interior, 0 = outside) */
  maskValue: number;
  /** Optional second pigment loaded onto 1-2 bristles of the same brush (wet-on-wet marbled oil streaks) */
  secondaryRgb?: [number, number, number];
  /** Fraction of bristles carrying secondaryRgb (0..0.45) */
  secondaryRatio?: number;
  /** Optional stroke length multiplier for compositional / calligraphic variation */
  strokeScale?: number;
  /** Optional stroke width multiplier (e.g. thinner on running-script ligatures, fuller on main downstrokes) */
  widthScale?: number;
  /** Local directional coherence 0..1 (high on straight/curved stroke segments, lower at crossings) */
  coherence?: number;
}

export interface GuideSource {
  readonly kind: GuideKind;
  readonly width: number;
  readonly height: number;
  readonly priming: string;
  readonly primaryAnchors: Float32Array;
  readonly primaryAnchorCount: number;
  readonly detailAnchors: Float32Array;
  readonly detailAnchorCount: number;
  /** True when guiding a calligraphic brush/running script (行书) for longer ligature continuity */
  readonly isBrushScript?: boolean;
  /** Optional normalized [minX, maxX, minY, maxY] bounding box of primary glyph content */
  readonly textBounds?: readonly [number, number, number, number];
  /** Optional background-only ambient angle sampler (used when painting far/near layers cleanly) */
  sampleAmbientAngle?(x: number, y: number, vortex?: VortexState): number;
  sample(
    x: number,
    y: number,
    rng: () => number,
    vortex?: VortexState,
    passIndex?: 0 | 1 | 2,
  ): GuideSample;
  sampleAngle(x: number, y: number, vortex?: VortexState): number;
  sampleColor(x: number, y: number, rng: () => number, passIndex?: 0 | 1 | 2): SampledColor;
  /** Compositional paint density 0..1 at (x, y) — lets outer canvas breathe instead of uniform wallpaper */
  sampleDensity?(x: number, y: number): number;
  /** Whether a curved stroke tracing from `origin` should stop at `(x, y)` */
  shouldTerminateStroke(
    x: number,
    y: number,
    origin: GuideSample,
    edgeColorTolerance: number,
    rng: () => number,
  ): boolean;
  tonePigment(
    sample: GuideSample,
    rng: () => number,
    interactiveAccent?: boolean,
  ): [number, number, number];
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
  const speed = Math.hypot(vortex.vx, vortex.vy);
  const dragX = speed > 0.5 ? vortex.vx / speed : 0;
  const dragY = speed > 0.5 ? vortex.vy / speed : 0;

  return [
    fx + (swirlX * 0.65 + dragX * 0.35) * influence * 1.9,
    fy + (swirlY * 0.65 + dragY * 0.35) * influence * 1.9,
  ];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// ============================================================================
// 1. IMAGE / PORTRAIT GUIDE SOURCE (wraps FlowField for future real photos)
// ============================================================================

export interface ImageGuideOptions {
  image: HTMLImageElement;
  width: number;
  height: number;
  preset: PainterPreset;
  focusX?: number;
  focusY?: number;
  seed: number;
}

export class ImageGuideSource implements GuideSource {
  readonly kind: GuideKind = "image";
  readonly width: number;
  readonly height: number;
  readonly priming: string;
  readonly primaryAnchors: Float32Array;
  readonly primaryAnchorCount: number;
  readonly detailAnchors: Float32Array;
  readonly detailAnchorCount: number;

  private readonly field: FlowField;

  constructor(options: ImageGuideOptions) {
    this.width = options.width;
    this.height = options.height;
    this.priming = options.preset === "portrait" ? "#ECE3D2" : "#1C1714";

    this.field = new FlowField(options.image, {
      width: options.width,
      height: options.height,
      preset: options.preset,
      focusX: options.focusX,
      focusY: options.focusY,
      seed: options.seed,
    });

    this.detailAnchors = this.field.detailAnchors;
    this.detailAnchorCount = this.field.detailAnchorCount;
    this.primaryAnchors = this.field.detailAnchors;
    this.primaryAnchorCount = this.field.detailAnchorCount;
  }

  sampleAngle(x: number, y: number, vortex?: VortexState): number {
    return this.field.sampleAngle(x, y, vortex);
  }

  sampleColor(x: number, y: number): SampledColor {
    return this.field.sampleColor(x, y);
  }

  sample(x: number, y: number, _rng: () => number, vortex?: VortexState): GuideSample {
    const c = this.field.sampleColor(x, y);
    return {
      ...c,
      angle: this.field.sampleAngle(x, y, vortex),
      region: "primary",
      maskValue: 1,
    };
  }

  shouldTerminateStroke(
    x: number,
    y: number,
    origin: GuideSample,
    edgeColorTolerance: number,
  ): boolean {
    const next = this.field.sampleColor(x, y);
    const dist =
      Math.abs(next.r - origin.r) +
      Math.abs(next.g - origin.g) +
      Math.abs(next.b - origin.b);
    return dist > edgeColorTolerance * 2.2;
  }

  tonePigment(
    sample: GuideSample,
    rng: () => number,
    interactiveAccent = false,
  ): [number, number, number] {
    return this.field.tonePigment(sample, rng, interactiveAccent);
  }
}

// ============================================================================
// 2. TEXT GLYPH MASK GUIDE SOURCE (章节标题与编号笔触引导源)
// ============================================================================

export const SONGTI_FALLBACK_STACK =
  '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", Georgia, serif';
export const INSTRUMENT_SERIF_STACK = '"Instrument Serif", Georgia, serif';

export interface ResolvedPainterFont {
  fontFamily: string;
  fontWeight: number;
  fontStyle: "normal" | "italic";
  isBrushScript: boolean;
  loadedCustom: boolean;
}

function isAsciiOrNumeric(text: string): boolean {
  return /^[0-9A-Za-z\s·—–\-&.,!?'"/:()]+$/.test(text.trim());
}

/**
 * Safely awaits `document.fonts.load` for a requested custom brush/display font,
 * falling back cleanly to Songti serif if the font fails to load or times out.
 */
export async function loadPainterFont(
  requestedFont: string | undefined,
  text: string,
  timeoutMs = 2400,
): Promise<ResolvedPainterFont> {
  const cleanName = requestedFont?.trim().replace(/^["']|["']$/g, "");

  if (cleanName && typeof document !== "undefined" && document.fonts?.load) {
    const isBrush = /brush|zhimang|xing|callig|script/i.test(cleanName);
    const weight = isBrush ? 400 : 400;
    const spec = `${weight} 200px "${cleanName}"`;

    try {
      const faces = await Promise.race([
        document.fonts.load(spec, text),
        new Promise<FontFace[]>((resolve) => window.setTimeout(() => resolve([]), timeoutMs)),
      ]);
      const loaded =
        (Array.isArray(faces) && faces.length > 0) ||
        document.fonts.check(`${weight} 64px "${cleanName}"`, text);

      if (loaded) {
        return {
          fontFamily: `"${cleanName}", ${SONGTI_FALLBACK_STACK}`,
          fontWeight: weight,
          fontStyle: "normal",
          isBrushScript: isBrush,
          loadedCustom: true,
        };
      }
    } catch {
      // Fall through to Songti fallback
    }
  }

  // Numeric/Latin chapter numbers (e.g. "01", "02", "03") pair with Instrument Serif Italic
  if (!cleanName && isAsciiOrNumeric(text) && text.trim().length <= 12) {
    if (typeof document !== "undefined" && document.fonts?.load) {
      try {
        await Promise.race([
          document.fonts.load('italic 400 120px "Instrument Serif"', text),
          new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
        ]);
      } catch {
        // Ignore and use fallback
      }
    }
    return {
      fontFamily: INSTRUMENT_SERIF_STACK,
      fontWeight: 400,
      fontStyle: "italic",
      isBrushScript: false,
      loadedCustom: false,
    };
  }

  return {
    fontFamily: SONGTI_FALLBACK_STACK,
    fontWeight: 900,
    fontStyle: "normal",
    isBrushScript: false,
    loadedCustom: false,
  };
}

export interface TextGuideOptions {
  text: string;
  width: number;
  height: number;
  palette: PaletteSampler;
  theme: PainterTheme;
  seed: number;
  fontFamily?: string;
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  isBrushScript?: boolean;
  /** Compact transparent heading mode (`[data-v4-painter="heading"]`) */
  headingMode?: boolean;
  align?: "left" | "center" | "right";
  /** Optional chapter/accent pigment style for numeric headings ("01" / "02" / "03") */
  accentPigment?: boolean;
}

export class TextMaskGuideSource implements GuideSource {
  readonly kind: GuideKind = "text";
  readonly width: number;
  readonly height: number;
  readonly priming: string;
  readonly primaryAnchors: Float32Array;
  readonly primaryAnchorCount: number;
  readonly detailAnchors: Float32Array;
  readonly detailAnchorCount: number;
  readonly isBrushScript: boolean;
  readonly textBounds: readonly [number, number, number, number];

  private readonly palette: PaletteSampler;
  private readonly theme: PainterTheme;
  private readonly headingMode: boolean;
  private readonly accentPigment: boolean;
  private readonly simplex: Simplex2D;
  private readonly colorNoise: Simplex2D;
  private readonly densityNoise: Simplex2D;

  private readonly gw: number;
  private readonly gh: number;
  private readonly mask: Float32Array;
  private readonly halo: Float32Array;
  private readonly proximity: Float32Array;
  private readonly thickness: Float32Array;
  private readonly tx: Float32Array;
  private readonly ty: Float32Array;
  private readonly coherence: Float32Array;
  private readonly gradMag: Float32Array;

  constructor(options: TextGuideOptions) {
    this.width = Math.max(48, options.width);
    this.height = Math.max(32, options.height);
    this.palette = options.palette;
    this.theme = options.theme;
    this.headingMode = Boolean(options.headingMode);
    this.isBrushScript = Boolean(options.isBrushScript);
    this.accentPigment = Boolean(options.accentPigment);
    this.priming = options.theme === "dark" ? "#1C1714" : "#F5EFE2";

    this.simplex = new Simplex2D(options.seed);
    this.colorNoise = new Simplex2D((options.seed + 4219) >>> 0);
    this.densityNoise = new Simplex2D((options.seed + 8117) >>> 0);

    // Higher-resolution glyph analysis grid for Zhi Mang Xing running-script ligatures & fine serifs
    const maxDim = this.headingMode ? 360 : this.isBrushScript ? 520 : 440;
    const scale = Math.min(1, maxDim / Math.max(this.width, this.height));
    this.gw = Math.max(64, Math.round(this.width * scale));
    this.gh = Math.max(32, Math.round(this.height * scale));

    const field = this.rasterizeTextField(
      options.text || "",
      options.fontFamily || SONGTI_FALLBACK_STACK,
      options.fontWeight ?? (this.isBrushScript ? 400 : 900),
      options.fontStyle ?? "normal",
      options.align ?? (this.headingMode ? "left" : "center"),
    );
    this.mask = field.mask;
    this.halo = field.halo;
    this.proximity = field.proximity;
    this.thickness = field.thickness;
    this.tx = field.tx;
    this.ty = field.ty;
    this.coherence = field.coherence;
    this.gradMag = field.gradMag;
    this.primaryAnchors = field.primaryAnchors;
    this.primaryAnchorCount = field.primaryAnchors.length >> 1;
    this.detailAnchors = field.detailAnchors;
    this.detailAnchorCount = field.detailAnchors.length >> 1;
    this.textBounds = field.bounds;
  }

  private rasterizeTextField(
    text: string,
    fontFamily: string,
    fontWeight: number,
    fontStyle: "normal" | "italic",
    align: "left" | "center" | "right",
  ): {
    mask: Float32Array;
    halo: Float32Array;
    proximity: Float32Array;
    thickness: Float32Array;
    tx: Float32Array;
    ty: Float32Array;
    coherence: Float32Array;
    gradMag: Float32Array;
    primaryAnchors: Float32Array;
    detailAnchors: Float32Array;
    bounds: [number, number, number, number];
  } {
    const w = this.gw;
    const h = this.gh;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const size = w * h;
    const mask = new Float32Array(size);
    const halo = new Float32Array(size);
    const proximity = new Float32Array(size);
    const thickness = new Float32Array(size);
    const tx = new Float32Array(size);
    const ty = new Float32Array(size);
    const coherence = new Float32Array(size);
    const gradMag = new Float32Array(size);

    if (!ctx) {
      return {
        mask,
        halo,
        proximity,
        thickness,
        tx,
        ty,
        coherence,
        gradMag,
        primaryAnchors: new Float32Array(0),
        detailAnchors: new Float32Array(0),
        bounds: [0.16, 0.84, 0.2, 0.8],
      };
    }

    const aspect = w / h;
    const isPortrait = aspect < 1.15;
    const charCount = Math.max(1, Array.from(text.trim()).length);

    // Optical sizing tailored for 3-char running script 「张韵杰」 on both 390px mobile and wide desktop,
    // as well as compact editorial headings.
    let targetWRatio: number;
    let targetHRatio: number;
    if (this.headingMode) {
      targetWRatio = 0.92;
      targetHRatio = 0.78;
    } else if (isPortrait) {
      // Mobile 390px hero: bold, unmistakably legible 3 characters with safe left/right margins
      targetWRatio = charCount >= 3 ? 0.84 : 0.78;
      targetHRatio = this.isBrushScript ? 0.56 : 0.54;
    } else {
      // Wide desktop hero: commanding calligraphic presence with painterly linen breathing space
      targetWRatio = this.isBrushScript ? (charCount >= 3 ? 0.74 : 0.64) : 0.68;
      targetHRatio = this.isBrushScript ? 0.72 : 0.64;
    }

    const makeFont = (sz: number) => `${fontStyle} ${fontWeight} ${sz}px ${fontFamily}`;
    let fontSize = Math.round(
      Math.min(
        (w * targetWRatio) / Math.max(1, charCount * (this.isBrushScript ? 0.86 : 0.94)),
        h * targetHRatio,
      ),
    );
    fontSize = Math.max(18, fontSize);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    for (let attempt = 0; attempt < 8; attempt++) {
      ctx.font = makeFont(fontSize);
      const metrics = ctx.measureText(text);
      const measuredW = Math.max(
        metrics.width || fontSize * charCount,
        (metrics.actualBoundingBoxLeft ?? 0) + (metrics.actualBoundingBoxRight ?? 0),
      );
      const measuredH =
        (metrics.actualBoundingBoxAscent ?? 0) + (metrics.actualBoundingBoxDescent ?? 0);
      const targetW = w * targetWRatio;
      const targetH = h * targetHRatio;

      let ratio = 1;
      if (measuredW > targetW && measuredW > 0) {
        ratio = Math.min(ratio, targetW / measuredW);
      }
      if (measuredH > targetH && measuredH > 0) {
        ratio = Math.min(ratio, targetH / measuredH);
      }
      if (ratio < 0.99) {
        fontSize = Math.max(16, Math.floor(fontSize * ratio));
      } else {
        break;
      }
    }

    const drawTextAt = (drawX: number, drawY: number, sz: number) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#ffffff";
      ctx.font = makeFont(sz);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      // Running script has organic thick/thin contrast: use a delicate stroke reinforcement so
      // hairline ligatures (游丝连笔) survive rasterization without bloating the brush calligraphy.
      const strokeFactor = this.isBrushScript ? 0.011 : this.headingMode ? 0.016 : 0.022;
      ctx.lineWidth = Math.max(0.9, sz * strokeFactor);
      ctx.strokeText(text, drawX, drawY);
      ctx.fillText(text, drawX, drawY);
    };

    // Pass 1 rasterization to measure true ink bounding box (handles cursive overhangs accurately)
    drawTextAt(w * 0.5, h * 0.5, fontSize);
    let imgData = ctx.getImageData(0, 0, w, h).data;
    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;

    const scanBounds = (rgba: Uint8ClampedArray) => {
      minX = w;
      maxX = 0;
      minY = h;
      maxY = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (rgba[(y * w + x) * 4 + 3] > 38) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
    };
    scanBounds(imgData);

    // Pass 2 optical fit & alignment (ensures zero edge clipping on 390px and crisp optical placement)
    if (maxX > minX && maxY > minY) {
      const inkW = maxX - minX + 1;
      const inkH = maxY - minY + 1;
      const padX = this.headingMode ? Math.max(2, w * 0.02) : Math.max(6, w * (isPortrait ? 0.055 : 0.075));
      const padY = this.headingMode ? Math.max(2, h * 0.06) : Math.max(8, h * 0.11);
      const maxAllowedW = w - padX * 2;
      const maxAllowedH = h - padY * 2;

      let fitScale = 1;
      if (inkW > maxAllowedW) fitScale = Math.min(fitScale, maxAllowedW / inkW);
      if (inkH > maxAllowedH) fitScale = Math.min(fitScale, maxAllowedH / inkH);

      const finalSize = Math.max(16, Math.floor(fontSize * fitScale));
      const inkCenterX = (minX + maxX) * 0.5;
      const inkCenterY = (minY + maxY) * 0.5;
      const shiftX = (w * 0.5 - inkCenterX) * fitScale;
      const shiftY = (h * 0.5 - inkCenterY) * fitScale;

      let desiredCenterX = w * 0.5;
      if (align === "left") {
        desiredCenterX = padX + (inkW * fitScale) * 0.5;
      } else if (align === "right") {
        desiredCenterX = w - padX - (inkW * fitScale) * 0.5;
      }
      const desiredCenterY = this.headingMode ? h * 0.5 : h * (isPortrait ? 0.48 : 0.5);
      const drawX = desiredCenterX + shiftX;
      const drawY = desiredCenterY + shiftY;

      drawTextAt(drawX, drawY, finalSize);
      imgData = ctx.getImageData(0, 0, w, h).data;
      scanBounds(imgData);
    }

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        mask[i] = imgData[i * 4 + 3] / 255;
      }
    }
    if (minX >= maxX) {
      minX = w * 0.16;
      maxX = w * 0.84;
      minY = h * 0.22;
      maxY = h * 0.78;
    }

    // Separable / strided 3x3 Gaussian blur helper
    const blurPass = (src: Float32Array, passes: number, stride = 1): Float32Array => {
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

    halo.set(blurPass(mask, this.isBrushScript ? 2 : 2, 1));
    // Local stroke thickness map (1 = interior of bold downstroke, ~0.35 = thin cursive ligature)
    thickness.set(blurPass(mask, 3, 2));

    if (!this.headingMode) {
      const proxStage1 = blurPass(halo, 3, 3);
      const proxStage2 = blurPass(proxStage1, 4, 8);
      for (let i = 0; i < size; i++) {
        proximity[i] = Math.min(1, proxStage2[i] * 2.2);
      }
    }

    // 2. Multi-scale 2D Structure Tensor [Jxx, Jxy, Jyy]
    // Preserves crisp ligature tangents on thin running-script connections AND smooth skeleton flow inside thick strokes!
    const Jxx = new Float32Array(size);
    const Jxy = new Float32Array(size);
    const Jyy = new Float32Array(size);
    let maxMag = 0.0001;

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const tl = halo[(y - 1) * w + (x - 1)];
        const tc = halo[(y - 1) * w + x];
        const tr = halo[(y - 1) * w + (x + 1)];
        const ml = halo[y * w + (x - 1)];
        const mr = halo[y * w + (x + 1)];
        const bl = halo[(y + 1) * w + (x - 1)];
        const bc = halo[(y + 1) * w + x];
        const br = halo[(y + 1) * w + (x + 1)];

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
      gradMag[i] = Math.min(1, gradMag[i] / (maxMag * 0.62));
    }

    // Fine tensor keeps thin ligature curves razor-sharp; coarse tensor fills thick stroke interiors
    const fJxx = blurPass(Jxx, 2, 1);
    const fJxy = blurPass(Jxy, 2, 1);
    const fJyy = blurPass(Jyy, 2, 1);

    const cJxx = blurPass(blurPass(fJxx, 3, 1), 3, 2);
    const cJxy = blurPass(blurPass(fJxy, 3, 1), 3, 2);
    const cJyy = blurPass(blurPass(fJyy, 3, 1), 3, 2);

    const rawPrimary: number[] = [];
    const rawDetail: number[] = [];

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const thick = thickness[i];
        // Blend toward fine tensor on thin ligatures/hooks, coarse tensor inside heavy stroke bodies
        const coarseW = this.isBrushScript ? smoothstep(0.32, 0.85, thick) : 0.82;
        const xx = fJxx[i] * (1 - coarseW) + cJxx[i] * coarseW;
        const xy = fJxy[i] * (1 - coarseW) + cJxy[i] * coarseW;
        const yy = fJyy[i] * (1 - coarseW) + cJyy[i] * coarseW;

        const trace = xx + yy;
        const diff = xx - yy;
        const disc = Math.hypot(diff, 2 * xy);

        if (trace > 1e-6) {
          const tangentAngle = 0.5 * Math.atan2(2 * xy, diff) + Math.PI * 0.5;
          tx[i] = Math.cos(tangentAngle);
          ty[i] = Math.sin(tangentAngle);
          coherence[i] = clamp01(disc / (trace + 1e-6));
        } else {
          // Default running-script slight upward-right brush slant (~ -10 deg)
          tx[i] = 0.985;
          ty[i] = -0.174;
          coherence[i] = 0;
        }

        const m = mask[i];
        if (m > 0.22) {
          rawPrimary.push((x + 0.5) / w, (y + 0.5) / h);
        }
        if ((m > 0.14 && m < 0.92) || (m > 0.24 && gradMag[i] > 0.32)) {
          rawDetail.push((x + 0.5) / w, (y + 0.5) / h);
        }
      }
    }

    return {
      mask,
      halo,
      proximity,
      thickness,
      tx,
      ty,
      coherence,
      gradMag,
      primaryAnchors: new Float32Array(rawPrimary),
      detailAnchors: new Float32Array(rawDetail),
      bounds: [minX / w, maxX / w, minY / h, maxY / h],
    };
  }

  private gridIdx(x: number, y: number): number {
    const gx = Math.max(0, Math.min(this.gw - 1, Math.floor((x / this.width) * this.gw)));
    const gy = Math.max(0, Math.min(this.gh - 1, Math.floor((y / this.height) * this.gh)));
    return gy * this.gw + gx;
  }

  /**
   * Compositional paint density:
   * Thick, lush brushwork around 「张韵杰」 & along the diagonal focal sweep;
   * gracefully thins out toward the outer margins so warm primed linen canvas breathes through.
   */
  sampleDensity(x: number, y: number): number {
    const idx = this.gridIdx(x, y);
    if (this.headingMode) {
      return this.mask[idx] > 0.16 ? 1.0 : 0;
    }
    if (this.mask[idx] > 0.18) return 1.0;

    const nx = x / this.width;
    const ny = y / this.height;
    const prox = this.proximity[idx];

    // Sweeping diagonal gesture band from lower-left (Focal A) through center to upper-right (Focal B)
    const diagDist = Math.abs((ny - 0.52) + (nx - 0.5) * 0.48);
    const diagBand = Math.exp(-diagDist * diagDist * 6.5);

    // Focal A (warm vermilion mass, lower-left behind 张)
    const dA = Math.hypot((nx - 0.25) * 1.15, (ny - 0.62) * 1.3);
    const focalA = Math.exp(-dA * dA * 8.5);

    // Focal B (ochre light + Prussian shadow counter-accent, upper-right near 杰)
    const dB = Math.hypot((nx - 0.78) * 1.15, (ny - 0.36) * 1.3);
    const focalB = Math.exp(-dB * dB * 8.5);

    // Edge vignette decay so all four outer borders reveal organic raw primed linen
    const edgeX = Math.min(nx, 1 - nx);
    const edgeY = Math.min(ny, 1 - ny);
    const edgeFade = smoothstep(0.015, 0.16, edgeX) * smoothstep(0.02, 0.17, edgeY);

    // Organic painterly cloud breakup so transitions aren't geometric ovals
    const breakup = 0.5 + 0.5 * this.densityNoise.fbm(nx * 2.8 + 4.1, ny * 2.8 - 2.3);

    const raw =
      prox * 0.68 +
      diagBand * 0.32 +
      focalA * 0.42 +
      focalB * 0.38 +
      (breakup - 0.5) * 0.24;

    // Preserve occasional distant dry-brush gestures near outer borders (floor ~0.05)
    return clamp01(raw * (0.28 + 0.72 * edgeFade) + 0.04 * breakup);
  }

  /**
   * Pure background oil flow field (used by `far` and `near` parallax layers so background strokes
   * sweep uninterruptedly behind the lettering and bow gently around its aura).
   */
  sampleAmbientAngle(x: number, y: number, vortex?: VortexState): number {
    const idx = this.gridIdx(x, y);
    const hVal = this.halo[idx];
    const nx = x / Math.max(1, this.width);
    const ny = y / Math.max(1, this.height);

    const sweepBase = -0.26; // sweeping gently upward left -> right
    const macroWave = this.simplex.fbm(nx * 1.45, ny * 1.45) * 1.05;
    let fx = Math.cos(sweepBase + macroWave);
    let fy = Math.sin(sweepBase + macroWave);

    const dxA = nx - 0.25;
    const dyA = ny - 0.62;
    const rA = Math.hypot(dxA, dyA) || 1;
    const swA = Math.exp(-rA * rA * 10) * 0.45;
    fx += (-dyA / rA) * swA;
    fy += (dxA / rA) * swA;

    const dxB = nx - 0.78;
    const dyB = ny - 0.36;
    const rB = Math.hypot(dxB, dyB) || 1;
    const swB = Math.exp(-rB * rB * 10) * 0.42;
    fx += (dyB / rB) * swB;
    fy += (-dxB / rB) * swB;

    const aLen = Math.hypot(fx, fy) || 1;
    fx /= aLen;
    fy /= aLen;

    if (hVal > 0.04) {
      let ttx = this.tx[idx];
      let tty = this.ty[idx];
      const coh = this.coherence[idx];
      if (ttx * fx + tty * fy < 0) {
        ttx = -ttx;
        tty = -tty;
      }
      const wHalo = hVal * 0.34 * coh;
      fx = fx * (1 - wHalo) + ttx * wHalo;
      fy = fy * (1 - wHalo) + tty * wHalo;
    }

    [fx, fy] = applyVortex(fx, fy, x, y, vortex);
    return Math.atan2(fy, fx);
  }

  sampleAngle(x: number, y: number, vortex?: VortexState): number {
    const idx = this.gridIdx(x, y);
    const m = this.mask[idx];
    const hVal = this.halo[idx];

    const nx = x / Math.max(1, this.width);
    const ny = y / Math.max(1, this.height);

    // Broad, confident painterly gesture (low-frequency sweeping diagonal + subtle focal swirl)
    const sweepBase = -0.26;
    const macroWave = this.simplex.fbm(nx * 1.45, ny * 1.45) * 1.05;
    let fx = Math.cos(sweepBase + macroWave);
    let fy = Math.sin(sweepBase + macroWave);

    const dxA = nx - 0.25;
    const dyA = ny - 0.62;
    const rA = Math.hypot(dxA, dyA) || 1;
    const swA = Math.exp(-rA * rA * 10) * 0.45;
    fx += (-dyA / rA) * swA;
    fy += (dxA / rA) * swA;

    const dxB = nx - 0.78;
    const dyB = ny - 0.36;
    const rB = Math.hypot(dxB, dyB) || 1;
    const swB = Math.exp(-rB * rB * 10) * 0.42;
    fx += (dyB / rB) * swB;
    fy += (-dxB / rB) * swB;

    const aLen = Math.hypot(fx, fy) || 1;
    fx /= aLen;
    fy /= aLen;

    let ttx = this.tx[idx];
    let tty = this.ty[idx];
    const coh = this.coherence[idx];

    // Inside glyph: follow natural calligraphic running-script (行书) stroke order & ligature flow
    if (m > 0.14) {
      if (this.isBrushScript) {
        // Running script favors rightward-upward horizontals (~ -12 deg) and top-to-bottom fluid sweeps
        const dotCanon = ttx * 0.88 + tty * 0.47;
        if (dotCanon < -0.15) {
          ttx = -ttx;
          tty = -tty;
        } else if (Math.abs(dotCanon) <= 0.15 && tty < 0) {
          ttx = -ttx;
          tty = -tty;
        }
        // At low-coherence crossings, lean gently toward the natural running-script brush momentum
        // rather than letting random ambient noise derail a continuous ligature!
        const momentumX = 0.94;
        const momentumY = -0.16;
        const skeletonWeight = 0.74 + coh * 0.24;
        const microWobble = this.simplex.noise(nx * 6.2, ny * 6.2) * 0.055;
        const cosW = Math.cos(microWobble);
        const sinW = Math.sin(microWobble);
        const rtx = ttx * cosW - tty * sinW;
        const rty = ttx * sinW + tty * cosW;
        fx = momentumX * (1 - skeletonWeight) + rtx * skeletonWeight;
        fy = momentumY * (1 - skeletonWeight) + rty * skeletonWeight;
      } else {
        // Songti / Serif canonical stroke flow (left-to-right for horizontals, top-to-bottom for verticals)
        if (Math.abs(ttx) >= Math.abs(tty)) {
          if (ttx < 0) {
            ttx = -ttx;
            tty = -tty;
          }
        } else if (tty < 0) {
          ttx = -ttx;
          tty = -tty;
        }

        const skeletonWeight = 0.85 + coh * 0.12;
        const microWobble = this.simplex.noise(nx * 7.5, ny * 7.5) * 0.07;
        const cosW = Math.cos(microWobble);
        const sinW = Math.sin(microWobble);
        const rtx = ttx * cosW - tty * sinW;
        const rty = ttx * sinW + tty * cosW;
        fx = fx * (1 - skeletonWeight) + rtx * skeletonWeight;
        fy = fy * (1 - skeletonWeight) + rty * skeletonWeight;
      }
    } else if (hVal > 0.04) {
      // Just outside glyph: ambient strokes bow gently around the lettering
      if (ttx * fx + tty * fy < 0) {
        ttx = -ttx;
        tty = -tty;
      }
      const wHalo = hVal * 0.42 * coh;
      fx = fx * (1 - wHalo) + ttx * wHalo;
      fy = fy * (1 - wHalo) + tty * wHalo;
    }

    [fx, fy] = applyVortex(fx, fy, x, y, vortex);
    return Math.atan2(fy, fx);
  }

  sampleColor(
    x: number,
    y: number,
    rng: () => number,
    passIndex: 0 | 1 | 2 = 1,
    forceAmbient = false,
  ): SampledColor {
    const idx = this.gridIdx(x, y);
    const m = this.mask[idx];
    const gMag = this.gradMag[idx];

    if (!forceAmbient && m >= 0.2) {
      // Accent numeric chapter headings (e.g., 01 / 02 / 03): vermilion + sienna + ochre impasto
      if (this.accentPigment) {
        if (this.theme === "dark") {
          if (passIndex === 0) return { r: 212, g: 72, b: 36, lum: 0.44, gradMag: gMag };
          if (rng() < 0.72) return { r: 244, g: 96, b: 62, lum: 0.54, gradMag: gMag };
          return { r: 242, g: 196, b: 108, lum: 0.76, gradMag: gMag };
        }
        if (passIndex === 0) return { r: 233, g: 73, b: 42, lum: 0.46, gradMag: gMag };
        if (rng() < 0.72) return { r: 174, g: 44, b: 22, lum: 0.31, gradMag: gMag };
        return { r: 222, g: 64, b: 34, lum: 0.42, gradMag: gMag };
      }

      // 「张韵杰」& dark-surface headings: Layered Charcoal + Vermilion (light) or Ivory + Vermilion (dark)
      if (this.theme === "dark") {
        if (passIndex === 0) {
          return { r: 228, g: 78, b: 42, lum: 0.46, gradMag: gMag };
        }
        if (passIndex === 1 && rng() < 0.16) {
          return { r: 244, g: 98, b: 62, lum: 0.55, gradMag: gMag };
        }
        const warmShift = rng();
        const r = Math.round(252 - warmShift * 12);
        const g = Math.round(244 - warmShift * 20);
        const b = Math.round(224 - warmShift * 30);
        return { r, g, b, lum: 0.92, gradMag: gMag };
      }

      // Light primed linen: Vermilion underpainting -> Charcoal + dual-loaded Vermilion heavy body -> crisp finish
      if (passIndex === 0) {
        if (rng() < 0.56) {
          const v = this.palette.samplePool("vermilions", rng);
          return {
            r: Math.min(242, Math.round(v.r * 0.96 + 10)),
            g: Math.max(36, Math.round(v.g * 0.9)),
            b: Math.max(20, Math.round(v.b * 0.85)),
            lum: 0.42,
            gradMag: gMag,
          };
        }
        return { r: 34, g: 22, b: 18, lum: 0.1, gradMag: gMag };
      }

      if (passIndex === 1) {
        if (rng() < 0.19) {
          return { r: 178, g: 44, b: 22, lum: 0.31, gradMag: gMag };
        }
        const lift = Math.round(rng() * 14);
        return {
          r: 20 + lift,
          g: 15 + Math.round(lift * 0.8),
          b: 13 + Math.round(lift * 0.68),
          lum: 0.08,
          gradMag: gMag,
        };
      }

      // Pass 3 finishing strokes: crisp lamp black + occasional luminous vermilion rim accent
      if (gMag > 0.34 && rng() < 0.25) {
        return { r: 218, g: 58, b: 30, lum: 0.4, gradMag: gMag };
      }
      const lift = Math.round(rng() * 12);
      return {
        r: 18 + lift,
        g: 13 + Math.round(lift * 0.82),
        b: 11 + Math.round(lift * 0.72),
        lum: 0.07,
        gradMag: gMag,
      };
    }

    // Surrounding warm painterly composition:
    // Vermilion, Burnt Sienna, Yellow Ochre warm dominant; Prussian Blue & Cypress strictly as sparse cool complements!
    const nx = x / this.width;
    const ny = y / this.height;
    const prox = this.proximity[idx];
    const hVal = this.halo[idx];

    const macroField = this.colorNoise.fbm(nx * 1.25 + 2.4, ny * 1.25 - 1.3);
    const dFocalA = Math.hypot((nx - 0.25) * 1.1, (ny - 0.60) * 1.3);
    const dFocalB = Math.hypot((nx - 0.78) * 1.1, (ny - 0.36) * 1.3);
    const dCoolPocket1 = Math.hypot((nx - 0.83) * 1.35, (ny - 0.23) * 1.45);
    const dCoolPocket2 = Math.hypot((nx - 0.15) * 1.4, (ny - 0.79) * 1.5);

    let r: number;
    let g: number;
    let b: number;

    const roll = rng();

    if (dCoolPocket1 < 0.21 && roll < 0.54) {
      const sw = this.palette.samplePool("cools", rng);
      r = sw.r;
      g = sw.g;
      b = sw.b;
    } else if (dCoolPocket2 < 0.18 && roll < 0.44) {
      const sw = this.palette.samplePool("cools", rng);
      r = sw.r;
      g = sw.g;
      b = sw.b;
    } else if (dFocalA < 0.34 && roll < 0.80) {
      const sw =
        roll < 0.54
          ? this.palette.samplePool("vermilions", rng)
          : this.palette.samplePool("siennas", rng);
      r = sw.r;
      g = sw.g;
      b = sw.b;
    } else if (dFocalB < 0.32 && roll < 0.78) {
      const sw =
        roll < 0.58
          ? this.palette.samplePool("ochres", rng)
          : this.palette.samplePool("lights", rng);
      r = sw.r;
      g = sw.g;
      b = sw.b;
    } else if (macroField > 0.14) {
      const sw =
        roll < 0.58
          ? this.palette.samplePool("ochres", rng)
          : roll < 0.84
            ? this.palette.samplePool("lights", rng)
            : this.palette.samplePool("vermilions", rng);
      r = sw.r;
      g = sw.g;
      b = sw.b;
    } else if (macroField < -0.14) {
      const sw =
        roll < 0.55
          ? this.palette.samplePool("vermilions", rng)
          : roll < 0.90
            ? this.palette.samplePool("siennas", rng)
            : this.palette.samplePool("ochres", rng);
      r = sw.r;
      g = sw.g;
      b = sw.b;
    } else {
      const sw =
        roll < 0.44
          ? this.palette.samplePool("ochres", rng)
          : roll < 0.72
            ? this.palette.samplePool("vermilions", rng)
            : roll < 0.90
              ? this.palette.samplePool("siennas", rng)
              : this.palette.samplePool("lights", rng);
      r = sw.r;
      g = sw.g;
      b = sw.b;
    }

    if (this.theme === "light") {
      const focalRichness = Math.max(
        Math.exp(-dFocalA * dFocalA * 9),
        Math.exp(-dFocalB * dFocalB * 9),
      );
      const outerLinenMix = (1 - prox) * 0.24 * (1 - focalRichness * 0.8);
      // Soft cream halo separation behind 「张韵杰」 so layered parallax reads effortlessly
      const textSeparationMix = Math.max(hVal, m * 0.65) * 0.3;
      const totalLightMix = Math.min(0.52, outerLinenMix + textSeparationMix);

      r = Math.round(r * (1 - totalLightMix) + 247 * totalLightMix);
      g = Math.round(g * (1 - totalLightMix) + 235 * totalLightMix);
      b = Math.round(b * (1 - totalLightMix) + 210 * totalLightMix);
    }

    const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
    return { r, g, b, lum, gradMag: gMag };
  }

  sample(
    x: number,
    y: number,
    rng: () => number,
    vortex?: VortexState,
    passIndex: 0 | 1 | 2 = 1,
  ): GuideSample {
    const idx = this.gridIdx(x, y);
    const m = this.mask[idx];
    const thick = this.thickness[idx];
    const coh = this.coherence[idx];
    const c = this.sampleColor(x, y, rng, passIndex);
    const isPrimary = m >= 0.2;

    let secondaryRgb: [number, number, number] | undefined;
    let secondaryRatio = 0;

    if (isPrimary && this.theme === "light") {
      if (this.accentPigment) {
        secondaryRgb = [28, 20, 16];
        secondaryRatio = 0.22;
      } else if (passIndex === 1 && c.lum < 0.2 && rng() < 0.48) {
        secondaryRgb = rng() < 0.68 ? [224, 62, 34] : [172, 52, 26];
        secondaryRatio = 0.24 + rng() * 0.14;
      } else if (passIndex === 2 && c.lum < 0.2 && rng() < 0.36) {
        secondaryRgb = [233, 73, 42];
        secondaryRatio = 0.22;
      } else if (passIndex === 0 && c.lum > 0.25 && rng() < 0.45) {
        secondaryRgb = [28, 20, 16];
        secondaryRatio = 0.25;
      }
    } else if (isPrimary && this.theme === "dark" && rng() < 0.38) {
      secondaryRgb = [244, 96, 62];
      secondaryRatio = 0.24;
    } else if (!isPrimary && rng() < 0.36) {
      const second =
        c.lum > 0.55
          ? this.palette.samplePool("vermilions", rng)
          : this.palette.samplePool("ochres", rng);
      secondaryRgb = [second.r, second.g, second.b];
      secondaryRatio = 0.25;
    }

    const prox = this.proximity[idx];
    // For running-script glyphs: longer fluid strokes along thin ligatures & sweeping arcs,
    // while narrowing brush width smoothly on delicate hairline connections (游丝连笔).
    let strokeScale: number;
    let widthScale = 1.0;
    if (isPrimary) {
      if (this.isBrushScript) {
        const isLigature = thick < 0.58;
        strokeScale = isLigature ? 1.24 : 1.12;
        widthScale = 0.58 + clamp01(thick) * 0.48;
      } else if (this.headingMode) {
        strokeScale = 0.96;
        widthScale = 0.72 + clamp01(thick) * 0.32;
      } else {
        strokeScale = 1.0;
        widthScale = 0.8 + clamp01(thick) * 0.24;
      }
    } else {
      strokeScale = 0.92 + (1 - prox) * 0.26;
    }

    return {
      ...c,
      angle: this.sampleAngle(x, y, vortex),
      region: isPrimary ? "primary" : "ambient",
      maskValue: m,
      secondaryRgb,
      secondaryRatio,
      strokeScale,
      widthScale,
      coherence: coh,
    };
  }

  /**
   * Sample strictly background/ambient oil field at `(x, y)` for the `far` parallax layer
   * so background washes glide smoothly behind the `mid` calligraphy layer with zero text cutouts.
   */
  sampleBackground(
    x: number,
    y: number,
    rng: () => number,
    vortex?: VortexState,
    passIndex: 0 | 1 | 2 = 1,
  ): GuideSample {
    const idx = this.gridIdx(x, y);
    const prox = this.proximity[idx];
    const c = this.sampleColor(x, y, rng, passIndex, true);
    let secondaryRgb: [number, number, number] | undefined;
    let secondaryRatio = 0;
    if (rng() < 0.36) {
      const second =
        c.lum > 0.55
          ? this.palette.samplePool("vermilions", rng)
          : this.palette.samplePool("ochres", rng);
      secondaryRgb = [second.r, second.g, second.b];
      secondaryRatio = 0.25;
    }
    return {
      ...c,
      angle: this.sampleAmbientAngle(x, y, vortex),
      region: "ambient",
      maskValue: 0,
      secondaryRgb,
      secondaryRatio,
      strokeScale: 0.96 + (1 - prox) * 0.28,
      widthScale: 1.04,
      coherence: 0.5,
    };
  }

  shouldTerminateStroke(
    x: number,
    y: number,
    origin: GuideSample,
    _edgeColorTolerance: number,
    rng: () => number,
  ): boolean {
    const idx = this.gridIdx(x, y);
    const m = this.mask[idx];
    if (origin.region === "primary") {
      // Running script allows graceful dry-brush flying-white tail exits (~1-2 steps past glyph edge)
      if (m < 0.06) return rng() < (this.isBrushScript ? 0.64 : 0.74);
      return false;
    }
    if (this.headingMode) return true;
    // When painting combined single-canvas mode, ambient strokes pause before invading dark text;
    // when painting dedicated `far` layer (`origin.maskValue === 0`), let washes flow behind text cleanly!
    if (origin.maskValue === 0 && !this.headingMode) {
      return false;
    }
    return m > 0.36;
  }

  tonePigment(
    sample: GuideSample,
    rng: () => number,
    interactiveAccent = false,
  ): [number, number, number] {
    let { r, g, b } = sample;
    if (interactiveAccent) {
      const target: readonly [number, number, number] =
        sample.region === "primary"
          ? [233, 73, 42]
          : this.theme === "dark"
            ? [244, 235, 214]
            : [233, 73, 42];
      const mix = 0.34;
      r = r * (1 - mix) + target[0] * mix;
      g = g * (1 - mix) + target[1] * mix;
      b = b * (1 - mix) + target[2] * mix;
    }

    const [h, s, l] = rgbToHsl(r, g, b);
    const hueJitter = sample.region === "primary" ? 2.0 : 4.5;
    const lightJitter = sample.region === "primary" ? 0.028 : 0.048;
    return hslToRgb(
      h + (rng() * 2 - 1) * hueJitter,
      Math.max(0, Math.min(1, s * 1.06 + (rng() - 0.5) * 0.04)),
      Math.max(0.03, Math.min(0.97, l + (rng() * 2 - 1) * lightJitter)),
    );
  }
}

// ============================================================================
// 3. ABSTRACT FLOW & FIGURATIVE PORTRAIT STUDY GUIDE SOURCE (A4)
// ============================================================================

export interface AbstractGuideOptions {
  width: number;
  height: number;
  palette: PaletteSampler;
  theme: PainterTheme;
  seed: number;
  /** "portrait" paints a composed figurative head-and-shoulders study (placeholder for future photo) */
  composition?: "portrait" | "flow";
}

interface PortraitFigureQuery {
  inHead: number;      // 0..1
  inNeck: number;      // 0..1
  inShoulders: number; // 0..1
  figure: number;      // 0..1 combined silhouette
  rim: number;         // 0..1 boundary contour strength
  tangentX: number;    // unit tangent following head/shoulder contour
  tangentY: number;
  keyLight: number;    // 0..1 studio chiaroscuro light from upper-left
}

export class AbstractFlowGuideSource implements GuideSource {
  readonly kind: GuideKind = "abstract";
  readonly width: number;
  readonly height: number;
  readonly priming: string;
  readonly primaryAnchors: Float32Array;
  readonly primaryAnchorCount: number;
  readonly detailAnchors: Float32Array;
  readonly detailAnchorCount: number;

  private readonly palette: PaletteSampler;
  private readonly theme: PainterTheme;
  private readonly composition: "portrait" | "flow";
  private readonly flowSimplex: Simplex2D;
  private readonly colorSimplex: Simplex2D;
  private readonly focalX: number;
  private readonly focalY: number;

  constructor(options: AbstractGuideOptions) {
    this.width = Math.max(64, options.width);
    this.height = Math.max(64, options.height);
    this.palette = options.palette;
    this.theme = options.theme;
    this.composition = options.composition ?? "flow";
    this.priming = options.theme === "dark" ? "#1C1714" : "#F3EADB";

    this.flowSimplex = new Simplex2D(options.seed);
    this.colorSimplex = new Simplex2D((options.seed + 9103) >>> 0);

    this.focalX = this.width * (this.composition === "portrait" ? 0.48 : 0.62);
    this.focalY = this.height * (this.composition === "portrait" ? 0.36 : 0.42);

    const primaryList: number[] = [];
    const detailList: number[] = [];
    const cols = 48;
    const rows = 48;

    if (this.composition === "portrait") {
      // Concentrate Pass 2 & Pass 3 sculpting anchors along the portrait bust & illuminated rim!
      for (let ry = 1; ry < rows - 1; ry++) {
        for (let rx = 1; rx < cols - 1; rx++) {
          const nx = rx / cols;
          const ny = ry / rows;
          const fig = this.queryPortraitFigure(nx, ny);
          if (fig.figure > 0.25) {
            primaryList.push(nx, ny);
          }
          if (fig.rim > 0.22 || (fig.inHead > 0.3 && nx < 0.56)) {
            detailList.push(nx, ny);
          }
        }
      }
    } else {
      for (let ry = 1; ry < rows - 1; ry++) {
        for (let rx = 1; rx < cols - 1; rx++) {
          const nx = rx / cols;
          const ny = ry / rows;
          const n = this.colorSimplex.fbm(nx * 2.6, ny * 2.6);
          if (Math.abs(n) < 0.16 || Math.abs(n) > 0.52) {
            detailList.push(nx, ny);
          }
          primaryList.push(nx, ny);
        }
      }
    }

    this.primaryAnchors = new Float32Array(primaryList);
    this.primaryAnchorCount = primaryList.length >> 1;
    this.detailAnchors = new Float32Array(detailList);
    this.detailAnchorCount = detailList.length >> 1;
  }

  /**
   * Implicit figurative portrait silhouette (head + neck + draped shoulders)
   * with natural 3/4 poise and Rembrandt upper-left studio chiaroscuro.
   */
  private queryPortraitFigure(nx: number, ny: number): PortraitFigureQuery {
    // Organic brush-wobble so the silhouette feels painterly, never geometric clip-art
    const wobbleX = this.flowSimplex.noise(nx * 3.2, ny * 3.2) * 0.025;
    const wobbleY = this.flowSimplex.noise(nx * 3.2 + 11.4, ny * 3.2 - 7.1) * 0.022;
    const px = nx + wobbleX;
    const py = ny + wobbleY;

    // 1. Head oval slightly tilted in poised 3/4 portrait stance
    const hx = (px - 0.49) / 0.175;
    const hy = (py - 0.355) / 0.205;
    const hDist = Math.hypot(hx * 0.98 + hy * 0.08, hy * 0.99 - hx * 0.06);
    const inHead = 1 - smoothstep(0.84, 1.12, hDist);

    // 2. Neck column
    const neckX = (px - 0.495) / 0.082;
    const neckY = (py - 0.555) / 0.115;
    const inNeck =
      (1 - smoothstep(0.75, 1.15, Math.abs(neckX))) *
      (1 - smoothstep(0.7, 1.15, Math.abs(neckY)));

    // 3. Broad draped shoulders / studio coat sweeping down to bottom edge
    const sx = (px - 0.50) / 0.39;
    const sy = (py - 0.87) / 0.285;
    // Slight asymmetry (left shoulder slightly higher than right) for life-like posture
    const sDist = Math.hypot(sx, (sy + (px - 0.5) * 0.16));
    const inShoulders = 1 - smoothstep(0.82, 1.1, sDist);

    const figure = Math.max(inHead, inNeck * 0.92, inShoulders);

    // Rim strength peaks along the silhouette boundary
    const headRim = Math.exp(-Math.pow((hDist - 0.96) / 0.16, 2));
    const shoulderRim = Math.exp(-Math.pow((sDist - 0.94) / 0.17, 2)) * (py < 0.92 ? 1 : 0.3);
    const rim = clamp01(Math.max(headRim, shoulderRim * 0.9));

    // Sculptural portrait brushwork: planar strokes across the face (avoiding bullseye spiral!),
    // curving softly only at the crown/jaw rim, sweeping boldly down the coat shoulders.
    let tx = 0.85;
    let ty = -0.35;
    if (inHead >= inShoulders && inHead > 0.15) {
      if (hDist > 0.74) {
        // Outer crown & jawline contour wrap
        const d = Math.hypot(hx, hy) || 1;
        tx = -hy / d;
        ty = hx / d;
      } else {
        // Interior facial planes: expressive vertical-diagonal sculptural brushwork (classical oil portrait planes)
        const planeAngle = hy < -0.15 ? -0.18 : 1.32 - hx * 0.35;
        tx = Math.cos(planeAngle);
        ty = Math.sin(planeAngle);
      }
    } else if (inShoulders > 0.18) {
      const side = px < 0.5 ? -1 : 1;
      tx = side * 0.66;
      ty = 0.75;
    } else if (inNeck > 0.18) {
      tx = 0.12;
      ty = 0.99;
    } else {
      const angle = -0.46 + this.flowSimplex.fbm(nx * 1.6, ny * 1.6) * 0.75;
      tx = Math.cos(angle);
      ty = Math.sin(angle);
    }

    const tLen = Math.hypot(tx, ty) || 1;
    tx /= tLen;
    ty /= tLen;

    // Rembrandt studio key light entering from upper-left (0.20, 0.22)
    const keyLight = clamp01(1.15 - (nx * 1.05 + ny * 0.55));

    return {
      inHead,
      inNeck,
      inShoulders,
      figure,
      rim,
      tangentX: tx,
      tangentY: ty,
      keyLight,
    };
  }

  sampleDensity(x: number, y: number): number {
    const nx = x / this.width;
    const ny = y / this.height;

    if (this.composition === "portrait") {
      const fig = this.queryPortraitFigure(nx, ny);
      if (fig.figure > 0.2) return 1.0;
      // Backdrop is denser near the figure and upper-right shadow, softly exposing linen at corners
      const edgeX = Math.min(nx, 1 - nx);
      const edgeY = Math.min(ny, 1 - ny);
      const edgeFade = smoothstep(0.01, 0.12, edgeX) * smoothstep(0.01, 0.12, edgeY);
      return clamp01(0.42 + fig.rim * 0.5 + 0.35 * edgeFade);
    }

    return 0.88;
  }

  sampleAngle(x: number, y: number, vortex?: VortexState): number {
    const nx = x / this.width;
    const ny = y / this.height;

    if (this.composition === "portrait") {
      const fig = this.queryPortraitFigure(nx, ny);
      const noiseAngle = -0.35 + this.flowSimplex.fbm(nx * 2.0, ny * 2.0) * 1.1;
      const nfx = Math.cos(noiseAngle);
      const nfy = Math.sin(noiseAngle);

      const contourW = fig.figure > 0.15 ? 0.78 : 0.32 + fig.rim * 0.45;
      let fx = nfx * (1 - contourW) + fig.tangentX * contourW;
      let fy = nfy * (1 - contourW) + fig.tangentY * contourW;

      [fx, fy] = applyVortex(fx, fy, x, y, vortex);
      return Math.atan2(fy, fx);
    }

    const baseAngle = -0.25 + this.flowSimplex.fbm(nx * 2.0, ny * 2.0) * Math.PI * 1.3;
    let fx = Math.cos(baseAngle);
    let fy = Math.sin(baseAngle);

    const dx = x - this.focalX;
    const dy = y - this.focalY;
    const dist = Math.hypot(dx, dy) || 1;
    const maxR = Math.max(this.width, this.height) * 0.65;
    const swirlWeight = Math.max(0, 1 - dist / maxR) * 0.42;
    fx += (-dy / dist) * swirlWeight;
    fy += (dx / dist) * swirlWeight;

    [fx, fy] = applyVortex(fx, fy, x, y, vortex);
    return Math.atan2(fy, fx);
  }

  sampleColor(
    x: number,
    y: number,
    rng: () => number,
    passIndex: 0 | 1 | 2 = 1,
  ): SampledColor {
    const nx = x / this.width;
    const ny = y / this.height;

    if (this.composition === "portrait") {
      const fig = this.queryPortraitFigure(nx, ny);
      const n = this.colorSimplex.fbm(nx * 2.4, ny * 2.4);

      let r: number;
      let g: number;
      let b: number;

      if (fig.inHead > 0.32) {
        // Sculpted abstract head: warm lit ochre/ivory/vermilion on left -> burnt sienna & charcoal shadow on right
        const faceLit = clamp01(0.62 - (nx - 0.48) * 3.4 - (ny - 0.34) * 0.8 + n * 0.2);
        if (fig.rim > 0.48 && nx < 0.48 && passIndex >= 1 && rng() < 0.65) {
          // Luminous vermilion-gold rim light catching the profile
          r = 233;
          g = 86;
          b = 46;
        } else if (faceLit > 0.62) {
          const sw = rng() < 0.55 ? this.palette.samplePool("ochres", rng) : this.palette.samplePool("lights", rng);
          r = Math.round(sw.r * 0.82 + 236 * 0.18);
          g = Math.round(sw.g * 0.82 + 194 * 0.18);
          b = Math.round(sw.b * 0.82 + 118 * 0.18);
        } else if (faceLit > 0.34) {
          const sw = rng() < 0.6 ? this.palette.samplePool("siennas", rng) : this.palette.samplePool("vermilions", rng);
          r = sw.r;
          g = sw.g;
          b = sw.b;
        } else {
          // Deep sculptural shadow side (warm umber / charcoal + cool Prussian reflected light on far right)
          if (nx > 0.58 && rng() < 0.35) {
            const sw = this.palette.samplePool("cools", rng);
            r = sw.r;
            g = sw.g;
            b = sw.b;
          } else {
            r = 44 + Math.round(rng() * 24);
            g = 28 + Math.round(rng() * 16);
            b = 22 + Math.round(rng() * 14);
          }
        }
      } else if (fig.inShoulders > 0.28 || fig.inNeck > 0.35) {
        // Draped coat / shoulders: rich Vermilion & Burnt Sienna on lit left, deep Charcoal & Prussian on shadow right
        const shoulderLit = clamp01(0.55 - (nx - 0.46) * 2.2 + n * 0.18);
        if (fig.rim > 0.45 && nx < 0.48 && passIndex >= 1 && rng() < 0.58) {
          r = 233;
          g = 73;
          b = 42;
        } else if (shoulderLit > 0.54) {
          const sw =
            rng() < 0.62
              ? this.palette.samplePool("vermilions", rng)
              : this.palette.samplePool("siennas", rng);
          r = sw.r;
          g = sw.g;
          b = sw.b;
        } else if (shoulderLit > 0.28) {
          r = 72 + Math.round(rng() * 34);
          g = 34 + Math.round(rng() * 20);
          b = 26 + Math.round(rng() * 16);
        } else {
          const sw = rng() < 0.5 ? this.palette.samplePool("cools", rng) : { r: 28, g: 22, b: 19 };
          r = sw.r;
          g = sw.g;
          b = sw.b;
        }
      } else {
        // Studio backdrop: warm cream-ochre key light upper-left -> muted Prussian/umber shadow right
        const bgLight = clamp01(fig.keyLight + n * 0.22);
        if (bgLight > 0.64) {
          // Warm sunlit canvas ochre / cream
          const mix = 0.42 + rng() * 0.25;
          const sw = this.palette.samplePool("ochres", rng);
          r = Math.round(sw.r * (1 - mix) + 245 * mix);
          g = Math.round(sw.g * (1 - mix) + 234 * mix);
          b = Math.round(sw.b * (1 - mix) + 210 * mix);
        } else if (bgLight > 0.36) {
          // Mid warm linen-terracotta studio air
          const sw = rng() < 0.5 ? this.palette.samplePool("ochres", rng) : this.palette.samplePool("siennas", rng);
          r = Math.round(sw.r * 0.58 + 236 * 0.42);
          g = Math.round(sw.g * 0.58 + 220 * 0.42);
          b = Math.round(sw.b * 0.58 + 194 * 0.42);
        } else {
          // Cool atmospheric Prussian-umber studio shadow on right side
          const sw = rng() < 0.62 ? this.palette.samplePool("cools", rng) : this.palette.samplePool("siennas", rng);
          r = Math.round(sw.r * 0.72 + 46 * 0.28);
          g = Math.round(sw.g * 0.72 + 42 * 0.28);
          b = Math.round(sw.b * 0.72 + 48 * 0.28);
        }
      }

      const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      return { r, g, b, lum, gradMag: fig.rim };
    }

    // Generic warm abstract flow mode
    const fieldVal =
      0.5 +
      this.colorSimplex.fbm(nx * 2.0, ny * 2.0) * 0.45 +
      (0.5 - ny) * 0.22;

    const swatch =
      rng() < 0.24
        ? this.palette.samplePool("vermilions", rng)
        : rng() < 0.62
          ? this.palette.samplePool("ochres", rng)
          : this.palette.sampleByBand(fieldVal, rng);

    let { r, g, b } = swatch;
    if (this.theme === "light") {
      const mix = 0.14;
      r = Math.round(r * (1 - mix) + 245 * mix);
      g = Math.round(g * (1 - mix) + 239 * mix);
      b = Math.round(b * (1 - mix) + 226 * mix);
    }

    const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
    const gradMag = Math.min(1, Math.abs(this.colorSimplex.noise(nx * 4, ny * 4)));
    return { r, g, b, lum, gradMag };
  }

  sample(
    x: number,
    y: number,
    rng: () => number,
    vortex?: VortexState,
    passIndex: 0 | 1 | 2 = 1,
  ): GuideSample {
    const c = this.sampleColor(x, y, rng, passIndex);
    const nx = x / this.width;
    const ny = y / this.height;
    const isPortraitFig = this.composition === "portrait" && this.queryPortraitFigure(nx, ny).figure > 0.25;

    let secondaryRgb: [number, number, number] | undefined;
    let secondaryRatio = 0;
    if (isPortraitFig && rng() < 0.38) {
      secondaryRgb = c.lum < 0.35 ? [196, 62, 34] : [244, 232, 206];
      secondaryRatio = 0.25;
    }

    return {
      ...c,
      angle: this.sampleAngle(x, y, vortex),
      region: isPortraitFig ? "primary" : "ambient",
      maskValue: isPortraitFig ? 1 : 0.3,
      secondaryRgb,
      secondaryRatio,
      strokeScale: isPortraitFig ? 0.92 : 1.15,
    };
  }

  shouldTerminateStroke(
    x: number,
    y: number,
    origin: GuideSample,
  ): boolean {
    if (this.composition !== "portrait") return false;
    const fig = this.queryPortraitFigure(x / this.width, y / this.height);
    if (origin.region === "primary" && fig.figure < 0.08) return true;
    if (origin.region === "ambient" && fig.figure > 0.52) return true;
    return false;
  }

  tonePigment(
    sample: GuideSample,
    rng: () => number,
    interactiveAccent = false,
  ): [number, number, number] {
    let { r, g, b } = sample;
    if (interactiveAccent) {
      const target: readonly [number, number, number] =
        sample.lum > 0.5 ? [244, 235, 214] : [233, 73, 42];
      const mix = 0.3;
      r = r * (1 - mix) + target[0] * mix;
      g = g * (1 - mix) + target[1] * mix;
      b = b * (1 - mix) + target[2] * mix;
    }
    const [h, s, l] = rgbToHsl(r, g, b);
    return hslToRgb(
      h + (rng() * 2 - 1) * 4.2,
      Math.max(0, Math.min(1, s * 1.07 + (rng() - 0.5) * 0.04)),
      Math.max(0.04, Math.min(0.96, l + (rng() * 2 - 1) * 0.045)),
    );
  }
}
