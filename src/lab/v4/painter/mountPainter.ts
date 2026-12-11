/**
 * V4.4 Painter Mount & Scroll-Driven Seasonal Scene + Vignette Orchestrator.
 *
 * Scans `[data-v4-painter]` containers and mounts Canvas 2D BrushEngines:
 * - `[data-v4-painter="scene"][data-v4-scene="spring-hero|summer-bamboo|summer-kiyomizu|autumn-maple|winter-fuji"]`:
 *   - Loads seasonal AIC CC0 Ukiyo-e offscreen palette images from `src/lab/v4/data/ukiyoe.ts`
 *     and mixes them with Section 14.5 Japanese traditional colors (`WA_COLORS`).
 *   - Shares ONE rasterized `SvgSceneGuideSource` across the three depth layers
 *     (`[data-v4-layer="far|mid|near"]`) for crisp Ukiyo-e bokashi + impasto + calligraphic sumi outlines.
 *   - `spring-hero` immediately paints a ~30% underpainting draft on load, then ScrollTrigger
 *     advances progress monotonically `0.30 -> 1.0` (only paints, never erases).
 *   - `summer-bamboo`, `summer-kiyomizu`, `autumn-maple`, `winter-fuji` paint accumulatively on scroll.
 * - `[data-v4-painter="vignette"][data-v4-vignette="maple-1..4"]` (Section 15.1 & 15.4):
 *   - Paints four distinct red-maple brushwork vignettes harmonized with `autumn-maple`
 *     for the charcoal exhibition cards, advancing accumulatively as the gallery scrolls.
 * - `[data-v4-painter="heading"]`:
 *   - Preserves `TextMaskGuideSource` for chapter headings & numbers (Section 13.2).
 * - Exposes mounted scene/vignette handles via `PainterController` so `motion/seasonInteractions.ts`
 *   can drive cursor-as-paintbrush, bamboo sway, maple shake/click, winter melt, and card ripple.
 * - Full `prefers-reduced-motion` and no-JS `.v4-painter-fallback` preservation.
 */

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { paletteFor } from "../data/ukiyoe";
import {
  getSceneDefinition,
  getVignetteDefinition,
  type SceneDefinition,
  type SceneId,
  type VignetteId,
} from "../scenes";
import { BrushEngine, type BrushPreset, type GuideFactory } from "./brushEngine";
import { parseFocus } from "./flowField";
import {
  AbstractFlowGuideSource,
  ImageGuideSource,
  TextMaskGuideSource,
  loadPainterFont,
  type GuideKind,
  type PainterTheme,
} from "./guideSources";
import { PaletteSampler } from "./paletteSampler";
import { SvgSceneGuideSource } from "./svgGuideSource";

export interface MountedSceneHandle {
  readonly id: SceneId;
  readonly scene: SceneDefinition;
  readonly container: HTMLElement;
  readonly farLayer: HTMLElement | null;
  readonly midLayer: HTMLElement | null;
  readonly nearLayer: HTMLElement | null;
  readonly farEngine: BrushEngine | null;
  readonly midEngine: BrushEngine | null;
  readonly nearEngine: BrushEngine | null;
  readonly engines: readonly BrushEngine[];
  getGuide: () => SvgSceneGuideSource | null;
  getOverallProgress: () => number;
  subscribeStrokes: (cb: () => void) => () => void;
}

export interface MountedVignetteHandle {
  readonly id: VignetteId;
  readonly container: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly engine: BrushEngine;
  subscribeStrokes: (cb: () => void) => () => void;
}

export interface MountPainterOptions {
  reduced: boolean;
  /** If true, hero draft waits for explicit `startHero()` call from opening choreography */
  deferHeroStart?: boolean;
  /** Invoked when a scene finishes async asset load & mounts its engines */
  onSceneReady?: (handle: MountedSceneHandle) => void;
  /** Invoked when an autumn maple vignette finishes async load & mounts its engine */
  onVignetteReady?: (handle: MountedVignetteHandle) => void;
}

export interface PainterController {
  startHero: () => void;
  getMountedScenes: () => readonly MountedSceneHandle[];
  getMountedVignettes: () => readonly MountedVignetteHandle[];
  destroy: () => void;
}

const DEFAULT_SOURCES: Record<string, { srcs: string[]; focus: [number, number] }> = {
  heading: {
    srcs: [
      "/lab/v4/ukiyoe/spring-fuji-shower.webp",
      "/lab/v4/ukiyoe/autumn-maple-harunobu.webp",
    ],
    focus: [0.5, 0.5],
  },
  abstract: {
    srcs: [
      "/lab/v4/ukiyoe/spring-plum-kameido.webp",
      "/lab/v4/ukiyoe/summer-mishima-mist.webp",
    ],
    focus: [0.5, 0.5],
  },
};

const HERO_DRAFT_PROGRESS = 0.30;
const HERO_DRAFT_DURATION_MS = 1600;

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

function shouldSkipForLowPower(isCoarseOrSmall: boolean): boolean {
  const nav = navigator as Navigator & { connection?: NetworkInfoLike };
  if (nav.connection?.saveData) return true;
  if (
    isCoarseOrSmall &&
    (nav.connection?.effectiveType === "slow-2g" || nav.connection?.effectiveType === "2g")
  ) {
    return true;
  }
  return false;
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

function loadImageCached(src: string): Promise<HTMLImageElement | null> {
  const existing = imageCache.get(src);
  if (existing) return existing;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
  imageCache.set(src, p);
  return p;
}

/**
 * Let the browser render a frame between heavy painter setup steps (~15 ms each).
 * `scheduler.yield()` is not enough: its continuations run back to back before the next
 * render, so several steps still landed in one 80 ms frame. Waiting for the next animation
 * frame, then a macrotask, guarantees a paint between steps.
 */
function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => setTimeout(resolve, 0));
  });
}

// PaletteSampler is immutable once built, so every painting of one season can share it
// instead of re-reading the same reference prints (each read costs ~15 ms of getImageData).
const paletteCache = new Map<string, PaletteSampler>();

function seasonPaletteCached(
  season: Parameters<typeof PaletteSampler.fromSeasonImages>[0],
  images: HTMLImageElement[],
  maxSwatches: number,
): PaletteSampler {
  const key = `${season}|${maxSwatches}|${images.map((img) => img.src).join(",")}`;
  let palette = paletteCache.get(key);
  if (!palette) {
    palette = PaletteSampler.fromSeasonImages(season, images, maxSwatches);
    paletteCache.set(key, palette);
  }
  return palette;
}

function resolveGuideKind(container: HTMLElement, role: string): GuideKind {
  if (role === "scene" || role === "vignette" || container.dataset.v4Scene || container.dataset.v4Vignette) {
    return "svg";
  }
  const explicit = container.dataset.v4PainterGuide;
  if (explicit === "svg" || explicit === "text" || explicit === "image" || explicit === "abstract") {
    return explicit;
  }
  if (role === "heading" || container.dataset.v4PainterText) {
    return "text";
  }
  return "abstract";
}

function resolveTheme(container: HTMLElement): PainterTheme {
  const explicit = container.dataset.v4PainterTheme;
  if (explicit === "light" || explicit === "dark") return explicit;
  const surface =
    container.dataset.v4ThemeSurface ??
    container.closest<HTMLElement>("[data-v4-theme-surface]")?.dataset.v4ThemeSurface;
  return surface === "ink" ? "dark" : "light";
}

function resolveTextAlign(container: HTMLElement): "left" | "center" | "right" {
  const explicit = container.dataset.v4PainterAlign;
  if (explicit === "left" || explicit === "center" || explicit === "right") return explicit;
  const heading = container.querySelector<HTMLElement>("h1, h2, h3, span");
  const ta = window.getComputedStyle(heading ?? container).textAlign;
  if (ta === "center") return "center";
  if (ta === "right" || ta === "end") return "right";
  return "left";
}

function parseSourceUrls(raw: string | undefined, defaults: string[]): string[] {
  if (!raw || !raw.trim()) return defaults;
  const parsed = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parsed.length === 0) return defaults;
  if (parsed.length === 1 && defaults.length > 1) {
    const merged = [parsed[0]];
    for (const d of defaults) {
      if (!merged.includes(d)) merged.push(d);
    }
    return merged;
  }
  return parsed;
}

function isNumericChapterText(text: string): boolean {
  return /^\d{1,3}$/.test(text.trim());
}

export function mountPainters(options: MountPainterOptions): PainterController {
  const mountedEngines: BrushEngine[] = [];
  const mountedScenes: MountedSceneHandle[] = [];
  const mountedVignettes: MountedVignetteHandle[] = [];
  const heroDraftStarters: Array<() => void> = [];
  const cleanups: Array<() => void> = [];
  const triggers: ScrollTrigger[] = [];
  let destroyed = false;
  let heroStartRequested = !options.deferHeroStart;

  const containers = Array.from(document.querySelectorAll<HTMLElement>("[data-v4-painter]"));
  if (containers.length === 0) {
    return {
      startHero: () => {},
      getMountedScenes: () => mountedScenes,
      getMountedVignettes: () => mountedVignettes,
      destroy: () => {},
    };
  }

  const isCoarsePointer = window.matchMedia("(pointer: coarse)").matches;
  const isSmallScreen = window.matchMedia("(max-width: 767px)").matches;
  const isFinePointer = window.matchMedia("(pointer: fine)").matches;
  const mobileFastMode = isCoarsePointer || isSmallScreen;
  const skipAllAnimation = options.reduced || shouldSkipForLowPower(mobileFastMode);

  // Under prefers-reduced-motion: leave static .v4-painter-fallback images & accessible headings fully visible
  if (skipAllAnimation) {
    for (const container of containers) {
      container.removeAttribute("data-v4-painter-active");
      container.style.setProperty("--v4-paint-progress", "1");
    }
    return {
      startHero: () => {},
      getMountedScenes: () => mountedScenes,
      getMountedVignettes: () => mountedVignettes,
      destroy: () => {},
    };
  }

  let headingIndex = 0;
  let vignetteIndex = 0;

  const mountVignetteContainer = (container: HTMLElement, vigDef: SceneDefinition, index: number) => {
    const canvas = container.querySelector<HTMLCanvasElement>("canvas");
    if (!canvas) return;

    const seasonUrls = paletteFor("autumn");
    container.style.setProperty("--v4-paint-progress", "0");

    void Promise.all(seasonUrls.map((url) => loadImageCached(url))).then(async (list) => {
      if (destroyed) return;
      const images = list.filter((img): img is HTMLImageElement => img !== null);
      const palette = seasonPaletteCached("autumn", images, 16);
      await yieldToMain();
      if (destroyed) return;

      // Pre-build the guide off the critical frame, at the size BrushEngine will measure.
      const rect = container.getBoundingClientRect();
      const guideW = Math.max(48, Math.round(rect.width || canvas.clientWidth || 400));
      const guideH = Math.max(32, Math.round(rect.height || canvas.clientHeight || 160));
      const prebuiltGuide = await SvgSceneGuideSource.createAsync(
        { scene: vigDef, width: guideW, height: guideH, palette, seed: vigDef.seed, theme: vigDef.theme },
        yieldToMain,
      );
      if (destroyed) return;

      const strokeListeners = new Set<() => void>();
      const emitStrokes = () => {
        for (const cb of strokeListeners) cb();
      };

      const totalStrokes =
        vigDef.strokeCounts.far + vigDef.strokeCounts.mid + vigDef.strokeCounts.near;

      try {
        const engine = new BrushEngine({
          canvas,
          container,
          preset: "vignette",
          layerMode: "combined",
          driveMode: "scroll",
          statsKey: vigDef.id,
          createGuide: (w, h, seed) =>
            new SvgSceneGuideSource({
              scene: vigDef,
              width: w,
              height: h,
              palette,
              seed,
              theme: vigDef.theme,
            }),
          sharedGuide: prebuiltGuide,
          targetStrokesOverride: mobileFastMode ? Math.round(totalStrokes * 0.55) : totalStrokes,
          mobileFastMode,
          interactive: false,
          seed: vigDef.seed,
          onFirstFrame: () => {
            if (!destroyed) container.setAttribute("data-v4-painter-active", "true");
          },
          onStrokesPainted: emitStrokes,
        });

        mountedEngines.push(engine);

        const handle: MountedVignetteHandle = {
          id: vigDef.id as VignetteId,
          container,
          canvas,
          engine,
          subscribeStrokes(cb) {
            strokeListeners.add(cb);
            return () => strokeListeners.delete(cb);
          },
        };
        mountedVignettes.push(handle);
        options.onVignetteReady?.(handle);

        const hSection = container.closest<HTMLElement>("[data-v4-hscroll-section]");
        if (hSection) {
          // Inside the pinned horizontal exhibition track: paint smoothly as each card scrolls into view
          const cardStart = Math.max(0, (index - 0.5) * 0.18);
          const cardEnd = Math.min(0.95, cardStart + 0.34);

          const st = ScrollTrigger.create({
            trigger: hSection,
            start: "top 88%",
            end: () => `+=${Math.max(window.innerHeight * 2.2, hSection.scrollWidth)}`,
            onEnter() {
              if (destroyed) return;
              if (index <= 1) {
                engine.startDraft(0.36, 720);
              } else {
                engine.setTargetProgress(0.24);
              }
            },
            onUpdate() {
              if (destroyed) return;
              const rawHProg = parseFloat(
                hSection.style.getPropertyValue("--v4-hscroll-progress") || "0",
              );
              const rect = container.getBoundingClientRect();
              const inHorizontalView = rect.left < window.innerWidth * 1.15 && rect.right > -80;
              if (inHorizontalView) {
                const viewRatio = Math.max(
                  0,
                  Math.min(1, (window.innerWidth * 1.08 - rect.left) / (window.innerWidth * 0.72)),
                );
                const hRatio =
                  cardEnd > cardStart
                    ? Math.max(0, Math.min(1, (rawHProg - cardStart) / (cardEnd - cardStart)))
                    : 1;
                const combined = Math.max(0.34, viewRatio, hRatio);
                engine.setTargetProgress(combined);
              }
            },
          });
          triggers.push(st);

          // Immediate check if already visible
          const rect = container.getBoundingClientRect();
          if (rect.top < window.innerHeight * 0.95 && rect.left < window.innerWidth * 1.1) {
            engine.startDraft(index <= 1 ? 0.52 : 0.32, 680);
          }
        } else {
          // Standalone card / test page: standard vertical ScrollTrigger
          const st = ScrollTrigger.create({
            trigger: container,
            start: "top 95%",
            end: "center 42%",
            onEnter() {
              if (!destroyed) engine.startDraft(0.35, 650);
            },
            onUpdate(self) {
              if (!destroyed && self.progress > 0) {
                engine.setTargetProgress(0.35 + self.progress * 0.65);
              }
            },
          });
          triggers.push(st);
          if (container.getBoundingClientRect().top < window.innerHeight * 0.95) {
            engine.startDraft(0.42, 650);
          }
        }
      } catch {
        container.removeAttribute("data-v4-painter-active");
      }
    });
  };

  const mountSceneContainer = (container: HTMLElement, sceneDef: SceneDefinition) => {
    const isSpringHero = sceneDef.id === "spring-hero";
    const theme = sceneDef.theme;
    const seasonUrls = paletteFor(sceneDef.season);
    const sourceUrls = container.dataset.v4PaletteSrc
      ? parseSourceUrls(container.dataset.v4PaletteSrc, seasonUrls)
      : seasonUrls;

    container.style.setProperty("--v4-paint-progress", "0");

    const imagesPromise = Promise.all(sourceUrls.map((url) => loadImageCached(url))).then((list) =>
      list.filter((img): img is HTMLImageElement => img !== null),
    );

    void imagesPromise.then(async (images) => {
      if (destroyed) return;

      const palette = seasonPaletteCached(sceneDef.season, images, 18);

      const createSceneGuide: GuideFactory = (w, h, seed) =>
        new SvgSceneGuideSource({
          scene: sceneDef,
          width: w,
          height: h,
          palette,
          seed,
          theme,
        });

      const markActive = () => {
        if (!destroyed) {
          container.setAttribute("data-v4-painter-active", "true");
        }
      };

      const strokeListeners = new Set<() => void>();
      const emitStrokes = () => {
        for (const cb of strokeListeners) cb();
      };

      const bindScrollForEngines = (engines: BrushEngine[]) => {
        if (isSpringHero) {
          const startDraft = () => {
            if (destroyed) return;
            for (const eng of engines) {
              eng.startDraft(HERO_DRAFT_PROGRESS, HERO_DRAFT_DURATION_MS);
            }
          };
          heroDraftStarters.push(startDraft);

          const heroSection =
            container.closest<HTMLElement>("[data-v4-season], section") ?? container;
          const st = ScrollTrigger.create({
            trigger: heroSection,
            start: "top top",
            end: "bottom 32%",
            onUpdate(self) {
              if (destroyed) return;
              const nextTarget = HERO_DRAFT_PROGRESS + self.progress * (1 - HERO_DRAFT_PROGRESS);
              for (const eng of engines) {
                eng.setTargetProgress(nextTarget);
              }
            },
          });
          triggers.push(st);

          if (heroStartRequested) {
            startDraft();
          }
          if (st.progress > 0.01) {
            const initialTarget = HERO_DRAFT_PROGRESS + st.progress * (1 - HERO_DRAFT_PROGRESS);
            for (const eng of engines) {
              eng.setTargetProgress(initialTarget);
            }
          }
          return;
        }

        // Summer, Autumn, Winter scenes: scroll-driven accumulative painting (only paint, never erase)
        const hScrollSection = container.closest<HTMLElement>("[data-v4-hscroll-section]");
        const seasonSection =
          hScrollSection ??
          container.closest<HTMLElement>("[data-v4-season], section, footer") ??
          container;

        const isSummerSidebar = sceneDef.id === "summer-bamboo";
        const isAutumnFrieze = sceneDef.id === "autumn-maple";
        const isWinterBottom = sceneDef.id === "winter-fuji" || sceneDef.id === "winter-otaru";
        const initialKick = 0.2;

        // V4.8 pacing: a scene inside [data-v4-pace] stays sticky on screen while the
        // taller pace wrapper scrolls past, so the painting completes in place.
        const pace = container.closest<HTMLElement>("[data-v4-pace]");
        const pacedOnScreen =
          pace !== null &&
          window.matchMedia("(min-width: 1024px) and (prefers-reduced-motion: no-preference)").matches;

        const st = ScrollTrigger.create({
          trigger: pacedOnScreen ? pace : isAutumnFrieze && hScrollSection ? hScrollSection : container,
          start: pacedOnScreen ? "top 75%" : isWinterBottom ? "top 96%" : "top 94%",
          end: pacedOnScreen
            ? "bottom bottom"
            : isAutumnFrieze
            ? "top 8%"
            : isSummerSidebar
              ? "bottom 72%"
              : isWinterBottom
                ? "bottom 96%"
                : "center 34%",
          onEnter() {
            if (destroyed) return;
            for (const eng of engines) {
              eng.setTargetProgress(initialKick);
            }
          },
          onUpdate(self) {
            if (destroyed || self.progress <= 0) return;
            const nextTarget = initialKick + self.progress * (1 - initialKick);
            for (const eng of engines) {
              eng.setTargetProgress(nextTarget);
            }
          },
        });
        triggers.push(st);

        // If already scrolled past / inside viewport on mount, catch up smoothly
        if (st.progress > 0) {
          const nextTarget = initialKick + st.progress * (1 - initialKick);
          for (const eng of engines) {
            eng.setTargetProgress(nextTarget);
          }
        } else if (seasonSection.getBoundingClientRect().top < window.innerHeight * 0.92) {
          for (const eng of engines) {
            eng.setTargetProgress(initialKick);
          }
        }
      };

      try {
        const farLayer = container.querySelector<HTMLElement>('[data-v4-layer="far"]');
        const midLayer = container.querySelector<HTMLElement>('[data-v4-layer="mid"]');
        const nearLayer = container.querySelector<HTMLElement>('[data-v4-layer="near"]');

        const farCanvas = farLayer?.querySelector<HTMLCanvasElement>("canvas") ?? null;
        const midCanvas = midLayer?.querySelector<HTMLCanvasElement>("canvas") ?? null;
        const nearCanvas = nearLayer?.querySelector<HTMLCanvasElement>("canvas") ?? null;

        if (farLayer && midLayer && nearLayer && farCanvas && midCanvas && nearCanvas) {
          const midW = Math.max(64, Math.round(midLayer.clientWidth || container.clientWidth || 1200));
          const midH = Math.max(64, Math.round(midLayer.clientHeight || container.clientHeight || 680));
          await yieldToMain();
          if (destroyed) return;
          let currentSharedGuide = await SvgSceneGuideSource.createAsync(
            { scene: sceneDef, width: midW, height: midH, palette, seed: sceneDef.seed, theme },
            yieldToMain,
          );
          if (destroyed) return;

          const farOffsetX = midLayer.offsetLeft - farLayer.offsetLeft;
          const farOffsetY = midLayer.offsetTop - farLayer.offsetTop;
          const nearOffsetX = midLayer.offsetLeft - nearLayer.offsetLeft;
          const nearOffsetY = midLayer.offsetTop - nearLayer.offsetTop;

          // Note: interactive=false on BrushEngine itself because V4.4 `motion/seasonInteractions.ts`
          // handles unified cursor-as-paintbrush (accelerating incomplete regions + subtle wet-paint drag trail
          // on completed regions without permanently smudging completed artwork).
          const farEngine = new BrushEngine({
            canvas: farCanvas,
            container,
            sizeElement: farLayer,
            preset: "scene",
            layerMode: "far",
            driveMode: "scroll",
            statsKey: `${sceneDef.id}-far`,
            createGuide: createSceneGuide,
            sharedGuide: currentSharedGuide,
            guideOffsetX: farOffsetX,
            guideOffsetY: farOffsetY,
            externalResize: true,
            targetStrokesOverride: mobileFastMode
              ? Math.round(sceneDef.strokeCounts.far * 0.5)
              : sceneDef.strokeCounts.far,
            mobileFastMode,
            interactive: false,
            seed: sceneDef.seed,
            onFirstFrame: markActive,
            onStrokesPainted: emitStrokes,
          });
          await yieldToMain();

          const midEngine = new BrushEngine({
            canvas: midCanvas,
            container,
            sizeElement: midLayer,
            preset: "scene",
            layerMode: "mid",
            driveMode: "scroll",
            statsKey: `${sceneDef.id}-mid`,
            createGuide: createSceneGuide,
            sharedGuide: currentSharedGuide,
            guideOffsetX: 0,
            guideOffsetY: 0,
            externalResize: true,
            targetStrokesOverride: mobileFastMode
              ? Math.round(sceneDef.strokeCounts.mid * 0.5)
              : sceneDef.strokeCounts.mid,
            mobileFastMode,
            interactive: false,
            seed: sceneDef.seed + 101,
            onFirstFrame: markActive,
            onStrokesPainted: emitStrokes,
          });
          await yieldToMain();

          const nearEngine = new BrushEngine({
            canvas: nearCanvas,
            container,
            sizeElement: nearLayer,
            preset: "scene",
            layerMode: "near",
            driveMode: "scroll",
            statsKey: `${sceneDef.id}-near`,
            createGuide: createSceneGuide,
            sharedGuide: currentSharedGuide,
            guideOffsetX: nearOffsetX,
            guideOffsetY: nearOffsetY,
            externalResize: true,
            targetStrokesOverride: mobileFastMode
              ? Math.round(sceneDef.strokeCounts.near * 0.5)
              : sceneDef.strokeCounts.near,
            mobileFastMode,
            interactive: false,
            seed: sceneDef.seed + 211,
            onStrokesPainted: emitStrokes,
          });

          const layerEngines = [farEngine, midEngine, nearEngine];
          mountedEngines.push(...layerEngines);
          bindScrollForEngines(layerEngines);

          const sceneHandle: MountedSceneHandle = {
            id: sceneDef.id as SceneId,
            scene: sceneDef,
            container,
            farLayer,
            midLayer,
            nearLayer,
            farEngine,
            midEngine,
            nearEngine,
            engines: layerEngines,
            getGuide: () => currentSharedGuide,
            getOverallProgress: () =>
              (farEngine.getProgress() + midEngine.getProgress() + nearEngine.getProgress()) / 3,
            subscribeStrokes(cb) {
              strokeListeners.add(cb);
              return () => strokeListeners.delete(cb);
            },
          };
          mountedScenes.push(sceneHandle);
          options.onSceneReady?.(sceneHandle);

          // Coordinated resize across all 3 layers (single SVG guide rebuild, preserves painted progress)
          if (typeof ResizeObserver !== "undefined") {
            let lastW = midW;
            let lastH = midH;
            let resizeTimer: number | null = null;
            const ro = new ResizeObserver((entries) => {
              const entry = entries[0];
              if (!entry) return;
              const nw = Math.round(entry.contentRect.width);
              const nh = Math.round(entry.contentRect.height);
              if (nw < 48 || nh < 48) return;
              if (Math.abs(nw - lastW) < 28 && Math.abs(nh - lastH) < 28) return;
              if (resizeTimer !== null) window.clearTimeout(resizeTimer);
              resizeTimer = window.setTimeout(() => {
                resizeTimer = null;
                if (destroyed) return;
                lastW = nw;
                lastH = nh;
                currentSharedGuide = createSceneGuide(nw, nh, sceneDef.seed) as SvgSceneGuideSource;
                farEngine.resizeWithGuide(
                  currentSharedGuide,
                  midLayer.offsetLeft - farLayer.offsetLeft,
                  midLayer.offsetTop - farLayer.offsetTop,
                );
                midEngine.resizeWithGuide(currentSharedGuide, 0, 0);
                nearEngine.resizeWithGuide(
                  currentSharedGuide,
                  midLayer.offsetLeft - nearLayer.offsetLeft,
                  midLayer.offsetTop - nearLayer.offsetTop,
                );
                emitStrokes();
              }, 240);
            });
            ro.observe(midLayer);
            cleanups.push(() => {
              if (resizeTimer !== null) window.clearTimeout(resizeTimer);
              ro.disconnect();
            });
          }
          return;
        }

        // Single-canvas fallback if 3-layer markup is absent
        const singleCanvas = container.querySelector<HTMLCanvasElement>("canvas");
        if (!singleCanvas) return;

        const combinedTotal =
          sceneDef.strokeCounts.far + sceneDef.strokeCounts.mid + sceneDef.strokeCounts.near;
        const singleEngine = new BrushEngine({
          canvas: singleCanvas,
          container,
          preset: "scene",
          layerMode: "combined",
          driveMode: "scroll",
          statsKey: sceneDef.id,
          createGuide: createSceneGuide,
          targetStrokesOverride: mobileFastMode ? Math.round(combinedTotal * 0.5) : combinedTotal,
          mobileFastMode,
          interactive: false,
          seed: sceneDef.seed,
          onFirstFrame: markActive,
          onStrokesPainted: emitStrokes,
        });
        mountedEngines.push(singleEngine);
        bindScrollForEngines([singleEngine]);

        const sceneHandle: MountedSceneHandle = {
          id: sceneDef.id as SceneId,
          scene: sceneDef,
          container,
          farLayer: null,
          midLayer: container,
          nearLayer: null,
          farEngine: null,
          midEngine: singleEngine,
          nearEngine: null,
          engines: [singleEngine],
          getGuide: () => {
            const g = singleEngine.getGuide();
            return g instanceof SvgSceneGuideSource ? g : null;
          },
          getOverallProgress: () => singleEngine.getProgress(),
          subscribeStrokes(cb) {
            strokeListeners.add(cb);
            return () => strokeListeners.delete(cb);
          },
        };
        mountedScenes.push(sceneHandle);
        options.onSceneReady?.(sceneHandle);
      } catch {
        container.removeAttribute("data-v4-painter-active");
      }
    });
  };

  const mountContainer = (container: HTMLElement) => {
    if (container.closest(".v4-colophon") && container.dataset.v4Painter === "heading" && document.documentElement.lang === "en") return;
    const role = container.dataset.v4Painter || "abstract";
    const sceneId = container.dataset.v4Scene;
    const vignetteId = container.dataset.v4Vignette;

    // A. Autumn Maple Project Vignette (`[data-v4-painter="vignette"][data-v4-vignette="maple-1..4"]`)
    if (role === "vignette" || vignetteId) {
      const vigDef = getVignetteDefinition(vignetteId ?? `maple-${(vignetteIndex % 4) + 1}`);
      if (vigDef) {
        mountVignetteContainer(container, vigDef, vignetteIndex++);
        return;
      }
    }

    // B. Seasonal SVG Ukiyo-e Scene (`[data-v4-painter="scene"][data-v4-scene=...]`)
    const sceneDef = getSceneDefinition(sceneId);
    if (sceneDef) {
      mountSceneContainer(container, sceneDef);
      return;
    }

    if (role === "hero") {
      mountSceneContainer(container, getSceneDefinition("spring-hero")!);
      return;
    }

    const guideKind = resolveGuideKind(container, role);
    const preset: BrushPreset = role === "heading" ? "heading" : "hero";
    const theme = resolveTheme(container);
    const instanceKey = role === "heading" ? `heading-${headingIndex++}` : role;

    const defaults = DEFAULT_SOURCES[role] ?? DEFAULT_SOURCES.abstract;
    const fallbackEl = container.querySelector<HTMLElement>(".v4-painter-fallback");
    const explicitAttr =
      container.dataset.v4PaletteSrc ||
      container.dataset.v4ArtworkSrc ||
      (fallbackEl instanceof HTMLImageElement ? fallbackEl.getAttribute("src") ?? undefined : undefined);

    const sourceUrls =
      guideKind === "image"
        ? [explicitAttr?.split(",")[0]?.trim() || defaults.srcs[0]]
        : parseSourceUrls(explicitAttr, defaults.srcs);

    const [focusX, focusY] = parseFocus(
      container.dataset.v4ArtworkFocus,
      defaults.focus[0],
      defaults.focus[1],
    );

    const fallbackText =
      container.querySelector<HTMLElement>("h1, h2, h3, span")?.textContent?.trim() || "";
    const textToPaint = (container.dataset.v4PainterText || fallbackText).trim();
    const requestedFont = container.dataset.v4PainterFont;

    container.style.setProperty("--v4-paint-progress", "0");

    const imagesPromise = Promise.all(sourceUrls.map((url) => loadImageCached(url))).then((list) =>
      list.filter((img): img is HTMLImageElement => img !== null),
    );
    const fontPromise =
      guideKind === "text" && textToPaint
        ? loadPainterFont(requestedFont, textToPaint)
        : Promise.resolve(null);

    void Promise.all([imagesPromise, fontPromise]).then(([images, resolvedFont]) => {
      if (destroyed) return;

      const primaryImage = images[0] ?? null;
      if (guideKind === "image" && !primaryImage) {
        container.removeAttribute("data-v4-painter-active");
        return;
      }

      const palette =
        images.length > 0
          ? PaletteSampler.fromImages(images, 18, { warmEditorialBias: true })
          : PaletteSampler.fallback();

      const align = resolveTextAlign(container);
      const isHeading = role === "heading";
      const accentPigment = isHeading && isNumericChapterText(textToPaint);

      const createGuide: GuideFactory = (w, h, seed) => {
        if (guideKind === "text" && textToPaint) {
          return new TextMaskGuideSource({
            text: textToPaint,
            width: w,
            height: h,
            palette,
            theme,
            seed,
            fontFamily: resolvedFont?.fontFamily,
            fontWeight: resolvedFont?.fontWeight,
            fontStyle: resolvedFont?.fontStyle,
            isBrushScript: resolvedFont?.isBrushScript,
            headingMode: isHeading,
            align,
            accentPigment,
          });
        }
        if (guideKind === "image" && primaryImage) {
          return new ImageGuideSource({
            image: primaryImage,
            width: w,
            height: h,
            preset: "hero",
            focusX,
            focusY,
            seed,
          });
        }
        return new AbstractFlowGuideSource({
          width: w,
          height: h,
          palette,
          theme,
          seed,
          composition: "flow",
        });
      };

      const markActive = () => {
        if (!destroyed) {
          container.setAttribute("data-v4-painter-active", "true");
        }
      };

      try {
        // C. Scroll-Driven Heading Painters (`[data-v4-painter="heading"]`)
        if (isHeading) {
          const canvas = container.querySelector<HTMLCanvasElement>("canvas");
          if (!canvas || !textToPaint) return;

          const headingEngine = new BrushEngine({
            canvas,
            container,
            preset: "heading",
            layerMode: "heading",
            driveMode: "scroll",
            statsKey: instanceKey,
            createGuide,
            mobileFastMode,
            interactive: false,
            seed: 189107 + headingIndex * 313,
            onFirstFrame: markActive,
          });
          mountedEngines.push(headingEngine);

          const st = ScrollTrigger.create({
            trigger: container,
            start: "top 95%",
            end: "top 44%",
            onEnter() {
              if (!destroyed) {
                headingEngine.setTargetProgress(0.14);
              }
            },
            onUpdate(self) {
              if (!destroyed && self.progress > 0) {
                headingEngine.setTargetProgress(0.14 + self.progress * 0.86);
              }
            },
          });
          triggers.push(st);

          if (st.progress > 0) {
            headingEngine.setTargetProgress(0.14 + st.progress * 0.86);
          }
          return;
        }

        // D. Scroll-Driven Generic / Abstract Painters
        const canvas = container.querySelector<HTMLCanvasElement>("canvas");
        if (!canvas) return;

        const engine = new BrushEngine({
          canvas,
          container,
          preset,
          layerMode: "combined",
          driveMode: "scroll",
          statsKey: instanceKey,
          createGuide,
          mobileFastMode,
          interactive: isFinePointer && !options.reduced,
          onFirstFrame: markActive,
        });
        mountedEngines.push(engine);

        const st = ScrollTrigger.create({
          trigger: container,
          start: "top 94%",
          end: "center 38%",
          onEnter() {
            if (!destroyed) {
              engine.setTargetProgress(0.18);
            }
          },
          onUpdate(self) {
            if (!destroyed && self.progress > 0) {
              engine.setTargetProgress(0.18 + self.progress * 0.82);
            }
          },
        });
        triggers.push(st);

        if (st.progress > 0) {
          engine.setTargetProgress(0.18 + st.progress * 0.82);
        }
      } catch {
        container.removeAttribute("data-v4-painter-active");
      }
    });
  };

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting || destroyed) continue;
      observer.unobserve(entry.target);
      mountContainer(entry.target as HTMLElement);
    }
  }, { rootMargin: "80% 0px" });
  cleanups.push(() => observer.disconnect());
  for (const container of containers) {
    if (container.closest("#season-spring")) mountContainer(container);
    else if (container.getClientRects().length) observer.observe(container);
  }

  return {
    startHero() {
      heroStartRequested = true;
      for (const startFn of heroDraftStarters) {
        startFn();
      }
    },
    getMountedScenes() {
      return mountedScenes;
    },
    getMountedVignettes() {
      return mountedVignettes;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const st of triggers) st.kill();
      triggers.length = 0;
      for (const cleanup of cleanups) cleanup();
      cleanups.length = 0;
      for (const engine of mountedEngines) {
        engine.destroy();
      }
      mountedEngines.length = 0;
      mountedScenes.length = 0;
      mountedVignettes.length = 0;
      heroDraftStarters.length = 0;
      for (const container of containers) {
        container.removeAttribute("data-v4-painter-active");
      }
    },
  };
}
