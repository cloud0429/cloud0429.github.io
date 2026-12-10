/**
 * Smooth Scroll Controller: Lenis 1.3 + GSAP ScrollTrigger synchronization.
 *
 * - Keeps `:root` `--v4-scroll-progress` (0..1) updated in both smooth & reduced modes.
 * - Disables Lenis under `prefers-reduced-motion: reduce` (native browser scroll).
 * - Cleans up ticker, Lenis instance, and anchor listeners on Astro View Transitions swap.
 */

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";

export interface SmoothScrollOptions {
  reduced: boolean;
}

export interface SmoothScrollController {
  lenis: Lenis | null;
  destroy: () => void;
}

function updateRootScrollProgress(): void {
  const docEl = document.documentElement;
  const maxScroll = Math.max(1, docEl.scrollHeight - window.innerHeight);
  const progress = Math.max(0, Math.min(1, window.scrollY / maxScroll));
  docEl.style.setProperty("--v4-scroll-progress", progress.toFixed(4));
}

export function initSmoothScroll(options: SmoothScrollOptions): SmoothScrollController {
  let destroyed = false;
  updateRootScrollProgress();

  // Reduced motion: restore native browser scrolling, only track CSS scroll progress passively
  if (options.reduced) {
    const onNativeScroll = () => {
      if (!destroyed) updateRootScrollProgress();
    };
    window.addEventListener("scroll", onNativeScroll, { passive: true });
    window.addEventListener("resize", onNativeScroll, { passive: true });
    return {
      lenis: null,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        window.removeEventListener("scroll", onNativeScroll);
        window.removeEventListener("resize", onNativeScroll);
      },
    };
  }

  const lenis = new Lenis({
    duration: 1.15,
    smoothWheel: true,
    syncTouch: false,
  });

  const onLenisScroll = () => {
    if (destroyed) return;
    ScrollTrigger.update();
    updateRootScrollProgress();
  };
  lenis.on("scroll", onLenisScroll);

  const onTicker = (time: number) => {
    if (!destroyed) {
      lenis.raf(time * 1000);
    }
  };
  gsap.ticker.add(onTicker);
  gsap.ticker.lagSmoothing(0);

  // Smoothly scroll same-page anchor links (e.g. #publications, #top) through Lenis
  const onAnchorClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    const anchor = target?.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;

    if (href === "#" || href === "#top") {
      e.preventDefault();
      lenis.scrollTo(0, { duration: 1.1 });
      return;
    }

    const id = anchor.hash.slice(1);
    let fragment = id;
    try { fragment = decodeURIComponent(id); } catch { /* Keep a literal malformed fragment. */ }
    const dest = document.getElementById(fragment);
    if (dest) {
      e.preventDefault();
      lenis.resize();
      const scrollMarginTop = parseFloat(window.getComputedStyle(dest).scrollMarginTop) || 0;
      const pinTrigger = ScrollTrigger.getAll().find((st) => st.pin === dest);
      if (pinTrigger) {
        const destY = Math.max(0, Math.round(pinTrigger.start - scrollMarginTop));
        lenis.scrollTo(destY, { duration: 1.15, force: true });
      } else {
        lenis.scrollTo(dest, { duration: 1.15, force: true });
      }
    }
  };
  document.addEventListener("click", onAnchorClick);

  return {
    lenis,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      document.removeEventListener("click", onAnchorClick);
      gsap.ticker.remove(onTicker);
      gsap.ticker.lagSmoothing(500, 33);
      lenis.off("scroll", onLenisScroll);
      lenis.destroy();
    },
  };
}
