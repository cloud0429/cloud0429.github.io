/**
 * 01 Selected Publications Hover Painterly Preview (Motion #4b · B6).
 *
 * Mounts on `#v4-pub-preview` (`<canvas>`) and binds `[data-v4-pub-item]` articles.
 * On desktop (`>= 1024px`, `hover: hover`, `pointer: fine`), follows the pointer with
 * damped `gsap.quickTo` positioning and live-brushes a miniature abstract oil study
 * driven by the publication's tone preset (`haystacks`, `apples`, `venice`).
 *
 * Also remains safely compatible if `#v4-pub-preview` uses a legacy `<img>` element.
 */

import gsap from "gsap";
import { createRng, Simplex2D } from "../painter/flowField";
import {
  PaletteSampler,
  PREVIEW_PALETTES,
  type PreviewPaletteSpec,
  type PreviewToneName,
} from "../painter/paletteSampler";
import type { MotionHandle } from "./openingAndText";

export interface HoverPreviewOptions {
  reduced: boolean;
}

const VIEWPORT_MARGIN = 18;
const CURSOR_OFFSET_X = 32;
const STAGE_W = 280;
const STAGE_H = 210;

function normalizeTone(raw: string | undefined): PreviewToneName {
  if (raw === "apples" || raw === "venice" || raw === "haystacks") return raw;
  return "haystacks";
}

interface MiniStrokeJob {
  tone: PreviewToneName;
  spec: PreviewPaletteSpec;
  offscreenPalette: PaletteSampler | null;
  rng: () => number;
  simplex: Simplex2D;
  drawn: number;
  total: number;
  rafId: number | null;
}

export function initHoverPreview(options: HoverPreviewOptions): MotionHandle {
  const stage = document.getElementById("v4-pub-preview");
  const items = Array.from(document.querySelectorAll<HTMLElement>("[data-v4-pub-item]"));

  if (!stage || items.length === 0) {
    return { destroy: () => {} };
  }

  const desktopHover = window.matchMedia(
    "(min-width: 1024px) and (hover: hover) and (pointer: fine)",
  );

  const canvas = stage.querySelector<HTMLCanvasElement>("canvas");
  if (!canvas) {
    return { destroy: () => {} };
  }

  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    return { destroy: () => {} };
  }

  let destroyed = false;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let strokeSeedCounter = 1;
  let activeJob: MiniStrokeJob | null = null;

  const configureCanvas = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(STAGE_W * dpr);
    canvas.height = Math.round(STAGE_H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  configureCanvas();

  // Lazily sample offscreen CC0 paintings to enrich each preset's authentic pigment palette
  const sampledPalettes = new Map<PreviewToneName, PaletteSampler>();
  const preloadPalettes = () => {
    for (const tone of ["haystacks", "apples", "venice"] as const) {
      const spec = PREVIEW_PALETTES[tone];
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        if (!destroyed) {
          sampledPalettes.set(tone, PaletteSampler.fromImage(img, 12));
        }
      };
      img.src = spec.artworkSrc;
    }
  };
  if ("requestIdleCallback" in window) {
    (window as Window & { requestIdleCallback: (cb: () => void) => number }).requestIdleCallback(
      preloadPalettes,
    );
  } else {
    window.setTimeout(preloadPalettes, 450);
  }

  const stopPaintJob = () => {
    if (activeJob?.rafId !== null && activeJob?.rafId !== undefined) {
      window.cancelAnimationFrame(activeJob.rafId);
    }
    activeJob = null;
  };

  const primeMiniature = (spec: PreviewPaletteSpec) => {
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.fillStyle = spec.ground;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);

    // Subtle linen weave tooth
    ctx.fillStyle = "rgba(62, 46, 34, 0.036)";
    for (let y = 0; y < STAGE_H; y += 4) ctx.fillRect(0, y, STAGE_W, 1);
    ctx.fillStyle = "rgba(62, 46, 34, 0.024)";
    for (let x = 0; x < STAGE_W; x += 5) ctx.fillRect(x, 0, 1, STAGE_H);
    ctx.restore();
  };

  const drawOneMiniStroke = (job: MiniStrokeJob) => {
    const { spec, rng, simplex, offscreenPalette } = job;
    const progress = job.drawn / job.total;
    const passIdx: 0 | 1 | 2 = progress < 0.34 ? 0 : progress < 0.74 ? 1 : 2;

    // Compositional placement: denser around the preset's golden-ratio swirl focal, lighter near borders
    const margin = passIdx === 0 ? 18 : 14;
    let sx = margin + rng() * (STAGE_W - margin * 2);
    let sy = margin + rng() * (STAGE_H - margin * 2);
    if (passIdx >= 1 && rng() < 0.58) {
      const angle = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 92;
      sx = Math.max(12, Math.min(STAGE_W - 12, spec.swirlX * STAGE_W + Math.cos(angle) * rad));
      sy = Math.max(12, Math.min(STAGE_H - 12, spec.swirlY * STAGE_H + Math.sin(angle) * rad * 0.78));
    }

    const nx = sx / STAGE_W;
    const ny = sy / STAGE_H;
    const noiseVal = simplex.fbm(nx * 2.1, ny * 2.1);

    // Select pigment from curated preset + offscreen painting blend
    let r: number;
    let g: number;
    let b: number;
    if (passIdx === 2 && rng() < 0.42) {
      const acc = spec.accents[Math.floor(rng() * spec.accents.length)];
      [r, g, b] = acc;
    } else if (offscreenPalette && rng() < 0.42) {
      const sw = offscreenPalette.sampleByBand(0.5 + noiseVal * 0.45 + (0.5 - ny) * 0.25, rng);
      r = sw.r;
      g = sw.g;
      b = sw.b;
    } else {
      const idx = Math.floor(
        Math.max(
          0,
          Math.min(
            spec.swatches.length - 1,
            ((0.5 + noiseVal * 0.5 + (0.5 - ny) * 0.28) * spec.swatches.length) | 0,
          ),
        ),
      );
      [r, g, b] = spec.swatches[idx];
    }

    const strokeLen =
      passIdx === 0
        ? 56 + rng() * 64
        : passIdx === 1
          ? 30 + rng() * 38
          : 14 + rng() * 22;
    const strokeWidth =
      passIdx === 0
        ? 22 + rng() * 18
        : passIdx === 1
          ? 10 + rng() * 9
          : 3.4 + rng() * 4.2;
    const alpha =
      passIdx === 0
        ? 0.52 + rng() * 0.26
        : passIdx === 1
          ? 0.72 + rng() * 0.22
          : 0.82 + rng() * 0.16;

    const steps = Math.max(4, Math.min(10, Math.round(strokeLen / 7)));
    const stepLen = strokeLen / steps;
    const xs: number[] = [sx];
    const ys: number[] = [sy];
    let cx = sx;
    let cy = sy;

    for (let s = 0; s < steps; s++) {
      const u = cx / STAGE_W;
      const v = cy / STAGE_H;
      const baseA = spec.flowAngle + simplex.fbm(u * 2.0, v * 2.0) * 1.15;
      const dx = cx - spec.swirlX * STAGE_W;
      const dy = cy - spec.swirlY * STAGE_H;
      const dist = Math.hypot(dx, dy) || 1;
      const swirl = Math.exp(-(dist * dist) / (110 * 110)) * 0.55;
      const vx = Math.cos(baseA) + (-dy / dist) * swirl;
      const vy = Math.sin(baseA) + (dx / dist) * swirl;
      const ang = Math.atan2(vy, vx);
      cx += Math.cos(ang) * stepLen;
      cy += Math.sin(ang) * stepLen;
      xs.push(cx);
      ys.push(cy);
    }

    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const bristles = passIdx === 0 ? 6 : passIdx === 1 ? 5 : 3;
    const spread = strokeWidth * 0.74;
    const bWidth = Math.max(0.85, (strokeWidth / bristles) * 1.58);

    // Multi-bristle painterly ribbon
    for (let bi = 0; bi < bristles; bi++) {
      const frac = bristles === 1 ? 0 : bi / (bristles - 1) - 0.5;
      const isOuter = Math.abs(frac) > 0.32;
      const delta = Math.round((rng() - 0.5) * 20);
      const br = Math.max(0, Math.min(255, r + delta));
      const bg = Math.max(0, Math.min(255, g + delta));
      const bb = Math.max(0, Math.min(255, b + delta));
      const end = isOuter && xs.length > 4 && rng() < 0.6 ? xs.length - 1 : xs.length;
      const off = frac * spread + (rng() - 0.5) * 1.6;

      ctx.beginPath();
      for (let i = 0; i < end; i++) {
        const prev = Math.max(0, i - 1);
        const next = Math.min(xs.length - 1, i + 1);
        const ddx = xs[next] - xs[prev];
        const ddy = ys[next] - ys[prev];
        const dl = Math.hypot(ddx, ddy) || 1;
        const nrmX = -ddy / dl;
        const nrmY = ddx / dl;
        const t = i / Math.max(1, xs.length - 1);
        const taper = 0.75 + Math.sin(t * Math.PI) * 0.28 - t * 0.22;
        const px = xs[i] + nrmX * off * taper;
        const py = ys[i] + nrmY * off * taper;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, ${(alpha * (isOuter ? 0.72 : 0.94)).toFixed(3)})`;
      ctx.lineWidth = bWidth * (0.85 + rng() * 0.3);
      ctx.stroke();
    }

    // Subtle glossy impasto ridge highlight
    if (strokeWidth >= 5 && xs.length >= 3) {
      ctx.beginPath();
      const end = Math.max(2, xs.length - 1);
      for (let i = 0; i < end; i++) {
        const px = xs[i] - 0.8;
        const py = ys[i] - 0.9;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = "rgba(255, 248, 232, 0.24)";
      ctx.lineWidth = Math.max(0.8, strokeWidth * 0.14);
      ctx.stroke();
    }
  };

  const startPaintingTone = (tone: PreviewToneName) => {
    stopPaintJob();
    const spec = PREVIEW_PALETTES[tone];
    primeMiniature(spec);

    const seedBase =
      (tone === "haystacks" ? 1890 : tone === "apples" ? 1893 : 1835) +
      strokeSeedCounter++ * 97;

    const job: MiniStrokeJob = {
      tone,
      spec,
      offscreenPalette: sampledPalettes.get(tone) ?? null,
      rng: createRng(seedBase),
      simplex: new Simplex2D(seedBase + 311),
      drawn: 0,
      total: 144,
      rafId: null,
    };
    activeJob = job;

    if (options.reduced) {
      while (job.drawn < job.total) {
        drawOneMiniStroke(job);
        job.drawn++;
      }
      activeJob = null;
      return;
    }

    // Immediate opening burst so hover preview appears rich on frame 1
    for (let i = 0; i < 18 && job.drawn < job.total; i++) {
      drawOneMiniStroke(job);
      job.drawn++;
    }

    const step = () => {
      if (destroyed || activeJob !== job) return;
      job.rafId = null;
      const batch = 7;
      for (let i = 0; i < batch && job.drawn < job.total; i++) {
        drawOneMiniStroke(job);
        job.drawn++;
      }
      if (job.drawn < job.total) {
        job.rafId = window.requestAnimationFrame(step);
      } else {
        activeJob = null;
      }
    };
    job.rafId = window.requestAnimationFrame(step);
  };

  // Initial hidden state
  gsap.set(stage, {
    x: 0,
    y: 0,
    autoAlpha: 0,
    scale: options.reduced ? 1 : 0.92,
    pointerEvents: "none",
  });

  const moveX = options.reduced
    ? (val: number) => gsap.set(stage, { x: val })
    : gsap.quickTo(stage, "x", { duration: 0.28, ease: "power3.out" });
  const moveY = options.reduced
    ? (val: number) => gsap.set(stage, { y: val })
    : gsap.quickTo(stage, "y", { duration: 0.28, ease: "power3.out" });

  let activeItem: HTMLElement | null = null;
  let currentTone: PreviewToneName | "" = "";
  let isVisible = false;

  const positionStage = (clientX: number, clientY: number, immediate = false) => {
    const stageW = stage.offsetWidth || STAGE_W;
    const stageH = stage.offsetHeight || STAGE_H;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let targetX = clientX + CURSOR_OFFSET_X;
    if (targetX + stageW + VIEWPORT_MARGIN > vw) {
      targetX = clientX - stageW - CURSOR_OFFSET_X;
    }
    targetX = Math.max(VIEWPORT_MARGIN, Math.min(vw - stageW - VIEWPORT_MARGIN, targetX));

    let targetY = clientY - stageH * 0.56;
    targetY = Math.max(VIEWPORT_MARGIN, Math.min(vh - stageH - VIEWPORT_MARGIN, targetY));

    if (immediate || options.reduced) {
      gsap.set(stage, { x: targetX, y: targetY });
    } else {
      moveX(targetX);
      moveY(targetY);
    }
  };

  const showForItem = (item: HTMLElement, clientX?: number, clientY?: number) => {
    if (!desktopHover.matches) return;
    const tone = normalizeTone(item.dataset.v4PreviewSrc);
    const toneChanged = tone !== currentTone || !isVisible;
    activeItem = item;

    if (clientX !== undefined && clientY !== undefined) {
      positionStage(clientX, clientY, !isVisible);
    } else {
      const rect = item.getBoundingClientRect();
      positionStage(rect.left + rect.width * 0.65, rect.top + rect.height * 0.5, !isVisible);
    }

    stage.dataset.v4PreviewActive = "true";
    stage.dataset.v4PreviewTone = tone;

    if (toneChanged) {
      currentTone = tone;
      startPaintingTone(tone);
    }

    if (options.reduced) {
      isVisible = true;
      gsap.set(stage, { autoAlpha: 1, scale: 1 });
      return;
    }

    if (!isVisible) {
      isVisible = true;
      gsap.to(stage, {
        autoAlpha: 1,
        scale: 1,
        duration: 0.28,
        ease: "power3.out",
        overwrite: "auto",
      });
    }
  };

  const hideStage = () => {
    activeItem = null;
    stopPaintJob();
    if (!isVisible) return;
    isVisible = false;
    delete stage.dataset.v4PreviewActive;

    if (options.reduced) {
      gsap.set(stage, { autoAlpha: 0 });
      return;
    }

    gsap.to(stage, {
      autoAlpha: 0,
      scale: 0.92,
      duration: 0.2,
      ease: "power3.inOut",
      overwrite: "auto",
    });
  };

  const cleanups: Array<() => void> = [];

  for (const item of items) {
    const onEnter = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      showForItem(item, e.clientX, e.clientY);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (activeItem !== item) {
        showForItem(item, e.clientX, e.clientY);
      } else {
        positionStage(e.clientX, e.clientY);
      }
    };
    const onLeave = () => {
      if (activeItem === item) {
        hideStage();
      }
    };
    const onFocusIn = () => {
      showForItem(item);
    };
    const onFocusOut = (e: FocusEvent) => {
      const next = e.relatedTarget as Node | null;
      if (!next || !item.contains(next)) {
        if (activeItem === item) hideStage();
      }
    };

    item.addEventListener("pointerenter", onEnter);
    item.addEventListener("pointermove", onMove, { passive: true });
    item.addEventListener("pointerleave", onLeave);
    item.addEventListener("focusin", onFocusIn);
    item.addEventListener("focusout", onFocusOut);

    cleanups.push(() => {
      item.removeEventListener("pointerenter", onEnter);
      item.removeEventListener("pointermove", onMove);
      item.removeEventListener("pointerleave", onLeave);
      item.removeEventListener("focusin", onFocusIn);
      item.removeEventListener("focusout", onFocusOut);
    });
  }

  const onScroll = () => {
    if (!isVisible || !activeItem) return;
    const rect = activeItem.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      hideStage();
    }
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  cleanups.push(() => window.removeEventListener("scroll", onScroll));

  return {
    destroy() {
      destroyed = true;
      stopPaintJob();
      for (const cleanup of cleanups) cleanup();
      cleanups.length = 0;
      delete stage.dataset.v4PreviewActive;
      delete stage.dataset.v4PreviewTone;
      gsap.killTweensOf(stage);
      gsap.set(stage, { clearProps: "all" });
    },
  };
}
