/**
 * Opening Choreography & GSAP SplitText Reveal System (Motion #1 & #2).
 *
 * Uses GSAP 3.15 built-in `gsap/SplitText` with `mask`, `autoSplit`, and `aria: "auto"`.
 * Strictly wrapped in `gsap.context()` so `astro:before-swap` cleanly reverts all split DOM.
 */

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

export interface OpeningAndTextOptions {
  reduced: boolean;
  onHeroPaintStart?: () => void;
}

export interface MotionHandle {
  destroy: () => void;
}

const EDITORIAL_OUT = "power4.out";

function waitForFontsReady(timeoutMs = 1200): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.ready) {
    return Promise.resolve();
  }
  return Promise.race([
    document.fonts.ready.then(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

export function initOpeningAndText(options: OpeningAndTextOptions): MotionHandle {
  if (options.reduced) {
    // Under prefers-reduced-motion: skip choreography and SplitText; keep static DOM untouched
    options.onHeroPaintStart?.();
    return { destroy: () => {} };
  }

  let destroyed = false;
  const splits: SplitText[] = [];
  const revealed = new WeakSet<Element>();
  const ctx = gsap.context(() => {});

  // 1. Opening Choreography (1.2s sequence)
  ctx.add(() => {
    const rules = gsap.utils.toArray<HTMLElement>('[data-v4-opening="rule"]');
    const heroTitle = document.querySelector<HTMLElement>('[data-v4-opening="hero-title"]');
    const heroSubs = gsap.utils.toArray<HTMLElement>(
      '[data-v4-opening="hero-sub"], [data-v4-opening="hero-meta"]',
    );

    const tl = gsap.timeline({
      defaults: { ease: EDITORIAL_OUT },
    });

    // 0.0s: 4px editorial rules stretch left -> right
    if (rules.length > 0) {
      tl.fromTo(
        rules,
        { scaleX: 0, transformOrigin: "left center" },
        { scaleX: 1, duration: 0.7, stagger: 0.05, clearProps: "transform" },
        0,
      );
    }

    // 0.05s: launch hero canvas brush painting pass 1
    tl.call(
      () => {
        if (!destroyed) options.onHeroPaintStart?.();
      },
      undefined,
      0.05,
    );

    // 0.15s: Hero headline SplitText char reveal out of bottom mask
    if (heroTitle) {
      const preservedAria = heroTitle.getAttribute("aria-label");
      const split = SplitText.create(heroTitle, {
        type: "chars",
        mask: "chars",
        aria: preservedAria ? "none" : "auto",
      });
      if (preservedAria) {
        heroTitle.setAttribute("aria-label", preservedAria);
        for (const ch of split.chars) ch.setAttribute("aria-hidden", "true");
      }
      splits.push(split);

      if (split.chars.length > 0) {
        tl.from(
          split.chars,
          {
            yPercent: 112,
            duration: 0.75,
            stagger: 0.09,
            clearProps: "transform",
          },
          0.15,
        );
      } else {
        tl.from(
          heroTitle,
          { y: 24, opacity: 0, duration: 0.75, clearProps: "transform,opacity" },
          0.15,
        );
      }
    }

    // 0.45s: Subtitle, tagline, and issue metadata rise in
    if (heroSubs.length > 0) {
      tl.from(
        heroSubs,
        {
          y: 18,
          opacity: 0,
          duration: 0.6,
          stagger: 0.08,
          clearProps: "transform,opacity",
        },
        0.45,
      );
    }
  });

  // 2. Scroll-triggered SplitText reveals (after webfont metrics settle for accurate line breaks)
  void waitForFontsReady().then(() => {
    if (destroyed) return;

    ctx.add(() => {
      const splitEls = gsap.utils.toArray<HTMLElement>("[data-v4-split]");

      for (const el of splitEls) {
        // Avoid double-splitting hero-title already animated in opening timeline
        if (el.dataset.v4Opening === "hero-title") continue;
        // Visually hidden accessible headings inside canvas heading painters should stay untouched for screen readers
        if (el.closest('[data-v4-painter="heading"]')) continue;
        // Elements inside the pinned horizontal scroll track use horizontal progression;
        // skipping vertical SplitText scroll-hiding prevents offscreen exhibit titles from clipping or misfiring
        if (el.closest("[data-v4-hscroll-track]")) continue;

        const mode = el.dataset.v4Split === "chars" ? "chars" : "lines";
        const preservedAria = el.getAttribute("aria-label");

        const split = SplitText.create(el, {
          type: mode,
          mask: mode,
          autoSplit: true,
          aria: preservedAria ? "none" : "auto",
          onSplit(self) {
            if (preservedAria) {
              el.setAttribute("aria-label", preservedAria);
              const parts = mode === "chars" ? self.chars : self.lines;
              for (const part of parts) part.setAttribute("aria-hidden", "true");
            }

            // If element already revealed before a responsive resize re-split, keep it visible
            if (revealed.has(el)) return;

            const targets = mode === "chars" ? self.chars : self.lines;
            if (targets.length === 0) return;

            return gsap.from(targets, {
              yPercent: 110,
              duration: mode === "chars" ? 0.75 : 0.78,
              stagger: mode === "chars" ? 0.035 : 0.08,
              ease: EDITORIAL_OUT,
              clearProps: "transform",
              scrollTrigger: {
                trigger: el,
                start: mode === "chars" ? "top 88%" : "top 86%",
                once: true,
                onEnter: () => {
                  revealed.add(el);
                },
              },
            });
          },
        });

        splits.push(split);
      }

      ScrollTrigger.refresh();
    });
  });

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const split of splits) {
        try {
          split.revert();
        } catch {
          // Ignore if node was already detached during swap
        }
      }
      splits.length = 0;
      ctx.revert();
    },
  };
}
