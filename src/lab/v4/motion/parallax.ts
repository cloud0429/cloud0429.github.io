/**
 * Layered Depth & Parallax Motion Module (V4.2 · Section 13.4 · skills/parallax/SKILL.md).
 *
 * Reads `[data-depth]` and `[data-parallax-scope]` declaratively from DOM:
 * - Negative `data-depth` (e.g. `-0.35`, `-0.2`, `-0.15`): Far plane — moves slower than page scroll.
 * - `0`: Mid plane — body text & main subject move 1:1 with page.
 * - Positive `data-depth` (e.g. `0.1`, `0.12`, `0.3`): Near plane — moves faster than page scroll.
 *
 * Strictly animates `transform` only (`yPercent`, `xPercent`, `x`, `y`), uses `scrub`,
 * manages `will-change: transform` dynamically while active, adds subtle Hero 3-layer mouse depth
 * on fine-pointer desktop, supports pinned horizontal gallery inner parallax via `containerAnimation`,
 * and handles `prefers-reduced-motion` and mobile scaling inside `gsap.matchMedia()`.
 */

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { MotionHandle } from "./openingAndText";

export interface ParallaxOptions {
  reduced: boolean;
  root?: ParentNode;
}

export interface ParallaxController extends MotionHandle {
  /** Bind counter-movement inner parallax for `[data-depth]` elements inside the pinned horizontal gallery */
  bindHorizontalGallery: (track: HTMLElement, hTween: gsap.core.Tween) => () => void;
}

const MAX_DEPTH = 0.6;

function parseDepth(el: HTMLElement): number {
  const raw = parseFloat(el.dataset.depth ?? "0");
  if (!Number.isFinite(raw) || Math.abs(raw) < 0.001) return 0;
  return Math.max(-MAX_DEPTH, Math.min(MAX_DEPTH, raw));
}

function isHeroTopScope(el: HTMLElement, scope: HTMLElement): boolean {
  if (
    el.closest('[data-v4-scene="spring-hero"]') ||
    el.closest('[data-v4-painter="hero"]') ||
    scope.dataset.v4Season === "spring" ||
    scope.id === "cover"
  ) {
    return true;
  }
  const rect = scope.getBoundingClientRect();
  return rect.top + window.scrollY < window.innerHeight * 0.45;
}

function setWillChange(el: HTMLElement, active: boolean): void {
  el.style.willChange = active ? "transform" : "";
}

export function initParallax(options: ParallaxOptions): ParallaxController {
  const root = options.root ?? document;

  if (options.reduced) {
    return {
      bindHorizontalGallery: () => () => {},
      destroy: () => {},
    };
  }

  const mm = gsap.matchMedia();
  const hCleanups = new Set<() => void>();
  const touchedElements = new Set<HTMLElement>();
  let destroyed = false;

  mm.add(
    {
      isDesktop: "(min-width: 768px) and (prefers-reduced-motion: no-preference)",
      isMobile: "(max-width: 767px) and (prefers-reduced-motion: no-preference)",
      hasMouseHover:
        "(min-width: 768px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
    },
    (context) => {
      const isMobile = Boolean(context.conditions?.isMobile);
      const hasMouseHover = Boolean(context.conditions?.hasMouseHover);
      const depthScale = isMobile ? 0.5 : 1;

      // 1. Vertical scroll-linked depth layers (`[data-depth]` outside horizontal track)
      const depthEls = Array.from(root.querySelectorAll<HTMLElement>("[data-depth]"));
      for (const el of depthEls) {
        if (el.closest("[data-v4-hscroll-track]")) continue;

        const baseDepth = parseDepth(el);
        if (baseDepth === 0) continue;

        const depth = baseDepth * depthScale;
        const scope =
          el.closest<HTMLElement>("[data-parallax-scope]") ??
          el.closest<HTMLElement>("[data-v4-season], section, footer") ??
          el.parentElement ??
          el;

        touchedElements.add(el);

        if (isHeroTopScope(el, scope)) {
          // Hero starts aligned at rest (yPercent: 0 at scrollY=0), then separates cleanly as you scroll down:
          // Far (depth < 0) moves +yPercent (lags behind upward page scroll); Near (depth > 0) moves -yPercent (accelerates).
          const travel = -depth * 42;
          gsap.fromTo(
            el,
            { yPercent: 0 },
            {
              yPercent: travel,
              ease: "none",
              scrollTrigger: {
                trigger: scope,
                start: "top top",
                end: "bottom top",
                scrub: 0.5,
                invalidateOnRefresh: true,
                onToggle(self) {
                  setWillChange(el, self.isActive);
                },
              },
            },
          );
        } else {
          // Below-fold sections: symmetric travel across viewport passage
          // Far (depth < 0): -y -> +y (lags upward scroll); Near (depth > 0): +y -> -y (leads upward scroll)
          const halfTravel = depth * 36;
          gsap.fromTo(
            el,
            { yPercent: halfTravel },
            {
              yPercent: -halfTravel,
              ease: "none",
              scrollTrigger: {
                trigger: scope,
                start: "top bottom",
                end: "bottom top",
                scrub: 0.5,
                invalidateOnRefresh: true,
                onToggle(self) {
                  setWillChange(el, self.isActive);
                },
              },
            },
          );
        }
      }

      // 2. Hero 3-layer mouse depth (desktop fine-pointer only; composes x/y px cleanly with ScrollTrigger yPercent)
      if (hasMouseHover) {
        const heroRoot = root.querySelector<HTMLElement>(
          '[data-v4-scene="spring-hero"], [data-v4-painter="hero"]',
        );
        const heroLayers = heroRoot
          ? Array.from(heroRoot.querySelectorAll<HTMLElement>("[data-v4-layer][data-depth]"))
          : [];

        if (heroRoot && heroLayers.length > 0) {
          const bindings = heroLayers
            .map((layer) => {
              const depth = parseDepth(layer);
              if (depth === 0) return null;
              touchedElements.add(layer);
              return {
                layer,
                depth,
                xTo: gsap.quickTo(layer, "x", { duration: 0.8, ease: "power3.out" }),
                yTo: gsap.quickTo(layer, "y", { duration: 0.8, ease: "power3.out" }),
              };
            })
            .filter((b): b is NonNullable<typeof b> => b !== null);

          if (bindings.length > 0) {
            let heroVisible = true;
            let io: IntersectionObserver | null = null;

            if (typeof IntersectionObserver !== "undefined") {
              io = new IntersectionObserver(
                (entries) => {
                  heroVisible = entries[0]?.isIntersecting ?? true;
                  for (const b of bindings) {
                    setWillChange(b.layer, heroVisible);
                  }
                },
                { threshold: 0.01 },
              );
              io.observe(heroRoot);
            }

            const onPointerMove = (e: PointerEvent) => {
              if (!heroVisible || e.pointerType === "touch") return;
              const nx = e.clientX / Math.max(1, window.innerWidth) - 0.5;
              const ny = e.clientY / Math.max(1, window.innerHeight) - 0.5;
              // Max ~20px relative shift across depth planes (-0.35 .. +0.30)
              for (const b of bindings) {
                b.xTo(nx * 56 * b.depth);
                b.yTo(ny * 38 * b.depth);
              }
            };

            const onMouseLeave = () => {
              for (const b of bindings) {
                b.xTo(0);
                b.yTo(0);
              }
            };

            window.addEventListener("pointermove", onPointerMove, { passive: true });
            document.documentElement.addEventListener("mouseleave", onMouseLeave);

            return () => {
              io?.disconnect();
              window.removeEventListener("pointermove", onPointerMove);
              document.documentElement.removeEventListener("mouseleave", onMouseLeave);
              for (const b of bindings) {
                gsap.killTweensOf(b.layer);
                setWillChange(b.layer, false);
              }
            };
          }
        }
      }

      return undefined;
    },
  );

  const bindHorizontalGallery = (
    track: HTMLElement,
    hTween: gsap.core.Tween,
  ): (() => void) => {
    if (destroyed || options.reduced) return () => {};

    const hCtx = gsap.context(() => {
      const innerDepthEls = Array.from(track.querySelectorAll<HTMLElement>("[data-depth]"));
      for (const el of innerDepthEls) {
        const depth = parseDepth(el);
        if (depth === 0) continue;

        const card =
          el.closest<HTMLElement>("[data-parallax-scope], article, .v4-gallery-panel") ??
          el.parentElement ??
          el;
        touchedElements.add(el);

        // Counter-movement inner parallax along horizontal scroll track via containerAnimation
        const halfShift = depth * 46;
        gsap.fromTo(
          el,
          { xPercent: halfShift },
          {
            xPercent: -halfShift,
            ease: "none",
            scrollTrigger: {
              trigger: card,
              containerAnimation: hTween,
              start: "left right",
              end: "right left",
              scrub: true,
              onToggle(self) {
                setWillChange(el, self.isActive);
              },
            },
          },
        );
      }
    }, track);

    const cleanup = () => {
      hCtx.revert();
      hCleanups.delete(cleanup);
    };
    hCleanups.add(cleanup);
    return cleanup;
  };

  return {
    bindHorizontalGallery,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const cleanup of Array.from(hCleanups)) {
        cleanup();
      }
      hCleanups.clear();
      mm.revert();
      for (const el of touchedElements) {
        setWillChange(el, false);
      }
      touchedElements.clear();
    },
  };
}

/** Alias matching skills/parallax/SKILL.md naming */
export function mountParallax(root: ParentNode = document): () => void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ctrl = initParallax({ reduced, root });
  return () => ctrl.destroy();
}
