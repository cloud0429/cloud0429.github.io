/**
 * Scroll-Driven Scenes (Motion #3 & #4 + Marquee):
 * - 02 Projects Horizontal Scroll Pin (`[data-v4-hscroll-section]`, `[data-v4-hscroll-track]`, `[data-v4-hscroll-counter]`)
 * - Image Mask Reveal (`[data-v4-reveal="mask"]`) & Fade Reveal (`[data-v4-reveal="fade"]`)
 * - Micro-Parallax (`[data-v4-parallax]`)
 * - Chapter Red Progress Rule (`[data-v4-chapter-rule]`)
 * - 03 News Infinite Marquee (`[data-v4-marquee]`) with hover/focus pause
 */

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { MotionHandle } from "./openingAndText";

export interface ScrollScenesOptions {
  reduced: boolean;
  /** Callback invoked when the desktop horizontal gallery pin tween is active so parallax.ts can attach containerAnimation */
  onHorizontalTween?: (track: HTMLElement, hTween: gsap.core.Tween) => () => void;
}

const EDITORIAL_OUT = "power4.out";

function resolveTotalSlides(track: HTMLElement, counter: HTMLElement | null): number {
  if (counter?.textContent) {
    const match = counter.textContent.match(/\/\s*(\d+)/);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  const cards = track.querySelectorAll("article, [data-v4-hscroll-card]");
  return Math.max(1, cards.length || track.children.length);
}

function formatCounter(current: number, total: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(current)} / ${pad(total)}`;
}

function setupMarquee(el: HTMLElement, cleanups: Array<() => void>): void {
  const parent = el.parentElement;
  if (!parent) return;

  // Determine whether markup already provides 2+ duplicated tracks or a single track
  let clonedNode: HTMLElement | null = null;
  const children = Array.from(el.children) as HTMLElement[];

  if (children.length === 1) {
    clonedNode = children[0].cloneNode(true) as HTMLElement;
    clonedNode.setAttribute("aria-hidden", "true");
    clonedNode.dataset.v4MarqueeClone = "true";
    el.appendChild(clonedNode);
  } else if (children.length > 1) {
    // Check if the children are individual items rather than 2 identical track wrappers
    const first = children[0];
    const second = children[1];
    const alreadyDuplicatedPair =
      children.length === 2 &&
      first.textContent?.trim() === second.textContent?.trim();
    if (!alreadyDuplicatedPair) {
      const fragment = document.createDocumentFragment();
      const clones: HTMLElement[] = [];
      for (const child of children) {
        const clone = child.cloneNode(true) as HTMLElement;
        clone.setAttribute("aria-hidden", "true");
        clone.dataset.v4MarqueeClone = "true";
        clones.push(clone);
        fragment.appendChild(clone);
      }
      el.appendChild(fragment);
      cleanups.push(() => {
        for (const c of clones) c.remove();
      });
    }
  }

  if (clonedNode) {
    const nodeToRemove = clonedNode;
    cleanups.push(() => nodeToRemove.remove());
  }

  const totalWidth = el.scrollWidth;
  if (totalWidth <= 0) return;

  const loopDistance = totalWidth / 2;
  // Section 5.2: steady ~45px/s editorial marquee speed
  const duration = Math.max(8, loopDistance / 45);

  const tween = gsap.fromTo(
    el,
    { x: 0 },
    {
      x: -loopDistance,
      duration,
      ease: "none",
      repeat: -1,
    },
  );

  let isHovered = false;
  let isFocused = false;
  let isVisible = true;

  const syncPlayback = () => {
    if (isHovered || isFocused || !isVisible) {
      tween.pause();
    } else {
      tween.play();
    }
  };

  const hoverTarget = el.closest<HTMLElement>("[data-v4-marquee-wrap]") ?? parent;
  const onEnter = () => {
    isHovered = true;
    syncPlayback();
  };
  const onLeave = () => {
    isHovered = false;
    syncPlayback();
  };
  const onFocusIn = () => {
    isFocused = true;
    syncPlayback();
  };
  const onFocusOut = () => {
    isFocused = false;
    syncPlayback();
  };

  hoverTarget.addEventListener("mouseenter", onEnter);
  hoverTarget.addEventListener("mouseleave", onLeave);
  hoverTarget.addEventListener("focusin", onFocusIn);
  hoverTarget.addEventListener("focusout", onFocusOut);

  let io: IntersectionObserver | null = null;
  if (typeof IntersectionObserver !== "undefined") {
    io = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
        syncPlayback();
      },
      { threshold: 0.01 },
    );
    io.observe(hoverTarget);
  }

  cleanups.push(() => {
    io?.disconnect();
    hoverTarget.removeEventListener("mouseenter", onEnter);
    hoverTarget.removeEventListener("mouseleave", onLeave);
    hoverTarget.removeEventListener("focusin", onFocusIn);
    hoverTarget.removeEventListener("focusout", onFocusOut);
    tween.kill();
    gsap.set(el, { clearProps: "transform" });
  });
}

export function initScrollScenes(options: ScrollScenesOptions): MotionHandle {
  const hSection = document.querySelector<HTMLElement>("[data-v4-hscroll-section]");

  if (options.reduced) {
    // Reset progress CSS variable cleanly; native scroll/stack fallback handles everything
    hSection?.style.setProperty("--v4-hscroll-progress", "0");
    return { destroy: () => {} };
  }

  const mm = gsap.matchMedia();
  const extraCleanups: Array<() => void> = [];

  // Shared non-breakpoint animations (mask reveals outside hscroll, fades, chapter rules, marquee)
  const sharedCtx = gsap.context(() => {
    // Chapter 4px red progress rule: scaleX(0.08) -> scaleX(0.32)
    const chapterRules = gsap.utils.toArray<HTMLElement>("[data-v4-chapter-rule]");
    for (const rule of chapterRules) {
      const triggerEl = rule.closest("section") ?? rule;
      gsap.fromTo(
        rule,
        { scaleX: 0.08, transformOrigin: "left center" },
        {
          scaleX: 0.32,
          ease: "none",
          scrollTrigger: {
            trigger: triggerEl,
            start: "top 85%",
            end: "bottom 40%",
            scrub: true,
          },
        },
      );
    }

    // Marquee ticker (Section 5.2)
    const marquees = gsap.utils.toArray<HTMLElement>("[data-v4-marquee]");
    for (const marquee of marquees) {
      setupMarquee(marquee, extraCleanups);
    }

    // Reveal animations OUTSIDE horizontal scroll track
    const revealEls = gsap.utils.toArray<HTMLElement>("[data-v4-reveal]");
    for (const el of revealEls) {
      if (el.closest("[data-v4-hscroll-track]")) continue;

      if (el.dataset.v4Reveal === "mask") {
        const innerImg = el.querySelector<HTMLElement>("img");
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: el,
            start: "top 85%",
            once: true,
          },
        });
        tl.fromTo(
          el,
          { clipPath: "inset(100% 0% 0% 0%)" },
          {
            clipPath: "inset(0% 0% 0% 0%)",
            duration: 0.85,
            ease: EDITORIAL_OUT,
            clearProps: "clipPath",
          },
          0,
        );
        if (innerImg) {
          tl.fromTo(
            innerImg,
            { scale: 1.14 },
            { scale: 1, duration: 1.05, ease: EDITORIAL_OUT, clearProps: "transform" },
            0,
          );
        }
      } else if (el.dataset.v4Reveal === "fade") {
        gsap.from(el, {
          y: 22,
          opacity: 0,
          duration: 0.72,
          ease: EDITORIAL_OUT,
          clearProps: "transform,opacity",
          scrollTrigger: {
            trigger: el,
            start: "top 88%",
            once: true,
          },
        });
      }
    }

    // Legacy micro-parallax OUTSIDE horizontal scroll track (elements with [data-depth] are handled by parallax.ts)
    const parallaxEls = gsap.utils.toArray<HTMLElement>("[data-v4-parallax]");
    for (const el of parallaxEls) {
      if (el.closest("[data-v4-hscroll-track]") || el.hasAttribute("data-depth")) continue;
      const raw = parseFloat(el.dataset.v4Parallax ?? "0.08");
      const factor = Number.isFinite(raw) ? Math.max(-0.2, Math.min(0.2, raw)) : 0.08;
      if (factor === 0) continue;

      const triggerEl = el.parentElement ?? el;
      gsap.fromTo(
        el,
        { yPercent: -factor * 100 },
        {
          yPercent: factor * 100,
          ease: "none",
          scrollTrigger: {
            trigger: triggerEl,
            start: "top bottom",
            end: "bottom top",
            scrub: true,
          },
        },
      );
    }
  });

  // Responsive Horizontal Scroll Pin & inside-track reveals/parallax
  mm.add(
    {
      isDesktop: "(min-width: 1024px)",
      isMobileOrTablet: "(max-width: 1023px)",
    },
    (context) => {
      const isDesktop = Boolean(context.conditions?.isDesktop);
      const section = document.querySelector<HTMLElement>("[data-v4-hscroll-section]");
      const track = section?.querySelector<HTMLElement>("[data-v4-hscroll-track]") ?? null;
      const counter = section?.querySelector<HTMLElement>("[data-v4-hscroll-counter]") ?? null;

      if (!section || !track) return;

      if (isDesktop) {
        const getTravelDistance = () =>
          Math.max(0, track.scrollWidth - section.clientWidth);
        const totalSlides = resolveTotalSlides(track, counter);

        section.style.setProperty("--v4-hscroll-progress", "0");
        if (counter) {
          counter.textContent = formatCounter(1, totalSlides);
        }

        const hTween = gsap.to(track, {
          x: () => -getTravelDistance(),
          ease: "none",
          scrollTrigger: {
            trigger: section,
            start: "top top",
            end: () => `+=${Math.max(getTravelDistance(), window.innerHeight * 0.85)}`,
            pin: true,
            scrub: 0.6,
            anticipatePin: 1,
            invalidateOnRefresh: true,
            onUpdate(self) {
              section.style.setProperty("--v4-hscroll-progress", self.progress.toFixed(4));
              if (counter) {
                const idx = Math.min(
                  totalSlides,
                  Math.max(1, Math.floor(self.progress * totalSlides) + 1),
                );
                counter.textContent = formatCounter(idx, totalSlides);
              }
            },
          },
        });

        // Reveal images & subtle horizontal parallax inside the pinned track via containerAnimation
        const trackReveals = gsap.utils.toArray<HTMLElement>("[data-v4-reveal]", track);
        for (const el of trackReveals) {
          const isInitiallyVisible = el.offsetLeft < section.clientWidth * 0.72;
          const scrollTriggerCfg: ScrollTrigger.Vars = isInitiallyVisible
            ? {
                trigger: section,
                start: "top 80%",
                once: true,
              }
            : {
                trigger: el,
                containerAnimation: hTween,
                start: "left 92%",
                once: true,
              };

          if (el.dataset.v4Reveal === "mask") {
            const innerImg = el.querySelector<HTMLElement>("img");
            const tl = gsap.timeline({ scrollTrigger: scrollTriggerCfg });
            tl.fromTo(
              el,
              { clipPath: "inset(100% 0% 0% 0%)" },
              {
                clipPath: "inset(0% 0% 0% 0%)",
                duration: 0.85,
                ease: EDITORIAL_OUT,
                clearProps: "clipPath",
              },
              0,
            );
            if (innerImg) {
              tl.fromTo(
                innerImg,
                { scale: 1.14 },
                { scale: 1, duration: 1.05, ease: EDITORIAL_OUT, clearProps: "transform" },
                0,
              );
            }
          } else if (el.dataset.v4Reveal === "fade") {
            gsap.from(el, {
              y: 20,
              opacity: 0,
              duration: 0.7,
              ease: EDITORIAL_OUT,
              clearProps: "transform,opacity",
              scrollTrigger: scrollTriggerCfg,
            });
          }
        }

        const cleanupHorizontalParallax = options.onHorizontalTween?.(track, hTween);

        const trackParallax = gsap.utils.toArray<HTMLElement>("[data-v4-parallax]", track);
        for (const el of trackParallax) {
          if (el.hasAttribute("data-depth")) continue;
          const raw = parseFloat(el.dataset.v4Parallax ?? "0.08");
          const factor = Number.isFinite(raw) ? Math.max(-0.18, Math.min(0.18, raw)) : 0.08;
          if (factor === 0) continue;
          gsap.fromTo(
            el,
            { xPercent: -factor * 60 },
            {
              xPercent: factor * 60,
              ease: "none",
              scrollTrigger: {
                trigger: el.parentElement ?? el,
                containerAnimation: hTween,
                start: "left right",
                end: "right left",
                scrub: true,
              },
            },
          );
        }

        return () => {
          cleanupHorizontalParallax?.();
        };
      } else {
        // Mobile / Tablet: vertical stack or native scroll — reveal items with standard vertical ScrollTrigger
        section.style.setProperty("--v4-hscroll-progress", "0");
        const trackReveals = gsap.utils.toArray<HTMLElement>("[data-v4-reveal]", track);
        for (const el of trackReveals) {
          if (el.dataset.v4Reveal === "mask") {
            const innerImg = el.querySelector<HTMLElement>("img");
            const tl = gsap.timeline({
              scrollTrigger: { trigger: el, start: "top 88%", once: true },
            });
            tl.fromTo(
              el,
              { clipPath: "inset(100% 0% 0% 0%)" },
              {
                clipPath: "inset(0% 0% 0% 0%)",
                duration: 0.75,
                ease: EDITORIAL_OUT,
                clearProps: "clipPath",
              },
              0,
            );
            if (innerImg) {
              tl.fromTo(
                innerImg,
                { scale: 1.1 },
                { scale: 1, duration: 0.9, ease: EDITORIAL_OUT, clearProps: "transform" },
                0,
              );
            }
          } else if (el.dataset.v4Reveal === "fade") {
            gsap.from(el, {
              y: 18,
              opacity: 0,
              duration: 0.65,
              ease: EDITORIAL_OUT,
              clearProps: "transform,opacity",
              scrollTrigger: { trigger: el, start: "top 90%", once: true },
            });
          }
        }
      }
    },
  );

  return {
    destroy() {
      for (const cleanup of extraCleanups) cleanup();
      extraCleanups.length = 0;
      mm.revert();
      sharedCtx.revert();
    },
  };
}
