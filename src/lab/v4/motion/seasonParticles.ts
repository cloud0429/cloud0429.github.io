/**
 * V4.4 Seasonal Wind Particle Overlay (`#v4-season-particles`, Section 14.2 & 15.3).
 *
 * Continuously transitions between four restrained seasonal particle types based on the
 * viewport's scroll position across `[data-v4-season="spring|summer|autumn|winter"]` sections:
 * - Spring: Sakura petals (樱花瓣, `--wa-sakura`)
 * - Summer: Bamboo leaves (竹叶, `--wa-take`, extra sparse & airy)
 * - Autumn: Maple leaves (枫叶, `--wa-momiji` / `--wa-shu` / gold)
 * - Winter: Snowflakes (雪, `--wa-gofun` / frosty ice-blue)
 *
 * V4.4 Interactive extensions (enabled only on `(hover: hover)` and `!reduced`):
 * - Spring Torii wind field (`setSpringWind`): cursor shake swirls sakura petals toward the
 *   cursor and channels them through the Torii gate opening.
 * - Winter snow dispersion (`setWinterRepel`): cursor blows nearby snowflakes radially outward.
 * - Targeted seasonal bursts (`spawnAt`): bamboo sway drops leaves, maple hover/click sheds
 *   crimson/gold momiji leaves, spring gusts shake petals from boughs.
 * - Publication title leaf (`spawnPubLeaf`): hovering a paper title sends a seasonal leaf drifting past.
 *
 * Pauses automatically when the tab is hidden (`visibilitychange`), disables completely under
 * `prefers-reduced-motion: reduce`, and keeps draw cost < 0.8ms/frame at 60fps.
 */

import type { Season } from "../data/ukiyoe";
import type { MotionHandle } from "./openingAndText";

export interface SeasonParticlesOptions {
  reduced: boolean;
}

export interface SeasonWeights {
  spring: number;
  summer: number;
  autumn: number;
  winter: number;
}

export interface SpringWindField {
  active: boolean;
  cursorX: number;
  cursorY: number;
  vx: number;
  vy: number;
  gustEnergy: number; // 0..1 built up by sweeping/shaking mouse
  gateX: number; // viewport X center of Torii archway
  gateY: number; // viewport Y center of Torii archway
  gateRadius: number;
}

export interface WinterRepelField {
  active: boolean;
  cursorX: number;
  cursorY: number;
  vx: number;
  vy: number;
  radius: number;
}

export interface SpawnBurstOptions {
  vx?: number;
  vy?: number;
  spread?: number;
  sizeScale?: number;
  colorPair?: readonly [string, string];
  lifeSec?: number;
}

export interface SeasonParticlesController extends MotionHandle {
  setSpringWind: (field: SpringWindField | null) => void;
  setWinterRepel: (field: WinterRepelField | null) => void;
  spawnAt: (
    clientX: number,
    clientY: number,
    season: Season,
    count: number,
    opts?: SpawnBurstOptions,
  ) => void;
  spawnPubLeaf: (rect: DOMRect, seasonOverride?: Season) => void;
  getDominantSeason: () => Season;
}

interface Particle {
  season: Season;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  angle: number;
  spin: number;
  flutterPhase: number;
  flutterSpeed: number;
  swayPhase: number;
  swayAmp: number;
  alpha: number;
  maxAlpha: number;
  color: string;
  accent: string;
  depth: number; // 0.55..1.25 subtle depth variation
  transient: boolean;
  age: number;
  maxLife: number;
}

const SEASONS: readonly Season[] = ["spring", "summer", "autumn", "winter"];

// Restrained desktop counts per season (ambient pool max = 32; bursts up to 52 total)
const SEASON_TARGET_COUNTS: Record<Season, number> = {
  spring: 24,
  summer: 14,
  autumn: 22,
  winter: 30,
};

const MAX_AMBIENT_POOL = 32;
const MAX_TOTAL_POOL = 54;

const SEASON_PALETTES: Record<Season, ReadonlyArray<readonly [string, string]>> = {
  spring: [
    ["#F3C6CF", "#FFFBF0"], // --wa-sakura + gofun
    ["#F8DCE2", "#F3C6CF"], // pale blossom
    ["#ECAEBC", "#F9E2E7"], // blush petal
    ["#FFFBF0", "#F3C6CF"], // luminous petal tip
  ],
  summer: [
    ["#5A7A4E", "#88A878"], // --wa-take
    ["#4A6B40", "#769868"], // deep bamboo leaf
    ["#6E8F5E", "#A6C096"], // sunlit summer leaf
  ],
  autumn: [
    ["#B7282E", "#E9492A"], // --wa-momiji
    ["#E9492A", "#F48A4E"], // --wa-shu scarlet
    ["#D4862E", "#F4C268"], // Harunobu maple gold
    ["#9E2226", "#D44832"], // deep lacquer red
  ],
  winter: [
    ["#FFFBF0", "#DCE7F2"], // --wa-gofun
    ["#F4F7FA", "#B8CEE2"], // crisp snow crystal
    ["#E6EFF7", "#FFFBF0"], // ice-tinted flurry
  ],
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function pickWeightedSeason(weights: SeasonWeights): Season {
  const r = Math.random();
  let acc = weights.spring;
  if (r <= acc) return "spring";
  acc += weights.summer;
  if (r <= acc) return "summer";
  acc += weights.autumn;
  if (r <= acc) return "autumn";
  return "winter";
}

function measureSeasonWeights(): SeasonWeights {
  const vh = Math.max(1, window.innerHeight);
  const focusY = vh * 0.48;
  const blendMargin = vh * 0.42;

  const spans = new Map<Season, { top: number; bottom: number }>();
  const nodes = document.querySelectorAll<HTMLElement>("[data-v4-season]");

  for (const el of Array.from(nodes)) {
    const raw = el.dataset.v4Season as Season | undefined;
    if (!raw || !SEASONS.includes(raw)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const prev = spans.get(raw);
    if (!prev) {
      spans.set(raw, { top: rect.top, bottom: rect.bottom });
    } else {
      prev.top = Math.min(prev.top, rect.top);
      prev.bottom = Math.max(prev.bottom, rect.bottom);
    }
  }

  if (spans.size === 0) {
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
    const p = clamp(window.scrollY / maxScroll, 0, 1);
    const centers: Record<Season, number> = {
      spring: 0.08,
      summer: 0.36,
      autumn: 0.66,
      winter: 0.92,
    };
    const raw: SeasonWeights = { spring: 0, summer: 0, autumn: 0, winter: 0 };
    let sum = 0;
    for (const s of SEASONS) {
      const d = Math.abs(p - centers[s]);
      const w = Math.exp(-(d * d) / 0.045);
      raw[s] = w;
      sum += w;
    }
    if (sum > 0) {
      raw.spring /= sum;
      raw.summer /= sum;
      raw.autumn /= sum;
      raw.winter /= sum;
    }
    return raw;
  }

  const raw: SeasonWeights = { spring: 0, summer: 0, autumn: 0, winter: 0 };
  let sum = 0;

  for (const s of SEASONS) {
    const span = spans.get(s);
    if (!span) continue;
    const dist =
      focusY < span.top
        ? span.top - focusY
        : focusY > span.bottom
          ? focusY - span.bottom
          : 0;
    if (dist < blendMargin) {
      const t = 1 - dist / blendMargin;
      const w = t * t * (3 - 2 * t);
      raw[s] = w;
      sum += w;
    }
  }

  if (sum <= 0.001) {
    let nearest: Season = "spring";
    let bestDist = Infinity;
    for (const [s, span] of spans) {
      const dist =
        focusY < span.top
          ? span.top - focusY
          : focusY > span.bottom
            ? focusY - span.bottom
            : 0;
      if (dist < bestDist) {
        bestDist = dist;
        nearest = s;
      }
    }
    raw[nearest] = 1;
    return raw;
  }

  raw.spring /= sum;
  raw.summer /= sum;
  raw.autumn /= sum;
  raw.winter /= sum;
  return raw;
}

function drawSakuraPetal(ctx: CanvasRenderingContext2D, p: Particle): void {
  const s = p.size;
  const tilt = 0.42 + 0.58 * Math.abs(Math.cos(p.flutterPhase));
  ctx.scale(1, tilt);
  ctx.beginPath();
  ctx.moveTo(0, -s * 0.72);
  ctx.bezierCurveTo(s * 0.75, -s * 0.65, s * 0.85, s * 0.25, 0, s * 0.85);
  ctx.bezierCurveTo(-s * 0.85, s * 0.25, -s * 0.75, -s * 0.65, 0, -s * 0.72);
  ctx.fillStyle = p.color;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-s * 0.12, -s * 0.45);
  ctx.lineTo(0, -s * 0.16);
  ctx.lineTo(s * 0.12, -s * 0.45);
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = Math.max(0.7, s * 0.1);
  ctx.stroke();
}

function drawBambooLeaf(ctx: CanvasRenderingContext2D, p: Particle): void {
  const s = p.size;
  const tilt = 0.55 + 0.45 * Math.abs(Math.cos(p.flutterPhase));
  ctx.scale(1, tilt);
  ctx.beginPath();
  ctx.moveTo(-s * 1.35, 0);
  ctx.quadraticCurveTo(-s * 0.2, -s * 0.42, s * 1.45, 0);
  ctx.quadraticCurveTo(-s * 0.2, s * 0.42, -s * 1.35, 0);
  ctx.closePath();
  ctx.fillStyle = p.color;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-s * 1.1, 0);
  ctx.lineTo(s * 1.1, 0);
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 0.75;
  ctx.stroke();
}

function drawMapleLeaf(ctx: CanvasRenderingContext2D, p: Particle): void {
  const s = p.size * 0.92;
  const tilt = 0.48 + 0.52 * Math.abs(Math.cos(p.flutterPhase));
  ctx.scale(1, tilt);
  ctx.beginPath();
  ctx.moveTo(0, s * 0.72);
  ctx.lineTo(-s * 0.34, s * 0.52);
  ctx.lineTo(-s * 0.98, s * 0.28);
  ctx.lineTo(-s * 0.52, s * 0.04);
  ctx.lineTo(-s * 0.86, -s * 0.54);
  ctx.lineTo(-s * 0.28, -s * 0.32);
  ctx.lineTo(0, -s * 1.05);
  ctx.lineTo(s * 0.28, -s * 0.32);
  ctx.lineTo(s * 0.86, -s * 0.54);
  ctx.lineTo(s * 0.52, s * 0.04);
  ctx.lineTo(s * 0.98, s * 0.28);
  ctx.lineTo(s * 0.34, s * 0.52);
  ctx.closePath();
  ctx.fillStyle = p.color;
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(0, s * 0.65);
  ctx.lineTo(0, -s * 0.82);
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 0.8;
  ctx.stroke();
}

function drawSnowflake(ctx: CanvasRenderingContext2D, p: Particle): void {
  const r = p.size * 0.56;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = p.color;
  ctx.fill();

  if (r > 2.6) {
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 0.75;
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3;
      const dx = Math.cos(a) * r * 1.38;
      const dy = Math.sin(a) * r * 1.38;
      ctx.beginPath();
      ctx.moveTo(-dx, -dy);
      ctx.lineTo(dx, dy);
      ctx.stroke();
    }
  }
}

const NOOP_CONTROLLER: SeasonParticlesController = {
  setSpringWind: () => {},
  setWinterRepel: () => {},
  spawnAt: () => {},
  spawnPubLeaf: () => {},
  getDominantSeason: () => "spring",
  destroy: () => {},
};

export function initSeasonParticles(options: SeasonParticlesOptions): SeasonParticlesController {
  const host = document.getElementById("v4-season-particles");
  if (!host) {
    return NOOP_CONTROLLER;
  }

  if (options.reduced) {
    if (host instanceof HTMLCanvasElement) {
      const ctx = host.getContext("2d");
      ctx?.clearRect(0, 0, host.width, host.height);
    }
    return NOOP_CONTROLLER;
  }

  let canvas: HTMLCanvasElement;
  let ownsCanvas = false;
  if (host instanceof HTMLCanvasElement) {
    canvas = host;
  } else {
    canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.pointerEvents = "none";
    host.appendChild(canvas);
    ownsCanvas = true;
  }

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) {
    if (ownsCanvas) canvas.remove();
    return NOOP_CONTROLLER;
  }

  const hoverCapable = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let destroyed = false;
  let rafId: number | null = null;
  let tabVisible = !document.hidden;
  let lastTimestamp = 0;
  let clockSec = 0;

  let lastScrollY = window.scrollY;
  let scrollWindY = 0;
  let scrollWindX = 0;
  let mouseX = -9999;
  let mouseY = -9999;
  let lastMouseX = 0;
  let lastMouseY = 0;
  let hasMouse = false;
  let mouseWindX = 0;
  let mouseWindY = 0;

  // V4.4 Interactive external wind/repel fields
  let springWind: SpringWindField | null = null;
  let winterRepel: WinterRepelField | null = null;

  let weights: SeasonWeights = measureSeasonWeights();
  const particles: Particle[] = [];

  let frames = 0;
  let totalFrameMs = 0;
  let totalDrawMs = 0;

  const resize = () => {
    const rect = host.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width || window.innerWidth));
    height = Math.max(1, Math.round(rect.height || window.innerHeight));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const spawnParticle = (
    season: Season,
    scatterY = false,
    transient = false,
    customX?: number,
    customY?: number,
    opts?: SpawnBurstOptions,
  ): Particle => {
    const pal = SEASON_PALETTES[season];
    const [color, accent] = opts?.colorPair ?? pal[Math.floor(Math.random() * pal.length)];
    const depth = 0.65 + Math.random() * 0.6;
    const sizeScale = opts?.sizeScale ?? 1;

    let size = 7;
    let vx = 14;
    let vy = 32;
    let maxAlpha = 0.72;
    let spin = (Math.random() - 0.5) * 1.4;

    if (season === "spring") {
      size = (5.8 + Math.random() * 4.4) * depth * sizeScale;
      vx = (12 + Math.random() * 20) * depth;
      vy = (24 + Math.random() * 24) * depth;
      maxAlpha = transient ? 0.84 : 0.58 + Math.random() * 0.28;
      spin = (Math.random() - 0.5) * 2.1;
    } else if (season === "summer") {
      size = (7.2 + Math.random() * 4.8) * depth * sizeScale;
      vx = (8 + Math.random() * 14) * depth;
      vy = (18 + Math.random() * 18) * depth;
      maxAlpha = transient ? 0.82 : 0.44 + Math.random() * 0.24;
      spin = (Math.random() - 0.5) * 1.1;
    } else if (season === "autumn") {
      size = (7.4 + Math.random() * 5.6) * depth * sizeScale;
      vx = (14 + Math.random() * 22) * depth;
      vy = (28 + Math.random() * 28) * depth;
      maxAlpha = transient ? 0.90 : 0.64 + Math.random() * 0.28;
      spin = (Math.random() - 0.5) * 2.2;
    } else {
      size = (3.4 + Math.random() * 4.2) * depth * sizeScale;
      vx = (4 + Math.random() * 12) * depth;
      vy = (20 + Math.random() * 26) * depth;
      maxAlpha = 0.54 + Math.random() * 0.34;
      spin = (Math.random() - 0.5) * 0.6;
    }

    if (opts?.vx !== undefined) vx = opts.vx + (Math.random() - 0.5) * (opts.spread ?? 36);
    if (opts?.vy !== undefined) vy = opts.vy + (Math.random() - 0.5) * (opts.spread ?? 24);

    const x =
      customX !== undefined
        ? customX
        : scatterY
          ? Math.random() * width
          : -20 + Math.random() * (width + 40);
    const y =
      customY !== undefined
        ? customY
        : scatterY
          ? Math.random() * height
          : -18 - Math.random() * 40;

    return {
      season,
      x,
      y,
      vx,
      vy,
      size,
      angle: Math.random() * Math.PI * 2,
      spin,
      flutterPhase: Math.random() * Math.PI * 2,
      flutterSpeed: 1.5 + Math.random() * 2.4,
      swayPhase: Math.random() * Math.PI * 2,
      swayAmp: transient ? 18 + Math.random() * 22 : 12 + Math.random() * 20,
      alpha: transient ? maxAlpha * 0.92 : scatterY ? maxAlpha * 0.55 : 0,
      maxAlpha,
      color,
      accent,
      depth,
      transient,
      age: 0,
      maxLife: opts?.lifeSec ?? (transient ? 4.2 + Math.random() * 1.8 : 999),
    };
  };

  resize();

  const initialCount = Math.round(
    weights.spring * SEASON_TARGET_COUNTS.spring +
      weights.summer * SEASON_TARGET_COUNTS.summer +
      weights.autumn * SEASON_TARGET_COUNTS.autumn +
      weights.winter * SEASON_TARGET_COUNTS.winter,
  );
  for (let i = 0; i < Math.min(MAX_AMBIENT_POOL, initialCount); i++) {
    particles.push(spawnParticle(pickWeightedSeason(weights), true, false));
  }

  const getDominantSeason = (): Season => {
    let best: Season = "spring";
    let bestW = -1;
    for (const s of SEASONS) {
      if (weights[s] > bestW) {
        bestW = weights[s];
        best = s;
      }
    }
    return best;
  };

  const spawnAt = (
    clientX: number,
    clientY: number,
    season: Season,
    count: number,
    opts?: SpawnBurstOptions,
  ) => {
    if (destroyed || !tabVisible) return;
    const n = Math.max(1, Math.min(8, count));
    for (let i = 0; i < n; i++) {
      if (particles.length >= MAX_TOTAL_POOL) {
        // Evict oldest transient particle first to stay within 60fps pool cap
        const oldIdx = particles.findIndex((pt) => pt.transient);
        if (oldIdx >= 0) particles.splice(oldIdx, 1);
        else break;
      }
      const jitter = opts?.spread ? opts.spread * 0.35 : 14;
      particles.push(
        spawnParticle(
          season,
          false,
          true,
          clientX + (Math.random() - 0.5) * jitter,
          clientY + (Math.random() - 0.5) * jitter,
          opts,
        ),
      );
    }
  };

  const spawnPubLeaf = (rect: DOMRect, seasonOverride?: Season) => {
    if (destroyed || !tabVisible || !hoverCapable) return;
    const season = seasonOverride ?? getDominantSeason();
    const startX = Math.max(12, rect.left - 18);
    const startY = rect.top + rect.height * (0.28 + Math.random() * 0.32);
    spawnAt(startX, startY, season, 2, {
      vx: 76 + Math.random() * 44,
      vy: 14 + Math.random() * 20,
      spread: 24,
      sizeScale: 1.24,
      lifeSec: 3.1,
    });
  };

  const onPointerMove = (e: PointerEvent) => {
    if (destroyed || !hoverCapable || e.pointerType === "touch") return;
    const x = e.clientX;
    const y = e.clientY;
    if (hasMouse) {
      const dx = clamp(x - lastMouseX, -60, 60);
      const dy = clamp(y - lastMouseY, -60, 60);
      mouseWindX = clamp(mouseWindX + dx * 0.44, -105, 105);
      mouseWindY = clamp(mouseWindY + dy * 0.30, -72, 72);
    }
    mouseX = x;
    mouseY = y;
    lastMouseX = x;
    lastMouseY = y;
    hasMouse = true;
  };

  const onPointerLeave = () => {
    hasMouse = false;
    mouseX = -9999;
    mouseY = -9999;
  };

  const onVisibilityChange = () => {
    tabVisible = !document.hidden;
    if (!tabVisible) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      lastTimestamp = 0;
    } else if (!destroyed && rafId === null) {
      lastTimestamp = 0;
      rafId = window.requestAnimationFrame(tick);
    }
  };

  const onResize = () => {
    if (!destroyed) resize();
  };

  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.documentElement.addEventListener("mouseleave", onPointerLeave);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("resize", onResize, { passive: true });

  const tick = (timestamp: number) => {
    rafId = null;
    if (destroyed || !tabVisible) return;

    const t0 = performance.now();
    const rawDt = lastTimestamp ? timestamp - lastTimestamp : 16.67;
    lastTimestamp = timestamp;
    const dtMs = clamp(rawDt, 4, 48);
    const dt = dtMs * 0.001;
    clockSec += dt;

    const curScrollY = window.scrollY;
    const scrollDelta = curScrollY - lastScrollY;
    lastScrollY = curScrollY;
    if (Math.abs(scrollDelta) > 0.2) {
      scrollWindY = clamp(scrollWindY - scrollDelta * 1.15, -180, 180);
      scrollWindX = clamp(scrollWindX + scrollDelta * 0.38, -110, 110);
    }

    const decay = Math.exp(-dt * 4.2);
    scrollWindX *= decay;
    scrollWindY *= decay;
    mouseWindX *= Math.exp(-dt * 3.6);
    mouseWindY *= Math.exp(-dt * 3.6);

    const measured = measureSeasonWeights();
    const wLerp = Math.min(1, dt * 6);
    weights.spring += (measured.spring - weights.spring) * wLerp;
    weights.summer += (measured.summer - weights.summer) * wLerp;
    weights.autumn += (measured.autumn - weights.autumn) * wLerp;
    weights.winter += (measured.winter - weights.winter) * wLerp;

    const targetAmbientCount = Math.min(
      MAX_AMBIENT_POOL,
      Math.round(
        weights.spring * SEASON_TARGET_COUNTS.spring +
          weights.summer * SEASON_TARGET_COUNTS.summer +
          weights.autumn * SEASON_TARGET_COUNTS.autumn +
          weights.winter * SEASON_TARGET_COUNTS.winter,
      ),
    );

    let ambientCount = 0;
    for (let i = 0; i < particles.length; i++) {
      if (!particles[i].transient) ambientCount++;
    }
    if (ambientCount < targetAmbientCount && particles.length < MAX_TOTAL_POOL && Math.random() < dt * 10) {
      particles.push(spawnParticle(pickWeightedSeason(weights), false, false));
    }

    const ambientWindX = Math.sin(clockSec * 0.42) * 14 + Math.cos(clockSec * 0.19) * 8;

    ctx.clearRect(0, 0, width, height);

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      const seasonW = weights[p.season];

      if (p.transient) {
        const lifeT = p.age / Math.max(0.5, p.maxLife);
        const env = lifeT < 0.12 ? lifeT / 0.12 : lifeT > 0.7 ? Math.max(0, (1 - lifeT) / 0.3) : 1;
        p.alpha = p.maxAlpha * env;
        if (lifeT >= 1) {
          particles.splice(i, 1);
          continue;
        }
      } else {
        const desiredAlpha = p.maxAlpha * Math.min(1, seasonW * 1.45);
        p.alpha += (desiredAlpha - p.alpha) * Math.min(1, dt * 3.2);
      }

      let localX = 0;
      let localY = 0;

      // 1. Spring Torii Interactive Wind Field (Section 15.3):
      //    Cursor shake attracts & swirls sakura petals toward cursor and channels them through the Torii gate!
      if (p.season === "spring" && springWind && springWind.active && springWind.gustEnergy > 0.04) {
        const gE = springWind.gustEnergy;
        const dxC = springWind.cursorX - p.x;
        const dyC = springWind.cursorY - p.y;
        const distC = Math.hypot(dxC, dyC) || 1;
        const attractR = 380;
        if (distC < attractR) {
          const f = 1 - distC / attractR;
          const pull = f * gE;
          // Combine attraction toward cursor + tangential vortex swirl + mouse sweep vector
          const nxC = dxC / distC;
          const nyC = dyC / distC;
          const swirlX = -nyC;
          const swirlY = nxC;
          localX += nxC * pull * 135 + swirlX * pull * 95 + springWind.vx * f * 1.4;
          localY += nyC * pull * 95 + swirlY * pull * 75 + springWind.vy * f * 1.1;
        }

        // Poetic Torii gate funnel: draw wind-energized petals gently through the central Torii opening
        const dxG = springWind.gateX - p.x;
        const dyG = springWind.gateY - p.y;
        const distG = Math.hypot(dxG, dyG) || 1;
        if (distG < springWind.gateRadius * 2.4 && distG > 28) {
          const gf = (1 - distG / (springWind.gateRadius * 2.4)) * gE;
          localX += (dxG / distG) * gf * 115;
          localY += (dyG / distG) * gf * 62 - gf * 22; // gentle upward lift through archway
        }
      } else if (p.season === "winter" && winterRepel && winterRepel.active) {
        // 2. Winter Fuji Snow Dispersion (Section 15.3):
        //    Warm cursor blows nearby snowflakes sharply outward in a frosty gust
        const dx = p.x - winterRepel.cursorX;
        const dy = p.y - winterRepel.cursorY;
        const distSq = dx * dx + dy * dy;
        const r = winterRepel.radius;
        if (distSq < r * r && distSq > 1) {
          const dist = Math.sqrt(distSq);
          const f = 1 - dist / r;
          const push = f * f;
          localX += (dx / dist) * push * 280 + winterRepel.vx * f * 1.5;
          localY += (dy / dist) * push * 230 + winterRepel.vy * f * 1.3 - push * 45;
        }
      } else if (hasMouse) {
        // 3. Default gentle cursor wake across all seasons
        const dx = p.x - mouseX;
        const dy = p.y - mouseY;
        const distSq = dx * dx + dy * dy;
        const wakeR = 210;
        if (distSq < wakeR * wakeR && distSq > 1) {
          const dist = Math.sqrt(distSq);
          const falloff = 1 - dist / wakeR;
          const wake = falloff * falloff;
          localX = mouseWindX * wake * 1.35 + (dx / dist) * wake * 16;
          localY = mouseWindY * wake * 1.15 + (dy / dist) * wake * 10;
        }
      }

      p.flutterPhase += p.flutterSpeed * dt;
      p.swayPhase += (0.85 + p.depth * 0.45) * dt;
      const sway = Math.sin(p.swayPhase) * p.swayAmp;

      // Transient leaves gently damp their initial launch impulse into natural gravity drift
      if (p.transient) {
        const targetVx = p.season === "summer" ? 18 : p.season === "autumn" ? 20 : 16;
        const targetVy = p.season === "summer" ? 28 : p.season === "autumn" ? 38 : 30;
        p.vx += (targetVx - p.vx) * Math.min(1, dt * 1.5);
        p.vy += (targetVy - p.vy) * Math.min(1, dt * 1.4);
      }

      const windX = (ambientWindX + scrollWindX * 0.65 + mouseWindX * 0.25 + localX) * p.depth;
      const windY = (scrollWindY * 0.55 + mouseWindY * 0.16 + localY) * p.depth;

      p.x += (p.vx + sway + windX) * dt;
      p.y += (p.vy + windY) * dt;
      p.angle += (p.spin + (scrollWindX + mouseWindX + localX * 0.15) * 0.008) * dt;

      const offBounds = p.y > height + 44 || p.y < -110 || p.x > width + 64 || p.x < -64;
      const fadedOut = !p.transient && seasonW < 0.03 && p.alpha < 0.025;

      if (offBounds || fadedOut) {
        if (p.transient || ambientCount > targetAmbientCount) {
          particles.splice(i, 1);
          if (!p.transient) ambientCount--;
          continue;
        }
        const nextSeason = pickWeightedSeason(weights);
        const fresh = spawnParticle(nextSeason, false, false);
        if (p.y < -80 && scrollWindY < -20) {
          fresh.y = height + 16;
        }
        particles[i] = fresh;
        continue;
      }

      if (p.alpha < 0.02) continue;

      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);

      if (p.season === "spring") {
        drawSakuraPetal(ctx, p);
      } else if (p.season === "summer") {
        drawBambooLeaf(ctx, p);
      } else if (p.season === "autumn") {
        drawMapleLeaf(ctx, p);
      } else {
        drawSnowflake(ctx, p);
      }
      ctx.restore();
    }

    frames++;
    totalFrameMs += dtMs;
    totalDrawMs += performance.now() - t0;

    if (frames % 20 === 0) {
      const win = window as Window & {
        __v4SeasonParticlesStats?: {
          activeCount: number;
          weights: SeasonWeights;
          avgFps: number;
          avgDrawMs: number;
        };
      };
      win.__v4SeasonParticlesStats = {
        activeCount: particles.length,
        weights: {
          spring: Math.round(weights.spring * 100) / 100,
          summer: Math.round(weights.summer * 100) / 100,
          autumn: Math.round(weights.autumn * 100) / 100,
          winter: Math.round(weights.winter * 100) / 100,
        },
        avgFps: Math.round((1000 / Math.max(1, totalFrameMs / frames)) * 10) / 10,
        avgDrawMs: Math.round((totalDrawMs / frames) * 100) / 100,
      };
    }

    rafId = window.requestAnimationFrame(tick);
  };

  if (tabVisible) {
    rafId = window.requestAnimationFrame(tick);
  }

  return {
    setSpringWind(field) {
      springWind = field;
    },
    setWinterRepel(field) {
      winterRepel = field;
    },
    spawnAt,
    spawnPubLeaf,
    getDominantSeason,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      springWind = null;
      winterRepel = null;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("mouseleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("resize", onResize);
      ctx.clearRect(0, 0, width, height);
      if (ownsCanvas) {
        canvas.remove();
      }
      particles.length = 0;
    },
  };
}
