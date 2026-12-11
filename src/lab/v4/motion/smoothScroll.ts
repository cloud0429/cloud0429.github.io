/**
 * Scroll Controller: native browser scrolling + GSAP ScrollTrigger.
 *
 * Lenis smooth scrolling was removed: on a Mac trackpad its extra easing stacked on top of the
 * trackpad's own momentum, so the page kept sliding after the fingers stopped. Native scrolling
 * is smoother and follows the hand.
 *
 * - Keeps `:root` `--v4-scroll-progress` (0..1) updated.
 * - Same-page anchor links still glide (native smooth scroll), landing at the start of a pinned
 *   section rather than inside its pin spacer. Under `prefers-reduced-motion` they jump.
 * - Cleans up listeners on Astro View Transitions swap.
 *
 * `lenis` stays in the controller shape (always null) so callers fall back to native scrolling.
 */

import { ScrollTrigger } from "gsap/ScrollTrigger";

export interface SmoothScrollOptions {
  reduced: boolean;
}

export interface SmoothScrollController {
  lenis: null;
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
  let progressFrame: number | null = null;
  const behavior: ScrollBehavior = options.reduced ? "auto" : "smooth";

  const scheduleProgress = () => {
    if (destroyed || progressFrame !== null) return;
    progressFrame = window.requestAnimationFrame(() => {
      progressFrame = null;
      if (!destroyed) updateRootScrollProgress();
    });
  };
  updateRootScrollProgress();
  window.addEventListener("scroll", scheduleProgress, { passive: true });
  window.addEventListener("resize", scheduleProgress, { passive: true });

  const onAnchorClick = (e: MouseEvent) => {
    // Runs in the capture phase, before Astro's ClientRouter: once this handler calls
    // preventDefault the router leaves the click alone instead of jumping instantly to the hash
    // (which would cut the native glide short).
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const target = e.target as Element | null;
    const anchor = target?.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;

    if (href === "#" || href === "#top") {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior });
      return;
    }

    const id = anchor.hash.slice(1);
    let fragment = id;
    try { fragment = decodeURIComponent(id); } catch { /* Keep a literal malformed fragment. */ }
    const dest = document.getElementById(fragment);
    if (!dest) return;
    e.preventDefault();
    const scrollMarginTop = parseFloat(window.getComputedStyle(dest).scrollMarginTop) || 0;
    const pinTrigger = ScrollTrigger.getAll().find((st) => st.pin === dest);
    const top = pinTrigger
      ? pinTrigger.start - scrollMarginTop
      : dest.getBoundingClientRect().top + window.scrollY - scrollMarginTop;
    window.scrollTo({ top: Math.max(0, Math.round(top)), behavior });
  };
  document.addEventListener("click", onAnchorClick, true);

  return {
    lenis: null,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (progressFrame !== null) window.cancelAnimationFrame(progressFrame);
      window.removeEventListener("scroll", scheduleProgress);
      window.removeEventListener("resize", scheduleProgress);
      document.removeEventListener("click", onAnchorClick, true);
    },
  };
}
