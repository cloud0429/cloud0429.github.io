/**
 * V4.4 Tactile Seasonal & Brushwork Interactions ("你也在参与作画", Section 15.3 & 15.4).
 *
 * Strictly enabled ONLY when `(hover: hover) and (pointer: fine)` and `!reduced`
 * (`prefers-reduced-motion: no-preference`). Never intercepts text selection or link clicks.
 *
 * Implements all Section 15.3 interactions at 60fps with zero idle CPU:
 * 1. All scenes — Cursor as Paintbrush:
 *    - Incomplete regions: accelerates real brushstroke painting right under the cursor across far/mid/near.
 *    - Completed regions: leaves a delicate, speed-modulated wet-pigment drag trail (low alpha, fades out
 *      on a dedicated transient overlay canvas so the painting is never damaged).
 * 2. Spring (`wind` / `spring-hero`):
 *    - Cursor sweep/shake generates a wind field that swirls sakura petals toward the cursor
 *      and funnels them through the Torii archway, shaking occasional petals from the cherry boughs.
 * 3. Summer (`sway` / `summer-bamboo`):
 *    - Sweeping across bamboo culms plucks individual stalks with damped harmonic spring physics
 *      (local horizontal-strip deformation from cached snapshots) and sheds drifting bamboo leaves.
 * 4. Autumn (`shake` / `autumn-maple`):
 *    - Hovering the maple bough quivers the branches and drops several momiji leaves.
 *    - Clicking a maple leaf (SVG silhouette role hit-test) triggers a crisp recoil and detaches a
 *      color-matched fluttering maple leaf right from that spot.
 * 5. Winter (`melt` / `winter-fuji`):
 *    - Moving cursor disperses nearby snowflakes outward.
 *    - Lingering over snow leaves an organic indigo snow-melt trace that grows smoothly while hovering
 *      and slowly refreezes once the cursor departs.
 * 6. Publications (`[data-v4-pub-leaf]` / `[data-v4-pub-item]`):
 *    - Hovering a publication title sends a current-season leaf drifting gracefully past it.
 * 7. Autumn Project Card Vignettes (`ripple` / `[data-v4-painter="vignette"]`):
 *    - Hovering gently ripples the brushwork canvas like silk/foliage stirred by an autumn breeze,
 *      returning crisply to rest with zero idle CPU.
 */

import gsap from "gsap";
import type { Season } from "../data/ukiyoe";
import type { MountedSceneHandle, MountedVignetteHandle } from "../painter/mountPainter";
import { SvgSceneGuideSource } from "../painter/svgGuideSource";
import type { MotionHandle } from "./openingAndText";
import type { SeasonParticlesController } from "./seasonParticles";

export interface SeasonInteractionsOptions {
  reduced: boolean;
  particles: SeasonParticlesController;
}

export interface SeasonInteractionsController extends MotionHandle {
  attachScene: (handle: MountedSceneHandle) => void;
  attachVignette: (handle: MountedVignetteHandle) => void;
}

interface WetTrailSeg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  r: number;
  g: number;
  b: number;
  width: number;
  alpha: number;
  age: number;
  life: number;
}

interface MeltPatch {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  active: boolean;
  seed: number;
  age: number;
}

interface ReleaseSpark {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  radius: number;
  age: number;
  life: number;
}

interface BambooStalk {
  /** Normalized horizontal center & half-width in canvas space */
  nxCenter: number;
  nxHalfW: number;
  disp: number;
  vel: number;
  hitY: number;
  leafCooldown: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function isInteractiveElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('a, button, [role="button"], input, textarea, select, summary'));
}

function hasActiveTextSelection(): boolean {
  const sel = window.getSelection?.();
  return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
}

function resolveInteractKind(
  container: HTMLElement,
  fallback: "wind" | "sway" | "shake" | "melt" | "ripple",
): string {
  const explicit =
    container.dataset.v4Interact ??
    container.closest<HTMLElement>("[data-v4-interact]")?.dataset.v4Interact ??
    container.querySelector<HTMLElement>("[data-v4-interact]")?.dataset.v4Interact;
  return explicit || fallback;
}

/**
 * Create a lightweight transparent transient overlay canvas inside a scene container
 * for wet-paint drag trails, winter melt traces, and leaf release glints.
 */
function createTransientOverlay(container: HTMLElement): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  syncSize: () => { w: number; h: number };
  destroy: () => void;
} {
  const canvas = document.createElement("canvas");
  canvas.className = "v4-interact-overlay";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4;";
  container.appendChild(canvas);

  const ctx = canvas.getContext("2d", { alpha: true });
  let w = 0;
  let h = 0;
  let dpr = 1;

  const syncSize = () => {
    const nw = Math.max(1, Math.round(container.clientWidth || 100));
    const nh = Math.max(1, Math.round(container.clientHeight || 100));
    const ndpr = Math.min(window.devicePixelRatio || 1, 2);
    if (nw !== w || nh !== h || ndpr !== dpr) {
      w = nw;
      h = nh;
      dpr = ndpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { w, h };
  };
  syncSize();

  return {
    canvas,
    ctx,
    syncSize,
    destroy() {
      canvas.remove();
    },
  };
}

/**
 * Create a lightweight transparent ambient animation overlay canvas inside a scene container
 * (used by V4.8 `autumn-tsutenkyo` falling leaves and `winter-otaru` gas-lamp halos, ripples & snow).
 */
function createAmbientOverlay(container: HTMLElement): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  syncSize: () => { w: number; h: number };
  destroy: () => void;
} {
  const canvas = document.createElement("canvas");
  canvas.className = "v4-ambient-overlay";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText =
    "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3;";
  container.appendChild(canvas);

  const ctx = canvas.getContext("2d", { alpha: true });
  let w = 0;
  let h = 0;
  let dpr = 1;

  const syncSize = () => {
    const nw = Math.max(1, Math.round(container.clientWidth || 100));
    const nh = Math.max(1, Math.round(container.clientHeight || 100));
    const ndpr = Math.min(window.devicePixelRatio || 1, 2);
    if (nw !== w || nh !== h || ndpr !== dpr) {
      w = nw;
      h = nh;
      dpr = ndpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { w, h };
  };
  syncSize();

  return {
    canvas,
    ctx,
    syncSize,
    destroy() {
      canvas.remove();
    },
  };
}

interface TsutenkyoLeafParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  rotSpeed: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  tumblePhase: number;
  tumbleSpeed: number;
  color: string;
  veinColor: string;
  alpha: number;
  age: number;
  life: number;
}

const TSUTENKYO_LEAF_PALETTE: ReadonlyArray<readonly [string, string]> = [
  ["#E9492A", "#FFD08A"],
  ["#B7282E", "#F49A6E"],
  ["#EE7E2E", "#FFE0A3"],
  ["#F2BC46", "#FFF2C2"],
];

function drawAmbientMomijiLeaf(
  ctx: CanvasRenderingContext2D,
  leaf: TsutenkyoLeafParticle,
  fade: number,
): void {
  const s = leaf.size;
  const tilt = 0.45 + 0.55 * Math.abs(Math.cos(leaf.tumblePhase));
  ctx.save();
  ctx.translate(leaf.x, leaf.y);
  ctx.rotate(leaf.rot);
  ctx.scale(1, tilt);
  ctx.globalAlpha = clamp(leaf.alpha * fade, 0, 0.96);

  const lobes = [-2.12, -1.36, -0.66, 0, 0.66, 1.36, 2.12];
  const lengths = [0.42, 0.72, 0.90, 1.06, 0.90, 0.72, 0.42];
  ctx.beginPath();
  ctx.moveTo(0, s * 0.24);
  for (let i = 0; i < lobes.length; i++) {
    const a = lobes[i] - Math.PI * 0.5;
    const len = s * lengths[i];
    ctx.lineTo(Math.cos(a - 0.19) * len * 0.34, Math.sin(a - 0.19) * len * 0.34);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(a + 0.19) * len * 0.34, Math.sin(a + 0.19) * len * 0.34);
  }
  ctx.closePath();
  ctx.fillStyle = leaf.color;
  ctx.fill();

  // Slender petiole + central & upper main veins
  ctx.beginPath();
  ctx.moveTo(0, s * 0.62);
  ctx.lineTo(0, -s * 0.76);
  ctx.moveTo(0, s * 0.12);
  ctx.lineTo(-s * 0.48, -s * 0.44);
  ctx.moveTo(0, s * 0.12);
  ctx.lineTo(s * 0.48, -s * 0.44);
  ctx.strokeStyle = leaf.veinColor;
  ctx.lineWidth = Math.max(0.6, s * 0.08);
  ctx.stroke();
  ctx.restore();
}

/**
 * V4.8 Autumn Tsutenkyo Bridge dedicated scene motion:
 * - Localized cursor foliage rustle (foreground maple leaves gently quiver near the cursor while the wooden bridge stays solid).
 * - Occasional graceful falling autumn maple leaves drifting across the valley.
 */
function attachTsutenkyoMotion(
  handle: MountedSceneHandle,
  onBurstLeaf: (clientX: number, clientY: number, vx: number) => void,
): () => void {
  const { container } = handle;
  const ambient = createAmbientOverlay(container);
  const aCtx = ambient.ctx;
  const nearSnap = handle.nearEngine ? new CanvasSnapshotBuffer(handle.nearEngine.getCanvas()) : null;
  const unsubStrokes = handle.subscribeStrokes(() => {
    nearSnap?.markDirty();
  });

  const leaves: TsutenkyoLeafParticle[] = [];
  let inView = true;
  let destroyed = false;
  let rafId: number | null = null;
  let lastTs = 0;
  let nextLeafIn = 1.4;

  // Localized spring-damper rustle state for foreground maple foliage near cursor
  let rustleDisp = 0;
  let rustleVel = 0;
  let rustleCenterX = 0.2;
  let rustleCenterY = 0.72;
  let lastCursorX = 0;
  let lastCursorY = 0;
  let hasCursor = false;
  let cursorLeafCooldown = 0;

  const spawnFallingLeaf = (customX?: number, customY?: number, burstVx = 0) => {
    const { w, h } = ambient.syncSize();
    if (leaves.length >= 14) leaves.shift();
    const pair = TSUTENKYO_LEAF_PALETTE[Math.floor(Math.random() * TSUTENKYO_LEAF_PALETTE.length)];
    // Spawn naturally from upper maple canopy or bridge maple sea
    const spawnZone = Math.random();
    const x =
      customX ??
      (spawnZone < 0.35
        ? w * (0.06 + Math.random() * 0.24)
        : spawnZone < 0.7
          ? w * (0.72 + Math.random() * 0.24)
          : w * (0.28 + Math.random() * 0.44));
    const y = customY ?? h * (0.08 + Math.random() * 0.26);

    leaves.push({
      x,
      y,
      vx: burstVx + (Math.random() - 0.42) * 14,
      vy: 18 + Math.random() * 18,
      size: 6.2 + Math.random() * 4.4,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 1.45,
      swayAmp: 12 + Math.random() * 18,
      swayFreq: 1.1 + Math.random() * 0.9,
      swayPhase: Math.random() * Math.PI * 2,
      tumblePhase: Math.random() * Math.PI * 2,
      tumbleSpeed: 1.4 + Math.random() * 1.5,
      color: pair[0],
      veinColor: pair[1],
      alpha: 0.84 + Math.random() * 0.14,
      age: 0,
      life: 6.5 + Math.random() * 3.8,
    });
  };

  // Seed 2 gentle drifting leaves on entry so the valley immediately feels alive
  spawnFallingLeaf();
  spawnFallingLeaf();

  const renderLocalRustle = () => {
    if (!nearSnap || !handle.nearEngine?.isCompleted()) return;
    const targetCanvas = handle.nearEngine.getCanvas();
    const src = nearSnap.captureIfDirty();
    if (!src) return;
    const ctx = targetCanvas.getContext("2d");
    if (!ctx) return;

    const cw = targetCanvas.width;
    const ch = targetCanvas.height;
    if (cw < 4 || ch < 4) return;

    const dpr = cw / Math.max(1, targetCanvas.clientWidth || cw);
    const bands = Math.max(32, Math.min(72, Math.round(ch / (10 * dpr))));
    const bandH = ch / bands;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    for (let b = 0; b < bands; b++) {
      const sy0 = Math.round(b * bandH);
      const sy1 = Math.round((b + 1) * bandH);
      const sh = sy1 - sy0;
      if (sh <= 0) continue;
      const ny = (sy0 + sh * 0.5) / ch;
      const dy = ny - rustleCenterY;
      // Tight localized bell around cursor Y so only foliage near the cursor shivers gently
      const localEnv = Math.exp(-(dy * dy) / 0.045);
      const microRipple = Math.sin(ny * 24 + rustleDisp * 0.35 + rustleCenterX * 5) * 0.25;
      const shiftPx = rustleDisp * (localEnv * 0.85 + localEnv * microRipple) * dpr;
      ctx.drawImage(src, 0, sy0, cw, sh, shiftPx, sy0, cw, sh);
    }
    ctx.restore();
    nearSnap.markDeformed();
  };

  const tick = (ts: number) => {
    rafId = null;
    if (destroyed || !inView || document.hidden || !aCtx) return;

    const dt = clamp((lastTs ? ts - lastTs : 16.67) * 0.001, 0.004, 0.045);
    lastTs = ts;

    if (cursorLeafCooldown > 0) cursorLeafCooldown = Math.max(0, cursorLeafCooldown - dt);

    // 1. Update localized maple leaf rustle spring
    if (Math.abs(rustleDisp) > 0.04 || Math.abs(rustleVel) > 0.08) {
      const acc = -115 * rustleDisp - 6.2 * rustleVel;
      rustleVel += acc * dt;
      rustleDisp += rustleVel * dt;
      renderLocalRustle();
    } else if (nearSnap?.isDeformed()) {
      rustleDisp = 0;
      rustleVel = 0;
      nearSnap.restoreClean();
    }

    // 2. Periodically spawn an occasional drifting autumn maple leaf
    const prog = handle.getOverallProgress();
    nextLeafIn -= dt;
    if (nextLeafIn <= 0 && prog > 0.18) {
      spawnFallingLeaf();
      nextLeafIn = 2.1 + Math.random() * 2.2;
    }

    // 3. Render ambient drifting maple leaves
    const { w, h } = ambient.syncSize();
    aCtx.clearRect(0, 0, w, h);

    const visibilityGain = clamp((prog - 0.1) / 0.4, 0.2, 1);
    for (let i = leaves.length - 1; i >= 0; i--) {
      const lf = leaves[i];
      lf.age += dt;
      lf.swayPhase += lf.swayFreq * dt;
      lf.tumblePhase += lf.tumbleSpeed * dt;
      lf.rot += lf.rotSpeed * dt;
      lf.vx *= Math.exp(-dt * 1.1);
      lf.x += (lf.vx + Math.sin(lf.swayPhase) * lf.swayAmp) * dt;
      lf.y += lf.vy * dt;

      if (lf.age >= lf.life || lf.y > h + 24 || lf.x < -40 || lf.x > w + 40) {
        leaves.splice(i, 1);
        continue;
      }

      const fadeIn = clamp(lf.age / 0.55, 0, 1);
      const fadeOut = clamp((lf.life - lf.age) / 1.1, 0, 1) * clamp((h - lf.y) / 56, 0, 1);
      drawAmbientMomijiLeaf(aCtx, lf, fadeIn * fadeOut * visibilityGain);
    }

    rafId = window.requestAnimationFrame(tick);
  };

  const schedule = () => {
    if (destroyed || rafId !== null || !inView || document.hidden) return;
    lastTs = 0;
    rafId = window.requestAnimationFrame(tick);
  };

  const onMove = (e: PointerEvent) => {
    if (destroyed || e.pointerType === "touch") return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;

    const vx = hasCursor ? x - lastCursorX : 0;
    const vy = hasCursor ? y - lastCursorY : 0;
    const dist = Math.hypot(vx, vy);
    lastCursorX = x;
    lastCursorY = y;
    hasCursor = true;
    if (dist < 2.2) return;

    const guide = handle.getGuide();
    const roleNear = guide?.getRoleAt("near", x, y) ?? "";
    const roleMid = guide?.getRoleAt("mid", x, y) ?? "";
    const onMaple =
      roleNear.includes("maple") ||
      roleNear.includes("leaf") ||
      roleNear.includes("branch") ||
      roleMid.includes("maple") ||
      roleMid.includes("leaf");

    if (onMaple) {
      rustleCenterX = clamp(x / Math.max(1, rect.width), 0, 1);
      rustleCenterY = clamp(y / Math.max(1, rect.height), 0, 1);
      const impulse = clamp((vx !== 0 ? vx : vy) * 3.8, -46, 46);
      rustleVel = clamp(rustleVel + impulse, -68, 68);
      schedule();

      if (dist > 6.5 && cursorLeafCooldown <= 0) {
        cursorLeafCooldown = 0.72;
        spawnFallingLeaf(x + (Math.random() - 0.5) * 18, y + (Math.random() - 0.5) * 12, clamp(vx * 2.4, -36, 36));
        onBurstLeaf(e.clientX, e.clientY, vx);
      }
    }
  };

  const onDown = (e: PointerEvent) => {
    if (destroyed || e.pointerType === "touch" || e.button !== 0) return;
    if (isInteractiveElement(e.target) || hasActiveTextSelection()) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;

    const guide = handle.getGuide();
    const hitRole =
      guide?.getRoleAt("near", x, y) ||
      guide?.getRoleAt("mid", x, y) ||
      guide?.getRoleAt("far", x, y) ||
      "";
    if (!hitRole.includes("maple") && !hitRole.includes("leaf")) return;

    rustleCenterX = clamp(x / Math.max(1, rect.width), 0, 1);
    rustleCenterY = clamp(y / Math.max(1, rect.height), 0, 1);
    rustleVel = clamp(rustleVel + (Math.random() < 0.5 ? 52 : -52), -76, 76);
    spawnFallingLeaf(x, y, (Math.random() - 0.5) * 28);
    spawnFallingLeaf(x + (Math.random() - 0.5) * 22, y + 6, (Math.random() - 0.5) * 24);
    onBurstLeaf(e.clientX, e.clientY, (Math.random() - 0.5) * 16);
    schedule();
  };

  const onLeave = () => {
    hasCursor = false;
  };

  const onVis = () => {
    if (document.hidden) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else if (inView) {
      schedule();
    }
  };

  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== "undefined") {
    io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        inView = entry.isIntersecting;
        if (inView) {
          schedule();
        } else if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
      { threshold: 0.01, rootMargin: "120px 0px" },
    );
    io.observe(container);
  }

  container.addEventListener("pointermove", onMove, { passive: true });
  container.addEventListener("pointerdown", onDown, { passive: true });
  container.addEventListener("pointerleave", onLeave, { passive: true });
  document.addEventListener("visibilitychange", onVis);
  schedule();

  return () => {
    destroyed = true;
    io?.disconnect();
    unsubStrokes();
    container.removeEventListener("pointermove", onMove);
    container.removeEventListener("pointerdown", onDown);
    container.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onVis);
    if (rafId !== null) window.cancelAnimationFrame(rafId);
    nearSnap?.destroy();
    ambient.destroy();
  };
}

interface OtaruLampSpec {
  /** ViewBox (1440x420) lantern center X */
  readonly vx: number;
  /** ViewBox lantern center Y */
  readonly vy: number;
  /** Halo radius in viewBox units */
  readonly haloR: number;
  /** Canal water reflection start/end Y in viewBox units (0 if distant bridge lamp) */
  readonly reflectY0: number;
  readonly reflectY1: number;
  readonly reflectW: number;
  readonly speed: number;
  readonly phase: number;
}

const OTARU_LAMPS: readonly OtaruLampSpec[] = [
  { vx: 136, vy: 178, haloR: 66, reflectY0: 348, reflectY1: 392, reflectW: 32, speed: 0.88, phase: 0.2 },
  { vx: 328, vy: 186, haloR: 54, reflectY0: 314, reflectY1: 378, reflectW: 26, speed: 0.74, phase: 1.5 },
  { vx: 498, vy: 192, haloR: 46, reflectY0: 288, reflectY1: 358, reflectW: 22, speed: 0.96, phase: 2.8 },
  { vx: 642, vy: 198, haloR: 38, reflectY0: 270, reflectY1: 334, reflectW: 18, speed: 0.82, phase: 4.1 },
  { vx: 756, vy: 202, haloR: 30, reflectY0: 254, reflectY1: 310, reflectW: 14, speed: 1.05, phase: 5.2 },
  { vx: 1264, vy: 184, haloR: 60, reflectY0: 332, reflectY1: 388, reflectW: 30, speed: 0.79, phase: 0.9 },
  { vx: 1088, vy: 198, haloR: 38, reflectY0: 280, reflectY1: 344, reflectW: 18, speed: 0.92, phase: 3.4 },
  { vx: 832, vy: 212, haloR: 18, reflectY0: 244, reflectY1: 266, reflectW: 10, speed: 0.68, phase: 2.1 },
  { vx: 944, vy: 212, haloR: 18, reflectY0: 244, reflectY1: 266, reflectW: 10, speed: 0.72, phase: 4.7 },
];

interface OtaruSnowFlake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  depth: number;
  phase: number;
  freq: number;
}

/**
 * V4.8 Winter Otaru Canal Snowy Night dedicated scene motion:
 * - Warm gas lamp halos gently breathing in staggered organic gas-flame rhythm.
 * - Golden canal water reflections softly shimmering & rippling below each lamp.
 * - Continuous slow night snowfall catching warm amber light near gas lamps & swirling gently around cursor.
 */
function attachOtaruNightMotion(handle: MountedSceneHandle): () => void {
  const { container } = handle;
  const ambient = createAmbientOverlay(container);
  const aCtx = ambient.ctx;

  const flakes: OtaruSnowFlake[] = [];
  const FLAKE_COUNT = 68;
  let inView = true;
  let destroyed = false;
  let rafId: number | null = null;
  let lastTs = 0;
  let elapsed = 0;

  let pointerActive = false;
  let pointerX = 0;
  let pointerY = 0;
  let pointerVx = 0;

  const initFlakes = (w: number, h: number) => {
    flakes.length = 0;
    for (let i = 0; i < FLAKE_COUNT; i++) {
      const depth = Math.random(); // 0 = far tiny slow, 1 = near larger airy
      flakes.push({
        x: Math.random() * w,
        y: Math.random() * h,
        vx: -8 - depth * 12,
        vy: 14 + depth * 22,
        r: 1.0 + depth * 2.1,
        alpha: 0.34 + depth * 0.48,
        depth,
        phase: Math.random() * Math.PI * 2,
        freq: 0.8 + Math.random() * 1.1,
      });
    }
  };

  const initial = ambient.syncSize();
  initFlakes(initial.w, initial.h);

  const tick = (ts: number) => {
    rafId = null;
    if (destroyed || !inView || document.hidden || !aCtx) return;

    const dt = clamp((lastTs ? ts - lastTs : 16.67) * 0.001, 0.004, 0.045);
    lastTs = ts;
    elapsed += dt;

    const { w, h } = ambient.syncSize();
    aCtx.clearRect(0, 0, w, h);

    const prog = handle.getOverallProgress();
    const glowGain = clamp((prog - 0.12) / 0.55, 0.18, 1);

    const guide = handle.getGuide();
    const tf = guide
      ? guide.getTransform()
      : { scale: w / 1440, offsetX: 0, offsetY: 0 };

    const lampScreenCoords: Array<{ x: number; y: number; r: number; breath: number }> = [];

    // 1. Gas Lamp Warm Halos (breathing slowly with staggered organic gas-flame glow)
    aCtx.save();
    aCtx.globalCompositeOperation = "screen";
    for (const lamp of OTARU_LAMPS) {
      const lx = tf.offsetX + lamp.vx * tf.scale;
      const ly = tf.offsetY + lamp.vy * tf.scale;
      const breath =
        0.78 +
        0.16 * Math.sin(elapsed * lamp.speed + lamp.phase) +
        0.06 * Math.sin(elapsed * lamp.speed * 2.35 + lamp.phase * 1.7);
      const rad = lamp.haloR * tf.scale * (0.94 + 0.12 * breath);
      lampScreenCoords.push({ x: lx, y: ly, r: rad, breath });

      const haloAlpha = 0.34 * breath * glowGain;
      const grad = aCtx.createRadialGradient(lx, ly, rad * 0.04, lx, ly, rad);
      grad.addColorStop(0, `rgba(255, 246, 206, ${(haloAlpha * 1.25).toFixed(3)})`);
      grad.addColorStop(0.28, `rgba(255, 208, 108, ${(haloAlpha * 0.92).toFixed(3)})`);
      grad.addColorStop(0.62, `rgba(240, 148, 54, ${(haloAlpha * 0.42).toFixed(3)})`);
      grad.addColorStop(1, "rgba(220, 118, 38, 0)");

      aCtx.beginPath();
      aCtx.arc(lx, ly, rad, 0, Math.PI * 2);
      aCtx.fillStyle = grad;
      aCtx.fill();
    }

    // 2. Canal Water Shimmering Golden Reflections (undulating horizontally in sync with each lamp)
    for (let li = 0; li < OTARU_LAMPS.length; li++) {
      const lamp = OTARU_LAMPS[li];
      if (lamp.reflectY1 <= lamp.reflectY0) continue;
      const sc = lampScreenCoords[li];
      const y0 = tf.offsetY + lamp.reflectY0 * tf.scale;
      const y1 = tf.offsetY + lamp.reflectY1 * tf.scale;
      const spanY = Math.max(8, y1 - y0);
      const rows = lamp.haloR > 42 ? 7 : 5;
      const baseHalfW = lamp.reflectW * tf.scale;

      for (let r = 0; r < rows; r++) {
        const frac = r / Math.max(1, rows - 1);
        const ry = y0 + frac * spanY;
        const sway =
          Math.sin(elapsed * 1.75 + r * 1.28 + lamp.phase) * (3.6 + frac * 4.8) * tf.scale;
        const shimmer =
          0.62 + 0.38 * Math.sin(elapsed * 2.4 + r * 1.9 + lamp.phase * 1.3);
        const rw = baseHalfW * (1 - frac * 0.44) * (0.78 + 0.32 * shimmer);
        const rh = Math.max(1.4, (2.6 - frac * 0.8) * tf.scale);
        const a = (0.28 * (1 - frac * 0.56)) * sc.breath * shimmer * glowGain;

        aCtx.save();
        aCtx.translate(sc.x + sway, ry);
        aCtx.scale(1, rh / Math.max(1, rw));
        const rGrad = aCtx.createRadialGradient(0, 0, rw * 0.08, 0, 0, rw);
        const col = r < 2 ? "255, 228, 144" : "244, 174, 72";
        rGrad.addColorStop(0, `rgba(${col}, ${a.toFixed(3)})`);
        rGrad.addColorStop(0.55, `rgba(${col}, ${(a * 0.52).toFixed(3)})`);
        rGrad.addColorStop(1, `rgba(${col}, 0)`);
        aCtx.beginPath();
        aCtx.arc(0, 0, rw, 0, Math.PI * 2);
        aCtx.fillStyle = rGrad;
        aCtx.fill();
        aCtx.restore();
      }
    }
    aCtx.restore();

    // 3. Continuous Slow Falling Night Snowflakes (warm golden rim near gas lamps + gentle cursor swirl)
    const snowGain = clamp(prog * 1.25 + 0.25, 0.25, 1);
    for (const f of flakes) {
      f.phase += f.freq * dt;
      let fx = f.vx + Math.sin(f.phase) * (8 + f.depth * 10);
      let fy = f.vy;

      if (pointerActive) {
        const dx = f.x - pointerX;
        const dy = f.y - pointerY;
        const distSq = dx * dx + dy * dy;
        const repelR = 125;
        if (distSq < repelR * repelR && distSq > 1) {
          const dist = Math.sqrt(distSq);
          const push = (1 - dist / repelR) * 85;
          fx += (dx / dist) * push + pointerVx * 0.35;
          fy += (dy / dist) * push * 0.5;
        }
      }

      f.x += fx * dt;
      f.y += fy * dt;

      if (f.y > h + 8) {
        f.y = -6 - Math.random() * 14;
        f.x = Math.random() * (w + 60);
      }
      if (f.x < -12) f.x = w + 10;
      else if (f.x > w + 12) f.x = -10;

      // Check proximity to any warm gas lamp so snowflakes glow gold as they drift through the lantern halos!
      let warmMix = 0;
      for (const sc of lampScreenCoords) {
        const dx = f.x - sc.x;
        const dy = f.y - sc.y;
        const dSq = dx * dx + dy * dy;
        const glowR = sc.r * 1.15;
        if (dSq < glowR * glowR) {
          const m = 1 - Math.sqrt(dSq) / glowR;
          if (m > warmMix) warmMix = m;
        }
      }

      const rCol = 255;
      const gCol = Math.round(251 - warmMix * 24);
      const bCol = Math.round(246 - warmMix * 96);
      const bottomFade = clamp((h - f.y) / 48, 0.12, 1);
      const a = f.alpha * (0.85 + warmMix * 0.35) * bottomFade * snowGain;

      const rad = f.r * (1 + warmMix * 0.22);
      const sGrad = aCtx.createRadialGradient(f.x, f.y, 0, f.x, f.y, rad * 1.6);
      sGrad.addColorStop(0, `rgba(${rCol}, ${gCol}, ${bCol}, ${a.toFixed(3)})`);
      sGrad.addColorStop(0.55, `rgba(${rCol}, ${gCol}, ${bCol}, ${(a * 0.45).toFixed(3)})`);
      sGrad.addColorStop(1, `rgba(${rCol}, ${gCol}, ${bCol}, 0)`);

      aCtx.beginPath();
      aCtx.arc(f.x, f.y, rad * 1.6, 0, Math.PI * 2);
      aCtx.fillStyle = sGrad;
      aCtx.fill();
    }

    pointerVx *= Math.exp(-dt * 6);
    rafId = window.requestAnimationFrame(tick);
  };

  const schedule = () => {
    if (destroyed || rafId !== null || !inView || document.hidden) return;
    lastTs = 0;
    rafId = window.requestAnimationFrame(tick);
  };

  const onMove = (e: PointerEvent) => {
    if (destroyed || e.pointerType === "touch") return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
      pointerActive = false;
      return;
    }
    pointerVx = pointerActive ? clamp((x - pointerX) * 4, -90, 90) : 0;
    pointerX = x;
    pointerY = y;
    pointerActive = true;
  };

  const onLeave = () => {
    pointerActive = false;
  };

  const onVis = () => {
    if (document.hidden) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else if (inView) {
      schedule();
    }
  };

  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== "undefined") {
    io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        inView = entry.isIntersecting;
        if (inView) {
          schedule();
        } else if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
      { threshold: 0.01, rootMargin: "120px 0px" },
    );
    io.observe(container);
  }

  container.addEventListener("pointermove", onMove, { passive: true });
  container.addEventListener("pointerleave", onLeave, { passive: true });
  document.addEventListener("visibilitychange", onVis);
  schedule();

  return () => {
    destroyed = true;
    io?.disconnect();
    container.removeEventListener("pointermove", onMove);
    container.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onVis);
    if (rafId !== null) window.cancelAnimationFrame(rafId);
    ambient.destroy();
  };
}

/**
 * V4.8 Summer Fence & Wind Chime (`summer-fence`) dedicated pendulum & tanzaku breeze motion:
 * - Swings the painted Edo glass furin wind chime (`near` layer) around its bamboo-twig pivot (392, 224)
 *   with realistic damped harmonic pendulum physics when the cursor approaches or sweeps past.
 * - Applies a phase-lagged horizontal flutter to the hanging washi `短冊` paper slip below the bell.
 * - Subtle periodic summer breeze micro-sway while visible in viewport; pauses completely off-screen.
 */
function attachSummerChimeMotion(handle: MountedSceneHandle): () => void {
  const { container } = handle;
  const ambient = createAmbientOverlay(container);
  const aCtx = ambient.ctx;
  const nearSnap = handle.nearEngine ? new CanvasSnapshotBuffer(handle.nearEngine.getCanvas()) : null;
  const unsubStrokes = handle.subscribeStrokes(() => {
    nearSnap?.markDirty();
  });

  // Listen on the parent bamboo+fence stack so pointer-events: none on summer-fence never blocks bamboo sway!
  const pointerHost = container.closest<HTMLElement>(".v4-scene--summer-stack") ?? container;

  interface ChimeRing {
    x: number;
    y: number;
    r: number;
    age: number;
    life: number;
  }

  const rings: ChimeRing[] = [];
  let inView = true;
  let destroyed = false;
  let rafId: number | null = null;
  let lastTs = 0;
  let elapsed = 0;

  // Pendulum physics state (radians): glass bell (theta) + coupled tanzaku paper lag (paperTheta)
  let theta = 0;
  let omega = 0;
  let paperTheta = 0;
  let paperOmega = 0;
  let lastCursorX = 0;
  let hasCursor = false;
  let ringCooldown = 0;
  let nextBreezeAt = 2.6;

  const getPivotCss = (): { px: number; py: number; tanzakuY: number; scale: number } => {
    const guide = handle.getGuide();
    if (guide) {
      const tf = guide.getTransform();
      return {
        px: tf.offsetX + 392 * tf.scale,
        py: tf.offsetY + 152 * tf.scale,
        tanzakuY: tf.offsetY + 392 * tf.scale,
        scale: tf.scale,
      };
    }
    const { w, h } = ambient.syncSize();
    const scale = Math.min(w / 800, h / 720);
    return {
      px: w * 0.49,
      py: h * 0.211,
      tanzakuY: h * 0.544,
      scale,
    };
  };

  const renderSwingingChime = () => {
    if (!nearSnap || !handle.nearEngine?.isCompleted()) return;
    const targetCanvas = handle.nearEngine.getCanvas();
    const src = nearSnap.captureIfDirty();
    if (!src) return;
    const ctx = targetCanvas.getContext("2d");
    if (!ctx) return;

    const cw = targetCanvas.width;
    const ch = targetCanvas.height;
    if (cw < 4 || ch < 4) return;

    const dpr = cw / Math.max(1, targetCanvas.clientWidth || cw);
    const { px, py, tanzakuY } = getPivotCss();
    const pivX = px * dpr;
    const pivY = py * dpr;
    const splitY = Math.max(0, Math.min(ch, Math.round(tanzakuY * dpr)));

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    // 1. Upper glass bell dome & cord swinging rigidly around twig pivot (pivX, pivY)
    ctx.save();
    ctx.translate(pivX, pivY);
    ctx.rotate(theta);
    ctx.translate(-pivX, -pivY);
    if (splitY > 0) {
      ctx.drawImage(src, 0, 0, cw, splitY, 0, 0, cw, splitY);
    }

    // 2. Lower washi tanzaku paper strip: hinged beneath the bell with organic phase-lagged breeze flutter!
    const lowerH = ch - splitY;
    if (lowerH > 4) {
      const slices = 18;
      const sliceH = lowerH / slices;
      const extraLag = (paperTheta - theta) * 1.45;
      for (let i = 0; i < slices; i++) {
        const sy0 = splitY + Math.round(i * sliceH);
        const sy1 = splitY + Math.round((i + 1) * sliceH);
        const sh = sy1 - sy0;
        if (sh <= 0) continue;
        const frac = (i + 0.5) / slices;
        // Progressive soft paper bend & subtle breeze wave along the tanzaku length
        const bendPx =
          (Math.sin(extraLag) * frac * frac * lowerH * 0.55) +
          Math.sin(elapsed * 3.4 - frac * 3.2) * (Math.abs(theta) * 16 + 0.9) * frac * dpr;
        ctx.drawImage(src, 0, sy0, cw, sh, bendPx, sy0, cw, sh);
      }
    }
    ctx.restore();
    ctx.restore();
    nearSnap.markDeformed();
  };

  const tick = (ts: number) => {
    rafId = null;
    if (destroyed || !inView || document.hidden || !aCtx) return;

    const dt = clamp((lastTs ? ts - lastTs : 16.67) * 0.001, 0.004, 0.04);
    lastTs = ts;
    elapsed += dt;
    if (ringCooldown > 0) ringCooldown = Math.max(0, ringCooldown - dt);

    // Gentle periodic Kyoto summer breeze so the wind chime feels softly alive
    if (elapsed >= nextBreezeAt) {
      omega += (Math.random() < 0.5 ? 1 : -1) * (0.12 + Math.random() * 0.10);
      nextBreezeAt = elapsed + 3.4 + Math.random() * 3.0;
    }

    // Damped pendulum ODE for glass wind chime (natural frequency ~2.5 rad/s, soft air damping)
    const acc = -7.2 * theta - 0.92 * omega;
    omega += acc * dt;
    theta = clamp(theta + omega * dt, -0.34, 0.34);

    // Coupled secondary spring for trailing washi tanzaku paper strip
    const paperAcc = -11.5 * (paperTheta - theta) - 2.1 * paperOmega;
    paperOmega += paperAcc * dt;
    paperTheta = clamp(paperTheta + paperOmega * dt, -0.48, 0.48);

    const moving =
      Math.abs(theta) > 0.0018 ||
      Math.abs(omega) > 0.0025 ||
      Math.abs(paperTheta) > 0.0025;

    if (moving) {
      renderSwingingChime();
    } else if (nearSnap?.isDeformed()) {
      theta = 0;
      omega = 0;
      paperTheta = 0;
      paperOmega = 0;
      nearSnap.restoreClean();
    }

    // Render subtle transient glass-chime breeze shimmer rings when stirred by cursor
    const { w, h } = ambient.syncSize();
    aCtx.clearRect(0, 0, w, h);
    for (let i = rings.length - 1; i >= 0; i--) {
      const rg = rings[i];
      rg.age += dt;
      if (rg.age >= rg.life) {
        rings.splice(i, 1);
        continue;
      }
      const p = rg.age / rg.life;
      const rad = rg.r * (0.45 + p * 1.65);
      const a = (1 - p) * (1 - p) * 0.30;
      aCtx.beginPath();
      aCtx.arc(rg.x, rg.y, rad, 0, Math.PI * 2);
      aCtx.strokeStyle = `rgba(148, 206, 222, ${a.toFixed(3)})`;
      aCtx.lineWidth = 1.4;
      aCtx.stroke();
    }

    rafId = window.requestAnimationFrame(tick);
  };

  const schedule = () => {
    if (destroyed || rafId !== null || !inView || document.hidden) return;
    lastTs = 0;
    rafId = window.requestAnimationFrame(tick);
  };

  const onMove = (e: PointerEvent) => {
    if (destroyed || e.pointerType === "touch") return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    const vx = hasCursor ? x - lastCursorX : 0;
    lastCursorX = x;
    hasCursor = true;

    // Proximity to the glass wind chime + tanzaku center in container coordinates
    const { px, py, scale } = getPivotCss();
    const chimeX = px;
    const chimeY = py + 145 * scale;
    const dist = Math.hypot(x - chimeX, y - chimeY);
    const reach = Math.max(150, 260 * scale);

    if (dist < reach && Math.abs(vx) > 0.8) {
      const proximity = 1 - dist / reach;
      // Smooth wind push proportional to cursor horizontal sweep & proximity
      const impulse = clamp(-vx * 0.022 * (0.35 + 0.85 * proximity), -0.42, 0.42);
      omega = clamp(omega + impulse, -1.15, 1.15);
      schedule();

      if (dist < reach * 0.65 && Math.abs(vx) > 3.5 && ringCooldown <= 0) {
        ringCooldown = 0.68;
        if (rings.length < 4) {
          rings.push({
            x: chimeX,
            y: py + 105 * scale,
            r: 22 * scale,
            age: 0,
            life: 0.85,
          });
        }
      }
    }
  };

  const onLeave = () => {
    hasCursor = false;
  };

  const onVis = () => {
    if (document.hidden) {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else if (inView) {
      schedule();
    }
  };

  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== "undefined") {
    io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        inView = entry.isIntersecting;
        if (inView) {
          schedule();
        } else if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
      { threshold: 0.01, rootMargin: "120px 0px" },
    );
    io.observe(container);
  }

  pointerHost.addEventListener("pointermove", onMove, { passive: true });
  pointerHost.addEventListener("pointerleave", onLeave, { passive: true });
  document.addEventListener("visibilitychange", onVis);
  schedule();

  return () => {
    destroyed = true;
    io?.disconnect();
    unsubStrokes();
    pointerHost.removeEventListener("pointermove", onMove);
    pointerHost.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("visibilitychange", onVis);
    if (rafId !== null) window.cancelAnimationFrame(rafId);
    nearSnap?.destroy();
    ambient.destroy();
  };
}

/**
 * Snapshot cache helper for real-time 60fps canvas strip deformation (bamboo sway & vignette ripple).
 */
class CanvasSnapshotBuffer {
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D | null;
  private dirty = true;
  private deformed = false;

  constructor(private readonly sourceCanvas: HTMLCanvasElement) {
    this.offscreen = document.createElement("canvas");
    this.offCtx = this.offscreen.getContext("2d");
  }

  markDirty(): void {
    // Never overwrite a clean snapshot if the source canvas is currently deformed!
    if (!this.deformed) {
      this.dirty = true;
    }
  }

  isDeformed(): boolean {
    return this.deformed;
  }

  captureIfDirty(): HTMLCanvasElement | null {
    if (!this.offCtx) return null;
    const sw = this.sourceCanvas.width;
    const sh = this.sourceCanvas.height;
    if (sw < 2 || sh < 2) return null;

    if (!this.deformed && (this.dirty || this.offscreen.width !== sw || this.offscreen.height !== sh)) {
      if (this.offscreen.width !== sw || this.offscreen.height !== sh) {
        this.offscreen.width = sw;
        this.offscreen.height = sh;
      }
      this.offCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.offCtx.clearRect(0, 0, sw, sh);
      this.offCtx.drawImage(this.sourceCanvas, 0, 0);
      this.dirty = false;
    }
    return this.offscreen.width >= 2 ? this.offscreen : null;
  }

  markDeformed(): void {
    this.deformed = true;
  }

  restoreClean(): void {
    if (!this.deformed) return;
    const ctx = this.sourceCanvas.getContext("2d");
    if (!ctx || this.offscreen.width < 2 || this.offscreen.height < 2) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.sourceCanvas.width, this.sourceCanvas.height);
    ctx.drawImage(this.offscreen, 0, 0);
    ctx.restore();
    this.deformed = false;
  }

  destroy(): void {
    this.restoreClean();
    this.offscreen.width = 1;
    this.offscreen.height = 1;
  }
}

export function initSeasonInteractions(
  options: SeasonInteractionsOptions,
): SeasonInteractionsController {
  const hoverMedia = window.matchMedia("(hover: hover) and (pointer: fine)");
  if (options.reduced || !hoverMedia.matches) {
    return {
      attachScene: () => {},
      attachVignette: () => {},
      destroy: () => {},
    };
  }

  let destroyed = false;
  const cleanups: Array<() => void> = [];
  const attachedScenes = new Set<HTMLElement>();
  const attachedVignettes = new Set<HTMLElement>();

  // ============================================================================
  // 1. Publication Title Hover -> Drifting Seasonal Leaf (`[data-v4-pub-leaf]`)
  // ============================================================================
  const bindPublicationLeaves = () => {
    const targets = new Set<HTMLElement>();
    document.querySelectorAll<HTMLElement>("[data-v4-pub-leaf]").forEach((el) => targets.add(el));
    document.querySelectorAll<HTMLElement>("[data-v4-pub-item] h3").forEach((h3) => {
      // Avoid double-binding if `[data-v4-pub-leaf]` is already on the h3 or an ancestor/descendant
      if (!h3.closest("[data-v4-pub-leaf]") && !h3.querySelector("[data-v4-pub-leaf]")) {
        targets.add(h3);
      }
    });

    const cooldowns = new WeakMap<HTMLElement, number>();
    for (const el of targets) {
      const onEnter = (e: PointerEvent) => {
        if (destroyed || e.pointerType === "touch") return;
        const now = performance.now();
        const prev = cooldowns.get(el) ?? 0;
        if (now - prev < 520) return;
        cooldowns.set(el, now);

        const seasonHost = el.closest<HTMLElement>("[data-v4-season]");
        const explicitSeason = seasonHost?.dataset.v4Season as Season | undefined;
        options.particles.spawnPubLeaf(el.getBoundingClientRect(), explicitSeason);
      };
      el.addEventListener("pointerenter", onEnter, { passive: true });
      cleanups.push(() => el.removeEventListener("pointerenter", onEnter));
    }
  };
  bindPublicationLeaves();

  // ============================================================================
  // 2. Scene Attachments (Cursor-as-Paintbrush + Spring/Summer/Autumn/Winter)
  // ============================================================================
  const attachScene = (handle: MountedSceneHandle) => {
    if (destroyed || attachedScenes.has(handle.container)) return;
    attachedScenes.add(handle.container);

    const { container, id } = handle;
    const overlay = createTransientOverlay(container);
    const oCtx = overlay.ctx;

    const trails: WetTrailSeg[] = [];
    const melts: MeltPatch[] = [];
    const sparks: ReleaseSpark[] = [];

    let overlayRaf: number | null = null;
    let overlayLastTs = 0;

    // Shared pointer tracking inside this scene container
    let inside = false;
    let lastX = 0;
    let lastY = 0;
    let hasLast = false;
    let lastPaintTs = 0;
    let lastVx = 0;
    let lastVy = 0;

    // Spring wind state
    const isSpringWind =
      id === "spring-hero" || resolveInteractKind(container, "wind") === "wind";
    let gustEnergy = 0;
    let lastGustDirX = 0;
    let lastBoughBurstTs = 0;

    // Summer bamboo spring-damper state (4 main culms aligned to summer-bamboo.svg x-positions)
    const isBambooSway = id === "summer-bamboo";
    const isSummerChime = id === "summer-chime";
    const isSummerFence = id === "summer-fence";
    // Summer forest canopy breeze sway (e.g. summer-kiyomizu: gently sways foreground foliage while keeping temple solid!)
    const isFoliageSway =
      !isBambooSway &&
      !isSummerChime &&
      !isSummerFence &&
      resolveInteractKind(container, "sway") === "sway";

    if (isSummerChime) {
      const cleanupChime = attachSummerChimeMotion(handle);
      cleanups.push(cleanupChime);
    }
    const stalks: BambooStalk[] = [
      { nxCenter: 0.278, nxHalfW: 0.085, disp: 0, vel: 0, hitY: 0.5, leafCooldown: 0 },
      { nxCenter: 0.518, nxHalfW: 0.095, disp: 0, vel: 0, hitY: 0.5, leafCooldown: 0 },
      { nxCenter: 0.662, nxHalfW: 0.075, disp: 0, vel: 0, hitY: 0.5, leafCooldown: 0 },
      { nxCenter: 0.802, nxHalfW: 0.090, disp: 0, vel: 0, hitY: 0.5, leafCooldown: 0 },
    ];
    const midSnap =
      isBambooSway && handle.midEngine
        ? new CanvasSnapshotBuffer(handle.midEngine.getCanvas())
        : null;
    const nearSnap =
      (isBambooSway || isFoliageSway) && handle.nearEngine
        ? new CanvasSnapshotBuffer(handle.nearEngine.getCanvas())
        : null;
    let swayRaf: number | null = null;
    let swayLastTs = 0;

    // Spring-damper state for forest foliage breeze sway (near canopy)
    let foliageDisp = 0;
    let foliageVel = 0;
    let foliageHitY = 0.78;
    let foliageLeafCooldown = 0;

    if (isBambooSway || isFoliageSway) {
      const unsub = handle.subscribeStrokes(() => {
        midSnap?.markDirty();
        nearSnap?.markDirty();
      });
      cleanups.push(unsub);
    }

    // Autumn maple shake & leaf click state (V4.8 autumn-tsutenkyo uses its own localized foliage rustle + falling leaves)
    const isTsutenkyo = id === "autumn-tsutenkyo";
    const isAutumnShake =
      !isTsutenkyo &&
      (id === "autumn-maple" || resolveInteractKind(container, "shake") === "shake");
    let lastShakeTs = 0;

    // Winter melt & snow dispersion state (V4.8 winter-otaru uses night gas-lamp breathing, canal ripples & snowfall)
    const isOtaru = id === "winter-otaru";
    const isWinterMelt =
      !isOtaru &&
      (id === "winter-fuji" || resolveInteractKind(container, "melt") === "melt");
    let lingerAnchorX = 0;
    let lingerAnchorY = 0;
    let lingerStartTs = 0;
    let activeMelt: MeltPatch | null = null;
    let lingerCheckTimer: number | null = null;

    if (isTsutenkyo) {
      const cleanupTsutenkyo = attachTsutenkyoMotion(handle, (clientX, clientY, vx) => {
        options.particles.spawnAt(clientX, clientY, "autumn", 1, {
          vx: clamp(vx * 2.8, -60, 60),
          vy: 28 + Math.random() * 20,
          spread: 26,
          lifeSec: 4.2,
        });
      });
      cleanups.push(cleanupTsutenkyo);
    }

    if (isOtaru) {
      const cleanupOtaru = attachOtaruNightMotion(handle);
      cleanups.push(cleanupOtaru);
    }

    const rng = () => Math.random();

    // ---- Transient Overlay Render Loop (wet paint trails + winter melts + release sparks) ----
    const hasOverlayWork = () =>
      trails.length > 0 || melts.length > 0 || sparks.length > 0 || (isSpringWind && gustEnergy > 0.02);

    const scheduleOverlay = () => {
      if (destroyed || overlayRaf !== null || document.hidden) return;
      if (!hasOverlayWork()) return;
      overlayLastTs = 0;
      overlayRaf = window.requestAnimationFrame(tickOverlay);
    };

    const tickOverlay = (ts: number) => {
      overlayRaf = null;
      if (destroyed || !oCtx || document.hidden) return;

      const dtMs = overlayLastTs ? clamp(ts - overlayLastTs, 4, 48) : 16.67;
      overlayLastTs = ts;
      const dt = dtMs * 0.001;

      const { w, h } = overlay.syncSize();
      oCtx.clearRect(0, 0, w, h);

      // Decay Spring wind gust smoothly even after pointer pauses
      if (isSpringWind && gustEnergy > 0.01) {
        gustEnergy *= Math.exp(-dt * 2.1);
        if (gustEnergy < 0.02) {
          gustEnergy = 0;
          options.particles.setSpringWind(null);
        } else if (inside) {
          updateSpringWindField();
        }
      }

      // 1. Render winter snow melt patches (organic wet-indigo mountain tone peeking through snow)
      for (let i = melts.length - 1; i >= 0; i--) {
        const m = melts[i];
        m.age += dt;
        if (m.active) {
          m.radius += (m.maxRadius - m.radius) * Math.min(1, dt * 3.4);
          m.alpha = Math.min(0.84, m.alpha + dt * 0.85);
        } else {
          // Gently refreeze / snow back over once cursor moves away
          m.alpha -= dt * 0.14;
          m.radius = Math.max(4, m.radius - dt * 1.6);
          if (m.alpha <= 0.01) {
            melts.splice(i, 1);
            continue;
          }
        }

        const r = m.radius;
        // Organic painterly snow-melt puddle (soft overlapping radial gradients in local space — no hard dots!)
        oCtx.save();
        oCtx.translate(m.x, m.y);
        oCtx.scale(1.24, 0.84);

        const grad = oCtx.createRadialGradient(0, 0, r * 0.08, 0, 0, r);
        grad.addColorStop(0, `rgba(28, 52, 82, ${(m.alpha * 0.82).toFixed(3)})`);
        grad.addColorStop(0.45, `rgba(46, 78, 114, ${(m.alpha * 0.56).toFixed(3)})`);
        grad.addColorStop(0.78, `rgba(116, 150, 184, ${(m.alpha * 0.24).toFixed(3)})`);
        grad.addColorStop(1, "rgba(180, 202, 224, 0)");

        oCtx.beginPath();
        oCtx.arc(0, 0, r, 0, Math.PI * 2);
        oCtx.fillStyle = grad;
        oCtx.fill();

        // Two subtle organic feathered lobes so the melt silhouette feels irregular like real thawing snow
        for (let d = 0; d < 3; d++) {
          const ang = m.seed + d * 2.08;
          const lx = Math.cos(ang) * r * 0.34;
          const ly = Math.sin(ang) * r * 0.30;
          const lr = r * (0.58 + (d % 2) * 0.14);
          const lGrad = oCtx.createRadialGradient(lx, ly, lr * 0.08, lx, ly, lr);
          lGrad.addColorStop(0, `rgba(34, 62, 96, ${(m.alpha * 0.42).toFixed(3)})`);
          lGrad.addColorStop(0.62, `rgba(74, 108, 144, ${(m.alpha * 0.18).toFixed(3)})`);
          lGrad.addColorStop(1, "rgba(160, 188, 214, 0)");
          oCtx.beginPath();
          oCtx.arc(lx, ly, lr, 0, Math.PI * 2);
          oCtx.fillStyle = lGrad;
          oCtx.fill();
        }
        oCtx.restore();
      }

      // 2. Render subtle wet-pigment brush drag trails (low alpha, fades out cleanly)
      oCtx.lineCap = "round";
      oCtx.lineJoin = "round";
      for (let i = trails.length - 1; i >= 0; i--) {
        const s = trails[i];
        s.age += dtMs;
        if (s.age >= s.life) {
          trails.splice(i, 1);
          continue;
        }
        const t = s.age / s.life;
        const fade = Math.pow(1 - t, 1.65);
        const curA = s.alpha * fade;
        if (curA < 0.006) continue;

        const dx = s.x1 - s.x0;
        const dy = s.y1 - s.y0;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;

        // 3 fine wet-oil bristle hairs for authentic brush smear feel
        for (let b = -1; b <= 1; b++) {
          const off = b * s.width * 0.34;
          const bAlpha = b === 0 ? curA : curA * 0.62;
          oCtx.beginPath();
          oCtx.moveTo(s.x0 + nx * off, s.y0 + ny * off);
          oCtx.lineTo(s.x1 + nx * off, s.y1 + ny * off);
          oCtx.strokeStyle = `rgba(${s.r}, ${s.g}, ${s.b}, ${bAlpha.toFixed(3)})`;
          oCtx.lineWidth = Math.max(0.8, s.width * (b === 0 ? 0.56 : 0.32));
          oCtx.stroke();
        }
      }

      // 3. Render fleeting leaf-release ember sparks (autumn maple click feedback)
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        sp.age += dtMs;
        if (sp.age >= sp.life) {
          sparks.splice(i, 1);
          continue;
        }
        const p = sp.age / sp.life;
        const rad = sp.radius * (0.4 + p * 1.45);
        const a = (1 - p) * (1 - p) * 0.42;
        oCtx.beginPath();
        oCtx.arc(sp.x, sp.y, rad, 0, Math.PI * 2);
        oCtx.strokeStyle = `rgba(${sp.r}, ${sp.g}, ${sp.b}, ${a.toFixed(3)})`;
        oCtx.lineWidth = 1.6;
        oCtx.stroke();
      }

      if (hasOverlayWork()) {
        overlayRaf = window.requestAnimationFrame(tickOverlay);
      } else {
        oCtx.clearRect(0, 0, w, h);
      }
    };

    // ---- Spring Wind Field Helper ----
    const updateSpringWindField = () => {
      const rect = container.getBoundingClientRect();
      const guide = handle.getGuide();
      let gateX = rect.left + rect.width * 0.5;
      let gateY = rect.top + rect.height * 0.52;
      let gateRadius = Math.min(rect.width, rect.height) * 0.24;

      if (guide) {
        const tf = guide.getTransform();
        // Torii archway center in spring-hero.svg (1440x900) is around (720, 480)
        gateX = rect.left + tf.offsetX + 720 * tf.scale;
        gateY = rect.top + tf.offsetY + 480 * tf.scale;
        gateRadius = 210 * tf.scale;
      }

      options.particles.setSpringWind({
        active: true,
        cursorX: rect.left + lastX,
        cursorY: rect.top + lastY,
        vx: lastVx * 6.5,
        vy: lastVy * 5.2,
        gustEnergy,
        gateX,
        gateY,
        gateRadius,
      });
    };

    // ---- Summer Bamboo Spring-Damper Sway Loop ----
    const renderDeformedBambooLayer = (
      snap: CanvasSnapshotBuffer | null,
      targetCanvas: HTMLCanvasElement | null,
      ampScale: number,
    ) => {
      if (!snap || !targetCanvas) return;
      const src = snap.captureIfDirty();
      if (!src) return;
      const ctx = targetCanvas.getContext("2d");
      if (!ctx) return;

      const cw = targetCanvas.width;
      const ch = targetCanvas.height;
      if (cw < 4 || ch < 4) return;

      const dpr = cw / Math.max(1, targetCanvas.clientWidth || cw);
      // Fine ~12px vertical slices prevent any visible stair-step breaks along slender bamboo culms
      const bands = Math.max(48, Math.min(136, Math.round(ch / (12 * dpr))));
      const bandH = ch / bands;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      // Draw vertical bands with per-stalk horizontal elastic shear (each culm sways independently!)
      const cols = 4;
      const colBounds = [0, 0.39, 0.60, 0.735, 1.0];

      for (let c = 0; c < cols; c++) {
        const stalk = stalks[c];
        const sx0 = Math.floor(colBounds[c] * cw);
        const sx1 = Math.ceil(colBounds[c + 1] * cw);
        const sw = sx1 - sx0;
        if (sw <= 0) continue;

        if (Math.abs(stalk.disp) < 0.05) {
          ctx.drawImage(src, sx0, 0, sw, ch, sx0, 0, sw, ch);
          continue;
        }

        for (let b = 0; b < bands; b++) {
          const sy0 = Math.round(b * bandH);
          const sy1 = Math.round((b + 1) * bandH);
          const sh = sy1 - sy0;
          if (sh <= 0) continue;
          const ny = (sy0 + sh * 0.5) / ch;
          // Smooth bell flex centered around hitY, anchored lightly at bottom root and swaying toward canopy
          const distToHit = ny - stalk.hitY;
          const localBell = Math.exp(-(distToHit * distToHit) / 0.11);
          const canopyFlex = (1 - ny) * 0.45 + 0.55;
          const shiftPx = stalk.disp * ampScale * (0.28 + 0.72 * localBell) * canopyFlex * dpr;

          // Exact non-overlapping integer row blits avoid any double-alpha seam lines on transparent canvases
          ctx.drawImage(src, sx0, sy0, sw, sh, sx0 + shiftPx, sy0, sw, sh);
        }
      }
      ctx.restore();
      snap.markDeformed();
    };

    const renderDeformedFoliageLayer = (
      snap: CanvasSnapshotBuffer | null,
      targetCanvas: HTMLCanvasElement | null,
    ) => {
      if (!snap || !targetCanvas) return;
      const src = snap.captureIfDirty();
      if (!src) return;
      const ctx = targetCanvas.getContext("2d");
      if (!ctx) return;

      const cw = targetCanvas.width;
      const ch = targetCanvas.height;
      if (cw < 4 || ch < 4) return;

      const dpr = cw / Math.max(1, targetCanvas.clientWidth || cw);
      const bands = Math.max(36, Math.min(84, Math.round(ch / (10 * dpr))));
      const bandH = ch / bands;

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      for (let b = 0; b < bands; b++) {
        const sy0 = Math.round(b * bandH);
        const sy1 = Math.round((b + 1) * bandH);
        const sh = sy1 - sy0;
        if (sh <= 0) continue;

        const ny = (sy0 + sh * 0.5) / ch;
        const distToHit = ny - foliageHitY;
        const localBell = Math.exp(-(distToHit * distToHit) / 0.09);
        const ripple = Math.sin(ny * Math.PI * 5.0 + foliageDisp * 0.14) * 0.16;
        // Rooted gently at the very bottom mist (ny -> 1), freer in upper canopy crowns
        const rootMask = clamp((0.97 - ny) / 0.16, 0, 1);
        const shiftPx = foliageDisp * (0.34 + 0.66 * localBell + ripple) * rootMask * dpr;

        ctx.drawImage(src, 0, sy0, cw, sh, shiftPx, sy0, cw, sh);
      }
      ctx.restore();
      snap.markDeformed();
    };

    const tickBambooSway = (ts: number) => {
      swayRaf = null;
      if (destroyed || document.hidden) return;
      const dt = clamp((swayLastTs ? ts - swayLastTs : 16.67) * 0.001, 0.004, 0.04);
      swayLastTs = ts;

      let anyMoving = false;

      if (isBambooSway) {
        const stiffness = 94;
        const damping = 4.6;

        for (const s of stalks) {
          if (s.leafCooldown > 0) s.leafCooldown = Math.max(0, s.leafCooldown - dt);
          const acc = -stiffness * s.disp - damping * s.vel;
          s.vel += acc * dt;
          s.disp += s.vel * dt;
          if (Math.abs(s.disp) > 0.08 || Math.abs(s.vel) > 0.12) {
            anyMoving = true;
          } else {
            s.disp = 0;
            s.vel = 0;
          }
        }

        if (anyMoving) {
          // Only apply direct pixel-strip deformation once painting is complete (never collide with live strokes!)
          if (handle.midEngine?.isCompleted()) {
            renderDeformedBambooLayer(midSnap, handle.midEngine.getCanvas(), 1.0);
          }
          if (handle.nearEngine?.isCompleted()) {
            renderDeformedBambooLayer(nearSnap, handle.nearEngine.getCanvas(), 1.28);
          }
          swayRaf = window.requestAnimationFrame(tickBambooSway);
        } else {
          midSnap?.restoreClean();
          nearSnap?.restoreClean();
          swayLastTs = 0;
        }
        return;
      }

      if (isFoliageSway) {
        if (foliageLeafCooldown > 0) foliageLeafCooldown = Math.max(0, foliageLeafCooldown - dt);
        const stiffness = 62;
        const damping = 4.2;
        const acc = -stiffness * foliageDisp - damping * foliageVel;
        foliageVel += acc * dt;
        foliageDisp += foliageVel * dt;

        if (Math.abs(foliageDisp) > 0.06 || Math.abs(foliageVel) > 0.10) {
          anyMoving = true;
        } else {
          foliageDisp = 0;
          foliageVel = 0;
        }

        if (anyMoving) {
          if (handle.nearEngine?.isCompleted()) {
            renderDeformedFoliageLayer(nearSnap, handle.nearEngine.getCanvas());
          }
          swayRaf = window.requestAnimationFrame(tickBambooSway);
        } else {
          nearSnap?.restoreClean();
          swayLastTs = 0;
        }
      }
    };

    const scheduleBambooSway = () => {
      if (destroyed || swayRaf !== null || document.hidden) return;
      swayLastTs = 0;
      swayRaf = window.requestAnimationFrame(tickBambooSway);
    };

    // ---- Autumn Maple Branch Quiver Helper ----
    const triggerMapleQuiver = (strength = 1) => {
      const targets = [handle.midLayer, handle.nearLayer].filter(
        (el): el is HTMLElement => el !== null,
      );
      if (targets.length === 0) return;

      for (let idx = 0; idx < targets.length; idx++) {
        const el = targets[idx];
        const mul = (idx === 1 ? 1.35 : 1.0) * strength;
        gsap.killTweensOf(el, "x,rotation");
        const tl = gsap.timeline();
        tl.to(el, { x: 4.2 * mul, rotation: 0.42 * mul, duration: 0.07, ease: "power2.out" })
          .to(el, { x: -3.2 * mul, rotation: -0.34 * mul, duration: 0.09, ease: "sine.inOut" })
          .to(el, { x: 1.8 * mul, rotation: 0.2 * mul, duration: 0.1, ease: "sine.inOut" })
          .to(el, { x: -0.9 * mul, rotation: -0.09 * mul, duration: 0.11, ease: "sine.inOut" })
          .to(el, { x: 0, rotation: 0, duration: 0.16, ease: "power2.out" });
      }
    };

    // ---- Winter Melt Linger Helper ----
    const tryStartWinterMelt = (lx: number, ly: number) => {
      if (!isWinterMelt || destroyed || !inside) return;
      const guide = handle.getGuide();
      if (!guide) return;

      const roleMid = guide.getRoleAt("mid", lx, ly);
      const roleNear = guide.getRoleAt("near", lx, ly);
      const isSnowy =
        roleMid === "winter-fuji-snow" ||
        roleMid === "winter-fuji-shadow" ||
        roleMid === "winter-mist" ||
        roleNear === "winter-pine-snow" ||
        roleMid === "winter-fuji-base";

      if (!isSnowy) return;

      // Reuse nearby melt patch if already melting right here
      for (const m of melts) {
        if (Math.hypot(m.x - lx, m.y - ly) < 28) {
          m.active = true;
          m.maxRadius = Math.min(48, m.maxRadius + 7);
          activeMelt = m;
          scheduleOverlay();
          return;
        }
      }

      const patch: MeltPatch = {
        x: lx,
        y: ly,
        radius: 8,
        maxRadius: 36 + Math.random() * 12,
        alpha: 0.16,
        active: true,
        seed: Math.random() * Math.PI * 2,
        age: 0,
      };
      if (melts.length >= 8) melts.shift();
      melts.push(patch);
      activeMelt = patch;
      scheduleOverlay();
    };

    const releaseActiveMelt = () => {
      if (activeMelt) {
        activeMelt.active = false;
        activeMelt = null;
      }
      if (lingerCheckTimer !== null) {
        window.clearTimeout(lingerCheckTimer);
        lingerCheckTimer = null;
      }
    };

    // ---- Unified Pointer Event Handlers for This Scene ----
    const onPointerMove = (e: PointerEvent) => {
      if (destroyed || e.pointerType === "touch") return;
      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;

      inside = true;
      const vx = hasLast ? x - lastX : 0;
      const vy = hasLast ? y - lastY : 0;
      const dist = Math.hypot(vx, vy);
      lastVx = vx;
      lastVy = vy;

      const now = performance.now();
      const guide = handle.getGuide();

      // (A) Cursor as Paintbrush — ALL scenes (Section 15.3)
      if (hasLast && dist >= 4 && guide instanceof SvgSceneGuideSource) {
        const overallProg = handle.getOverallProgress();

        if (overallProg < 0.96 && now - lastPaintTs >= 32) {
          // Incomplete region: accelerate painting right under the cursor across far/mid/near!
          lastPaintTs = now;
          for (const eng of handle.engines) {
            if (!eng.isCompleted()) {
              const off = eng.getGuideOffset();
              eng.paintNearPoint(x + off.x, y + off.y, eng.getLayerMode() === "near" ? 2 : 3, 62);
            }
          }
        }

        // Completed (or painted) region: delicate transient wet-pigment drag trail (speed-controlled, low alpha)
        if (overallProg >= 0.25) {
          const sample = guide.sampleLocalPigment(x, y, rng);
          if (sample) {
            const speedNorm = clamp(dist / 36, 0.15, 1.0);
            const trailWidth = clamp(12 - speedNorm * 6.5, 3.2, 11.5);
            const trailAlpha = clamp(0.11 + (1 - speedNorm) * 0.08, 0.09, 0.21);
            if (trails.length >= 68) trails.shift();
            trails.push({
              x0: lastX,
              y0: lastY,
              x1: x,
              y1: y,
              r: sample.r,
              g: sample.g,
              b: sample.b,
              width: trailWidth,
              alpha: trailAlpha,
              age: 0,
              life: 1350 + (1 - speedNorm) * 550,
            });
            scheduleOverlay();
          }
        }
      }

      // (B) Spring Torii Wind (`wind`)
      if (isSpringWind && hasLast && dist > 3) {
        const reversed = lastGustDirX !== 0 && vx !== 0 && Math.sign(vx) !== Math.sign(lastGustDirX);
        if (Math.abs(vx) > 2) lastGustDirX = vx;
        const boost = clamp(dist / 58, 0.04, 0.34) * (reversed ? 1.85 : 1.0);
        gustEnergy = Math.min(1, gustEnergy + boost);
        updateSpringWindField();
        scheduleOverlay();

        // Brisk shake releases a small poetic flutter of petals from the upper cherry boughs
        if (gustEnergy > 0.45 && now - lastBoughBurstTs > 420) {
          lastBoughBurstTs = now;
          const fromLeft = Math.random() < 0.72;
          const bx = rect.left + rect.width * (fromLeft ? 0.16 : 0.86);
          const by = rect.top + rect.height * (fromLeft ? 0.20 : 0.18);
          options.particles.spawnAt(bx, by, "spring", 3, {
            vx: fromLeft ? 95 + vx * 3 : -85 + vx * 3,
            vy: 28 + Math.random() * 26,
            spread: 48,
            lifeSec: 4.2,
          });
        }
      }

      // (C) Summer Bamboo Sway (`sway` on bamboo) & Summer Forest Breeze Sway (`sway` on Kiyomizu foliage)
      if (isBambooSway && hasLast && Math.abs(vx) > 2.2) {
        const nx = x / Math.max(1, rect.width);
        const ny = y / Math.max(1, rect.height);
        for (const s of stalks) {
          if (Math.abs(nx - s.nxCenter) <= s.nxHalfW) {
            const impulse = clamp(vx * 7.8, -145, 145);
            s.vel = clamp(s.vel + impulse, -220, 220);
            s.hitY = ny;
            scheduleBambooSway();

            if (Math.abs(vx) > 4.5 && s.leafCooldown <= 0) {
              s.leafCooldown = 0.52;
              options.particles.spawnAt(e.clientX, e.clientY, "summer", 2, {
                vx: clamp(vx * 5.2, -95, 95),
                vy: 26 + Math.random() * 24,
                spread: 34,
                lifeSec: 3.8,
              });
            }
          }
        }
      } else if (isFoliageSway && hasLast && dist > 2.4) {
        const roleNear = guide?.getRoleAt("near", x, y) ?? "";
        const roleMid = guide?.getRoleAt("mid", x, y) ?? "";
        const roleFar = guide?.getRoleAt("far", x, y) ?? "";
        const onCanopy =
          roleNear.includes("foliage") ||
          roleNear.includes("branch") ||
          roleMid.includes("foliage") ||
          roleFar.includes("forest");
        if (onCanopy) {
          const impulse = clamp(vx * 4.4, -76, 76);
          foliageVel = clamp(foliageVel + impulse, -110, 110);
          foliageHitY = clamp(y / Math.max(1, rect.height), 0.1, 0.92);
          scheduleBambooSway();

          if (dist > 5.5 && foliageLeafCooldown <= 0) {
            foliageLeafCooldown = 0.68;
            options.particles.spawnAt(e.clientX, e.clientY, "summer", 2, {
              vx: clamp(vx * 4.2, -85, 85),
              vy: 22 + Math.random() * 24,
              spread: 32,
              lifeSec: 3.8,
            });
          }
        }
      }

      // (D) Autumn Maple Hover Shake (`shake`)
      if (isAutumnShake && hasLast && dist > 3 && now - lastShakeTs > 520) {
        const roleMid = guide?.getRoleAt("mid", x, y) ?? "";
        const roleNear = guide?.getRoleAt("near", x, y) ?? "";
        const onFoliage =
          roleMid.startsWith("maple-") || roleNear.startsWith("maple-") || y < rect.height * 0.88;
        if (onFoliage) {
          lastShakeTs = now;
          triggerMapleQuiver(clamp(dist / 22, 0.55, 1.15));
          options.particles.spawnAt(e.clientX, e.clientY, "autumn", 3, {
            vx: clamp(vx * 3.8, -80, 80),
            vy: 34 + Math.random() * 28,
            spread: 52,
            lifeSec: 4.4,
          });
        }
      }

      // (E) Winter Fuji Snow Dispersion + Linger Melt (`melt`) / Winter Otaru Snow Swirl
      if (isOtaru) {
        options.particles.setWinterRepel({
          active: true,
          cursorX: e.clientX,
          cursorY: e.clientY,
          vx: vx * 5,
          vy: vy * 4,
          radius: 170,
        });
      }
      if (isWinterMelt) {
        options.particles.setWinterRepel({
          active: true,
          cursorX: e.clientX,
          cursorY: e.clientY,
          vx: vx * 6,
          vy: vy * 5,
          radius: 190,
        });

        const movedFromAnchor = Math.hypot(x - lingerAnchorX, y - lingerAnchorY);
        if (!hasLast || movedFromAnchor > 16) {
          releaseActiveMelt();
          lingerAnchorX = x;
          lingerAnchorY = y;
          lingerStartTs = now;
          lingerCheckTimer = window.setTimeout(() => {
            lingerCheckTimer = null;
            if (!destroyed && inside) {
              tryStartWinterMelt(lingerAnchorX, lingerAnchorY);
            }
          }, 180);
        } else if (!activeMelt && now - lingerStartTs >= 180) {
          tryStartWinterMelt(x, y);
        }
      }

      lastX = x;
      lastY = y;
      hasLast = true;
    };

    const onPointerLeave = () => {
      inside = false;
      hasLast = false;
      if (isSpringWind) {
        // Let any remaining gust decay organically
        if (gustEnergy <= 0.05) options.particles.setSpringWind(null);
      }
      if (isWinterMelt || isOtaru) {
        options.particles.setWinterRepel(null);
        releaseActiveMelt();
      }
    };

    // Autumn Maple Click-a-Leaf -> Detach & Flutter Down (SVG silhouette role hit-test!)
    const onPointerDown = (e: PointerEvent) => {
      if (!isAutumnShake || destroyed || e.pointerType === "touch" || e.button !== 0) return;
      if (isInteractiveElement(e.target) || hasActiveTextSelection()) return;

      const rect = container.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;

      const guide = handle.getGuide();
      if (!guide) return;

      const roleNear = guide.getRoleAt("near", x, y);
      const roleMid = guide.getRoleAt("mid", x, y);
      const roleFar = guide.getRoleAt("far", x, y);
      const hitRole = roleNear || roleMid || roleFar;

      const isLeafHit =
        hitRole === "maple-leaf" ||
        hitRole === "maple-highlight" ||
        hitRole === "maple-gold" ||
        hitRole === "maple-far-leaf";

      // Even if clicking slightly beside a leaf on the bough, still allow a gentle branch tap
      if (!isLeafHit && hitRole !== "maple-branch") return;

      triggerMapleQuiver(isLeafHit ? 1.35 : 0.85);

      const colorPair: readonly [string, string] =
        hitRole === "maple-gold"
          ? ["#D98B32", "#F4C268"]
          : hitRole === "maple-highlight"
            ? ["#E9492A", "#F48A4E"]
            : ["#B7282E", "#E9492A"];

      options.particles.spawnAt(e.clientX, e.clientY, "autumn", isLeafHit ? 2 : 3, {
        vx: (Math.random() - 0.5) * 44,
        vy: 42 + Math.random() * 24,
        spread: 26,
        sizeScale: isLeafHit ? 1.38 : 1.05,
        colorPair,
        lifeSec: 5.0,
      });

      if (isLeafHit) {
        sparks.push({
          x,
          y,
          r: hitRole === "maple-gold" ? 228 : 233,
          g: hitRole === "maple-gold" ? 156 : 78,
          b: hitRole === "maple-gold" ? 56 : 44,
          radius: 16,
          age: 0,
          life: 460,
        });
        scheduleOverlay();
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (overlayRaf !== null) {
          window.cancelAnimationFrame(overlayRaf);
          overlayRaf = null;
        }
        if (swayRaf !== null) {
          window.cancelAnimationFrame(swayRaf);
          swayRaf = null;
        }
      } else {
        if (hasOverlayWork()) scheduleOverlay();
      }
    };

    // Listen on the parent section for Spring & Winter so hovering over text/margin inside the scene
    // still feels effortlessly responsive (without intercepting clicks/selection!)
    const pointerHost =
      isSpringWind || isWinterMelt
        ? container.closest<HTMLElement>("[data-v4-season], section, footer") ?? container
        : container;

    pointerHost.addEventListener("pointermove", onPointerMove, { passive: true });
    pointerHost.addEventListener("pointerleave", onPointerLeave, { passive: true });
    if (isAutumnShake) {
      container.addEventListener("pointerdown", onPointerDown, { passive: true });
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    cleanups.push(() => {
      pointerHost.removeEventListener("pointermove", onPointerMove);
      pointerHost.removeEventListener("pointerleave", onPointerLeave);
      if (isAutumnShake) {
        container.removeEventListener("pointerdown", onPointerDown);
      }
      document.removeEventListener("visibilitychange", onVisibilityChange);
      releaseActiveMelt();
      if (overlayRaf !== null) window.cancelAnimationFrame(overlayRaf);
      if (swayRaf !== null) window.cancelAnimationFrame(swayRaf);
      if (isSpringWind) options.particles.setSpringWind(null);
      if (isWinterMelt) options.particles.setWinterRepel(null);
      midSnap?.destroy();
      nearSnap?.destroy();
      overlay.destroy();
    });
  };

  // ============================================================================
  // 3. Autumn Project Card Vignettes -> Hover Breeze Ripple (`ripple`)
  // ============================================================================
  const attachVignette = (handle: MountedVignetteHandle) => {
    if (destroyed || attachedVignettes.has(handle.container)) return;
    attachedVignettes.add(handle.container);

    const { container, canvas } = handle;
    const snap = new CanvasSnapshotBuffer(canvas);
    const unsubStrokes = handle.subscribeStrokes(() => {
      snap.markDirty();
    });

    // Bind hover to the whole exhibition card (or explicit [data-v4-interact="ripple"] / container)
    const hoverHost =
      container.closest<HTMLElement>('.v4-exhibit, [data-v4-interact="ripple"]') ?? container;

    let hovered = false;
    let energy = 0; // 0..1 smooth breeze amplitude envelope
    let phase = Math.random() * Math.PI * 2;
    let pointerBiasY = 0.5;
    let pointerBiasX = 0.5;
    let rafId: number | null = null;
    let lastTs = 0;

    const renderRippleFrame = (ts: number) => {
      rafId = null;
      if (destroyed || document.hidden) return;

      const dt = clamp((lastTs ? ts - lastTs : 16.67) * 0.001, 0.004, 0.04);
      lastTs = ts;

      const targetEnergy = hovered ? 1 : 0;
      energy += (targetEnergy - energy) * Math.min(1, dt * (hovered ? 5.5 : 3.6));
      phase += dt * (3.6 + energy * 1.4);

      if (energy < 0.008 && !hovered) {
        energy = 0;
        snap.restoreClean();
        lastTs = 0;
        return;
      }

      const src = snap.captureIfDirty();
      const ctx = canvas.getContext("2d");
      if (src && ctx && canvas.width > 4 && canvas.height > 4) {
        const cw = canvas.width;
        const ch = canvas.height;
        const dpr = cw / Math.max(1, canvas.clientWidth || cw);
        const slices = 28;
        const sliceH = ch / slices;
        const maxAmp = 5.4 * energy * dpr;

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, cw, ch);

        for (let i = 0; i < slices; i++) {
          const sy0 = Math.round(i * sliceH);
          const sy1 = Math.round((i + 1) * sliceH);
          const sh = sy1 - sy0;
          if (sh <= 0) continue;
          const ny = (sy0 + sh * 0.5) / ch;
          // Gentle double-harmonic wind ripple flowing across the maple brushwork
          const focusBoost = 0.65 + 0.55 * Math.exp(-Math.pow(ny - pointerBiasY, 2) / 0.16);
          const wave =
            Math.sin(ny * 10.5 - phase + pointerBiasX * 2.2) * 0.72 +
            Math.sin(ny * 18.0 + phase * 0.75) * 0.28;
          const dx = wave * maxAmp * focusBoost;
          const dy = Math.cos(ny * 8.0 - phase * 0.85) * maxAmp * 0.16;

          ctx.drawImage(src, 0, sy0, cw, sh, dx, sy0 + dy, cw, sh);
        }
        ctx.restore();
        snap.markDeformed();
      }

      rafId = window.requestAnimationFrame(renderRippleFrame);
    };

    const scheduleRipple = () => {
      if (destroyed || rafId !== null || document.hidden) return;
      lastTs = 0;
      rafId = window.requestAnimationFrame(renderRippleFrame);
    };

    const onEnter = (e: PointerEvent) => {
      if (destroyed || e.pointerType === "touch") return;
      hovered = true;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        pointerBiasX = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        pointerBiasY = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      }
      scheduleRipple();
    };

    const onMove = (e: PointerEvent) => {
      if (destroyed || !hovered || e.pointerType === "touch") return;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        pointerBiasX = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        pointerBiasY = clamp((e.clientY - rect.top) / rect.height, 0, 1);
      }
    };

    const onLeave = () => {
      hovered = false;
      if (energy > 0.01) scheduleRipple();
    };

    hoverHost.addEventListener("pointerenter", onEnter, { passive: true });
    hoverHost.addEventListener("pointermove", onMove, { passive: true });
    hoverHost.addEventListener("pointerleave", onLeave, { passive: true });

    cleanups.push(() => {
      unsubStrokes();
      hoverHost.removeEventListener("pointerenter", onEnter);
      hoverHost.removeEventListener("pointermove", onMove);
      hoverHost.removeEventListener("pointerleave", onLeave);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      snap.destroy();
    });
  };

  return {
    attachScene,
    attachVignette,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const fn of cleanups) fn();
      cleanups.length = 0;
      attachedScenes.clear();
      attachedVignettes.clear();
    },
  };
}
