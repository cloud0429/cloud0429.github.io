/**
 * Flow Field & Image Gradient Analyzer for V4 Oil-Paint Brush Engine.
 *
 * References:
 * - Tyler Hobbs, "Flow Fields" (over-bleed vector grid & layered noise scales)
 * - Aaron Hertzmann, "Painterly Rendering with Curved Brush Strokes of Multiple Sizes" (SIGGRAPH 1998)
 */

export type PainterPreset = "hero" | "portrait";

export interface VortexState {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  strength: number;
}

export interface SampledColor {
  r: number;
  g: number;
  b: number;
  lum: number;
  gradMag: number;
}

export interface FlowFieldOptions {
  width: number;
  height: number;
  preset: PainterPreset;
  focusX?: number;
  focusY?: number;
  seed?: number;
}

// Section 3.3 oil pigment palette for gentle shadow/highlight harmonization
const OIL_PALETTE = {
  lampBlack: [28, 23, 20] as const,
  prussian: [29, 59, 86] as const,
  sienna: [164, 74, 43] as const,
  ochre: [212, 155, 53] as const,
  ivory: [244, 235, 214] as const,
  vermilion: [224, 70, 38] as const,
};

/** Fast seeded PRNG (Mulberry32) */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Self-contained 2D Simplex Noise (Gustavson's classic algorithm).
 * Zero dependencies, deterministic from seed.
 */
export class Simplex2D {
  private readonly perm = new Uint8Array(512);
  private readonly permMod12 = new Uint8Array(512);

  private static readonly F2 = 0.5 * (Math.sqrt(3) - 1);
  private static readonly G2 = (3 - Math.sqrt(3)) / 6;
  private static readonly GRAD3: ReadonlyArray<readonly [number, number]> = [
    [1, 1], [-1, 1], [1, -1], [-1, -1],
    [1, 0], [-1, 0], [1, 0], [-1, 0],
    [0, 1], [0, -1], [0, 1], [0, -1],
  ];

  constructor(seed: number) {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    const rng = createRng(seed);
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
      this.permMod12[i] = this.perm[i] % 12;
    }
  }

  noise(xin: number, yin: number): number {
    const { perm, permMod12 } = this;
    const s = (xin + yin) * Simplex2D.F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * Simplex2D.G2;
    const X0 = i - t;
    const Y0 = j - t;
    const x0 = xin - X0;
    const y0 = yin - Y0;

    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;

    const x1 = x0 - i1 + Simplex2D.G2;
    const y1 = y0 - j1 + Simplex2D.G2;
    const x2 = x0 - 1 + 2 * Simplex2D.G2;
    const y2 = y0 - 1 + 2 * Simplex2D.G2;

    const ii = i & 255;
    const jj = j & 255;

    let n0 = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 >= 0) {
      const g = Simplex2D.GRAD3[permMod12[ii + perm[jj]]];
      t0 *= t0;
      n0 = t0 * t0 * (g[0] * x0 + g[1] * y0);
    }

    let n1 = 0;
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 >= 0) {
      const g = Simplex2D.GRAD3[permMod12[ii + i1 + perm[jj + j1]]];
      t1 *= t1;
      n1 = t1 * t1 * (g[0] * x1 + g[1] * y1);
    }

    let n2 = 0;
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 >= 0) {
      const g = Simplex2D.GRAD3[permMod12[ii + 1 + perm[jj + 1]]];
      t2 *= t2;
      n2 = t2 * t2 * (g[0] * x2 + g[1] * y2);
    }

    return 70 * (n0 + n1 + n2);
  }

  fbm(x: number, y: number): number {
    return this.noise(x, y) * 0.68 + this.noise(x * 2.15 + 17.3, y * 2.15 - 9.1) * 0.32;
  }
}

/** Parse CSS object-position string like "50% 40%" into [0..1, 0..1] */
export function parseFocus(focus: string | undefined, fallbackX: number, fallbackY: number): [number, number] {
  if (!focus) return [fallbackX, fallbackY];
  const parts = focus.trim().split(/\s+/);
  const parsePart = (token: string | undefined, fallback: number): number => {
    if (!token) return fallback;
    if (token === "left" || token === "top") return 0;
    if (token === "center") return 0.5;
    if (token === "right" || token === "bottom") return 1;
    if (token.endsWith("%")) {
      const n = parseFloat(token);
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n / 100)) : fallback;
    }
    return fallback;
  };
  return [parsePart(parts[0], fallbackX), parsePart(parts[1], fallbackY)];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360 / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(Math.max(0, Math.min(1, hue2rgb(hn + 1 / 3))) * 255),
    Math.round(Math.max(0, Math.min(1, hue2rgb(hn))) * 255),
    Math.round(Math.max(0, Math.min(1, hue2rgb(hn - 1 / 3))) * 255),
  ];
}

export class FlowField {
  readonly width: number;
  readonly height: number;
  readonly preset: PainterPreset;

  // Color sampling buffer (higher resolution for crisp details)
  private readonly colorW: number;
  private readonly colorH: number;
  private readonly colorData: Uint8ClampedArray;

  // Sobel tangent & gradient magnitude grid (downscaled for smooth edge flow)
  private readonly gradW: number;
  private readonly gradH: number;
  private readonly tangentX: Float32Array;
  private readonly tangentY: Float32Array;
  private readonly gradMag: Float32Array;

  // Extended Tyler Hobbs flow grid (20% margin beyond canvas on each side)
  private readonly marginRatio = 0.2;
  private readonly gridCols: number;
  private readonly gridRows: number;
  private readonly noiseAngles: Float32Array;

  // Weights per Section 7.1
  private readonly noiseWeight: number;
  private readonly tangentWeight: number;

  // Importance-sampled high-gradient coordinates for Pass 3 detailing
  readonly detailAnchors: Float32Array;
  readonly detailAnchorCount: number;

  constructor(image: HTMLImageElement, options: FlowFieldOptions) {
    this.width = Math.max(1, options.width);
    this.height = Math.max(1, options.height);
    this.preset = options.preset;

    // Section 7.1: hero = 70% Simplex + 30% Sobel; portrait = 25% Simplex + 75% Sobel
    this.noiseWeight = options.preset === "hero" ? 0.7 : 0.25;
    this.tangentWeight = options.preset === "hero" ? 0.3 : 0.75;

    const focusX = options.focusX ?? (options.preset === "portrait" ? 0.5 : 0.5);
    const focusY = options.focusY ?? (options.preset === "portrait" ? 0.28 : 0.4);

    // 1. Sample source image into an offscreen cover-cropped buffer
    const maxColorDim = options.preset === "portrait" ? 480 : 440;
    const scale = Math.min(1, maxColorDim / Math.max(this.width, this.height));
    this.colorW = Math.max(32, Math.round(this.width * scale));
    this.colorH = Math.max(32, Math.round(this.height * scale));
    this.colorData = this.extractCoverPixels(image, this.colorW, this.colorH, focusX, focusY);

    // 2. Compute blurred luminance + Sobel tangent field at ~160-200px analysis grid
    const maxGradDim = options.preset === "portrait" ? 200 : 160;
    const gScale = Math.min(1, maxGradDim / Math.max(this.width, this.height));
    this.gradW = Math.max(24, Math.round(this.width * gScale));
    this.gradH = Math.max(24, Math.round(this.height * gScale));

    const gradPixels = this.extractCoverPixels(image, this.gradW, this.gradH, focusX, focusY);
    const { tx, ty, mag, anchors, anchorCount } = this.computeSobelField(
      gradPixels,
      this.gradW,
      this.gradH,
    );
    this.tangentX = tx;
    this.tangentY = ty;
    this.gradMag = mag;
    this.detailAnchors = anchors;
    this.detailAnchorCount = anchorCount;

    // 3. Build over-bleed Simplex noise grid (Tyler Hobbs 20% outside canvas bounds)
    const simplex = new Simplex2D(options.seed ?? (options.preset === "hero" ? 1889 : 1887));
    const cellPx = Math.max(12, Math.round(Math.min(this.width, this.height) * 0.025));
    const extW = this.width * (1 + 2 * this.marginRatio);
    const extH = this.height * (1 + 2 * this.marginRatio);
    this.gridCols = Math.max(16, Math.ceil(extW / cellPx));
    this.gridRows = Math.max(16, Math.ceil(extH / cellPx));
    this.noiseAngles = new Float32Array(this.gridCols * this.gridRows);

    const freq = options.preset === "hero" ? 0.048 : 0.036;
    for (let r = 0; r < this.gridRows; r++) {
      for (let c = 0; c < this.gridCols; c++) {
        const n = simplex.fbm(c * freq, r * freq);
        // Hero has sweeping Van Gogh horizon flow; portrait keeps gentle diagonal drift
        const baseBias = options.preset === "hero" ? -0.18 : 0.35;
        this.noiseAngles[r * this.gridCols + c] = baseBias + n * Math.PI * 1.45;
      }
    }
  }

  private extractCoverPixels(
    image: HTMLImageElement,
    targetW: number,
    targetH: number,
    focusX: number,
    focusY: number,
  ): Uint8ClampedArray {
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return new Uint8ClampedArray(targetW * targetH * 4);

    const iw = image.naturalWidth || image.width || targetW;
    const ih = image.naturalHeight || image.height || targetH;

    // Trim ~3.8% archival museum studio border around stretched canvas scans
    const trim = 0.038;
    const availX = iw * trim;
    const availY = ih * trim;
    const availW = iw * (1 - 2 * trim);
    const availH = ih * (1 - 2 * trim);

    const imgRatio = availW / availH;
    const boxRatio = targetW / targetH;

    let sx = availX;
    let sy = availY;
    let sw = availW;
    let sh = availH;

    if (imgRatio > boxRatio) {
      sw = availH * boxRatio;
      sx = availX + (availW - sw) * focusX;
    } else {
      sh = availW / boxRatio;
      sy = availY + (availH - sh) * focusY;
    }

    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, targetW, targetH);
    return ctx.getImageData(0, 0, targetW, targetH).data;
  }

  private computeSobelField(
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
  ): {
    tx: Float32Array;
    ty: Float32Array;
    mag: Float32Array;
    anchors: Float32Array;
    anchorCount: number;
  } {
    const size = w * h;
    const lum = new Float32Array(size);
    for (let i = 0; i < size; i++) {
      const o = i * 4;
      lum[i] = (rgba[o] * 0.299 + rgba[o + 1] * 0.587 + rgba[o + 2] * 0.114) / 255;
    }

    // 3x3 Gaussian blur pass to smooth out canvas grain / JPEG noise before Sobel
    const smooth = new Float32Array(size);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - 1);
      const y2 = Math.min(h - 1, y + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - 1);
        const x2 = Math.min(w - 1, x + 1);
        const val =
          lum[y0 * w + x0] + 2 * lum[y0 * w + x] + lum[y0 * w + x2] +
          2 * lum[y * w + x0] + 4 * lum[y * w + x] + 2 * lum[y * w + x2] +
          lum[y2 * w + x0] + 2 * lum[y2 * w + x] + lum[y2 * w + x2];
        smooth[y * w + x] = val / 16;
      }
    }

    const tx = new Float32Array(size);
    const ty = new Float32Array(size);
    const mag = new Float32Array(size);
    let maxMag = 0.0001;

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const tl = smooth[(y - 1) * w + (x - 1)];
        const tc = smooth[(y - 1) * w + x];
        const tr = smooth[(y - 1) * w + (x + 1)];
        const ml = smooth[y * w + (x - 1)];
        const mr = smooth[y * w + (x + 1)];
        const bl = smooth[(y + 1) * w + (x - 1)];
        const bc = smooth[(y + 1) * w + x];
        const br = smooth[(y + 1) * w + (x + 1)];

        const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
        const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
        const m = Math.hypot(gx, gy);
        const idx = y * w + x;
        mag[idx] = m;
        if (m > maxMag) maxMag = m;
        if (m > 0.0001) {
          // Tangent perpendicular to gradient: [-gy, gx]
          tx[idx] = -gy / m;
          ty[idx] = gx / m;
        } else {
          tx[idx] = 1;
          ty[idx] = 0;
        }
      }
    }

    // Normalize gradient magnitude and collect high-gradient detail anchors
    const rawAnchors: number[] = [];
    const anchorThreshold = this.preset === "portrait" ? 0.16 : 0.22;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const norm = Math.min(1, mag[idx] / (maxMag * 0.72));
        mag[idx] = norm;
        if (norm >= anchorThreshold) {
          rawAnchors.push((x + 0.5) / w, (y + 0.5) / h);
        }
      }
    }

    return {
      tx,
      ty,
      mag,
      anchors: new Float32Array(rawAnchors),
      anchorCount: rawAnchors.length >> 1,
    };
  }

  /** Sample flow angle in radians at canvas logical coordinates (x, y) */
  sampleAngle(x: number, y: number, vortex?: VortexState): number {
    // 1. Over-bleed Simplex noise grid lookup with bilinear interpolation
    const marginX = this.width * this.marginRatio;
    const marginY = this.height * this.marginRatio;
    const u = ((x + marginX) / (this.width + 2 * marginX)) * (this.gridCols - 1);
    const v = ((y + marginY) / (this.height + 2 * marginY)) * (this.gridRows - 1);

    const c0 = Math.max(0, Math.min(this.gridCols - 2, Math.floor(u)));
    const r0 = Math.max(0, Math.min(this.gridRows - 2, Math.floor(v)));
    const fu = Math.max(0, Math.min(1, u - c0));
    const fv = Math.max(0, Math.min(1, v - r0));

    const a00 = this.noiseAngles[r0 * this.gridCols + c0];
    const a10 = this.noiseAngles[r0 * this.gridCols + c0 + 1];
    const a01 = this.noiseAngles[(r0 + 1) * this.gridCols + c0];
    const a11 = this.noiseAngles[(r0 + 1) * this.gridCols + c0 + 1];

    // Interpolate as unit vectors to avoid -PI/+PI wrap artifacts
    const nx =
      (Math.cos(a00) * (1 - fu) + Math.cos(a10) * fu) * (1 - fv) +
      (Math.cos(a01) * (1 - fu) + Math.cos(a11) * fu) * fv;
    const ny =
      (Math.sin(a00) * (1 - fu) + Math.sin(a10) * fu) * (1 - fv) +
      (Math.sin(a01) * (1 - fu) + Math.sin(a11) * fu) * fv;

    // 2. Sobel edge tangent lookup
    const gx = Math.max(0, Math.min(this.gradW - 1, Math.floor((x / this.width) * this.gradW)));
    const gy = Math.max(0, Math.min(this.gradH - 1, Math.floor((y / this.height) * this.gradH)));
    const gIdx = gy * this.gradW + gx;
    let ttx = this.tangentX[gIdx];
    let tty = this.tangentY[gIdx];
    const gMag = this.gradMag[gIdx];

    // Align nematic tangent orientation with local noise direction to prevent 180-deg flips
    if (ttx * nx + tty * ny < 0) {
      ttx = -ttx;
      tty = -tty;
    }

    // Weight tangent more strongly where edge structure exists, gracefully falling back to noise in flat sky/background
    const effectiveTangentW = this.tangentWeight * (0.28 + 0.72 * gMag);
    const effectiveNoiseW = this.noiseWeight + (this.tangentWeight - effectiveTangentW);

    let fx = nx * effectiveNoiseW + ttx * effectiveTangentW;
    let fy = ny * effectiveNoiseW + tty * effectiveTangentW;

    // 3. Optional desktop mouse tangential swirl vortex (radius 72px)
    if (vortex && vortex.active) {
      const dx = x - vortex.x;
      const dy = y - vortex.y;
      const distSq = dx * dx + dy * dy;
      const radSq = vortex.radius * vortex.radius;
      if (distSq < radSq && distSq > 0.5) {
        const dist = Math.sqrt(distSq);
        const falloff = 1 - dist / vortex.radius;
        const influence = falloff * falloff * vortex.strength;
        // Tangential swirl around pointer + pointer motion drag
        const swirlX = -dy / dist;
        const swirlY = dx / dist;
        const speed = Math.hypot(vortex.vx, vortex.vy);
        const dragX = speed > 0.5 ? vortex.vx / speed : 0;
        const dragY = speed > 0.5 ? vortex.vy / speed : 0;
        fx += (swirlX * 0.65 + dragX * 0.35) * influence * 1.9;
        fy += (swirlY * 0.65 + dragY * 0.35) * influence * 1.9;
      }
    }

    return Math.atan2(fy, fx);
  }

  /** Sample source image RGB, luminance, and local gradient magnitude */
  sampleColor(x: number, y: number): SampledColor {
    const cx = Math.max(0, Math.min(this.colorW - 1, Math.floor((x / this.width) * this.colorW)));
    const cy = Math.max(0, Math.min(this.colorH - 1, Math.floor((y / this.height) * this.colorH)));
    const o = (cy * this.colorW + cx) * 4;
    const r = this.colorData[o];
    const g = this.colorData[o + 1];
    const b = this.colorData[o + 2];

    const gx = Math.max(0, Math.min(this.gradW - 1, Math.floor((x / this.width) * this.gradW)));
    const gy = Math.max(0, Math.min(this.gradH - 1, Math.floor((y / this.height) * this.gradH)));
    const gradMag = this.gradMag[gy * this.gradW + gx];
    const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;

    return { r, g, b, lum, gradMag };
  }

  /**
   * Apply painterly pigment toning per Section 7.1:
   * - hero: hue ±4 deg, sat +6%, light ±5%, gentle nudging of darks/lights toward Section 3.3 oil palette
   * - portrait: tighten hue to ±1.5 deg in high-gradient facial areas
   */
  tonePigment(
    base: SampledColor,
    rng: () => number,
    interactiveAccent = false,
  ): [number, number, number] {
    let { r, g, b } = base;

    // Gentle mapping of extreme shadows/highlights toward classical oil pigments
    if (base.lum < 0.14) {
      const target = b > r ? OIL_PALETTE.prussian : OIL_PALETTE.lampBlack;
      const mix = 0.14;
      r = r * (1 - mix) + target[0] * mix;
      g = g * (1 - mix) + target[1] * mix;
      b = b * (1 - mix) + target[2] * mix;
    } else if (base.lum > 0.88) {
      const mix = 0.12;
      r = r * (1 - mix) + OIL_PALETTE.ivory[0] * mix;
      g = g * (1 - mix) + OIL_PALETTE.ivory[1] * mix;
      b = b * (1 - mix) + OIL_PALETTE.ivory[2] * mix;
    }

    // Interactive mouse accent: 15% chance of subtle vermilion or titanium ivory highlight
    if (interactiveAccent) {
      const accent = base.lum > 0.52 ? OIL_PALETTE.ivory : OIL_PALETTE.vermilion;
      const mix = 0.24;
      r = r * (1 - mix) + accent[0] * mix;
      g = g * (1 - mix) + accent[1] * mix;
      b = b * (1 - mix) + accent[2] * mix;
    }

    const [h, s, l] = rgbToHsl(r, g, b);
    const highDetailPortrait = this.preset === "portrait" && base.gradMag > 0.22;
    const hueJitter = highDetailPortrait ? 1.5 : 4.0;
    const lightJitter = highDetailPortrait ? 0.025 : 0.05;

    const nextH = h + (rng() * 2 - 1) * hueJitter;
    const nextS = Math.max(0, Math.min(1, s * 1.06 + (rng() - 0.5) * 0.04));
    const nextL = Math.max(0.03, Math.min(0.97, l + (rng() * 2 - 1) * lightJitter));

    return hslToRgb(nextH, nextS, nextL);
  }
}
