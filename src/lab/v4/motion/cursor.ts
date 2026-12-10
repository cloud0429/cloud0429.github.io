/**
 * Brush-Tip Cursor & Wet-Pigment Splatter Overlay (V4.2 · Section 13.3).
 *
 * - Replaces the old text-label ring cursor with an artist's brush nib:
 *   - Writes `data-v4-cursor-loaded="true"` ("蘸色") on `#v4-cursor` when hovering interactive elements.
 *   - Removes all text-label box logic.
 *   - Gently tilts the brush tip along pointer velocity (like a real slanted oil brush).
 *   - Resilient to `#v4-cursor` markup variations (supports `.v4-cursor-tip`, `.v4-cursor-nib`,
 *     `.v4-cursor-dot`/`.v4-cursor-ring`, `<svg>`, or positioning `#v4-cursor` directly).
 * - Full-screen, non-blocking overlay canvas (`pointer-events: none`) for:
 *   - Delicate oil-paint splatters at the cursor on hovering/clicking publication & page links
 *     (color-matched to the hovered publication's pigment preset or section surface).
 *   - Subtle scroll-inertia wet-pigment margin wisps and un-dried paint edge residue when crossing
 *     section surface transitions (paper <-> ink <-> vermilion).
 *   - Zero-idle-CPU rAF loop (stops completely once droplets fade out).
 */

import gsap from "gsap";
import { PREVIEW_PALETTES, type PreviewToneName } from "../painter/paletteSampler";
import type { MotionHandle } from "./openingAndText";

export interface CursorOptions {
  reduced: boolean;
}

type CursorMode = "default" | "link" | "pub" | "canvas" | "drag";
type SurfaceName = "paper" | "ink" | "vermilion";

interface PaintDroplet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  stretch: number;
  angle: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  age: number;
  life: number;
  kind: "dab" | "wisp";
}

interface WetEdgeWash {
  edge: "top" | "bottom";
  r: number;
  g: number;
  b: number;
  alpha: number;
  age: number;
  life: number;
  seed: number;
}

const INTERACTIVE_SELECTOR =
  'a, button, [role="button"], input, summary, [data-v4-cursor-mode="link"], [data-v4-cursor-mode="pub"]';

const SURFACE_PIGMENTS: Record<SurfaceName, ReadonlyArray<readonly [number, number, number]>> = {
  paper: [
    [233, 73, 42],  // V4 Vermilion
    [186, 46, 22],  // Deep Cinnabar
    [164, 74, 43],  // Burnt Sienna
    [214, 156, 54], // Yellow Ochre
  ],
  ink: [
    [244, 96, 62],  // Bright Vermilion
    [234, 186, 84], // Sunflower Ochre
    [255, 249, 237], // Titanium Ivory
  ],
  vermilion: [
    [22, 17, 14],   // Lamp Charcoal
    [255, 249, 237], // Titanium Ivory
    [48, 34, 26],   // Warm Umber
  ],
};

function normalizeMode(value: string | undefined): CursorMode {
  if (value === "link" || value === "pub" || value === "canvas" || value === "drag") {
    return value;
  }
  return "default";
}

function normalizeSurface(value: string | undefined): SurfaceName {
  if (value === "ink" || value === "vermilion") return value;
  return "paper";
}

function normalizeTone(raw: string | undefined): PreviewToneName | null {
  if (raw === "haystacks" || raw === "apples" || raw === "venice") return raw;
  return null;
}

export function initCursor(options: CursorOptions): MotionHandle {
  if (options.reduced) {
    return { destroy: () => {} };
  }

  const fineMedia = window.matchMedia("(pointer: fine)");
  if (!fineMedia.matches) {
    return { destroy: () => {} };
  }

  const root = document.getElementById("v4-cursor");
  if (!root) {
    return { destroy: () => {} };
  }

  // Clear any legacy label element so no text-label box ever renders
  const legacyLabel = root.querySelector<HTMLElement>(".v4-cursor-label");
  if (legacyLabel) {
    legacyLabel.textContent = "";
  }

  // Detect primary brush-tip node & optional secondary lagging halo/ring inside `#v4-cursor`
  const primaryTip =
    root.querySelector<HTMLElement>(".v4-cursor-tip, .v4-cursor-nib, .v4-cursor-brush") ??
    root.querySelector<HTMLElement>(".v4-cursor-dot") ??
    (root.querySelector<SVGElement>("svg") as unknown as HTMLElement | null);
  const secondaryRing = root.querySelector<HTMLElement>(".v4-cursor-ring");
  const moveRootDirectly = !primaryTip && !secondaryRing;

  const primaryEl: HTMLElement = primaryTip ?? root;
  const animatedEls: HTMLElement[] = moveRootDirectly
    ? [root]
    : [primaryEl, ...(secondaryRing && secondaryRing !== primaryEl ? [secondaryRing] : [])];

  // ============================================================================
  // Full-screen non-blocking Paint Splatter & Wet-Pigment Overlay Canvas
  // ============================================================================
  const overlay = document.createElement("canvas");
  overlay.id = "v4-splatter-canvas";
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:94;";
  document.body.appendChild(overlay);

  const oCtx = overlay.getContext("2d", { alpha: true });
  let overlayW = window.innerWidth;
  let overlayH = window.innerHeight;
  let overlayDpr = Math.min(window.devicePixelRatio || 1, 2);

  const resizeOverlay = () => {
    overlayW = window.innerWidth;
    overlayH = window.innerHeight;
    overlayDpr = Math.min(window.devicePixelRatio || 1, 2);
    overlay.width = Math.round(overlayW * overlayDpr);
    overlay.height = Math.round(overlayH * overlayDpr);
    oCtx?.setTransform(overlayDpr, 0, 0, overlayDpr, 0, 0);
  };
  resizeOverlay();

  const droplets: PaintDroplet[] = [];
  const edgeWashes: WetEdgeWash[] = [];
  let overlayRaf: number | null = null;
  let overlayLastTs = 0;
  let destroyed = false;

  const scheduleOverlay = () => {
    if (destroyed || overlayRaf !== null || document.hidden) return;
    if (droplets.length === 0 && edgeWashes.length === 0) return;
    overlayLastTs = 0;
    overlayRaf = window.requestAnimationFrame(tickOverlay);
  };

  const stopOverlay = () => {
    if (overlayRaf !== null) {
      window.cancelAnimationFrame(overlayRaf);
      overlayRaf = null;
    }
    overlayLastTs = 0;
  };

  const pickSplatterPalette = (
    el: Element | null,
    surface: SurfaceName,
  ): ReadonlyArray<readonly [number, number, number]> => {
    const pubItem = el?.closest<HTMLElement>("[data-v4-pub-item]");
    const tone = normalizeTone(pubItem?.dataset.v4PreviewSrc);
    if (tone) {
      const spec = PREVIEW_PALETTES[tone];
      return [...spec.accents, spec.swatches[0], spec.swatches[2]];
    }
    return SURFACE_PIGMENTS[surface];
  };

  const spawnSplatter = (
    x: number,
    y: number,
    vx: number,
    vy: number,
    el: Element | null,
    surface: SurfaceName,
    intensity: "hover" | "click",
  ) => {
    if (!oCtx || destroyed || document.hidden) return;
    if (droplets.length > 96) {
      droplets.splice(0, droplets.length - 72);
    }

    const palette = pickSplatterPalette(el, surface);
    const speed = Math.hypot(vx, vy);
    const baseDir = speed > 0.8 ? Math.atan2(vy, vx) : Math.random() * Math.PI * 2;
    const count = intensity === "click" ? 7 + Math.floor(Math.random() * 5) : 4 + Math.floor(Math.random() * 4);

    // 1. Central organic wet-pigment brush dab
    const coreColor = palette[0];
    droplets.push({
      x: x + (Math.random() - 0.5) * 3,
      y: y + (Math.random() - 0.5) * 3,
      vx: Math.cos(baseDir) * (intensity === "click" ? 0.8 : 0.45),
      vy: Math.sin(baseDir) * (intensity === "click" ? 0.8 : 0.45),
      radius: intensity === "click" ? 4.2 + Math.random() * 2.2 : 2.8 + Math.random() * 1.8,
      stretch: 1.25 + Math.random() * 0.55,
      angle: baseDir + (Math.random() - 0.5) * 0.4,
      r: coreColor[0],
      g: coreColor[1],
      b: coreColor[2],
      alpha: intensity === "click" ? 0.68 : 0.54,
      age: 0,
      life: intensity === "click" ? 1850 : 1450,
      kind: "dab",
    });

    // 2. Satellite paint droplets flung along entry velocity + organic scatter
    for (let i = 0; i < count; i++) {
      const c = palette[Math.floor(Math.random() * palette.length)];
      const spread = (Math.random() - 0.5) * (intensity === "click" ? Math.PI * 1.8 : 1.7);
      const ang = baseDir + spread;
      const launch =
        (intensity === "click" ? 2.4 + Math.random() * 4.4 : 1.5 + Math.random() * 3.1) +
        Math.min(2.2, speed * 0.1);
      droplets.push({
        x: x + Math.cos(ang) * (2 + Math.random() * 5),
        y: y + Math.sin(ang) * (2 + Math.random() * 5),
        vx: Math.cos(ang) * launch,
        vy: Math.sin(ang) * launch,
        radius: 1.0 + Math.random() * (intensity === "click" ? 2.6 : 2.0),
        stretch: 1.15 + Math.random() * 0.95,
        angle: ang,
        r: c[0],
        g: c[1],
        b: c[2],
        alpha: 0.46 + Math.random() * 0.34,
        age: 0,
        life: 1150 + Math.random() * 850,
        kind: "dab",
      });
    }

    scheduleOverlay();
  };

  // Creative enhancement #7a: Subtle scroll-inertia dry-brush margin wisps (never obscures body copy)
  const spawnScrollWake = (scrollDelta: number, surface: SurfaceName) => {
    if (!oCtx || destroyed || document.hidden) return;
    if (droplets.length > 72) return;
    const absDelta = Math.abs(scrollDelta);
    if (absDelta < 22) return;

    const palette = SURFACE_PIGMENTS[surface];
    const c = palette[Math.floor(Math.random() * palette.length)];
    const onLeft = Math.random() < 0.5;
    const marginW = Math.max(24, Math.min(72, overlayW * 0.045));
    const x = onLeft ? 10 + Math.random() * marginW : overlayW - 10 - Math.random() * marginW;
    const y = overlayH * (0.18 + Math.random() * 0.64);
    const dirY = scrollDelta > 0 ? -1 : 1;

    droplets.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 0.45,
      vy: dirY * Math.min(5.2, 1.4 + absDelta * 0.04),
      radius: 1.4 + Math.random() * 1.9,
      stretch: 2.2 + Math.random() * 2.4,
      angle: Math.PI * 0.5 + (Math.random() - 0.5) * 0.22,
      r: c[0],
      g: c[1],
      b: c[2],
      alpha: 0.26 + Math.random() * 0.2,
      age: 0,
      life: 720 + Math.random() * 480,
      kind: "wisp",
    });
    scheduleOverlay();
  };

  // Creative enhancement #7b: Un-dried wet pigment residue along viewport edge on section surface switch
  const spawnSectionWetResidue = (surface: SurfaceName, scrollingDown: boolean) => {
    if (!oCtx || destroyed || document.hidden) return;
    const palette = SURFACE_PIGMENTS[surface];
    const c = palette[0];
    edgeWashes.push({
      edge: scrollingDown ? "bottom" : "top",
      r: c[0],
      g: c[1],
      b: c[2],
      alpha: surface === "paper" ? 0.14 : 0.19,
      age: 0,
      life: 1050,
      seed: Math.random() * 100,
    });
    if (edgeWashes.length > 3) edgeWashes.shift();
    scheduleOverlay();
  };

  const tickOverlay = (ts: number) => {
    overlayRaf = null;
    if (destroyed || !oCtx || document.hidden) return;

    const dt = overlayLastTs ? Math.min(48, Math.max(4, ts - overlayLastTs)) : 16.67;
    overlayLastTs = ts;
    const stepScale = dt / 16.67;

    oCtx.clearRect(0, 0, overlayW, overlayH);

    // 1. Render un-dried section-transition pigment washes
    for (let i = edgeWashes.length - 1; i >= 0; i--) {
      const w = edgeWashes[i];
      w.age += dt;
      if (w.age >= w.life) {
        edgeWashes.splice(i, 1);
        continue;
      }
      const p = w.age / w.life;
      // Quick brush contact, slow organic drying fade
      const env = p < 0.18 ? p / 0.18 : Math.pow(1 - (p - 0.18) / 0.82, 1.7);
      const a = w.alpha * env;
      const bandH = 34;
      const y0 = w.edge === "top" ? 0 : overlayH - bandH;
      const grad = oCtx.createLinearGradient(0, w.edge === "top" ? 0 : overlayH, 0, w.edge === "top" ? bandH : overlayH - bandH);
      grad.addColorStop(0, `rgba(${w.r}, ${w.g}, ${w.b}, ${a.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(${w.r}, ${w.g}, ${w.b}, ${(a * 0.35).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${w.r}, ${w.g}, ${w.b}, 0)`);
      oCtx.fillStyle = grad;
      oCtx.fillRect(0, y0, overlayW, bandH);

      // Two subtle feathered dry-brush streaks inside the wet edge
      oCtx.strokeStyle = `rgba(${w.r}, ${w.g}, ${w.b}, ${(a * 1.15).toFixed(3)})`;
      oCtx.lineCap = "round";
      oCtx.lineWidth = 2.2;
      const sy = w.edge === "top" ? 4.5 : overlayH - 4.5;
      const sx = overlayW * (0.08 + (w.seed % 17) * 0.01);
      const ex = overlayW * (0.46 + (w.seed % 23) * 0.015);
      oCtx.beginPath();
      oCtx.moveTo(sx, sy);
      oCtx.quadraticCurveTo((sx + ex) * 0.5, sy + (w.edge === "top" ? 3 : -3), ex, sy);
      oCtx.stroke();
    }

    // 2. Render & advance oil paint splatters and scroll-inertia wisps
    for (let i = droplets.length - 1; i >= 0; i--) {
      const d = droplets[i];
      d.age += dt;
      if (d.age >= d.life) {
        droplets.splice(i, 1);
        continue;
      }

      const drag = d.kind === "wisp" ? Math.pow(0.92, stepScale) : Math.pow(0.84, stepScale);
      d.x += d.vx * stepScale;
      d.y += d.vy * stepScale;
      d.vx *= drag;
      d.vy *= drag;

      const t = d.age / d.life;
      // Hold full opacity briefly while settling on paper, then dissolve smoothly
      const fade = t < 0.32 ? 1 : Math.pow(1 - (t - 0.32) / 0.68, 1.55);
      const curA = d.alpha * fade;
      if (curA <= 0.008) continue;

      oCtx.save();
      oCtx.translate(d.x, d.y);
      oCtx.rotate(d.angle);
      oCtx.beginPath();
      oCtx.ellipse(0, 0, d.radius * d.stretch, d.radius, 0, 0, Math.PI * 2);
      oCtx.fillStyle = `rgba(${d.r}, ${d.g}, ${d.b}, ${curA.toFixed(3)})`;
      oCtx.fill();

      // Tiny wet-paint specular glint on larger dabs
      if (d.kind === "dab" && d.radius > 2.3) {
        oCtx.beginPath();
        oCtx.ellipse(-d.radius * 0.28, -d.radius * 0.22, d.radius * 0.36, d.radius * 0.2, 0, 0, Math.PI * 2);
        oCtx.fillStyle = `rgba(255, 249, 237, ${(curA * 0.4).toFixed(3)})`;
        oCtx.fill();
      }
      oCtx.restore();
    }

    if (droplets.length > 0 || edgeWashes.length > 0) {
      overlayRaf = window.requestAnimationFrame(tickOverlay);
    } else {
      oCtx.clearRect(0, 0, overlayW, overlayH);
    }
  };

  // ============================================================================
  // Brush-Tip Cursor State Machine
  // ============================================================================
  let visible = false;
  let active = true;
  let lastClientX = -100;
  let lastClientY = -100;
  let lastMoveVx = 0;
  let lastMoveVy = 0;
  let currentMode: CursorMode = "default";
  let currentLoaded = false;
  let currentSurface: SurfaceName = "paper";
  let lastSplatteredLink: Element | null = null;
  let lastSplatterTime = 0;
  let lastScrollY = window.scrollY;
  let lastScrollSurface: SurfaceName = "paper";

  gsap.set(animatedEls, { xPercent: -50, yPercent: -50, x: -100, y: -100 });
  gsap.set(root, { opacity: 0 });

  root.dataset.v4CursorMode = currentMode;
  root.dataset.v4CursorLoaded = "false";
  root.dataset.v4CursorSurface = currentSurface;
  root.dataset.v4CursorVisible = "false";
  root.dataset.v4CursorPressed = "false";

  const tipX = gsap.quickTo(primaryEl, "x", { duration: 0.06, ease: "power2.out" });
  const tipY = gsap.quickTo(primaryEl, "y", { duration: 0.06, ease: "power2.out" });
  const tipRot = gsap.quickTo(primaryEl, "rotation", { duration: 0.24, ease: "power3.out" });
  const ringX =
    secondaryRing && secondaryRing !== primaryEl
      ? gsap.quickTo(secondaryRing, "x", { duration: 0.2, ease: "power3.out" })
      : null;
  const ringY =
    secondaryRing && secondaryRing !== primaryEl
      ? gsap.quickTo(secondaryRing, "y", { duration: 0.2, ease: "power3.out" })
      : null;

  document.body.classList.add("v4-has-cursor");

  const setVisible = (next: boolean) => {
    if (visible === next) return;
    visible = next;
    root.dataset.v4CursorVisible = next ? "true" : "false";
    gsap.to(root, {
      opacity: next ? 1 : 0,
      duration: next ? 0.16 : 0.14,
      ease: "power2.out",
      overwrite: "auto",
    });
  };

  const inspectTarget = (target: EventTarget | null, allowHoverSplatter = false) => {
    const el = target instanceof Element ? target : null;
    if (!el) return;

    // 1. Surface polarity from nearest [data-v4-theme-surface]
    const surfaceHost = el.closest<HTMLElement>("[data-v4-theme-surface]");
    const nextSurface = normalizeSurface(surfaceHost?.dataset.v4ThemeSurface);
    if (nextSurface !== currentSurface) {
      currentSurface = nextSurface;
      root.dataset.v4CursorSurface = nextSurface;
    }

    // 2. Interactive "dip into paint" loaded state (`data-v4-cursor-loaded="true"`)
    const interactiveEl = el.closest(INTERACTIVE_SELECTOR);
    const modeHost = el.closest<HTMLElement>("[data-v4-cursor-mode]");
    let nextMode: CursorMode = "default";

    if (modeHost) {
      nextMode = normalizeMode(modeHost.dataset.v4CursorMode);
    } else if (interactiveEl) {
      nextMode = "link";
    }

    const nextLoaded = Boolean(interactiveEl) || nextMode === "link" || nextMode === "pub";

    if (nextMode !== currentMode) {
      currentMode = nextMode;
      root.dataset.v4CursorMode = nextMode;
    }
    if (nextLoaded !== currentLoaded) {
      currentLoaded = nextLoaded;
      root.dataset.v4CursorLoaded = nextLoaded ? "true" : "false";
    }

    // 3. Splatter a small drop of pigment when entering a link (especially publication PDF/code/project links)
    const linkEl = el.closest("a");
    if (allowHoverSplatter && linkEl && linkEl !== lastSplatteredLink) {
      const now = performance.now();
      if (now - lastSplatterTime > 110 && lastClientX >= 0 && lastClientY >= 0) {
        lastSplatterTime = now;
        lastSplatteredLink = linkEl;
        spawnSplatter(
          lastClientX,
          lastClientY,
          lastMoveVx,
          lastMoveVy,
          linkEl,
          currentSurface,
          "hover",
        );
      }
    } else if (!linkEl) {
      lastSplatteredLink = null;
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!active || e.pointerType === "touch") return;
    const vx = lastClientX >= 0 ? e.clientX - lastClientX : 0;
    const vy = lastClientY >= 0 ? e.clientY - lastClientY : 0;
    lastMoveVx = vx;
    lastMoveVy = vy;
    lastClientX = e.clientX;
    lastClientY = e.clientY;

    if (!document.body.classList.contains("v4-has-cursor")) {
      document.body.classList.add("v4-has-cursor");
    }

    root.style.setProperty("--v4-cursor-x", `${e.clientX}px`);
    root.style.setProperty("--v4-cursor-y", `${e.clientY}px`);

    if (!visible) {
      gsap.set(animatedEls, { x: e.clientX, y: e.clientY });
      setVisible(true);
    } else {
      tipX(e.clientX);
      tipY(e.clientY);
      ringX?.(e.clientX);
      ringY?.(e.clientY);
      // Subtle calligraphic wrist tilt proportional to horizontal stroke motion
      const tilt = Math.max(-16, Math.min(16, vx * 0.55));
      tipRot(tilt);
    }

    inspectTarget(e.target, true);
  };

  const onPointerOver = (e: PointerEvent) => {
    if (!active || e.pointerType === "touch") return;
    inspectTarget(e.target, true);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (!active || e.pointerType === "touch") return;
    root.dataset.v4CursorPressed = "true";
    gsap.to(primaryEl, { scale: 0.86, duration: 0.12, ease: "power2.out", overwrite: "auto" });

    const el = e.target instanceof Element ? e.target : null;
    if (el?.closest('a, button, [role="button"], [data-v4-pub-item]')) {
      spawnSplatter(e.clientX, e.clientY, lastMoveVx, lastMoveVy, el, currentSurface, "click");
    }
  };

  const onPointerUp = () => {
    root.dataset.v4CursorPressed = "false";
    gsap.to(primaryEl, { scale: 1, duration: 0.2, ease: "power3.out", overwrite: "auto" });
  };

  const onScroll = () => {
    if (!active) return;
    const curY = window.scrollY;
    const delta = curY - lastScrollY;
    lastScrollY = curY;

    if (visible && lastClientX >= 0 && lastClientY >= 0) {
      const under = document.elementFromPoint(lastClientX, lastClientY);
      if (under) inspectTarget(under, false);
    }

    // Detect center-viewport surface for section-crossing wet residue & scroll-inertia margin wisps
    const midEl = document.elementFromPoint(overlayW * 0.5, overlayH * 0.5);
    const midSurface = normalizeSurface(
      midEl?.closest<HTMLElement>("[data-v4-theme-surface]")?.dataset.v4ThemeSurface,
    );
    if (midSurface !== lastScrollSurface) {
      lastScrollSurface = midSurface;
      spawnSectionWetResidue(midSurface, delta >= 0);
    }
    if (Math.abs(delta) >= 22 && Math.random() < 0.45) {
      spawnScrollWake(delta, midSurface);
    }
  };

  const onFineChange = () => {
    active = fineMedia.matches;
    if (!active) {
      setVisible(false);
      document.body.classList.remove("v4-has-cursor");
    }
  };

  const onVisibilityChange = () => {
    if (document.hidden) {
      stopOverlay();
    } else if (droplets.length > 0 || edgeWashes.length > 0) {
      scheduleOverlay();
    }
  };

  const onMouseLeave = () => setVisible(false);
  const onBlur = () => setVisible(false);

  const onKeyDown = (e: KeyboardEvent) => {
    if (
      e.key === "Tab" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowUp" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight" ||
      e.key === "Escape"
    ) {
      setVisible(false);
      document.body.classList.remove("v4-has-cursor");
    }
  };

  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.addEventListener("pointerover", onPointerOver, { passive: true });
  window.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("pointerup", onPointerUp, { passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", resizeOverlay, { passive: true });
  fineMedia.addEventListener("change", onFineChange);
  document.addEventListener("visibilitychange", onVisibilityChange);
  document.documentElement.addEventListener("mouseleave", onMouseLeave);
  window.addEventListener("blur", onBlur);
  window.addEventListener("keydown", onKeyDown);

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopOverlay();
      droplets.length = 0;
      edgeWashes.length = 0;
      overlay.remove();

      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerover", onPointerOver);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", resizeOverlay);
      fineMedia.removeEventListener("change", onFineChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.documentElement.removeEventListener("mouseleave", onMouseLeave);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown);

      document.body.classList.remove("v4-has-cursor");
      gsap.killTweensOf([root, ...animatedEls]);
      gsap.set([root, ...animatedEls], { clearProps: "all" });
      root.style.removeProperty("--v4-cursor-x");
      root.style.removeProperty("--v4-cursor-y");
      delete root.dataset.v4CursorMode;
      delete root.dataset.v4CursorLoaded;
      delete root.dataset.v4CursorSurface;
      delete root.dataset.v4CursorVisible;
      delete root.dataset.v4CursorPressed;
      if (legacyLabel) legacyLabel.textContent = "";
    },
  };
}
