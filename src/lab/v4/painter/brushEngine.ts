/**
 * Multi-Bristle Impasto Brush Engine (Canvas 2D) — V4.2
 *
 * Capabilities:
 * - Aaron Hertzmann 3-pass coarse-to-fine painterly rendering
 * - Bidirectional long-curve RK2 tracing with calligraphic running-script (行书) momentum continuity
 * - Entry/exit brush pressure variation with splayed dry-brush outer bristles & flying-white (飞白) tails
 * - Dual-loaded wet-on-wet pigment bristles (charcoal + vermilion streaks on a single brushstroke)
 * - Specular impasto highlight ridge + directional shadow groove
 * - Three-layer parallax painting (`far` flow backdrop, `mid` transparent calligraphy, `near` refined splatters)
 * - Scroll-driven accumulative painting (`painted = Math.max(painted, target)`) with initial draft & frame-budgeted rAF
 * - Transparent heading painters (`layerMode: "heading"`) for section titles & chapter numbers
 */

import { createRng, type PainterPreset, type VortexState } from "./flowField";
import { TextMaskGuideSource, type GuideKind, type GuideSource } from "./guideSources";
import {
  SvgSceneGuideSource,
  type OutlineStrokeSegment,
  type SceneLayerName,
} from "./svgGuideSource";

export type BrushPreset = PainterPreset | "heading" | "scene" | "vignette";
export type PaintLayerMode = "combined" | "far" | "mid" | "near" | "heading";
export type PaintDriveMode = "scroll" | "time";

interface PassSpec {
  endProgress: number; // 0..1 fraction of total painting progress
  lenMin: number;
  lenMax: number;
  widthMin: number;
  widthMax: number;
  alphaMin: number;
  alphaMax: number;
  bristlesMin: number;
  bristlesMax: number;
  edgeColorTolerance: number;
  ridgeStrength: number;
}

interface PresetConfig {
  durationMs: number;
  targetStrokes: number;
  minPerFrame: number;
  maxPerFrame: number;
  passes: readonly [PassSpec, PassSpec, PassSpec];
}

const HERO_PASSES: readonly [PassSpec, PassSpec, PassSpec] = [
  {
    // Pass 1 (0..0.30 draft): Broad sweeping underpainting washes & calligraphic vermilion/charcoal sketch
    endProgress: 0.30,
    lenMin: 68,
    lenMax: 138,
    widthMin: 18,
    widthMax: 36,
    alphaMin: 0.36,
    alphaMax: 0.58,
    bristlesMin: 5,
    bristlesMax: 7,
    edgeColorTolerance: 105,
    ridgeStrength: 0.26,
  },
  {
    // Pass 2 (0.30..0.74): Medium decisive sculpting strokes & continuous heavy charcoal/vermilion body
    endProgress: 0.74,
    lenMin: 42,
    lenMax: 92,
    widthMin: 9.0,
    widthMax: 18.5,
    alphaMin: 0.60,
    alphaMax: 0.86,
    bristlesMin: 5,
    bristlesMax: 7,
    edgeColorTolerance: 72,
    ridgeStrength: 0.26,
  },
  {
    // Pass 3 (0.74..1.0): Fine impasto ridges, calligraphic ligature wisps & focal highlights
    endProgress: 1,
    lenMin: 20,
    lenMax: 48,
    widthMin: 2.8,
    widthMax: 6.8,
    alphaMin: 0.78,
    alphaMax: 0.95,
    bristlesMin: 3,
    bristlesMax: 5,
    edgeColorTolerance: 52,
    ridgeStrength: 0.22,
  },
];

const PORTRAIT_PASSES: readonly [PassSpec, PassSpec, PassSpec] = [
  {
    endProgress: 0.28,
    lenMin: 40,
    lenMax: 76,
    widthMin: 14,
    widthMax: 26,
    alphaMin: 0.42,
    alphaMax: 0.62,
    bristlesMin: 5,
    bristlesMax: 7,
    edgeColorTolerance: 90,
    ridgeStrength: 0.22,
  },
  {
    endProgress: 0.72,
    lenMin: 22,
    lenMax: 46,
    widthMin: 6.5,
    widthMax: 13,
    alphaMin: 0.64,
    alphaMax: 0.84,
    bristlesMin: 4,
    bristlesMax: 6,
    edgeColorTolerance: 62,
    ridgeStrength: 0.20,
  },
  {
    endProgress: 1,
    lenMin: 10,
    lenMax: 24,
    widthMin: 2.2,
    widthMax: 5.2,
    alphaMin: 0.78,
    alphaMax: 0.94,
    bristlesMin: 3,
    bristlesMax: 4,
    edgeColorTolerance: 44,
    ridgeStrength: 0.16,
  },
];

const HEADING_PASSES: readonly [PassSpec, PassSpec, PassSpec] = [
  {
    endProgress: 0.30,
    lenMin: 16,
    lenMax: 32,
    widthMin: 3.8,
    widthMax: 7.2,
    alphaMin: 0.46,
    alphaMax: 0.68,
    bristlesMin: 3,
    bristlesMax: 5,
    edgeColorTolerance: 85,
    ridgeStrength: 0.14,
  },
  {
    endProgress: 0.74,
    lenMin: 11,
    lenMax: 24,
    widthMin: 2.4,
    widthMax: 4.8,
    alphaMin: 0.70,
    alphaMax: 0.90,
    bristlesMin: 3,
    bristlesMax: 4,
    edgeColorTolerance: 62,
    ridgeStrength: 0.16,
  },
  {
    endProgress: 1,
    lenMin: 6,
    lenMax: 15,
    widthMin: 1.2,
    widthMax: 2.6,
    alphaMin: 0.84,
    alphaMax: 0.96,
    bristlesMin: 2,
    bristlesMax: 3,
    edgeColorTolerance: 46,
    ridgeStrength: 0.14,
  },
];

const SCENE_PASSES: readonly [PassSpec, PassSpec, PassSpec] = [
  {
    // Pass 1 (0..0.30 draft): Broad Ukiyo-e bokashi & silhouette underpainting washes
    endProgress: 0.30,
    lenMin: 56,
    lenMax: 112,
    widthMin: 15,
    widthMax: 30,
    alphaMin: 0.42,
    alphaMax: 0.66,
    bristlesMin: 5,
    bristlesMax: 7,
    edgeColorTolerance: 95,
    ridgeStrength: 0.22,
  },
  {
    // Pass 2 (0.30..0.74): Rich directional thick impasto body strokes sculpting Torii, Fuji, bamboo & maple
    endProgress: 0.74,
    lenMin: 32,
    lenMax: 72,
    widthMin: 7.5,
    widthMax: 16.5,
    alphaMin: 0.66,
    alphaMax: 0.88,
    bristlesMin: 4,
    bristlesMax: 6,
    edgeColorTolerance: 68,
    ridgeStrength: 0.24,
  },
  {
    // Pass 3 (0.74..1.0): Crisp impasto details, snow highlights, petal sparks & sumi finishing touches
    endProgress: 1,
    lenMin: 16,
    lenMax: 38,
    widthMin: 2.6,
    widthMax: 6.4,
    alphaMin: 0.78,
    alphaMax: 0.95,
    bristlesMin: 3,
    bristlesMax: 5,
    edgeColorTolerance: 50,
    ridgeStrength: 0.20,
  },
];

const VIGNETTE_PASSES: readonly [PassSpec, PassSpec, PassSpec] = [
  {
    // Pass 1: Warm apricot ground & bough underpainting (compact strokes preserve 7-lobed maple silhouettes!)
    endProgress: 0.28,
    lenMin: 16,
    lenMax: 30,
    widthMin: 4.8,
    widthMax: 9.2,
    alphaMin: 0.46,
    alphaMax: 0.70,
    bristlesMin: 4,
    bristlesMax: 5,
    edgeColorTolerance: 86,
    ridgeStrength: 0.16,
  },
  {
    // Pass 2: Crisp crimson/vermilion/gold 7-lobed maple leaf brushwork
    endProgress: 0.74,
    lenMin: 10,
    lenMax: 22,
    widthMin: 2.6,
    widthMax: 5.8,
    alphaMin: 0.70,
    alphaMax: 0.92,
    bristlesMin: 3,
    bristlesMax: 5,
    edgeColorTolerance: 60,
    ridgeStrength: 0.20,
  },
  {
    // Pass 3: Delicate impasto highlights, sharp lobe tips & golden veins
    endProgress: 1,
    lenMin: 6,
    lenMax: 14,
    widthMin: 1.4,
    widthMax: 3.2,
    alphaMin: 0.82,
    alphaMax: 0.96,
    bristlesMin: 3,
    bristlesMax: 4,
    edgeColorTolerance: 44,
    ridgeStrength: 0.16,
  },
];

function resolvePresetConfig(
  preset: BrushPreset,
  layerMode: PaintLayerMode,
  mobileFastMode: boolean,
  targetStrokesOverride?: number,
): PresetConfig {
  if (preset === "vignette") {
    return {
      durationMs: 2200,
      targetStrokes: targetStrokesOverride ?? (mobileFastMode ? 360 : 760),
      minPerFrame: 10,
      maxPerFrame: mobileFastMode ? 16 : 24,
      passes: VIGNETTE_PASSES,
    };
  }
  if (preset === "scene") {
    const highDetail = (targetStrokesOverride ?? 0) > 1350;
    if (layerMode === "far") {
      return {
        durationMs: 3200,
        targetStrokes: targetStrokesOverride ?? (mobileFastMode ? 480 : 980),
        minPerFrame: highDetail ? 10 : 7,
        maxPerFrame: mobileFastMode ? 12 : highDetail ? 26 : 18,
        passes: SCENE_PASSES,
      };
    }
    if (layerMode === "mid") {
      return {
        durationMs: 3200,
        targetStrokes: targetStrokesOverride ?? (mobileFastMode ? 520 : 1080),
        minPerFrame: highDetail ? 12 : 8,
        maxPerFrame: mobileFastMode ? 14 : highDetail ? 32 : 20,
        passes: SCENE_PASSES,
      };
    }
    if (layerMode === "near") {
      return {
        durationMs: 2800,
        targetStrokes: targetStrokesOverride ?? (mobileFastMode ? 220 : 440),
        minPerFrame: highDetail ? 7 : 4,
        maxPerFrame: mobileFastMode ? 8 : highDetail ? 20 : 12,
        passes: SCENE_PASSES,
      };
    }
    return {
      durationMs: 3400,
      targetStrokes: targetStrokesOverride ?? (mobileFastMode ? 1100 : 2400),
      minPerFrame: 12,
      maxPerFrame: mobileFastMode ? 18 : highDetail ? 36 : 26,
      passes: SCENE_PASSES,
    };
  }
  if (layerMode === "near") {
    return {
      durationMs: 2800,
      targetStrokes: mobileFastMode ? 28 : 62,
      minPerFrame: 1,
      maxPerFrame: 3,
      passes: HERO_PASSES,
    };
  }
  if (layerMode === "far") {
    return {
      durationMs: 3600,
      targetStrokes: mobileFastMode ? 600 : 1450,
      minPerFrame: 8,
      maxPerFrame: mobileFastMode ? 14 : 20,
      passes: HERO_PASSES,
    };
  }
  if (layerMode === "mid") {
    return {
      durationMs: 3600,
      targetStrokes: mobileFastMode ? 650 : 1680,
      minPerFrame: 10,
      maxPerFrame: mobileFastMode ? 16 : 24,
      passes: HERO_PASSES,
    };
  }
  if (preset === "heading" || layerMode === "heading") {
    return {
      durationMs: 1600,
      targetStrokes: mobileFastMode ? 360 : 640,
      minPerFrame: 8,
      maxPerFrame: mobileFastMode ? 14 : 20,
      passes: HEADING_PASSES,
    };
  }
  if (preset === "portrait") {
    return {
      durationMs: mobileFastMode ? 1300 : 2800,
      targetStrokes: mobileFastMode ? 960 : 2200,
      minPerFrame: 10,
      maxPerFrame: mobileFastMode ? 18 : 24,
      passes: PORTRAIT_PASSES,
    };
  }
  return {
    durationMs: mobileFastMode ? 1500 : 3800,
    targetStrokes: mobileFastMode ? 1100 : 3150,
    minPerFrame: 12,
    maxPerFrame: mobileFastMode ? 20 : 28,
    passes: HERO_PASSES,
  };
}

export interface BrushEngineStats {
  preset: BrushPreset;
  layerMode: PaintLayerMode;
  driveMode: PaintDriveMode;
  guideKind: GuideKind;
  strokesDrawn: number;
  targetStrokes: number;
  interactiveStrokes: number;
  progress: number;
  targetProgress: number;
  avgFps: number;
  avgDrawMs: number;
  completed: boolean;
  mobileFastMode: boolean;
}

export type GuideFactory = (width: number, height: number, seed: number) => GuideSource;

export interface BrushEngineOptions {
  canvas: HTMLCanvasElement;
  container: HTMLElement;
  /** Element whose rect defines canvas dimensions (defaults to `container`, or the `[data-v4-layer]` div) */
  sizeElement?: HTMLElement;
  preset: BrushPreset;
  layerMode?: PaintLayerMode;
  driveMode?: PaintDriveMode;
  statsKey?: string;
  createGuide: GuideFactory;
  /** Optional externally shared GuideSource (avoids 3x rasterization for far/mid/near hero layers) */
  sharedGuide?: GuideSource;
  /** Optional guide coordinate offset when a layer is oversized for parallax bleed */
  guideOffsetX?: number;
  guideOffsetY?: number;
  /** If true, caller manages ResizeObserver (e.g. coordinated 3-layer hero manager) */
  externalResize?: boolean;
  /** Override default stroke count for this layer/scene */
  targetStrokesOverride?: number;
  /** Force opaque primed background even for scene layers (used for static WebP fallback export) */
  opaqueGround?: boolean;
  mobileFastMode: boolean;
  interactive: boolean;
  autoStart?: boolean;
  startOnIntersect?: boolean;
  seed?: number;
  onFirstFrame?: () => void;
  onProgress?: (progress: number) => void;
  onComplete?: () => void;
  /** Fired whenever new strokes are painted onto the canvas (for interactive snapshot syncing) */
  onStrokesPainted?: () => void;
}

interface PendingTouch {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

const MAX_STROKE_POINTS = 32;

const SPLATTER_LIGHT_PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [233, 73, 42],  // V4 Vermilion
  [186, 44, 22],  // Deep Cinnabar
  [218, 158, 52], // Sunflower Ochre
  [24, 18, 15],   // Lamp Charcoal
  [248, 236, 208], // Titanium Ivory highlight
];

const SPLATTER_DARK_PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [244, 96, 62],  // Bright Vermilion
  [234, 182, 74], // Warm Ochre
  [255, 246, 226], // Titanium Ivory
  [184, 72, 40],  // Burnt Sienna
];

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export class BrushEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly container: HTMLElement;
  private readonly sizeElement: HTMLElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly preset: BrushPreset;
  private readonly layerMode: PaintLayerMode;
  private readonly driveMode: PaintDriveMode;
  private readonly transparentSurface: boolean;
  private readonly statsKey: string;
  private readonly createGuide: GuideFactory;
  private readonly interactiveRequested: boolean;
  private readonly startOnIntersect: boolean;
  private readonly externalResize: boolean;
  private readonly targetStrokesOverride?: number;
  private readonly onFirstFrame?: () => void;
  private readonly onProgress?: (progress: number) => void;
  private readonly onComplete?: () => void;
  private readonly onStrokesPainted?: () => void;
  private completionReported = false;
  private drawnOutlineIndices: Record<SceneLayerName, number> = { far: 0, mid: 0, near: 0 };

  private mobileFastMode: boolean;
  private interactiveBound = false;
  private config: PresetConfig;

  private width = 0;
  private height = 0;
  private dpr = 1;
  private guideOffsetX = 0;
  private guideOffsetY = 0;
  private seed: number;
  private rng: () => number;
  private guide: GuideSource | null = null;

  // Animation & scroll-driven state
  private rafId: number | null = null;
  private started = false;
  private completed = false;
  private firstFrameReported = false;
  private inViewport = true;
  private tabVisible = true;
  private destroyed = false;

  private elapsedMs = 0;
  private lastTimestamp = 0;
  private strokesDrawn = 0;
  private interactiveStrokes = 0;
  private dynamicBudget: number;

  // Scroll-driven accumulative progress (`painted = max(painted, target)`)
  private targetProgress = 0;
  private draftActive = false;
  private draftTarget = 0;
  private draftDurationMs = 950;
  private draftElapsedMs = 0;

  // FPS & CPU draw-time telemetry
  private frameCount = 0;
  private totalFrameMs = 0;
  private totalDrawMs = 0;
  private drawSamples = 0;
  private avgFps = 60;

  // Desktop mouse stirring state
  private readonly vortex: VortexState = {
    active: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: 78,
    strength: 1,
  };
  private lastPointerX = 0;
  private lastPointerY = 0;
  private hasLastPointer = false;
  private pendingTouches: PendingTouch[] = [];

  // Observers & listeners
  private intersectionObserver: IntersectionObserver | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: number | null = null;
  private lastObservedW = 0;
  private lastObservedH = 0;

  // Reusable polyline scratch buffers (zero GC churn per stroke)
  private readonly backX = new Float32Array(MAX_STROKE_POINTS);
  private readonly backY = new Float32Array(MAX_STROKE_POINTS);
  private readonly fwdX = new Float32Array(MAX_STROKE_POINTS);
  private readonly fwdY = new Float32Array(MAX_STROKE_POINTS);
  private readonly ptsX = new Float32Array(MAX_STROKE_POINTS);
  private readonly ptsY = new Float32Array(MAX_STROKE_POINTS);
  private readonly normX = new Float32Array(MAX_STROKE_POINTS);
  private readonly normY = new Float32Array(MAX_STROKE_POINTS);

  constructor(options: BrushEngineOptions) {
    this.canvas = options.canvas;
    this.container = options.container;
    this.sizeElement = options.sizeElement ?? options.container;
    this.preset = options.preset;
    this.layerMode = options.layerMode ?? (options.preset === "heading" ? "heading" : "combined");
    this.driveMode = options.driveMode ?? "scroll";
    this.transparentSurface =
      options.opaqueGround === true
        ? false
        : this.preset === "vignette"
          ? true
          : this.preset === "scene"
            ? this.layerMode !== "combined"
            : this.layerMode === "mid" || this.layerMode === "near" || this.layerMode === "heading";
    this.statsKey = options.statsKey ?? `${options.preset}-${this.layerMode}`;
    this.createGuide = options.createGuide;
    this.guideOffsetX = options.guideOffsetX ?? 0;
    this.guideOffsetY = options.guideOffsetY ?? 0;
    this.externalResize = Boolean(options.externalResize);
    this.targetStrokesOverride = options.targetStrokesOverride;
    this.mobileFastMode = options.mobileFastMode;
    this.interactiveRequested = options.interactive;
    this.startOnIntersect = options.startOnIntersect ?? false;
    this.onFirstFrame = options.onFirstFrame;
    this.onProgress = options.onProgress;
    this.onComplete = options.onComplete;
    this.onStrokesPainted = options.onStrokesPainted;

    const ctx = this.canvas.getContext("2d", { alpha: this.transparentSurface });
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }
    this.ctx = ctx;

    this.config = resolvePresetConfig(
      this.preset,
      this.layerMode,
      this.mobileFastMode,
      this.targetStrokesOverride,
    );
    this.dynamicBudget = Math.max(
      this.config.minPerFrame,
      Math.round((this.config.minPerFrame + this.config.maxPerFrame) * 0.68),
    );

    this.seed =
      options.seed ??
      (this.preset === "hero" ? 188904 : this.preset === "heading" ? 189107 : 188709);
    this.rng = createRng(this.seed);
    this.tabVisible = typeof document === "undefined" ? true : !document.hidden;

    this.setupSurface(options.sharedGuide);
    this.bindObservers();

    if (options.autoStart && this.driveMode === "time") {
      this.start();
    }
  }

  getDimensions(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  getGuide(): GuideSource | null {
    return this.guide;
  }

  getLayerMode(): PaintLayerMode {
    return this.layerMode;
  }

  getGuideOffset(): { x: number; y: number } {
    return { x: this.guideOffsetX, y: this.guideOffsetY };
  }

  isCompleted(): boolean {
    return this.completed || this.getProgress() >= 0.995;
  }

  /**
   * Cursor-as-paintbrush localized painting in unfinished areas (Section 15.3):
   * Paints `count` real strokes seeded around `(x, y)` on this layer, advancing progress
   * naturally without overflowing targetStrokes. Returns number of strokes actually painted.
   */
  paintNearPoint(x: number, y: number, count = 3, radius = 58): number {
    if (this.destroyed || !this.guide || this.isCompleted()) return 0;
    if (!(this.guide instanceof SvgSceneGuideSource)) return 0;

    const guide = this.guide;
    const isCombined = this.layerMode === "combined";
    const curProg = this.getProgress();
    const activeLayer: SceneLayerName = isCombined
      ? curProg < 0.36
        ? "far"
        : curProg < 0.78
          ? "mid"
          : "near"
      : this.layerMode === "far" || this.layerMode === "near"
        ? this.layerMode
        : "mid";

    const passIndex = this.getPassIndex(Math.min(0.95, curProg + 0.14));
    const pass = this.config.passes[passIndex];
    let painted = 0;

    for (let i = 0; i < count && this.strokesDrawn < this.config.targetStrokes; i++) {
      const ang = this.rng() * Math.PI * 2;
      const dist = Math.sqrt(this.rng()) * radius;
      const sx = Math.max(0, Math.min(this.width, x + Math.cos(ang) * dist));
      const sy = Math.max(0, Math.min(this.height, y + Math.sin(ang) * dist));
      const gx = Math.max(0, Math.min(guide.width, sx - this.guideOffsetX));
      const gy = Math.max(0, Math.min(guide.height, sy - this.guideOffsetY));

      if (guide.getRoleAt(activeLayer, gx, gy)) {
        this.drawSvgLayerImpastoStroke(guide, activeLayer, sx, sy, pass, passIndex, false, false);
        this.strokesDrawn++;
        this.interactiveStrokes++;
        painted++;
      }
    }

    if (painted > 0) {
      this.targetProgress = Math.max(this.targetProgress, this.getProgress());
      this.flushSvgOutlines(guide, activeLayer, Math.min(1, this.getProgress() + 0.04));
      this.reportFirstFrame();
      this.notifyProgress();
      this.onStrokesPainted?.();
      if (this.strokesDrawn >= this.config.targetStrokes && !this.completed) {
        this.completed = true;
        if (!this.completionReported) {
          this.completionReported = true;
          this.onComplete?.();
        }
      }
      this.publishTelemetry();
    }
    return painted;
  }

  getProgress(): number {
    return this.config.targetStrokes > 0
      ? Math.min(1, this.strokesDrawn / this.config.targetStrokes)
      : 1;
  }

  getTargetProgress(): number {
    return this.targetProgress;
  }

  private syncResponsiveConfig(): void {
    const isCoarse = window.matchMedia("(pointer: coarse)").matches;
    const isSmall = window.matchMedia("(max-width: 767px)").matches;
    this.mobileFastMode = isCoarse || isSmall;
    this.config = resolvePresetConfig(
      this.preset,
      this.layerMode,
      this.mobileFastMode,
      this.targetStrokesOverride,
    );
    this.dynamicBudget = Math.max(
      this.config.minPerFrame,
      Math.round((this.config.minPerFrame + this.config.maxPerFrame) * 0.68),
    );

    const shouldInteract =
      this.interactiveRequested &&
      !this.mobileFastMode &&
      this.layerMode !== "near" &&
      this.layerMode !== "heading";
    if (shouldInteract && !this.interactiveBound) {
      this.bindPointerInteraction();
      this.interactiveBound = true;
    } else if (!shouldInteract && this.interactiveBound) {
      this.container.removeEventListener("pointermove", this.handlePointerMove);
      this.container.removeEventListener("pointerleave", this.handlePointerLeave);
      this.interactiveBound = false;
    }
  }

  private setupSurface(sharedGuide?: GuideSource): void {
    this.syncResponsiveConfig();

    const rect = this.sizeElement.getBoundingClientRect();
    const w = Math.max(48, Math.round(rect.width || this.canvas.clientWidth || 400));
    const h = Math.max(32, Math.round(rect.height || this.canvas.clientHeight || 160));

    this.width = w;
    this.height = h;
    this.lastObservedW = w;
    this.lastObservedH = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.guide = sharedGuide ?? this.createGuide(w, h, this.seed);
    this.primeCanvas();
  }

  /**
   * Re-initialize surface and repaint up to current accumulated progress (used by coordinated resize).
   */
  resizeWithGuide(sharedGuide: GuideSource | undefined, offsetX = 0, offsetY = 0): void {
    if (this.destroyed) return;
    const preservedTarget = Math.max(this.targetProgress, this.getProgress());
    this.stopLoop();
    this.guideOffsetX = offsetX;
    this.guideOffsetY = offsetY;
    this.rng = createRng(this.seed);
    this.strokesDrawn = 0;
    this.drawnOutlineIndices = { far: 0, mid: 0, near: 0 };
    this.completed = false;
    this.completionReported = false;
    this.setupSurface(sharedGuide);
    if (preservedTarget > 0) {
      this.targetProgress = preservedTarget;
      // Repaint synchronously up to accumulated progress so resize never loses painted work
      this.renderToProgress(preservedTarget, false);
    }
  }

  private primeCanvas(): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = 1;

    if (this.transparentSurface) {
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.restore();
      return;
    }

    const priming = this.guide?.priming ?? "#F5EFE2";
    const upperPriming = priming.toUpperCase();
    const isLight =
      this.guide?.theme === "light" ||
      upperPriming === "#F5EFE2" ||
      upperPriming === "#F6EFE2" ||
      upperPriming === "#ECE3D2" ||
      upperPriming === "#F3EADB" ||
      upperPriming === "#F3EFE7" ||
      upperPriming === "#F6F0E4";

    ctx.fillStyle = priming;
    ctx.fillRect(0, 0, this.width, this.height);

    // Warm gesso atmospheric ground glow
    if (isLight) {
      const grad = ctx.createRadialGradient(
        this.width * 0.48,
        this.height * 0.46,
        Math.min(this.width, this.height) * 0.08,
        this.width * 0.5,
        this.height * 0.5,
        Math.max(this.width, this.height) * 0.74,
      );
      grad.addColorStop(0, "rgba(255, 249, 237, 0.42)");
      grad.addColorStop(0.65, "rgba(241, 230, 210, 0.14)");
      grad.addColorStop(1, "rgba(214, 196, 168, 0.24)");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // Fine woven Belgian linen priming tooth
    ctx.fillStyle = isLight ? "rgba(72, 54, 38, 0.032)" : "rgba(255, 249, 237, 0.025)";
    for (let y = 0; y < this.height; y += 4) {
      ctx.fillRect(0, y, this.width, 1);
    }
    ctx.fillStyle = isLight ? "rgba(72, 54, 38, 0.024)" : "rgba(255, 249, 237, 0.018)";
    for (let x = 0; x < this.width; x += 5) {
      ctx.fillRect(x, 0, 1, this.height);
    }
    ctx.restore();
  }

  /**
   * Time-driven full paint start (legacy / non-scroll mode).
   */
  start(): void {
    if (this.destroyed || this.started) return;
    this.started = true;
    this.completed = false;
    this.lastTimestamp = 0;
    this.targetProgress = 1;

    this.drawBatch(Math.min(18, this.config.maxPerFrame), 0);
    this.reportFirstFrame();
    this.scheduleFrame();
  }

  /**
   * Scroll-driven draft bootstrap (Section 13.2):
   * Immediately paints an opening burst and smoothly animates up to `draftTarget` (~0.30)
   * over `durationMs` so the canvas is alive on frame 1 and never blank.
   * Subsequent `setTargetProgress()` calls from ScrollTrigger advance accumulatively up to 1.0.
   */
  startDraft(draftTarget = 0.30, durationMs = 920): void {
    if (this.destroyed) return;
    const clamped = Math.min(clamp01(draftTarget), this.paintCap());
    this.started = true;
    this.draftTarget = Math.max(this.draftTarget, clamped);
    this.draftDurationMs = Math.max(120, durationMs);
    this.draftElapsedMs = 0;
    this.draftActive = true;
    this.lastTimestamp = 0;

    // Immediate opening burst so frame 1 is never empty
    const openingCount =
      this.layerMode === "near"
        ? 3
        : Math.min(this.config.maxPerFrame, Math.max(8, Math.round(this.config.targetStrokes * 0.04)));
    this.drawBatch(openingCount, 0.02);
    this.reportFirstFrame();
    this.notifyProgress();
    this.scheduleFrame();
  }

  /**
   * Monotonic accumulative progress update driven by ScrollTrigger (`painted = max(painted, target)`).
   * Scrolling back up NEVER erases already painted strokes.
   */
  /** 「即将上线」的作品只画到一部分：读取最近的 [data-v4-paint-cap]（0..1），默认 1。 */
  private paintCap(): number {
    const raw = this.container.closest<HTMLElement>("[data-v4-paint-cap]")?.dataset.v4PaintCap;
    const cap = raw === undefined ? 1 : parseFloat(raw);
    return Number.isFinite(cap) ? clamp01(cap) : 1;
  }

  setTargetProgress(nextTarget: number): void {
    if (this.destroyed) return;
    const clamped = Math.min(clamp01(nextTarget), this.paintCap());
    if (clamped <= this.targetProgress) return;

    this.targetProgress = clamped;
    this.started = true;
    if (clamped > this.getProgress()) {
      this.completed = false;
    }

    if (!this.firstFrameReported && clamped > 0.01) {
      const burst = this.layerMode === "near" ? 2 : Math.min(10, this.config.minPerFrame);
      this.drawBatch(burst, this.getProgress());
      this.reportFirstFrame();
      this.notifyProgress();
    }

    this.scheduleFrame();
  }

  /**
   * Synchronous zero-animation paint up to `progress` (0..1) — ideal for static WebP export,
   * resize recovery, or instant reduced-motion snapshots.
   */
  renderToProgress(progress: number, resetFirst = true): void {
    if (this.destroyed || !this.guide) return;
    const clamped = clamp01(progress);
    this.stopLoop();
    this.started = true;
    this.draftActive = false;
    this.targetProgress = Math.max(this.targetProgress, clamped);

    if (resetFirst) {
      this.rng = createRng(this.seed);
      this.strokesDrawn = 0;
      this.drawnOutlineIndices = { far: 0, mid: 0, near: 0 };
      this.completionReported = false;
      this.primeCanvas();
    }

    const desired = Math.round(this.config.targetStrokes * clamped);
    const remaining = Math.max(0, desired - this.strokesDrawn);
    if (remaining > 0) {
      // Step through passes faithfully so coarse underpainting precedes medium sculpting & fine highlights
      const chunk = this.layerMode === "near" ? 4 : 48;
      let left = remaining;
      while (left > 0) {
        const n = Math.min(chunk, left);
        const curProg = this.strokesDrawn / Math.max(1, this.config.targetStrokes);
        this.drawBatch(n, curProg);
        left -= n;
      }
    }

    this.completed = this.strokesDrawn >= this.config.targetStrokes;
    this.reportFirstFrame();
    this.notifyProgress();
    if (this.completed && !this.completionReported) {
      this.completionReported = true;
      this.onComplete?.();
    }
    this.publishTelemetry();
  }

  /** Alias kept for export scripts */
  renderStaticSnapshot(strokeCount = this.config.targetStrokes): void {
    const ratio = clamp01(strokeCount / Math.max(1, this.config.targetStrokes));
    this.renderToProgress(ratio, true);
  }

  getStats(): BrushEngineStats {
    return {
      preset: this.preset,
      layerMode: this.layerMode,
      driveMode: this.driveMode,
      guideKind: this.guide?.kind ?? "abstract",
      strokesDrawn: this.strokesDrawn,
      targetStrokes: this.config.targetStrokes,
      interactiveStrokes: this.interactiveStrokes,
      progress: Math.round(this.getProgress() * 1000) / 1000,
      targetProgress: Math.round(this.targetProgress * 1000) / 1000,
      avgFps: Math.round(this.avgFps * 10) / 10,
      avgDrawMs: this.drawSamples > 0 ? Math.round((this.totalDrawMs / this.drawSamples) * 100) / 100 : 0,
      completed: this.completed,
      mobileFastMode: this.mobileFastMode,
    };
  }

  private reportFirstFrame(): void {
    if (!this.firstFrameReported) {
      this.firstFrameReported = true;
      this.onFirstFrame?.();
    }
  }

  private notifyProgress(): void {
    const p = this.getProgress();
    if (this.layerMode === "combined" || this.layerMode === "mid" || this.layerMode === "heading") {
      this.container.style.setProperty("--v4-paint-progress", p.toFixed(3));
    }
    this.onProgress?.(p);
  }

  private hasPendingWork(): boolean {
    if (this.pendingTouches.length > 0) return true;
    if (this.driveMode === "time") return !this.completed;
    if (this.draftActive) return true;
    const desired = Math.round(this.config.targetStrokes * this.targetProgress);
    return this.strokesDrawn < desired;
  }

  private scheduleFrame(): void {
    if (this.destroyed || this.rafId !== null) return;
    if (!this.inViewport || !this.tabVisible) return;
    if (!this.hasPendingWork()) return;
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.lastTimestamp = 0;
  }

  private readonly tick = (timestamp: number): void => {
    this.rafId = null;
    if (this.destroyed || !this.inViewport || !this.tabVisible) return;

    const rawDt = this.lastTimestamp ? timestamp - this.lastTimestamp : 16.67;
    this.lastTimestamp = timestamp;
    const dt = Math.min(50, Math.max(4, rawDt));

    // Adaptive FPS telemetry & per-frame stroke budget guard (holds 60fps during fast scroll flings)
    this.frameCount++;
    this.totalFrameMs += dt;
    if (this.frameCount >= 4) {
      this.avgFps = Math.min(120, 1000 / (this.totalFrameMs / this.frameCount));
    }
    if (rawDt > 19.5) {
      this.dynamicBudget = Math.max(this.config.minPerFrame, this.dynamicBudget - 2);
    } else if (rawDt < 14 && this.dynamicBudget < this.config.maxPerFrame) {
      this.dynamicBudget = Math.min(this.config.maxPerFrame, this.dynamicBudget + 1);
    }

    if (this.driveMode === "time") {
      if (!this.completed) {
        this.elapsedMs += dt;
        const progress = Math.min(1, this.elapsedMs / this.config.durationMs);
        const desired = Math.round(this.config.targetStrokes * progress);
        const deficit = Math.max(this.config.minPerFrame, desired - this.strokesDrawn);
        const count = Math.min(this.dynamicBudget, deficit);

        this.drawBatch(count, this.getProgress());
        this.notifyProgress();
        this.publishTelemetry();

        if (progress >= 1 && this.strokesDrawn >= this.config.targetStrokes) {
          this.completed = true;
          this.notifyProgress();
          if (!this.completionReported) {
            this.completionReported = true;
            this.onComplete?.();
          }
          this.publishTelemetry();
        }
      }
    } else {
      // Scroll-driven accumulative mode
      if (this.draftActive) {
        this.draftElapsedMs += dt;
        const t = clamp01(this.draftElapsedMs / this.draftDurationMs);
        // Smooth cubic ease-out draft reveal
        const eased = 1 - Math.pow(1 - t, 3);
        const draftFloor = this.draftTarget * eased;
        if (draftFloor > this.targetProgress) {
          this.targetProgress = draftFloor;
        }
        if (t >= 1) {
          this.targetProgress = Math.max(this.targetProgress, this.draftTarget);
          this.draftActive = false;
        }
      }

      const desired = Math.round(this.config.targetStrokes * this.targetProgress);
      const deficit = desired - this.strokesDrawn;
      if (deficit > 0) {
        const count = Math.min(this.dynamicBudget, deficit);
        this.drawBatch(count, this.getProgress());
        this.reportFirstFrame();
        this.notifyProgress();
        this.publishTelemetry();

        if (this.targetProgress >= 0.999 && this.strokesDrawn >= this.config.targetStrokes) {
          this.completed = true;
          this.notifyProgress();
          if (!this.completionReported) {
            this.completionReported = true;
            this.onComplete?.();
          }
          this.publishTelemetry();
        }
      }
    }

    if (this.pendingTouches.length > 0) {
      this.flushInteractiveTouches();
    }

    if (this.hasPendingWork()) {
      this.scheduleFrame();
    } else {
      this.lastTimestamp = 0;
    }
  };

  private publishTelemetry(): void {
    const win = window as Window & {
      __v4PainterStats?: Record<string, BrushEngineStats>;
    };
    if (!win.__v4PainterStats) {
      win.__v4PainterStats = {};
    }
    win.__v4PainterStats[this.statsKey] = this.getStats();
  }

  private getPassIndex(progress: number): 0 | 1 | 2 {
    if (progress < this.config.passes[0].endProgress) return 0;
    if (progress < this.config.passes[1].endProgress) return 1;
    return 2;
  }

  private sampleAnchor(anchors: Float32Array, count: number, spreadPx: number): [number, number] {
    const guide = this.guide!;
    const idx = Math.floor(this.rng() * count) * 2;
    const gx = anchors[idx] * guide.width + (this.rng() - 0.5) * spreadPx;
    const gy = anchors[idx + 1] * guide.height + (this.rng() - 0.5) * spreadPx;
    return [
      Math.max(0, Math.min(this.width, gx + this.guideOffsetX)),
      Math.max(0, Math.min(this.height, gy + this.guideOffsetY)),
    ];
  }

  private sampleWeightedAmbientPoint(): [number, number] {
    const guide = this.guide!;
    if (!guide.sampleDensity) {
      return [this.rng() * this.width, this.rng() * this.height];
    }
    let bestX = this.rng() * this.width;
    let bestY = this.rng() * this.height;
    let bestD = guide.sampleDensity(
      Math.max(0, Math.min(guide.width, bestX - this.guideOffsetX)),
      Math.max(0, Math.min(guide.height, bestY - this.guideOffsetY)),
    );

    for (let attempt = 0; attempt < 5; attempt++) {
      const x = this.rng() * this.width;
      const y = this.rng() * this.height;
      const d = guide.sampleDensity(
        Math.max(0, Math.min(guide.width, x - this.guideOffsetX)),
        Math.max(0, Math.min(guide.height, y - this.guideOffsetY)),
      );
      if (this.rng() < d) {
        return [x, y];
      }
      if (d > bestD) {
        bestX = x;
        bestY = y;
        bestD = d;
      }
    }
    return [bestX, bestY];
  }

  private pickSeedPoint(passIndex: 0 | 1 | 2): [number, number] {
    const guide = this.guide!;

    if (this.layerMode === "far") {
      return this.sampleWeightedAmbientPoint();
    }

    if (this.layerMode === "mid" || this.layerMode === "heading") {
      const spread = this.layerMode === "heading" ? 2.5 : passIndex === 0 ? 7 : passIndex === 1 ? 4.5 : 3;
      if (passIndex === 2 && guide.detailAnchorCount > 0 && this.rng() < 0.58) {
        return this.sampleAnchor(guide.detailAnchors, guide.detailAnchorCount, spread);
      }
      if (guide.primaryAnchorCount > 0) {
        return this.sampleAnchor(guide.primaryAnchors, guide.primaryAnchorCount, spread);
      }
      return [this.rng() * this.width, this.rng() * this.height];
    }

    if (guide.kind === "text") {
      if (passIndex === 0) {
        if (guide.primaryAnchorCount > 0 && this.rng() < 0.34) {
          return this.sampleAnchor(guide.primaryAnchors, guide.primaryAnchorCount, 8);
        }
        return this.sampleWeightedAmbientPoint();
      }
      if (passIndex === 1) {
        if (guide.primaryAnchorCount > 0 && this.rng() < 0.58) {
          return this.sampleAnchor(guide.primaryAnchors, guide.primaryAnchorCount, 5);
        }
        return this.sampleWeightedAmbientPoint();
      }
      const r = this.rng();
      if (guide.detailAnchorCount > 0 && r < 0.48) {
        return this.sampleAnchor(guide.detailAnchors, guide.detailAnchorCount, 3.5);
      }
      if (guide.primaryAnchorCount > 0 && r < 0.76) {
        return this.sampleAnchor(guide.primaryAnchors, guide.primaryAnchorCount, 4.5);
      }
      return this.sampleWeightedAmbientPoint();
    }

    // Abstract Portrait / Image guides
    if (passIndex === 0) {
      if (guide.primaryAnchorCount > 0 && this.rng() < 0.42) {
        return this.sampleAnchor(guide.primaryAnchors, guide.primaryAnchorCount, 14);
      }
      return this.sampleWeightedAmbientPoint();
    }
    if (passIndex === 1) {
      if (guide.primaryAnchorCount > 0 && this.rng() < 0.62) {
        return this.sampleAnchor(guide.primaryAnchors, guide.primaryAnchorCount, 10);
      }
      return this.sampleWeightedAmbientPoint();
    }
    if (guide.detailAnchorCount > 0 && this.rng() < 0.72) {
      return this.sampleAnchor(guide.detailAnchors, guide.detailAnchorCount, 8);
    }
    if (guide.primaryAnchorCount > 0 && this.rng() < 0.85) {
      return this.sampleAnchor(guide.primaryAnchors, guide.primaryAnchorCount, 10);
    }
    return this.sampleWeightedAmbientPoint();
  }

  private drawBatch(count: number, progress: number): void {
    if (!this.guide) return;
    const t0 = performance.now();

    if (this.guide instanceof SvgSceneGuideSource) {
      this.drawSvgSceneBatch(this.guide, count, progress);
      this.totalDrawMs += performance.now() - t0;
      this.drawSamples++;
      this.onStrokesPainted?.();
      return;
    }

    const passIndex = this.getPassIndex(progress);
    const pass = this.config.passes[passIndex];

    for (let i = 0; i < count; i++) {
      if (this.layerMode === "near") {
        this.drawNearSplatterCluster(passIndex);
      } else {
        const [x, y] = this.pickSeedPoint(passIndex);
        this.drawImpastoStroke(x, y, pass, passIndex, false);
      }
      this.strokesDrawn++;
    }
    this.totalDrawMs += performance.now() - t0;
    this.drawSamples++;
    this.onStrokesPainted?.();
  }

  /**
   * Paint a batch of Ukiyo-e + Oil Impasto strokes for an `SvgSceneGuideSource`
   * along with progressive calligraphic sumi-ink outlines (`#outline`).
   */
  private drawSvgSceneBatch(guide: SvgSceneGuideSource, count: number, progress: number): void {
    const isCombined = this.layerMode === "combined";

    for (let i = 0; i < count; i++) {
      const curProg = this.strokesDrawn / Math.max(1, this.config.targetStrokes);
      let activeLayer: SceneLayerName;
      let layerProg: number;

      if (isCombined) {
        const farCut = this.preset === "vignette" ? 0.18 : 0.38;
        const midCut = this.preset === "vignette" ? 0.72 : 0.80;
        if (curProg < farCut) {
          activeLayer = "far";
          layerProg = curProg / farCut;
        } else if (curProg < midCut) {
          activeLayer = "mid";
          layerProg = (curProg - farCut) / (midCut - farCut);
        } else {
          activeLayer = "near";
          layerProg = (curProg - midCut) / (1 - midCut);
        }
      } else {
        activeLayer =
          this.layerMode === "far" || this.layerMode === "near" ? this.layerMode : "mid";
        layerProg = curProg;
      }

      const passIndex = this.getPassIndex(layerProg);
      const pass = this.config.passes[passIndex];
      const layerAnchors = guide.getLayerAnchors(activeLayer);

      if (layerAnchors.anchorCount > 0) {
        const spread = passIndex === 0 ? 8 : passIndex === 1 ? 5 : 3;
        const useDetail =
          passIndex === 2 && layerAnchors.detailAnchorCount > 0 && this.rng() < 0.56;
        const [x, y] = useDetail
          ? this.sampleAnchor(layerAnchors.detailAnchors, layerAnchors.detailAnchorCount, spread)
          : this.sampleAnchor(layerAnchors.anchors, layerAnchors.anchorCount, spread);
        this.drawSvgLayerImpastoStroke(guide, activeLayer, x, y, pass, passIndex, false);
      }

      this.strokesDrawn++;

      // Flush any sumi-ink outline segments scheduled up to this layer's progress
      this.flushSvgOutlines(guide, activeLayer, Math.min(1, layerProg + 0.02));
    }

    // Ensure final outlines complete cleanly at progress >= 0.99
    if (!isCombined && progress >= 0.98) {
      const activeLayer: SceneLayerName =
        this.layerMode === "far" || this.layerMode === "near" ? this.layerMode : "mid";
      this.flushSvgOutlines(guide, activeLayer, 1.0);
    } else if (isCombined && progress >= 0.98) {
      this.flushSvgOutlines(guide, "far", 1.0);
      this.flushSvgOutlines(guide, "mid", 1.0);
      this.flushSvgOutlines(guide, "near", 1.0);
    }
  }

  private flushSvgOutlines(
    guide: SvgSceneGuideSource,
    layer: SceneLayerName,
    layerProgress: number,
  ): void {
    const segments = guide.getOutlineSegments(layer);
    let idx = this.drawnOutlineIndices[layer];
    while (idx < segments.length && segments[idx].revealAt <= layerProgress) {
      this.drawSumiOutlineSegment(segments[idx], guide.theme === "dark");
      idx++;
    }
    this.drawnOutlineIndices[layer] = idx;
  }

  /**
   * Paint a single calligraphic Ukiyo-e sumi-ink outline segment using a true variable-width
   * tapered brush ribbon + fine dry-brush bristle hairs (Section 15.1 — no uniform vector wires!).
   */
  private drawSumiOutlineSegment(seg: OutlineStrokeSegment, isDarkTheme: boolean): void {
    if (seg.count < 2) return;
    const ctx = this.ctx;
    const dimScale = Math.max(0.45, Math.min(1.18, Math.min(this.width, this.height) / 560));
    const maxHalfW = Math.max(0.8, 1.55 * seg.weight * dimScale);

    // Choose authentic woodblock pigment based on semantic ink style
    let inkR = isDarkTheme ? 16 : 24;
    let inkG = isDarkTheme ? 11 : 19;
    let inkB = isDarkTheme ? 9 : 16;
    let mainAlpha = isDarkTheme ? 0.78 : 0.74;

    if (seg.inkStyle === "indigo") {
      // Soft indigo-sumi for Mt Fuji flanks & winter snowlines so edges harmonize with snow/sky
      inkR = 32;
      inkG = 52;
      inkB = 76;
      mainAlpha = 0.62;
    } else if (seg.inkStyle === "bark") {
      inkR = 38;
      inkG = 28;
      inkB = 22;
      mainAlpha = 0.72;
    } else if (seg.veinAccent || seg.inkStyle === "vein") {
      inkR = isDarkTheme ? 72 : 94;
      inkG = isDarkTheme ? 32 : 30;
      inkB = isDarkTheme ? 20 : 20;
      mainAlpha = isDarkTheme ? 0.56 : 0.68;
    }

    const n = seg.count;
    const ox = this.guideOffsetX;
    const oy = this.guideOffsetY;

    // Precompute smooth normals & organic variable-width pressure profile (thin entry -> lush belly -> tapered whisker exit)
    const phase = this.rng() * Math.PI * 2;
    const bellySkew = 0.36 + this.rng() * 0.28; // natural hand pressure peak slightly off-center
    const leftX = new Float32Array(n);
    const leftY = new Float32Array(n);
    const rightX = new Float32Array(n);
    const rightY = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const prev = Math.max(0, i - 1);
      const next = Math.min(n - 1, i + 1);
      const dx = seg.ptsX[next] - seg.ptsX[prev];
      const dy = seg.ptsY[next] - seg.ptsY[prev];
      const dLen = Math.hypot(dx, dy) || 1;
      const nx = -dy / dLen;
      const ny = dx / dLen;

      const t = i / Math.max(1, n - 1);
      // Tapered brush pressure curve: delicate entry, expressive weighted belly, crisp tapering tip
      const env = Math.sin(Math.pow(t, bellySkew + 0.35) * Math.PI);
      const handWave = 0.84 + 0.26 * Math.sin(t * Math.PI * 3.1 + phase);
      const halfW = Math.max(0.22, maxHalfW * (0.18 + 0.92 * Math.pow(Math.max(0, env), 0.72) * handWave));

      const cx = seg.ptsX[i] + ox;
      const cy = seg.ptsY[i] + oy;
      leftX[i] = cx + nx * halfW;
      leftY[i] = cy + ny * halfW;
      rightX[i] = cx - nx * halfW;
      rightY[i] = cy - ny * halfW;
    }

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // 1. Primary filled calligraphic brush ribbon (true variable thickness!)
    ctx.beginPath();
    ctx.moveTo(leftX[0], leftY[0]);
    for (let i = 1; i < n; i++) {
      ctx.lineTo(leftX[i], leftY[i]);
    }
    for (let i = n - 1; i >= 0; i--) {
      ctx.lineTo(rightX[i], rightY[i]);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(${inkR}, ${inkG}, ${inkB}, ${mainAlpha.toFixed(3)})`;
    ctx.fill();

    // 2. Dry-brush outer bristle hair (飞白 / sumi tooth) running slightly offset along the belly
    if (n >= 4) {
      const hairStart = this.rng() < 0.5 ? 1 : 0;
      const hairEnd = Math.max(hairStart + 2, n - (this.rng() < 0.6 ? 1 : 0));
      const side = this.rng() < 0.5 ? 1 : -1;
      const hairShift = side * maxHalfW * (0.65 + this.rng() * 0.45);
      ctx.beginPath();
      for (let i = hairStart; i < hairEnd; i++) {
        const prev = Math.max(0, i - 1);
        const next = Math.min(n - 1, i + 1);
        const dx = seg.ptsX[next] - seg.ptsX[prev];
        const dy = seg.ptsY[next] - seg.ptsY[prev];
        const dLen = Math.hypot(dx, dy) || 1;
        const px = seg.ptsX[i] + ox + (-dy / dLen) * hairShift;
        const py = seg.ptsY[i] + oy + (dx / dLen) * hairShift;
        if (i === hairStart) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = `rgba(${inkR}, ${inkG}, ${inkB}, ${(mainAlpha * 0.42).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.55, maxHalfW * 0.34);
      ctx.stroke();
    }

    // 3. On dark autumn gallery, add a delicate warm burnt-gold/sienna catchlight along key leaf veins
    if (seg.veinAccent && isDarkTheme) {
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const px = seg.ptsX[i] + ox - 0.5;
        const py = seg.ptsY[i] + oy - 0.5;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = "rgba(222, 146, 66, 0.32)";
      ctx.lineWidth = Math.max(0.6, maxHalfW * 0.36);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Paint delicate clustered 5-petal sakura blossoms (Section 15.1):
   * Individual tapered painterly petals radiating from a dainty carmine/gold stamen center,
   * replacing rounded pink blob smears with refined Ukiyo-e oil brushwork.
   */
  private drawSakuraFivePetalCluster(
    cx: number,
    cy: number,
    baseR: number,
    baseG: number,
    baseB: number,
    passIndex: 0 | 1 | 2,
    dimScale: number,
  ): void {
    const ctx = this.ctx;
    ctx.save();

    if (passIndex === 0) {
      // Soft airy pale blush glaze dab + 1 early 5-petal bloom so 30% draft feels light & delicate
      const mistR = (8 + this.rng() * 8) * dimScale;
      ctx.beginPath();
      ctx.ellipse(
        cx,
        cy,
        mistR,
        mistR * (0.7 + this.rng() * 0.3),
        this.rng() * Math.PI,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = `rgba(${baseR}, ${baseG}, ${baseB}, ${(0.18 + this.rng() * 0.14).toFixed(3)})`;
      ctx.fill();
    }

    // Paint 1-2 crisp miniature 5-petal sakura flowers per stroke seed
    const blossomCount = passIndex === 0 ? 1 : this.rng() < 0.42 ? 2 : 1;
    for (let f = 0; f < blossomCount; f++) {
      const fx = f === 0 ? cx : cx + (this.rng() - 0.5) * 14 * dimScale;
      const fy = f === 0 ? cy : cy + (this.rng() - 0.5) * 14 * dimScale;
      const flowerRadius =
        (passIndex === 2 ? 5.2 + this.rng() * 5.2 : 6.4 + this.rng() * 6.4) * dimScale;
      const rot = this.rng() * Math.PI * 2;
      const tilt = 0.62 + this.rng() * 0.38; // natural 3D foreshortening
      const petalCount = this.rng() < 0.16 ? 3 : 5; // occasional side-profile 3-petal blossom

      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(rot);
      ctx.scale(1, tilt);

      // Slight per-blossom pigment nuance between sakura pink, gofun white-blush & rose depth
      const shadeRoll = this.rng();
      const pr = shadeRoll < 0.32 ? 255 : shadeRoll < 0.78 ? baseR : Math.max(200, baseR - 18);
      const pg = shadeRoll < 0.32 ? 245 : shadeRoll < 0.78 ? baseG : Math.max(134, baseG - 26);
      const pb = shadeRoll < 0.32 ? 244 : shadeRoll < 0.78 ? baseB : Math.max(152, baseB - 22);
      const petalAlpha = passIndex === 0 ? 0.58 : 0.74 + this.rng() * 0.22;

      for (let p = 0; p < petalCount; p++) {
        const a = (p / petalCount) * Math.PI * 2 + (this.rng() - 0.5) * 0.18;
        const pLen = flowerRadius * (0.86 + this.rng() * 0.28);
        const pW = pLen * (0.36 + this.rng() * 0.12);
        const tipShift = (this.rng() - 0.5) * pW * 0.25;

        ctx.save();
        ctx.rotate(a);

        // Dainty notched sakura petal painted with soft painterly curvature
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-pW * 0.9, -pLen * 0.36, -pW * 0.72, -pLen * 0.92, -pW * 0.14 + tipShift, -pLen);
        ctx.lineTo(tipShift, -pLen * 0.87); // characteristic sakura cherry petal notch!
        ctx.lineTo(pW * 0.14 + tipShift, -pLen);
        ctx.bezierCurveTo(pW * 0.72, -pLen * 0.92, pW * 0.9, -pLen * 0.36, 0, 0);
        ctx.closePath();

        const jitter = Math.round((this.rng() - 0.5) * 12);
        ctx.fillStyle = `rgba(${Math.min(255, Math.max(0, pr + jitter))}, ${Math.min(255, Math.max(0, pg + jitter))}, ${Math.min(255, Math.max(0, pb + jitter))}, ${petalAlpha.toFixed(3)})`;
        ctx.fill();

        // Subtle sunlit gofun highlight ridge on 1 edge of petal
        if (this.rng() < 0.55) {
          ctx.beginPath();
          ctx.moveTo(0, -pLen * 0.18);
          ctx.quadraticCurveTo(pW * 0.35, -pLen * 0.56, pW * 0.12, -pLen * 0.88);
          ctx.strokeStyle = `rgba(255, 251, 244, ${(petalAlpha * 0.48).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.55, pW * 0.22);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Crisp carmine-rose calyx & 2-3 tiny pale gold pollen stamens in center
      if (petalCount === 5) {
        const coreR = Math.max(0.9, flowerRadius * 0.16);
        ctx.beginPath();
        ctx.arc(0, 0, coreR, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(176, 62, 82, ${(petalAlpha * 0.78).toFixed(3)})`;
        ctx.fill();

        const dots = 3;
        for (let d = 0; d < dots; d++) {
          const da = (d / dots) * Math.PI * 2 + this.rng() * 0.9;
          const dr = coreR * (1.1 + this.rng() * 0.75);
          ctx.beginPath();
          ctx.arc(Math.cos(da) * dr, Math.sin(da) * dr, Math.max(0.55, coreR * 0.42), 0, Math.PI * 2);
          ctx.fillStyle = `rgba(242, 206, 124, ${(petalAlpha * 0.82).toFixed(3)})`;
          ctx.fill();
        }
      }

      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Paint a single delicate drifting sakura petal flick.
   */
  private drawSingleSakuraPetal(
    cx: number,
    cy: number,
    r: number,
    g: number,
    b: number,
    dimScale: number,
  ): void {
    const ctx = this.ctx;
    const len = (5.5 + this.rng() * 4.5) * dimScale;
    const w = len * 0.42;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.rng() * Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(0, len * 0.5);
    ctx.bezierCurveTo(-w, len * 0.1, -w * 0.8, -len * 0.42, -w * 0.15, -len * 0.5);
    ctx.lineTo(0, -len * 0.36);
    ctx.lineTo(w * 0.15, -len * 0.5);
    ctx.bezierCurveTo(w * 0.8, -len * 0.42, w, len * 0.1, 0, len * 0.5);
    ctx.closePath();
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(0.72 + this.rng() * 0.22).toFixed(3)})`;
    ctx.fill();
    ctx.restore();
  }

  /**
   * Paint a crisp 5-lobed painterly Japanese momiji maple leaf drifting through mid-air.
   */
  private drawFallingMomijiLeaf(
    cx: number,
    cy: number,
    r: number,
    g: number,
    b: number,
    dimScale: number,
  ): void {
    const ctx = this.ctx;
    const size = (6.8 + this.rng() * 5.2) * dimScale;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.rng() * Math.PI * 2);
    ctx.scale(1, 0.72 + this.rng() * 0.28);

    const lobes = [-1.18, -0.58, 0, 0.58, 1.18];
    const lengths = [0.64, 0.88, 1.08, 0.88, 0.64];
    const alpha = 0.74 + this.rng() * 0.22;

    ctx.beginPath();
    ctx.moveTo(0, size * 0.28);
    for (let i = 0; i < lobes.length; i++) {
      const a = lobes[i] - Math.PI * 0.5;
      const len = size * lengths[i];
      const spread = 0.22;
      ctx.lineTo(Math.cos(a - spread) * len * 0.42, Math.sin(a - spread) * len * 0.42);
      ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
      ctx.lineTo(Math.cos(a + spread) * len * 0.42, Math.sin(a + spread) * len * 0.42);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
    ctx.fill();

    // Fine warm leaf vein & stem
    ctx.beginPath();
    ctx.moveTo(0, size * 0.56);
    ctx.lineTo(0, -size * 0.62);
    ctx.strokeStyle = `rgba(255, 224, 152, ${(alpha * 0.42).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.6, size * 0.08);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Paint a soft luminous warm amber gas-lamp atmospheric glow wash (zero dark impasto grooves).
   */
  private drawOtaruLampGlowStroke(
    cx: number,
    cy: number,
    r: number,
    g: number,
    b: number,
    isCore: boolean,
    passIndex: 0 | 1 | 2,
    dimScale: number,
  ): void {
    const ctx = this.ctx;
    ctx.save();
    const rad = isCore
      ? (4.8 + this.rng() * 5.2) * dimScale
      : (passIndex === 0 ? 15 + this.rng() * 14 : 9 + this.rng() * 10) * dimScale;
    const alpha = isCore
      ? 0.52 + this.rng() * 0.34
      : passIndex === 0
        ? 0.14 + this.rng() * 0.10
        : 0.18 + this.rng() * 0.14;
    const grad = ctx.createRadialGradient(cx, cy, rad * 0.08, cx, cy, rad);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(${r}, ${Math.max(0, g - 18)}, ${Math.max(0, b - 24)}, ${(alpha * 0.46).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r}, ${Math.max(0, g - 32)}, ${Math.max(0, b - 40)}, 0)`);
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  }

  /**
   * Paint soft falling night snowflakes (catching a whisper of warm gold near Otaru's gas lamps).
   */
  private drawOtaruSnowFlakeDab(
    cx: number,
    cy: number,
    dimScale: number,
  ): void {
    const ctx = this.ctx;
    const rad = (1.1 + this.rng() * 2.1) * dimScale;
    const alpha = 0.46 + this.rng() * 0.42;
    const warmTint = this.rng() < 0.22;
    const r = 255;
    const g = warmTint ? 242 : 251;
    const b = warmTint ? 212 : 246;

    ctx.save();
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad * 1.45);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.65, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.48).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 1.45, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  }

  /**
   * Trace a single directional oil-impasto brushstroke inside an SVG scene layer (`far`, `mid`, `near`).
   */
  private drawSvgLayerImpastoStroke(
    guide: SvgSceneGuideSource,
    layer: SceneLayerName,
    startX: number,
    startY: number,
    pass: PassSpec,
    passIndex: 0 | 1 | 2,
    interactiveAccent: boolean,
    useVortex = false,
  ): void {
    const vortex = useVortex || this.vortex.active ? this.vortex : undefined;
    const gx0 = Math.max(0, Math.min(guide.width, startX - this.guideOffsetX));
    const gy0 = Math.max(0, Math.min(guide.height, startY - this.guideOffsetY));

    const origin = guide.sampleLayer(layer, gx0, gy0, this.rng, vortex, passIndex);
    if (origin.roleId === 0 || origin.alphaScale <= 0.01) return;

    const [r, g, b] = guide.tonePigment(origin, this.rng, interactiveAccent);
    const dimScale =
      this.preset === "vignette"
        ? Math.max(0.55, Math.min(1.1, Math.min(this.width, this.height) / 220))
        : Math.max(0.42, Math.min(1.15, Math.min(this.width, this.height) / 580));

    // Dedicated delicate brushwork for sakura blossoms, falling autumn leaves, Otaru gas lamps & night snow
    const roleName = guide.getRoleName(origin.roleId);
    if (roleName === "sakura-blossom") {
      this.drawSakuraFivePetalCluster(startX, startY, r, g, b, passIndex, dimScale);
      return;
    }
    if (roleName === "sakura-petal") {
      this.drawSingleSakuraPetal(startX, startY, r, g, b, dimScale);
      return;
    }
    if (roleName === "tsutenkyo-falling-leaf") {
      // Keep each falling leaf crisp and distinct (1-2 graceful momiji leaves per spot, not confetti!)
      if (passIndex !== 2 || this.rng() < 0.72) return;
      this.drawFallingMomijiLeaf(startX, startY, r, g, b, dimScale * 1.25);
      return;
    }
    if (roleName === "otaru-lamp-glow" || roleName === "otaru-lamp-far") {
      this.drawOtaruLampGlowStroke(startX, startY, r, g, b, false, passIndex, dimScale);
      return;
    }
    if (roleName === "otaru-lamp-core") {
      this.drawOtaruLampGlowStroke(startX, startY, r, g, b, true, passIndex, dimScale);
      return;
    }
    if (roleName === "otaru-snowfall") {
      this.drawOtaruSnowFlakeDab(startX, startY, dimScale);
      return;
    }
    if (roleName === "hanabi-lantern-glow") {
      this.drawOtaruLampGlowStroke(startX, startY, r, g, b, false, passIndex, dimScale * 0.92);
      return;
    }
    if (roleName === "hanabi-lantern-core") {
      this.drawOtaruLampGlowStroke(startX, startY, r, g, b, true, passIndex, dimScale * 0.84);
      return;
    }
    if (roleName === "hanabi-distant-light") {
      this.drawOtaruLampGlowStroke(startX, startY, r, g, b, true, passIndex, dimScale * 0.44);
      return;
    }

    let strokeLen = (pass.lenMin + this.rng() * (pass.lenMax - pass.lenMin)) * dimScale;
    let strokeWidth = (pass.widthMin + this.rng() * (pass.widthMax - pass.widthMin)) * dimScale;
    let baseAlpha = (pass.alphaMin + this.rng() * (pass.alphaMax - pass.alphaMin)) * origin.alphaScale;

    if (origin.strokeScale) strokeLen *= origin.strokeScale;
    if (origin.widthScale) strokeWidth *= origin.widthScale;
    baseAlpha = Math.max(0.12, Math.min(0.96, baseAlpha));

    const isBotanicalLeaf =
      roleName.startsWith("tsutenkyo-leaf-") ||
      roleName === "maple-leaf" ||
      roleName === "maple-highlight" ||
      roleName === "maple-gold";
    const stepTarget = isBotanicalLeaf ? 2.8 : 5.0;
    const totalSteps = Math.max(4, Math.min(MAX_STROKE_POINTS - 2, Math.round(strokeLen / stepTarget)));
    const halfSteps = Math.max(2, Math.floor(totalSteps * 0.5));
    const stepLen = strokeLen / totalSteps;

    const sampleFieldAngle = (cx: number, cy: number): number => {
      const gx = Math.max(0, Math.min(guide.width, cx - this.guideOffsetX));
      const gy = Math.max(0, Math.min(guide.height, cy - this.guideOffsetY));
      return guide.sampleLayerAngle(layer, gx, gy, vortex);
    };

    const blendAngle = (prev: number, next: number): number => {
      let a = next;
      if (Math.cos(a - prev) < 0) a += Math.PI;
      const diff = Math.atan2(Math.sin(a - prev), Math.cos(a - prev));
      return prev + diff * 0.84;
    };

    let bx = startX;
    let by = startY;
    let backCount = 0;
    let prevAngle = origin.angle;

    for (let s = 1; s <= halfSteps; s++) {
      const a1 = blendAngle(prevAngle, sampleFieldAngle(bx, by));
      const mx = bx - Math.cos(a1) * stepLen * 0.5;
      const my = by - Math.sin(a1) * stepLen * 0.5;
      const a2 = blendAngle(a1, sampleFieldAngle(mx, my));
      prevAngle = a2;

      const nx = bx - Math.cos(a2) * stepLen;
      const ny = by - Math.sin(a2) * stepLen;
      const ngx = Math.max(0, Math.min(guide.width, nx - this.guideOffsetX));
      const ngy = Math.max(0, Math.min(guide.height, ny - this.guideOffsetY));

      if (s >= 2 && guide.shouldTerminateLayerStroke(layer, ngx, ngy, origin.roleId, this.rng)) {
        break;
      }
      if (nx < -24 || nx > this.width + 24 || ny < -24 || ny > this.height + 24) break;
      bx = nx;
      by = ny;
      this.backX[backCount] = bx;
      this.backY[backCount] = by;
      backCount++;
    }

    let fx = startX;
    let fy = startY;
    let fwdCount = 0;
    prevAngle = origin.angle;

    for (let s = 1; s <= totalSteps - halfSteps; s++) {
      const a1 = blendAngle(prevAngle, sampleFieldAngle(fx, fy));
      const mx = fx + Math.cos(a1) * stepLen * 0.5;
      const my = fy + Math.sin(a1) * stepLen * 0.5;
      const a2 = blendAngle(a1, sampleFieldAngle(mx, my));
      prevAngle = a2;

      const nx = fx + Math.cos(a2) * stepLen;
      const ny = fy + Math.sin(a2) * stepLen;
      const ngx = Math.max(0, Math.min(guide.width, nx - this.guideOffsetX));
      const ngy = Math.max(0, Math.min(guide.height, ny - this.guideOffsetY));

      if (s >= 2 && guide.shouldTerminateLayerStroke(layer, ngx, ngy, origin.roleId, this.rng)) {
        break;
      }
      if (nx < -24 || nx > this.width + 24 || ny < -24 || ny > this.height + 24) break;
      fx = nx;
      fy = ny;
      this.fwdX[fwdCount] = fx;
      this.fwdY[fwdCount] = fy;
      fwdCount++;
    }

    let pointCount = 0;
    for (let i = backCount - 1; i >= 0; i--) {
      this.ptsX[pointCount] = this.backX[i];
      this.ptsY[pointCount] = this.backY[i];
      pointCount++;
    }
    this.ptsX[pointCount] = startX;
    this.ptsY[pointCount] = startY;
    pointCount++;
    for (let i = 0; i < fwdCount; i++) {
      this.ptsX[pointCount] = this.fwdX[i];
      this.ptsY[pointCount] = this.fwdY[i];
      pointCount++;
    }
    if (pointCount < 2) return;

    for (let i = 0; i < pointCount; i++) {
      const prev = Math.max(0, i - 1);
      const next = Math.min(pointCount - 1, i + 1);
      const dx = this.ptsX[next] - this.ptsX[prev];
      const dy = this.ptsY[next] - this.ptsY[prev];
      const dLen = Math.hypot(dx, dy) || 1;
      this.normX[i] = -dy / dLen;
      this.normY[i] = dx / dLen;
    }

    const ctx = this.ctx;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const heavyStart = this.rng() < 0.65;

    // Impasto shadow groove (subtle on soft sky washes, crisp on solid forms)
    if (pass.ridgeStrength > 0 && strokeWidth >= 3.2 && pointCount >= 3 && origin.alphaScale > 0.7) {
      const shadowOffset = -strokeWidth * 0.32;
      ctx.beginPath();
      for (let i = 0; i < pointCount; i++) {
        const px = this.ptsX[i] + 0.8 + this.normX[i] * shadowOffset;
        const py = this.ptsY[i] + 0.9 + this.normY[i] * shadowOffset;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      const shadowAlpha = Math.min(0.24, baseAlpha * pass.ridgeStrength * 0.56);
      ctx.strokeStyle = `rgba(22, 16, 12, ${shadowAlpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(1.0, strokeWidth * 0.22);
      ctx.stroke();
    }

    // Multi-bristle oil paint ribbon
    const bristleCount =
      pass.bristlesMin + Math.floor(this.rng() * (pass.bristlesMax - pass.bristlesMin + 1));
    const spread = strokeWidth * 0.74;
    const baseBristleWidth = Math.max(0.85, (strokeWidth / bristleCount) * 1.66);
    const hasSecondary = Boolean(origin.secondaryRgb && (origin.secondaryRatio ?? 0) > 0);
    const secRgb = origin.secondaryRgb;
    const secRatio = origin.secondaryRatio ?? 0;

    for (let bi = 0; bi < bristleCount; bi++) {
      const frac = bristleCount === 1 ? 0 : bi / (bristleCount - 1) - 0.5;
      const isOuter = Math.abs(frac) > 0.32;
      const useSecondary = hasSecondary && secRgb && this.rng() < secRatio;
      const baseR = useSecondary ? secRgb[0] : r;
      const baseG = useSecondary ? secRgb[1] : g;
      const baseB = useSecondary ? secRgb[2] : b;

      const shadeDelta = Math.round((this.rng() - 0.5) * (passIndex === 0 ? 12 : 18));
      const br = Math.max(0, Math.min(255, baseR + shadeDelta));
      const bg = Math.max(0, Math.min(255, baseG + shadeDelta));
      const bb = Math.max(0, Math.min(255, baseB + shadeDelta));

      let startIdx = 0;
      let endIdx = pointCount;
      if (isOuter && pointCount >= 5) {
        if (this.rng() < 0.48) startIdx = 1;
        if (this.rng() < 0.68) endIdx = Math.max(startIdx + 2, pointCount - 1);
      }

      const normalJitter = (this.rng() - 0.5) * Math.min(1.8, strokeWidth * 0.11);
      const baseOffset = frac * spread + normalJitter;
      const bristleAlpha = Math.max(
        0.12,
        Math.min(0.96, baseAlpha * (isOuter ? 0.66 + this.rng() * 0.26 : 0.86 + this.rng() * 0.2)),
      );
      const wScale = 0.88 + this.rng() * 0.24;

      ctx.beginPath();
      for (let i = startIdx; i < endIdx; i++) {
        const t = i / Math.max(1, pointCount - 1);
        const pressure = heavyStart
          ? 0.86 + Math.sin(t * Math.PI) * 0.18 - t * 0.14
          : 0.56 + Math.sin(t * Math.PI) * 0.46;
        const px = this.ptsX[i] + this.normX[i] * baseOffset * pressure;
        const py = this.ptsY[i] + this.normY[i] * baseOffset * pressure;
        if (i === startIdx) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, ${bristleAlpha.toFixed(3)})`;
      ctx.lineWidth = baseBristleWidth * wScale;
      ctx.stroke();
    }

    // Specular impasto ridge catchlight
    if (pass.ridgeStrength > 0 && strokeWidth >= 3.0 && pointCount >= 3 && origin.alphaScale > 0.72) {
      const highlightStart = pointCount >= 5 ? 1 : 0;
      const highlightEnd = Math.max(highlightStart + 2, Math.floor(pointCount * 0.82));
      const ridgeOffset = strokeWidth * 0.26;
      ctx.beginPath();
      for (let i = highlightStart; i < highlightEnd; i++) {
        const px = this.ptsX[i] - 0.7 + this.normX[i] * ridgeOffset;
        const py = this.ptsY[i] - 0.8 + this.normY[i] * ridgeOffset;
        if (i === highlightStart) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      const ridgeAlpha = Math.min(0.42, baseAlpha * pass.ridgeStrength * (origin.lum > 0.4 ? 0.82 : 0.48));
      ctx.strokeStyle = `rgba(255, 251, 240, ${ridgeAlpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(0.75, strokeWidth * 0.15);
      ctx.stroke();
    }
  }

  /**
   * Restrained, refined foreground oil-paint splatters & tangential brush flicks for `[data-v4-layer="near"]`.
   * Sparse by design ("少而精") so foreground parallax adds physical depth without cluttering legibility.
   */
  private drawNearSplatterCluster(passIndex: 0 | 1 | 2): void {
    const guide = this.guide!;
    const ctx = this.ctx;
    const isDark = guide.priming.toUpperCase() === "#1C1714";
    const palette = isDark ? SPLATTER_DARK_PALETTE : SPLATTER_LIGHT_PALETTE;

    // Anchor splatters tastefully around calligraphy peaks or sweeping outer diagonal — avoid burying text centers
    let cx: number;
    let cy: number;
    if (guide.detailAnchorCount > 0 && this.rng() < 0.68) {
      const [ax, ay] = this.sampleAnchor(guide.detailAnchors, guide.detailAnchorCount, 26);
      const flingAngle = this.rng() * Math.PI * 2;
      const flingDist = 18 + this.rng() * 58;
      cx = ax + Math.cos(flingAngle) * flingDist;
      cy = ay + Math.sin(flingAngle) * flingDist * 0.78;
    } else {
      const t = 0.08 + this.rng() * 0.84;
      cx = t * this.width + (this.rng() - 0.5) * this.width * 0.14;
      cy = (0.64 - t * 0.34) * this.height + (this.rng() - 0.5) * this.height * 0.34;
    }

    if (cx < 14 || cx > this.width - 14 || cy < 14 || cy > this.height - 14) return;

    const gx = Math.max(0, Math.min(guide.width, cx - this.guideOffsetX));
    const gy = Math.max(0, Math.min(guide.height, cy - this.guideOffsetY));
    const flowAngle = guide.sampleAmbientAngle
      ? guide.sampleAmbientAngle(gx, gy)
      : guide.sampleAngle(gx, gy);

    // Pick curated oil pigment (vermilion & ochre favored, subtle ink/ivory sparks)
    const roll = this.rng();
    const color =
      roll < 0.44
        ? palette[0]
        : roll < 0.66
          ? palette[1]
          : roll < 0.84
            ? palette[2]
            : palette[Math.min(palette.length - 1, 3 + (this.rng() < 0.5 ? 0 : 1))];
    const [r, g, b] = color;

    const dimScale = Math.max(0.75, Math.min(1.2, this.width / 1200));
    const baseRadius = (passIndex === 0 ? 4.0 : passIndex === 1 ? 3.1 : 2.3) * dimScale * (0.72 + this.rng() * 0.9);
    const baseAlpha = 0.56 + this.rng() * 0.34;

    // 1. Primary elongated oil flick droplet (stretched along the calligraphic flow tangent)
    const stretch = 1.45 + this.rng() * 1.45;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(flowAngle + (this.rng() - 0.5) * 0.45);
    ctx.beginPath();
    ctx.ellipse(0, 0, baseRadius * stretch, baseRadius * 0.78, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${baseAlpha.toFixed(3)})`;
    ctx.fill();

    // Specular wet-oil catchlight on upper-left of thicker splatters
    if (baseRadius > 2.2) {
      ctx.beginPath();
      ctx.ellipse(-baseRadius * 0.32, -baseRadius * 0.22, baseRadius * 0.42, baseRadius * 0.24, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 249, 237, ${(baseAlpha * 0.42).toFixed(3)})`;
      ctx.fill();
    }
    ctx.restore();

    // 2. 2-4 tiny satellite micro-droplets flung forward along the brush flick trajectory
    const satellites = 2 + Math.floor(this.rng() * 3);
    for (let s = 0; s < satellites; s++) {
      const spread = (this.rng() - 0.5) * 0.65;
      const dist = (6 + this.rng() * 24) * dimScale;
      const sx = cx + Math.cos(flowAngle + spread) * dist;
      const sy = cy + Math.sin(flowAngle + spread) * dist;
      const sr = Math.max(0.75, baseRadius * (0.24 + this.rng() * 0.34));
      const sa = baseAlpha * (0.45 + this.rng() * 0.42);
      ctx.beginPath();
      ctx.ellipse(sx, sy, sr * (1 + this.rng() * 0.65), sr, flowAngle + spread, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${sa.toFixed(3)})`;
      ctx.fill();
    }

    // 3. Occasional crisp dry-brush micro-arc flick (adds hand-flung studio calligraphy energy)
    if (this.rng() < 0.34) {
      const arcLen = (14 + this.rng() * 26) * dimScale;
      const midX = cx + Math.cos(flowAngle) * arcLen * 0.52;
      const midY = cy + Math.sin(flowAngle) * arcLen * 0.52 - 3.5;
      const endX = cx + Math.cos(flowAngle) * arcLen;
      const endY = cy + Math.sin(flowAngle) * arcLen;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(midX, midY, endX, endY);
      ctx.lineCap = "round";
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(baseAlpha * 0.68).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.9, baseRadius * 0.55);
      ctx.stroke();
    }
  }

  private flushInteractiveTouches(): void {
    if (!this.guide) return;
    const pass = this.config.passes[1];
    const maxTouches = 3;
    let drained = 0;

    while (this.pendingTouches.length > 0 && drained < maxTouches) {
      const touch = this.pendingTouches.shift()!;
      drained++;
      this.vortex.active = true;
      this.vortex.x = touch.x - this.guideOffsetX;
      this.vortex.y = touch.y - this.guideOffsetY;
      this.vortex.vx = touch.vx;
      this.vortex.vy = touch.vy;

      const strokeCount = 2 + Math.floor(this.rng() * 3);
      for (let i = 0; i < strokeCount; i++) {
        const angle = this.rng() * Math.PI * 2;
        const dist = this.rng() * 32;
        const sx = Math.max(0, Math.min(this.width, touch.x + Math.cos(angle) * dist));
        const sy = Math.max(0, Math.min(this.height, touch.y + Math.sin(angle) * dist));
        const accent = this.rng() < 0.24;
        if (this.guide instanceof SvgSceneGuideSource) {
          const activeLayer: SceneLayerName =
            this.layerMode === "far" || this.layerMode === "near" ? this.layerMode : "mid";
          this.drawSvgLayerImpastoStroke(this.guide, activeLayer, sx, sy, pass, 1, accent, true);
        } else {
          this.drawImpastoStroke(sx, sy, pass, 1, accent, true);
        }
        this.interactiveStrokes++;
      }
    }
    this.publishTelemetry();
  }

  /**
   * Trace a single continuous directional brushstroke bidirectionally from (startX, startY),
   * honoring running-script (行书) ligature flow continuity and layered impasto texture.
   */
  private drawImpastoStroke(
    startX: number,
    startY: number,
    pass: PassSpec,
    passIndex: 0 | 1 | 2,
    interactiveAccent: boolean,
    useVortex = false,
  ): void {
    const guide = this.guide!;
    const vortex = useVortex || this.vortex.active ? this.vortex : undefined;
    const gx0 = Math.max(0, Math.min(guide.width, startX - this.guideOffsetX));
    const gy0 = Math.max(0, Math.min(guide.height, startY - this.guideOffsetY));

    const origin =
      this.layerMode === "far" && guide instanceof TextMaskGuideSource
        ? guide.sampleBackground(gx0, gy0, this.rng, vortex, passIndex)
        : guide.sample(gx0, gy0, this.rng, vortex, passIndex);

    // Strictly isolate layers so `mid`/`heading` never leak ambient washes and `far` never draws text ink
    if ((this.layerMode === "mid" || this.layerMode === "heading") && origin.region !== "primary") {
      return;
    }

    const [r, g, b] = guide.tonePigment(origin, this.rng, interactiveAccent);

    let dimScale: number;
    if (this.preset === "heading" || this.layerMode === "heading") {
      dimScale = Math.max(0.62, Math.min(1.35, this.height / 76));
    } else if (this.preset === "hero") {
      dimScale = Math.max(0.68, Math.min(1.24, Math.min(this.width, this.height * 1.55) / 960));
    } else {
      dimScale = Math.max(0.75, Math.min(1.15, this.width / 360));
    }

    let strokeLen = (pass.lenMin + this.rng() * (pass.lenMax - pass.lenMin)) * dimScale;
    let strokeWidth = (pass.widthMin + this.rng() * (pass.widthMax - pass.widthMin)) * dimScale;
    let baseAlpha = pass.alphaMin + this.rng() * (pass.alphaMax - pass.alphaMin);

    if (origin.strokeScale) {
      strokeLen *= origin.strokeScale;
    }
    if (origin.widthScale) {
      strokeWidth *= origin.widthScale;
    }

    const isBrushScript = Boolean(guide.isBrushScript);

    if (guide.kind === "text") {
      if (origin.region === "primary") {
        // Calligraphic running-script strokes sweep longer & more fluidly along ligatures
        const lenBoost = isBrushScript
          ? passIndex === 0 ? 1.38 : passIndex === 1 ? 1.32 : 1.18
          : passIndex === 0 ? 1.15 : passIndex === 1 ? 1.12 : 1.05;
        const wBoost = isBrushScript
          ? passIndex === 0 ? 0.58 : passIndex === 1 ? 0.78 : 0.84
          : passIndex === 0 ? 0.72 : passIndex === 1 ? 0.88 : 0.92;
        strokeLen *= lenBoost;
        strokeWidth *= wBoost;
        baseAlpha = Math.min(0.96, baseAlpha * (passIndex === 0 ? 1.22 : 1.16));
      } else {
        strokeLen *= 1.18;
        strokeWidth *= 1.08;
        baseAlpha *= passIndex === 0 ? 0.92 : 0.86;
      }
    }

    const stepTarget = this.layerMode === "heading" ? 3.2 : isBrushScript && origin.region === "primary" ? 4.4 : 5.5;
    const totalSteps = Math.max(4, Math.min(MAX_STROKE_POINTS - 2, Math.round(strokeLen / stepTarget)));
    const halfSteps = Math.max(2, Math.floor(totalSteps * 0.5));
    const stepLen = strokeLen / totalSteps;

    const sampleFieldAngle = (cx: number, cy: number): number => {
      const gx = Math.max(0, Math.min(guide.width, cx - this.guideOffsetX));
      const gy = Math.max(0, Math.min(guide.height, cy - this.guideOffsetY));
      if (this.layerMode === "far" && guide.sampleAmbientAngle) {
        return guide.sampleAmbientAngle(gx, gy, vortex);
      }
      return guide.sampleAngle(gx, gy, vortex);
    };

    // Smooth angular blending keeps calligraphic curves & running-script crossings silky without kinks
    const blendAngle = (prev: number, next: number): number => {
      let a = next;
      if (Math.cos(a - prev) < 0) a += Math.PI;
      const diff = Math.atan2(Math.sin(a - prev), Math.cos(a - prev));
      const damp = isBrushScript && origin.region === "primary" ? 0.72 : 0.86;
      return prev + diff * damp;
    };

    // 1. Bidirectional RK2 streamline integration along the flow/skeleton field
    let bx = startX;
    let by = startY;
    let backCount = 0;
    let prevAngle = origin.angle;

    for (let s = 1; s <= halfSteps; s++) {
      const a1 = blendAngle(prevAngle, sampleFieldAngle(bx, by));
      const mx = bx - Math.cos(a1) * stepLen * 0.5;
      const my = by - Math.sin(a1) * stepLen * 0.5;
      const a2 = blendAngle(a1, sampleFieldAngle(mx, my));
      prevAngle = a2;

      const nx = bx - Math.cos(a2) * stepLen;
      const ny = by - Math.sin(a2) * stepLen;

      const ngx = Math.max(0, Math.min(guide.width, nx - this.guideOffsetX));
      const ngy = Math.max(0, Math.min(guide.height, ny - this.guideOffsetY));
      if (s >= 2 && guide.shouldTerminateStroke(ngx, ngy, origin, pass.edgeColorTolerance, this.rng)) {
        break;
      }
      if (nx < -28 || nx > this.width + 28 || ny < -28 || ny > this.height + 28) {
        break;
      }
      bx = nx;
      by = ny;
      this.backX[backCount] = bx;
      this.backY[backCount] = by;
      backCount++;
    }

    let fx = startX;
    let fy = startY;
    let fwdCount = 0;
    prevAngle = origin.angle;

    for (let s = 1; s <= totalSteps - halfSteps; s++) {
      const a1 = blendAngle(prevAngle, sampleFieldAngle(fx, fy));
      const mx = fx + Math.cos(a1) * stepLen * 0.5;
      const my = fy + Math.sin(a1) * stepLen * 0.5;
      const a2 = blendAngle(a1, sampleFieldAngle(mx, my));
      prevAngle = a2;

      const nx = fx + Math.cos(a2) * stepLen;
      const ny = fy + Math.sin(a2) * stepLen;

      const ngx = Math.max(0, Math.min(guide.width, nx - this.guideOffsetX));
      const ngy = Math.max(0, Math.min(guide.height, ny - this.guideOffsetY));
      if (s >= 2 && guide.shouldTerminateStroke(ngx, ngy, origin, pass.edgeColorTolerance, this.rng)) {
        break;
      }
      if (nx < -28 || nx > this.width + 28 || ny < -28 || ny > this.height + 28) {
        break;
      }
      fx = nx;
      fy = ny;
      this.fwdX[fwdCount] = fx;
      this.fwdY[fwdCount] = fy;
      fwdCount++;
    }

    // Assemble ordered continuous curve: back (reversed) -> origin -> forward
    let pointCount = 0;
    for (let i = backCount - 1; i >= 0; i--) {
      this.ptsX[pointCount] = this.backX[i];
      this.ptsY[pointCount] = this.backY[i];
      pointCount++;
    }
    this.ptsX[pointCount] = startX;
    this.ptsY[pointCount] = startY;
    pointCount++;
    for (let i = 0; i < fwdCount; i++) {
      this.ptsX[pointCount] = this.fwdX[i];
      this.ptsY[pointCount] = this.fwdY[i];
      pointCount++;
    }

    if (pointCount < 2) return;

    // Precompute unit normals at every curve vertex
    for (let i = 0; i < pointCount; i++) {
      const prev = Math.max(0, i - 1);
      const next = Math.min(pointCount - 1, i + 1);
      const dx = this.ptsX[next] - this.ptsX[prev];
      const dy = this.ptsY[next] - this.ptsY[prev];
      const dLen = Math.hypot(dx, dy) || 1;
      this.normX[i] = -dy / dLen;
      this.normY[i] = dx / dLen;
    }

    const ctx = this.ctx;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const heavyStart = this.rng() < (isBrushScript ? 0.72 : 0.65);

    // 2. Crisp directional impasto shadow groove along the bottom-right edge
    if (pass.ridgeStrength > 0 && strokeWidth >= 3.0 && pointCount >= 3) {
      const shadowOffset = -strokeWidth * 0.34;
      ctx.beginPath();
      for (let i = 0; i < pointCount; i++) {
        const px = this.ptsX[i] + 0.9 + this.normX[i] * shadowOffset;
        const py = this.ptsY[i] + 1.0 + this.normY[i] * shadowOffset;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      const shadowAlpha = Math.min(0.28, baseAlpha * pass.ridgeStrength * 0.65);
      ctx.strokeStyle = `rgba(22, 14, 9, ${shadowAlpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(1.0, strokeWidth * 0.24);
      ctx.stroke();
    }

    // 3. Multi-bristle oil paint ribbon with pressure profile + dual-loaded streaks + dry-brush fraying
    const bristleCount =
      pass.bristlesMin + Math.floor(this.rng() * (pass.bristlesMax - pass.bristlesMin + 1));
    const isTextPrimary = guide.kind === "text" && origin.region === "primary";
    const spread = strokeWidth * (isTextPrimary ? 0.66 : 0.78);
    const baseBristleWidth = Math.max(
      0.85,
      (strokeWidth / bristleCount) * (isTextPrimary ? 1.85 : 1.62),
    );

    const hasSecondary = Boolean(origin.secondaryRgb && (origin.secondaryRatio ?? 0) > 0);
    const secRgb = origin.secondaryRgb;
    const secRatio = origin.secondaryRatio ?? 0;

    for (let bi = 0; bi < bristleCount; bi++) {
      const frac = bristleCount === 1 ? 0 : bi / (bristleCount - 1) - 0.5;
      const isOuter = Math.abs(frac) > 0.32;

      const useSecondary = hasSecondary && secRgb && this.rng() < secRatio;
      const baseR = useSecondary ? secRgb[0] : r;
      const baseG = useSecondary ? secRgb[1] : g;
      const baseB = useSecondary ? secRgb[2] : b;

      const deltaRange = passIndex === 0 ? 14 : this.preset === "portrait" ? 18 : 22;
      const shadeDelta = Math.round((this.rng() - 0.5) * deltaRange);
      const br = Math.max(0, Math.min(255, baseR + shadeDelta));
      const bg = Math.max(0, Math.min(255, baseG + shadeDelta));
      const bb = Math.max(0, Math.min(255, baseB + shadeDelta));

      // Dry-brush feathered edges (飞白)
      let startIdx = 0;
      let endIdx = pointCount;
      if (isOuter && pointCount >= 5) {
        if (this.rng() < 0.52) startIdx = 1;
        if (this.rng() < 0.72) {
          endIdx = Math.max(startIdx + 2, pointCount - 1 - (this.rng() < 0.45 ? 1 : 0));
        }
      } else if (pointCount >= 6 && this.rng() < 0.26) {
        endIdx = pointCount - 1;
      }

      const normalJitter = (this.rng() - 0.5) * Math.min(2.0, strokeWidth * 0.12);
      const baseOffset = frac * spread + normalJitter;
      const bristleAlpha = Math.max(
        0.16,
        Math.min(0.98, baseAlpha * (isOuter ? 0.64 + this.rng() * 0.28 : 0.86 + this.rng() * 0.22)),
      );
      const wScale = 0.86 + this.rng() * 0.28;

      const span = endIdx - startIdx;
      const splitAt = span >= 5 ? startIdx + Math.floor(span * 0.74) : endIdx;

      ctx.beginPath();
      for (let i = startIdx; i < splitAt; i++) {
        const t = i / Math.max(1, pointCount - 1);
        const pressure = heavyStart
          ? 0.86 + Math.sin(t * Math.PI) * 0.20 - t * 0.16
          : 0.54 + Math.sin(t * Math.PI) * 0.50;
        const px = this.ptsX[i] + this.normX[i] * baseOffset * pressure;
        const py = this.ptsY[i] + this.normY[i] * baseOffset * pressure;
        if (i === startIdx) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, ${bristleAlpha.toFixed(3)})`;
      ctx.lineWidth = baseBristleWidth * wScale;
      ctx.stroke();

      if (splitAt < endIdx && splitAt > startIdx) {
        ctx.beginPath();
        const tailStart = splitAt - 1;
        for (let i = tailStart; i < endIdx; i++) {
          const t = i / Math.max(1, pointCount - 1);
          const pressure = Math.max(0.26, (1 - t) * 1.12);
          const splay = isOuter ? 1.16 : 0.86;
          const px = this.ptsX[i] + this.normX[i] * baseOffset * pressure * splay;
          const py = this.ptsY[i] + this.normY[i] * baseOffset * pressure * splay;
          if (i === tailStart) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = `rgba(${br}, ${bg}, ${bb}, ${(bristleAlpha * 0.58).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.65, baseBristleWidth * wScale * 0.52);
        ctx.stroke();
      }
    }

    // 4. Specular impasto highlight ridge
    if (pass.ridgeStrength > 0 && strokeWidth >= 2.8 && pointCount >= 3) {
      const highlightStart = pointCount >= 5 ? 1 : 0;
      const highlightEnd = Math.max(highlightStart + 2, Math.floor(pointCount * 0.82));
      const ridgeOffset = strokeWidth * 0.28;
      ctx.beginPath();
      for (let i = highlightStart; i < highlightEnd; i++) {
        const px = this.ptsX[i] - 0.8 + this.normX[i] * ridgeOffset;
        const py = this.ptsY[i] - 0.9 + this.normY[i] * ridgeOffset;
        if (i === highlightStart) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      const isDarkPrimary = origin.region === "primary" && origin.lum < 0.22;
      const ridgeAlpha = isDarkPrimary
        ? baseAlpha * pass.ridgeStrength * (passIndex === 2 ? 1.15 : 0.78)
        : origin.lum > 0.38
          ? baseAlpha * pass.ridgeStrength * 0.9
          : baseAlpha * pass.ridgeStrength * 0.42;
      ctx.strokeStyle = isDarkPrimary
        ? `rgba(255, 228, 192, ${Math.min(0.42, ridgeAlpha).toFixed(3)})`
        : `rgba(255, 249, 237, ${Math.min(0.48, ridgeAlpha).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, strokeWidth * 0.16);
      ctx.stroke();
    }
  }

  private bindObservers(): void {
    if (typeof IntersectionObserver !== "undefined") {
      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          this.inViewport = entry.isIntersecting;
          if (this.inViewport) {
            if (!this.started && this.startOnIntersect && this.driveMode === "time") {
              this.start();
            } else if (this.hasPendingWork()) {
              this.scheduleFrame();
            }
          } else {
            this.stopLoop();
          }
        },
        { threshold: 0.01, rootMargin: "120px 0px" },
      );
      this.intersectionObserver.observe(this.container);
    }

    document.addEventListener("visibilitychange", this.handleVisibilityChange);

    if (!this.externalResize && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const nextW = Math.round(entry.contentRect.width);
        const nextH = Math.round(entry.contentRect.height);
        if (nextW < 32 || nextH < 24) return;
        if (
          Math.abs(nextW - this.lastObservedW) < 24 &&
          Math.abs(nextH - this.lastObservedH) < 24
        ) {
          return;
        }
        if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
        this.resizeTimer = window.setTimeout(() => {
          this.resizeTimer = null;
          if (this.destroyed) return;
          this.resizeWithGuide(undefined, 0, 0);
        }, 220);
      });
      this.resizeObserver.observe(this.sizeElement);
    }
  }

  private bindPointerInteraction(): void {
    this.container.addEventListener("pointermove", this.handlePointerMove, { passive: true });
    this.container.addEventListener("pointerleave", this.handlePointerLeave, { passive: true });
  }

  private readonly handleVisibilityChange = (): void => {
    this.tabVisible = !document.hidden;
    if (!this.tabVisible) {
      this.stopLoop();
    } else if (this.inViewport && this.hasPendingWork()) {
      this.scheduleFrame();
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.destroyed || e.pointerType === "touch") return;
    const rect = this.sizeElement.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x > this.width || y > this.height) return;

    const vx = this.hasLastPointer ? x - this.lastPointerX : 0;
    const vy = this.hasLastPointer ? y - this.lastPointerY : 0;
    const dist = Math.hypot(vx, vy);
    if (this.hasLastPointer && dist < 5) return;

    this.lastPointerX = x;
    this.lastPointerY = y;
    this.hasLastPointer = true;

    if (this.pendingTouches.length < 6) {
      this.pendingTouches.push({ x, y, vx, vy });
    }
    this.scheduleFrame();
  };

  private readonly handlePointerLeave = (): void => {
    this.vortex.active = false;
    this.hasLastPointer = false;
  };

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopLoop();

    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    if (this.interactiveBound) {
      this.container.removeEventListener("pointermove", this.handlePointerMove);
      this.container.removeEventListener("pointerleave", this.handlePointerLeave);
      this.interactiveBound = false;
    }

    this.pendingTouches.length = 0;
    this.guide = null;
  }
}
