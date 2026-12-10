#!/usr/bin/env node
/**
 * Offline Oil-Paint Brush Asset Generator for V4.
 *
 * Generates transparent impasto brush PNG assets and seamless primed linen canvas tiles
 * into `public/lab/v4/brush/` with zero external dependencies (pure Node + built-in zlib).
 *
 * Colors combine V4 editorial pigments (Vermilion, Charcoal, Burnt Sienna, Yellow Ochre,
 * Titanium Ivory) with swatches sampled offscreen from `public/lab/v4/art/*.webp`.
 *
 * Usage:
 *   node src/lab/v4/painter/generateBrushAssets.mjs
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../..");
const OUT_DIR = path.join(REPO_ROOT, "public/lab/v4/brush");

// Editorial pigments + offscreen swatches sampled from public/lab/v4/art/*.webp
const PALETTE = {
  vermilion: [233, 73, 42],
  vermilionDeep: [168, 42, 20],
  ink: [22, 17, 14],
  inkWarm: [44, 34, 28],
  ochre: [204, 152, 58],
  sienna: [164, 74, 43],
  ivory: [255, 249, 237],
  ivoryWarm: [236, 227, 210],
  // Sampled from hero-wheatfield.webp & proj-01-sunflowers.webp & pub-01-haystacks.webp
  wheatOchre: [167, 138, 68],
  sunflowerTeal: [42, 92, 114],
  prussianDeep: [26, 52, 74],
  haystackRose: [152, 98, 86],
  cypress: [51, 76, 51],
};

// Mulberry32 deterministic PRNG
function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth 1D value noise for organic brush waviness
function createValueNoise1D(seed, size = 128) {
  const rng = createRng(seed);
  const vals = new Float32Array(size);
  for (let i = 0; i < size; i++) vals[i] = rng() * 2 - 1;
  return (x) => {
    const xi = Math.floor(x);
    const f = x - xi;
    const u = f * f * (3 - 2 * f);
    const i0 = ((xi % size) + size) % size;
    const i1 = (i0 + 1) % size;
    return vals[i0] * (1 - u) + vals[i1] * u;
  };
}

// Periodic 2D value noise for seamless tileable textures
function createPeriodicNoise2D(seed, period) {
  const rng = createRng(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  return (x, y) => {
    const gx = ((x % period) + period) % period;
    const gy = ((y % period) + period) % period;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const fx = gx - x0;
    const fy = gy - y0;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = grid[y0 * period + x0];
    const b = grid[y0 * period + x1];
    const c = grid[y1 * period + x0];
    const d = grid[y1 * period + x1];
    return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
  };
}

// ============================================================================
// Pure-Node PNG Encoder (RGBA 8-bit, built-in zlib)
// ============================================================================

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ============================================================================
// Impasto Paint Surface (premultiplied accumulation + height-map bevel shading)
// ============================================================================

class ImpastoSurface {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    const n = width * height;
    this.r = new Float32Array(n);
    this.g = new Float32Array(n);
    this.b = new Float32Array(n);
    this.a = new Float32Array(n);
    this.h = new Float32Array(n); // paint film thickness for directional impasto light
  }

  /** Soft antialiased circular bristle dab at (cx, cy) */
  stamp(cx, cy, radius, rgb, alpha, heightBoost = 1) {
    const x0 = Math.max(0, Math.floor(cx - radius - 1));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + radius + 1));
    const y0 = Math.max(0, Math.floor(cy - radius - 1));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + radius + 1));
    const invR = 1 / Math.max(0.5, radius);

    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dist = Math.hypot(dx, dy) * invR;
        if (dist >= 1) continue;
        // Crisp yet organic bristle edge falloff
        const cov = dist < 0.58 ? 1 : (1 - dist) / 0.42;
        const srcA = alpha * cov * cov;
        if (srcA <= 0.002) continue;

        const idx = y * this.width + x;
        const dstA = this.a[idx];
        const outA = srcA + dstA * (1 - srcA);
        if (outA > 0) {
          this.r[idx] = (rgb[0] * srcA + this.r[idx] * dstA * (1 - srcA)) / outA;
          this.g[idx] = (rgb[1] * srcA + this.g[idx] * dstA * (1 - srcA)) / outA;
          this.b[idx] = (rgb[2] * srcA + this.b[idx] * dstA * (1 - srcA)) / outA;
          this.a[idx] = outA;
          this.h[idx] = Math.min(2.4, this.h[idx] + srcA * heightBoost * (1 - dist * 0.4));
        }
      }
    }
  }

  /**
   * Paint a multi-bristle hog-hair oil stroke along a callback path `(t) => [x, y]`.
   */
  paintBristleStroke({
    pathFn,
    lengthPx,
    widthPx,
    primaryRgb,
    secondaryRgb,
    bristles = 36,
    opacity = 0.85,
    dryness = 0.25,
    seed = 42,
    taperStart = 0.12,
    taperEnd = 0.22,
  }) {
    const rng = createRng(seed);
    const noise = createValueNoise1D(seed + 131);
    const steps = Math.max(24, Math.ceil(lengthPx * 1.15));

    // Pre-sample spine & normals
    const sx = new Float32Array(steps + 1);
    const sy = new Float32Array(steps + 1);
    const nx = new Float32Array(steps + 1);
    const ny = new Float32Array(steps + 1);
    for (let i = 0; i <= steps; i++) {
      const [px, py] = pathFn(i / steps);
      sx[i] = px;
      sy[i] = py;
    }
    for (let i = 0; i <= steps; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(steps, i + 1);
      const dx = sx[i1] - sx[i0];
      const dy = sy[i1] - sy[i0];
      const len = Math.hypot(dx, dy) || 1;
      nx[i] = -dy / len;
      ny[i] = dx / len;
    }

    for (let b = 0; b < bristles; b++) {
      const frac = bristles === 1 ? 0 : b / (bristles - 1) - 0.5;
      const mixRatio = Math.max(0, Math.min(1, 0.25 + frac * 0.65 + (rng() - 0.5) * 0.45));
      const shade = (rng() - 0.5) * 22;
      const rgb = [
        Math.max(0, Math.min(255, primaryRgb[0] * (1 - mixRatio) + secondaryRgb[0] * mixRatio + shade)),
        Math.max(0, Math.min(255, primaryRgb[1] * (1 - mixRatio) + secondaryRgb[1] * mixRatio + shade)),
        Math.max(0, Math.min(255, primaryRgb[2] * (1 - mixRatio) + secondaryRgb[2] * mixRatio + shade)),
      ];

      // Individual bristles start slightly staggered and run out of paint at different ends (dry brush!)
      const bStart = Math.max(0, rng() * taperStart * (0.4 + Math.abs(frac) * 1.6));
      const bEnd = Math.min(1, 1 - rng() * taperEnd * (0.3 + Math.abs(frac) * 1.8));
      const bRadius = Math.max(0.75, (widthPx / bristles) * (1.2 + rng() * 0.9));
      const bOpacity = opacity * (0.45 + rng() * 0.55);
      const dryPhase = rng() * 40;
      const lateralOffset = frac * widthPx + (rng() - 0.5) * (widthPx * 0.08);
      const heightWeight = 0.65 + rng() * 0.85;

      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        if (t < bStart || t > bEnd) continue;

        // Pressure envelope: fuller at load-in, tapering softly at dry lift-off
        const envIn = Math.min(1, (t - bStart) / Math.max(0.04, taperStart * 0.7));
        const envOut = Math.min(1, (bEnd - t) / Math.max(0.05, taperEnd * 0.95));
        const pressure = Math.pow(envIn * envOut, 0.55);

        // Dry-brush bristle skips near the end of the stroke
        const dryVal = noise(t * 26 + dryPhase);
        const tailDry = t > 0.68 ? (t - 0.68) * 1.6 : 0;
        if (dryVal < -0.82 + dryness * 0.7 + tailDry * dryness) continue;

        const wobble = noise(t * 10 + b * 3.1) * (widthPx * 0.06);
        const offset = (lateralOffset + wobble) * (0.78 + 0.22 * pressure);
        const px = sx[i] + nx[i] * offset;
        const py = sy[i] + ny[i] * offset;

        this.stamp(px, py, bRadius * (0.7 + 0.4 * pressure), rgb, bOpacity * pressure, heightWeight);
      }
    }
  }

  /** Export RGBA Buffer with optional directional impasto ridge lighting */
  toRgbaBuffer({ impastoLight = 0.24, maskOnly = false } = {}) {
    const { width, height } = this;
    const out = Buffer.alloc(width * height * 4);

    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(height - 1, y + 1);
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const a = Math.max(0, Math.min(1, this.a[idx]));
        const o = idx * 4;

        if (a <= 0.002) {
          out[o] = 0;
          out[o + 1] = 0;
          out[o + 2] = 0;
          out[o + 3] = 0;
          continue;
        }

        if (maskOnly) {
          out[o] = 0;
          out[o + 1] = 0;
          out[o + 2] = 0;
          out[o + 3] = Math.round(a * 255);
          continue;
        }

        let shade = 0;
        if (impastoLight > 0) {
          const x0 = Math.max(0, x - 1);
          const x1 = Math.min(width - 1, x + 1);
          const dhx = this.h[y * width + x1] - this.h[y * width + x0];
          const dhy = this.h[y1 * width + x] - this.h[y0 * width + x];
          // Studio light from top-left (-0.7, -0.7)
          shade = (-dhx - dhy) * 32 * impastoLight;
        }

        out[o] = Math.max(0, Math.min(255, Math.round(this.r[idx] + shade)));
        out[o + 1] = Math.max(0, Math.min(255, Math.round(this.g[idx] + shade)));
        out[o + 2] = Math.max(0, Math.min(255, Math.round(this.b[idx] + shade)));
        out[o + 3] = Math.round(a * 255);
      }
    }

    return out;
  }
}

// ============================================================================
// Asset Generators
// ============================================================================

function saveAsset(filename, width, height, rgba) {
  const fullPath = path.join(OUT_DIR, filename);
  const png = encodePng(width, height, rgba);
  fs.writeFileSync(fullPath, png);
  const kb = (png.length / 1024).toFixed(1);
  console.log(`  ✓ ${filename.padEnd(28)} ${String(width).padStart(4)}×${String(height).padEnd(4)}  ${kb.padStart(6)} KB`);
}

function generateDivider(filename, width, height, primary, secondary, seed, thickness, dryness) {
  const surf = new ImpastoSurface(width, height);
  const wave = createValueNoise1D(seed + 7);
  const midY = height * 0.5;
  const padX = width * 0.015;

  // Main loaded brushstroke pass
  surf.paintBristleStroke({
    pathFn: (t) => [
      padX + t * (width - padX * 2),
      midY + wave(t * 7.5) * (height * 0.11) + Math.sin(t * Math.PI) * -1.4,
    ],
    lengthPx: width,
    widthPx: thickness,
    primaryRgb: primary,
    secondaryRgb: secondary,
    bristles: 42,
    opacity: 0.78,
    dryness,
    seed,
    taperStart: 0.06,
    taperEnd: 0.14,
  });

  // Secondary slight offset pass for layered oil depth
  surf.paintBristleStroke({
    pathFn: (t) => [
      padX * 1.4 + t * (width - padX * 3.2),
      midY + 1.5 + wave(t * 9.2 + 5) * (height * 0.09),
    ],
    lengthPx: width * 0.94,
    widthPx: thickness * 0.62,
    primaryRgb: secondary,
    secondaryRgb: primary,
    bristles: 24,
    opacity: 0.56,
    dryness: dryness + 0.12,
    seed: seed + 97,
    taperStart: 0.09,
    taperEnd: 0.22,
  });

  saveAsset(filename, width, height, surf.toRgbaBuffer({ impastoLight: 0.28 }));
}

function generateUnderline(filename, width, height, primary, secondary, seed) {
  const surf = new ImpastoSurface(width, height);
  const wave = createValueNoise1D(seed + 19);

  surf.paintBristleStroke({
    pathFn: (t) => [
      10 + t * (width - 20),
      height * 0.56 - Math.sin(t * Math.PI) * (height * 0.16) + wave(t * 6) * 1.8,
    ],
    lengthPx: width,
    widthPx: height * 0.42,
    primaryRgb: primary,
    secondaryRgb: secondary,
    bristles: 28,
    opacity: 0.82,
    dryness: 0.28,
    seed,
    taperStart: 0.1,
    taperEnd: 0.24,
  });

  saveAsset(filename, width, height, surf.toRgbaBuffer({ impastoLight: 0.24 }));
}

function generatePaintDab(filename, primary, secondary, accent, seed) {
  const width = 240;
  const height = 96;
  const surf = new ImpastoSurface(width, height);

  // Two overlapping oblique thick brush swipes forming an organic oil paint dab for tags/badges
  surf.paintBristleStroke({
    pathFn: (t) => [
      18 + t * (width - 36),
      height * 0.54 + Math.sin(t * Math.PI * 1.1) * -6 + (t - 0.5) * -8,
    ],
    lengthPx: width * 0.85,
    widthPx: 42,
    primaryRgb: primary,
    secondaryRgb: secondary,
    bristles: 44,
    opacity: 0.86,
    dryness: 0.18,
    seed,
    taperStart: 0.14,
    taperEnd: 0.22,
  });

  surf.paintBristleStroke({
    pathFn: (t) => [
      24 + t * (width - 44),
      height * 0.46 + (t - 0.5) * 9 + Math.cos(t * Math.PI) * 3,
    ],
    lengthPx: width * 0.8,
    widthPx: 34,
    primaryRgb: secondary,
    secondaryRgb: accent,
    bristles: 32,
    opacity: 0.62,
    dryness: 0.26,
    seed: seed + 53,
    taperStart: 0.18,
    taperEnd: 0.26,
  });

  // Short impasto highlight knife-swipe across the center instead of circular dots
  surf.paintBristleStroke({
    pathFn: (t) => [
      42 + t * (width - 84),
      height * 0.44 + Math.sin(t * Math.PI) * -4,
    ],
    lengthPx: width * 0.62,
    widthPx: 14,
    primaryRgb: accent,
    secondaryRgb: primary,
    bristles: 16,
    opacity: 0.42,
    dryness: 0.36,
    seed: seed + 131,
    taperStart: 0.22,
    taperEnd: 0.28,
  });

  saveAsset(filename, width, height, surf.toRgbaBuffer({ impastoLight: 0.34 }));
}

function generateBlockEdgeMask() {
  const width = 800;
  const height = 520;
  const surf = new ImpastoSurface(width, height);
  const insetX = 28;
  const insetY = 24;

  // Solid opaque interior core
  for (let y = insetY; y < height - insetY; y++) {
    for (let x = insetX; x < width - insetX; x++) {
      surf.a[y * width + x] = 1;
    }
  }

  const black = [0, 0, 0];
  const waveT = createValueNoise1D(701);
  const waveB = createValueNoise1D(709);
  const waveL = createValueNoise1D(719);
  const waveR = createValueNoise1D(727);

  // Brush irregular impasto borders along all four sides
  surf.paintBristleStroke({
    pathFn: (t) => [insetX * 0.5 + t * (width - insetX), insetY + waveT(t * 14) * 7],
    lengthPx: width,
    widthPx: 26,
    primaryRgb: black,
    secondaryRgb: black,
    bristles: 38,
    opacity: 0.92,
    dryness: 0.22,
    seed: 701,
    taperStart: 0.04,
    taperEnd: 0.04,
  });
  surf.paintBristleStroke({
    pathFn: (t) => [insetX * 0.5 + t * (width - insetX), height - insetY + waveB(t * 14) * 7],
    lengthPx: width,
    widthPx: 26,
    primaryRgb: black,
    secondaryRgb: black,
    bristles: 38,
    opacity: 0.92,
    dryness: 0.22,
    seed: 709,
    taperStart: 0.04,
    taperEnd: 0.04,
  });
  surf.paintBristleStroke({
    pathFn: (t) => [insetX + waveL(t * 11) * 7, insetY * 0.5 + t * (height - insetY)],
    lengthPx: height,
    widthPx: 26,
    primaryRgb: black,
    secondaryRgb: black,
    bristles: 34,
    opacity: 0.92,
    dryness: 0.22,
    seed: 719,
    taperStart: 0.04,
    taperEnd: 0.04,
  });
  surf.paintBristleStroke({
    pathFn: (t) => [width - insetX + waveR(t * 11) * 7, insetY * 0.5 + t * (height - insetY)],
    lengthPx: height,
    widthPx: 26,
    primaryRgb: black,
    secondaryRgb: black,
    bristles: 34,
    opacity: 0.92,
    dryness: 0.22,
    seed: 727,
    taperStart: 0.04,
    taperEnd: 0.04,
  });

  saveAsset("mask-block-edge.png", width, height, surf.toRgbaBuffer({ maskOnly: true }));
}

function generateVerticalEdgeMask() {
  const width = 120;
  const height = 900;
  const surf = new ImpastoSurface(width, height);
  const solidEnd = 74;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < solidEnd; x++) {
      surf.a[y * width + x] = 1;
    }
  }

  const wave = createValueNoise1D(811);
  const black = [0, 0, 0];
  surf.paintBristleStroke({
    pathFn: (t) => [solidEnd + wave(t * 16) * 14, t * height],
    lengthPx: height,
    widthPx: 42,
    primaryRgb: black,
    secondaryRgb: black,
    bristles: 46,
    opacity: 0.9,
    dryness: 0.24,
    seed: 811,
    taperStart: 0.01,
    taperEnd: 0.01,
  });

  saveAsset("mask-edge-vertical.png", width, height, surf.toRgbaBuffer({ maskOnly: true }));
}

function generateHorizontalEdgeMask() {
  const width = 1440;
  const height = 96;
  const surf = new ImpastoSurface(width, height);
  const solidStart = 44;

  for (let y = solidStart; y < height; y++) {
    for (let x = 0; x < width; x++) {
      surf.a[y * width + x] = 1;
    }
  }

  const wave = createValueNoise1D(823);
  const black = [0, 0, 0];
  surf.paintBristleStroke({
    pathFn: (t) => [t * width, solidStart + wave(t * 22) * 11],
    lengthPx: width,
    widthPx: 36,
    primaryRgb: black,
    secondaryRgb: black,
    bristles: 48,
    opacity: 0.9,
    dryness: 0.25,
    seed: 823,
    taperStart: 0.01,
    taperEnd: 0.01,
  });

  saveAsset("mask-edge-horizontal.png", width, height, surf.toRgbaBuffer({ maskOnly: true }));
}

function generateSeamlessLinenTile(filename, baseRgb, contrast, seed) {
  const size = 256;
  const out = Buffer.alloc(size * size * 4);
  const rng = createRng(seed + 77);
  const coarseGesso = createPeriodicNoise2D(seed, 8);
  const gessoBrush = createPeriodicNoise2D(seed + 17, 16);
  const fineGrain = createPeriodicNoise2D(seed + 41, 64);

  // Per-thread organic flax yarn slub variation (periodic over 256px)
  const threadFreq = 64; // fine 4px Belgian linen weave
  const warpThreadMod = new Float32Array(threadFreq);
  const weftThreadMod = new Float32Array(threadFreq);
  for (let i = 0; i < threadFreq; i++) {
    warpThreadMod[i] = 0.55 + rng() * 0.9;
    weftThreadMod[i] = 0.55 + rng() * 0.9;
  }

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    const weftIdx = Math.floor(ny * threadFreq) % threadFreq;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const warpIdx = Math.floor(nx * threadFreq) % threadFreq;

      // Fine irregular woven Belgian linen warp & weft threads
      const warpPhase = Math.sin(nx * Math.PI * 2 * threadFreq) * warpThreadMod[warpIdx];
      const weftPhase = Math.sin(ny * Math.PI * 2 * threadFreq) * weftThreadMod[weftIdx];
      const weave = warpPhase * 0.44 + weftPhase * 0.44;

      // Anisotropic gesso primer brush sweep + subtle organic plaster clouding
      const gessoSweep =
        coarseGesso(nx * 8, ny * 8) * 0.48 +
        gessoBrush(nx * 16, ny * 64) * 0.32 +
        fineGrain(nx * 64, ny * 64) * 0.2;

      const delta = (weave * 0.28 + (gessoSweep - 0.5) * 1.15) * contrast;

      const o = (y * size + x) * 4;
      out[o] = Math.max(0, Math.min(255, Math.round(baseRgb[0] + delta)));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(baseRgb[1] + delta * 0.94)));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(baseRgb[2] + delta * 0.84)));
      out[o + 3] = 255;
    }
  }

  saveAsset(filename, size, size, out);
}

function generateVerticalDivider(filename, width, height, primary, secondary, seed, strokeW = 10, dryness = 0.28) {
  const surf = new ImpastoSurface(width, height);
  const wave = createValueNoise1D(seed);

  surf.paintBristleStroke({
    pathFn: (t) => [
      width * 0.5 + wave(t * 7.5) * (width * 0.14),
      8 + t * (height - 16),
    ],
    lengthPx: height,
    widthPx: strokeW,
    primaryRgb: primary,
    secondaryRgb: secondary,
    bristles: 22,
    opacity: 0.88,
    dryness,
    seed,
    taperStart: 0.06,
    taperEnd: 0.08,
  });

  surf.paintBristleStroke({
    pathFn: (t) => [
      width * 0.5 + wave(t * 9 + 4) * (width * 0.1) + 0.8,
      14 + t * (height - 28),
    ],
    lengthPx: height * 0.94,
    widthPx: strokeW * 0.52,
    primaryRgb: secondary,
    secondaryRgb: primary,
    bristles: 12,
    opacity: 0.58,
    dryness: dryness + 0.1,
    seed: seed + 37,
    taperStart: 0.08,
    taperEnd: 0.12,
  });

  saveAsset(filename, width, height, surf.toRgbaBuffer({ impastoLight: 0.26 }));
}

// ============================================================================
// Main Export Pipeline
// ============================================================================

fs.mkdirSync(OUT_DIR, { recursive: true });
console.log(`Generating V4 brush assets -> ${path.relative(REPO_ROOT, OUT_DIR)}/\n`);

// 1. Horizontal & vertical brush dividers (5 variants)
generateDivider("divider-vermilion.png", 1200, 44, PALETTE.vermilion, PALETTE.vermilionDeep, 101, 16, 0.22);
generateDivider("divider-ink.png", 1200, 36, PALETTE.ink, PALETTE.inkWarm, 107, 13, 0.2);
generateDivider("divider-ochre.png", 1200, 40, PALETTE.wheatOchre, PALETTE.sienna, 113, 15, 0.26);
generateDivider("divider-ivory.png", 1200, 36, PALETTE.ivory, PALETTE.ivoryWarm, 127, 13, 0.24);
generateVerticalDivider("divider-vertical-ochre.png", 28, 480, PALETTE.wheatOchre, PALETTE.sienna, 149, 10, 0.28);

// 2. Irregular impasto edge masks (for CSS mask-image)
generateBlockEdgeMask();
generateVerticalEdgeMask();
generateHorizontalEdgeMask();

// 3. Brush underlines (2 variants)
generateUnderline("underline-vermilion.png", 420, 28, PALETTE.vermilion, PALETTE.sienna, 211);
generateUnderline("underline-ochre.png", 420, 28, PALETTE.ochre, PALETTE.wheatOchre, 223);

// 4. Paint dab tag backgrounds (4 variants)
generatePaintDab("dab-vermilion.png", PALETTE.vermilion, PALETTE.vermilionDeep, PALETTE.ochre, 307);
generatePaintDab("dab-ochre.png", PALETTE.ochre, PALETTE.wheatOchre, PALETTE.sienna, 311);
generatePaintDab("dab-prussian.png", PALETTE.prussianDeep, PALETTE.sunflowerTeal, PALETTE.cypress, 313);
generatePaintDab("dab-ivory.png", PALETTE.ivory, PALETTE.ivoryWarm, PALETTE.haystackRose, 317);

// 5. Seamless tileable primed linen canvas backgrounds (light + dark)
generateSeamlessLinenTile("canvas-linen-tile.png", [245, 239, 226], 11.5, 401);
generateSeamlessLinenTile("canvas-linen-dark-tile.png", [24, 19, 16], 10.5, 409);

console.log("\nDone! 16 brush & canvas assets exported.");
