/**
 * V4.4 Unified Motion, Painter & Seasonal Interaction Entrypoint.
 *
 * - Registers GSAP ScrollTrigger & SplitText plugins.
 * - Binds `astro:page-load` and `astro:before-swap` for Astro `<ClientRouter />` View Transitions
 *   (with safe fallback for static loads without ClientRouter).
 * - Writes `data-v4-motion="ready"` or `"reduced"` onto `<html>`.
 * - Coordinates smooth scroll, seasonal index navigation (`nav[data-v4-season-index]`),
 *   scroll-driven layered seasonal scenes & autumn maple vignettes, parallax depth planes,
 *   opening choreography & SplitText, horizontal gallery scenes, hover preview, brush cursor,
 *   seasonal particles, and all Section 15.3 tactile interactions.
 * - Tears down cleanly on page transitions with zero leaked triggers, listeners, or rAF loops.
 */

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { mountPainters, type PainterController } from "../painter/mountPainter";
import { initSmoothScroll, type SmoothScrollController } from "./smoothScroll";
import { initOpeningAndText, type MotionHandle } from "./openingAndText";
import { initScrollScenes } from "./scrollScenes";
import { initParallax, type ParallaxController } from "./parallax";
import { initCursor } from "./cursor";
import { initSeasonParticles, type SeasonParticlesController } from "./seasonParticles";
import { initGalleryDrift } from "./galleryDrift";
import {
  initSeasonInteractions,
  type SeasonInteractionsController,
} from "./seasonInteractions";

gsap.registerPlugin(ScrollTrigger, SplitText);

interface ActiveV4Session {
  painter: PainterController;
  smoothScroll: SmoothScrollController;
  openingAndText: MotionHandle;
  parallax: ParallaxController;
  scrollScenes: MotionHandle;
  cursor: MotionHandle;
  seasonParticles: SeasonParticlesController;
  galleryDrift: MotionHandle;
  seasonInteractions: SeasonInteractionsController;
  reducedMedia: MediaQueryList;
  onReducedChange: () => void;
  fontsCancelled: boolean;
}

const V4_MARKERS =
  "[data-v4-painter], [data-v4-season], [data-v4-scene], [data-v4-vignette], [data-v4-gallery-scroll], [data-v4-interact], [data-v4-pub-leaf], [data-v4-opening], [data-v4-hscroll-section], [data-depth], [data-parallax-scope], [data-v4-split], [data-v4-reveal], [data-v4-marquee], #v4-cursor, #v4-season-particles";

let activeSession: ActiveV4Session | null = null;
let astroPageLoadSeen = false;

function hasV4Surface(): boolean {
  return (
    document.documentElement.hasAttribute("data-v4-page") ||
    document.querySelector(V4_MARKERS) !== null
  );
}

export function destroyV4(): void {
  if (!activeSession) {
    document.documentElement.removeAttribute("data-v4-motion");
    return;
  }

  const session = activeSession;
  activeSession = null;
  session.fontsCancelled = true;

  session.reducedMedia.removeEventListener("change", session.onReducedChange);
  session.seasonInteractions.destroy();
  session.galleryDrift.destroy();
  session.seasonParticles.destroy();
  session.cursor.destroy();
  session.scrollScenes.destroy();
  session.parallax.destroy();
  session.openingAndText.destroy();
  session.painter.destroy();
  session.smoothScroll.destroy();

  // Safety sweep for any remaining ScrollTriggers created in this session
  for (const st of ScrollTrigger.getAll()) {
    st.kill(true);
  }

  document.documentElement.removeAttribute("data-v4-motion");
}

export function initV4(): void {
  // Always clean previous session first (idempotent across soft navigations / HMR)
  destroyV4();

  if (!hasV4Surface()) {
    return;
  }

  const reducedMedia = window.matchMedia("(prefers-reduced-motion: reduce)");
  const reduced = reducedMedia.matches;

  // Section 8.1 & 10.3: signal motion state on <html>
  document.documentElement.setAttribute("data-v4-motion", reduced ? "reduced" : "ready");

  const hasOpening = document.querySelector("[data-v4-opening]") !== null;

  const smoothScroll = initSmoothScroll({ reduced });
  const seasonParticles = initSeasonParticles({ reduced });
  const seasonInteractions = initSeasonInteractions({
    reduced,
    particles: seasonParticles,
  });
  const painter = mountPainters({
    reduced,
    deferHeroStart: !reduced && hasOpening,
    onSceneReady: (handle) => seasonInteractions.attachScene(handle),
    onVignetteReady: (handle) => seasonInteractions.attachVignette(handle),
  });
  const openingAndText = initOpeningAndText({
    reduced,
    onHeroPaintStart: () => painter.startHero(),
  });
  const parallax = initParallax({ reduced });
  const scrollScenes = initScrollScenes({
    reduced,
    onHorizontalTween: (track, hTween) => parallax.bindHorizontalGallery(track, hTween),
  });
  const cursor = initCursor({ reduced });
  const galleryDrift = initGalleryDrift({ reduced });

  const onReducedChange = () => {
    initV4();
  };
  reducedMedia.addEventListener("change", onReducedChange);

  const session: ActiveV4Session = {
    painter,
    smoothScroll,
    openingAndText,
    parallax,
    scrollScenes,
    cursor,
    seasonParticles,
    galleryDrift,
    seasonInteractions,
    reducedMedia,
    onReducedChange,
    fontsCancelled: false,
  };
  activeSession = session;

  if (!reduced) {
    ScrollTrigger.refresh();
    if (document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!session.fontsCancelled && activeSession === session) {
          ScrollTrigger.refresh();
        }
      });
    }
  }
}

// Guard listener registration against duplicate module evaluation
const BOUND_KEY = "__v4MotionBound" as const;
const win = window as Window & { [BOUND_KEY]?: boolean };

if (typeof window !== "undefined" && !win[BOUND_KEY]) {
  win[BOUND_KEY] = true;

  document.addEventListener("astro:page-load", () => {
    astroPageLoadSeen = true;
    initV4();
  });

  document.addEventListener("astro:before-swap", () => {
    destroyV4();
  });

  // Fallback for pages that load without Astro <ClientRouter />
  const fallbackBoot = () => {
    window.setTimeout(() => {
      if (!astroPageLoadSeen && !activeSession && hasV4Surface()) {
        initV4();
      }
    }, 0);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", fallbackBoot, { once: true });
  } else {
    fallbackBoot();
  }
}
