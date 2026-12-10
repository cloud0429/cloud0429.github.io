/**
 * V4.4 Seasonal Index Navigation (`nav[data-v4-season-index]`, Section 15.3 & 15.4).
 *
 * - Tracks the active season (`spring | summer | autumn | winter`) continuously on scroll
 *   using `[id="season-*"]` / `[data-v4-season]` section bounds and writes `aria-current`
 *   onto the matching link inside `nav[data-v4-season-index]`.
 * - Preserves any initial `aria-current` token value authored by layout HTML/CSS
 *   (e.g. `"true"` or `"location"`, defaulting to `"true"` if none is initially set).
 * - Smoothly scrolls to `#season-spring`, `#season-summer`, `#season-autumn`, `#season-winter`
 *   using Lenis `scrollTo` (or native scroll when `prefers-reduced-motion: reduce`),
 *   accounting cleanly for GSAP ScrollTrigger pinned sections.
 */

import type Lenis from "lenis";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { Season } from "../data/ukiyoe";
import type { MotionHandle } from "./openingAndText";

export interface SeasonNavOptions {
  reduced: boolean;
  lenis: Lenis | null;
}

const SEASONS: readonly Season[] = ["spring", "summer", "autumn", "winter"];

function extractSeasonFromHref(href: string | null): Season | null {
  if (!href) return null;
  const clean = href.replace(/^#/, "").trim().toLowerCase();
  if (clean === "season-spring" || clean === "spring" || clean === "cover") return "spring";
  if (clean === "season-summer" || clean === "summer") return "summer";
  if (clean === "season-autumn" || clean === "autumn" || clean === "projects") return "autumn";
  if (clean === "season-winter" || clean === "winter") return "winter";
  return null;
}

function resolveSeasonElement(season: Season, href: string | null): HTMLElement | null {
  if (href && href.startsWith("#") && href.length > 1) {
    const byId = document.getElementById(href.slice(1));
    if (byId) return byId;
  }
  const bySeasonId = document.getElementById(`season-${season}`);
  if (bySeasonId) return bySeasonId;
  return document.querySelector<HTMLElement>(`[data-v4-season="${season}"]`);
}

function detectPreferredAriaCurrentToken(links: HTMLAnchorElement[]): string {
  for (const a of links) {
    const existing = a.getAttribute("aria-current");
    if (existing && existing !== "false") return existing;
  }
  return "true";
}

function computeTargetScrollY(target: HTMLElement): number {
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const mastheadHeight =
    parseFloat(window.getComputedStyle(target).scrollMarginTop) ||
    document.querySelector<HTMLElement>(".v4-masthead")?.getBoundingClientRect().height ||
    0;

  // Only match a ScrollTrigger that actually PINS `target` (never non-pin parallax/painter triggers
  // whose `start: "top bottom"` sits one full viewport height above the section!).
  const triggers = ScrollTrigger.getAll();
  for (const st of triggers) {
    if (st.pin === target) {
      return Math.max(0, Math.min(maxScroll, Math.round(st.start - mastheadHeight)));
    }
  }

  const rect = target.getBoundingClientRect();
  return Math.max(0, Math.min(maxScroll, Math.round(rect.top + window.scrollY - mastheadHeight)));
}

export function initSeasonNav(options: SeasonNavOptions): MotionHandle {
  const navs = Array.from(document.querySelectorAll<HTMLElement>("nav[data-v4-season-index]"));
  if (navs.length === 0) {
    return { destroy: () => {} };
  }

  const allLinks = navs.flatMap((nav) => Array.from(nav.querySelectorAll<HTMLAnchorElement>("a")));
  if (allLinks.length === 0) {
    return { destroy: () => {} };
  }

  const ariaCurrentToken = detectPreferredAriaCurrentToken(allLinks);
  const linkEntries = allLinks
    .map((link) => {
      const href = link.getAttribute("href");
      const season =
        (link.dataset.v4SeasonTarget as Season | undefined) ?? extractSeasonFromHref(href);
      if (!season || !SEASONS.includes(season)) return null;
      return { link, href, season };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  if (linkEntries.length === 0) {
    return { destroy: () => {} };
  }

  let destroyed = false;
  let activeSeason: Season | null = null;
  let rafQueued = false;

  const applyActiveSeason = (season: Season) => {
    if (activeSeason === season) return;
    activeSeason = season;
    for (const { link, season: s } of linkEntries) {
      if (s === season) {
        link.setAttribute("aria-current", ariaCurrentToken);
      } else {
        link.removeAttribute("aria-current");
      }
    }
    for (const nav of navs) {
      nav.dataset.v4ActiveSeason = season;
    }
  };

  const measureActiveSeason = (): Season => {
    const vh = Math.max(1, window.innerHeight);
    const focusY = vh * 0.42;

    // Aggregate bounding spans per season (handles multi-block seasons like Bio + Pubs = summer)
    const spans = new Map<Season, { top: number; bottom: number }>();

    for (const s of SEASONS) {
      const nodes = new Set<HTMLElement>();
      const byId = document.getElementById(`season-${s}`);
      if (byId) nodes.add(byId);
      document
        .querySelectorAll<HTMLElement>(`[data-v4-season="${s}"]`)
        .forEach((el) => nodes.add(el));

      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) continue;
        const prev = spans.get(s);
        if (!prev) {
          spans.set(s, { top: rect.top, bottom: rect.bottom });
        } else {
          prev.top = Math.min(prev.top, rect.top);
          prev.bottom = Math.max(prev.bottom, rect.bottom);
        }
      }
    }

    if (spans.size === 0) return "spring";

    // Near bottom of document -> winter
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - vh);
    if (window.scrollY >= maxScroll - 24 && spans.has("winter")) {
      return "winter";
    }

    let best: Season = "spring";
    let bestDist = Infinity;
    for (const [s, span] of spans) {
      const dist =
        focusY < span.top ? span.top - focusY : focusY > span.bottom ? focusY - span.bottom : 0;
      if (dist < bestDist) {
        bestDist = dist;
        best = s;
      }
    }
    return best;
  };

  const syncNow = () => {
    rafQueued = false;
    if (destroyed) return;
    applyActiveSeason(measureActiveSeason());
  };

  const scheduleSync = () => {
    if (destroyed || rafQueued) return;
    rafQueued = true;
    window.requestAnimationFrame(syncNow);
  };

  const cleanups: Array<() => void> = [];

  for (const { link, href, season } of linkEntries) {
    const onClick = (e: MouseEvent) => {
      const target = resolveSeasonElement(season, href);
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();

      // Update aria-current immediately for crisp feedback
      applyActiveSeason(season);

      const destY = season === "spring" ? 0 : computeTargetScrollY(target);

      if (options.lenis && !options.reduced) {
        // Ensure Lenis limit reflects any GSAP ScrollTrigger pin-spacer height before scrolling
        options.lenis.resize();
        options.lenis.scrollTo(destY, {
          duration: 1.15,
          force: true,
          easing: (t: number) => 1 - Math.pow(1 - t, 3),
        });
      } else {
        window.scrollTo({
          top: destY,
          behavior: options.reduced ? "auto" : "smooth",
        });
      }
    };

    link.addEventListener("click", onClick);
    cleanups.push(() => link.removeEventListener("click", onClick));
  }

  window.addEventListener("scroll", scheduleSync, { passive: true });
  window.addEventListener("resize", scheduleSync, { passive: true });
  if (options.lenis) {
    options.lenis.on("scroll", scheduleSync);
    cleanups.push(() => options.lenis?.off("scroll", scheduleSync));
  }

  // Initial sync on mount
  syncNow();

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      window.removeEventListener("scroll", scheduleSync);
      window.removeEventListener("resize", scheduleSync);
      for (const fn of cleanups) fn();
      cleanups.length = 0;
    },
  };
}
