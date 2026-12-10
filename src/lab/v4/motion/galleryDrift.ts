/**
 * 项目展厅「随滚动横向滑过」——不固定页面（no pin）。
 * - 页面纵向滚动经过展厅时，展厅按进度同步横向滑动（scrollLeft），页面照常向下走。
 * - 用户拖拽 / 触控板横滑后，在其位置基础上继续跟随（不会被拉回）。
 * - 更新计数器 01 / 04 与 --v4-hscroll-progress（刷痕进度条）。
 * - 减少动态效果或窄屏时不启用（CSS 已退回网格）。
 */
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { MotionHandle } from "./openingAndText";

gsap.registerPlugin(ScrollTrigger);

export function initGalleryDrift(options: { reduced: boolean }): MotionHandle {
  const scroller = document.querySelector<HTMLElement>("[data-v4-gallery-scroll]");
  const section = scroller?.closest<HTMLElement>("section");
  if (!scroller || !section || options.reduced || !matchMedia("(min-width: 1024px)").matches) {
    return { destroy: () => {} };
  }

  const counter = section.querySelector<HTMLElement>("[data-v4-gallery-counter]");
  const panels = Array.from(scroller.querySelectorAll<HTMLElement>(".v4-exhibit"));
  const total = String(panels.length).padStart(2, "0");
  const maxScroll = () => Math.max(0, scroller.scrollWidth - scroller.clientWidth);

  let userOffset = 0;      // 用户手动横移造成的偏移（像素）
  let lastAuto = 0;        // 上一次由滚动驱动设定的位置
  let progress = 0;
  let applying = false;

  const updateUi = () => {
    const max = maxScroll();
    const p = max ? scroller.scrollLeft / max : 0;
    section.style.setProperty("--v4-hscroll-progress", p.toFixed(3));
    if (counter && panels.length) {
      const center = scroller.scrollLeft + scroller.clientWidth / 2;
      let idx = 0;
      panels.forEach((el, i) => { if (el.offsetLeft <= center) idx = i; });
      counter.textContent = `${String(idx + 1).padStart(2, "0")} / ${total}`;
    }
  };

  const apply = () => {
    const max = maxScroll();
    const target = Math.min(max, Math.max(0, progress * max + userOffset));
    lastAuto = target;
    applying = true;
    scroller.scrollLeft = target;
    requestAnimationFrame(() => { applying = false; });
    updateUi();
  };

  const st = ScrollTrigger.create({
    trigger: section,
    start: "top 80%",
    end: "bottom 20%",
    onUpdate: (self) => { progress = self.progress; apply(); },
  });

  // 用户手动横移（触控板横滑、拖拽、键盘）后，记录偏移
  const onScroll = () => {
    if (applying) return;
    userOffset += scroller.scrollLeft - lastAuto;
    lastAuto = scroller.scrollLeft;
    updateUi();
  };

  // 拖拽浏览
  let dragging = false, startX = 0, startLeft = 0, moved = false;
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    moved = false;
    if (e.target instanceof Element && e.target.closest("a")) return;
    dragging = true; startX = e.clientX; startLeft = scroller.scrollLeft;
    scroller.classList.add("is-dragging");
  };
  const onMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 3) moved = true;
    scroller.scrollLeft = startLeft - dx;
  };
  const onUp = () => { dragging = false; scroller.classList.remove("is-dragging"); };
  const onClick = (e: MouseEvent) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } };

  scroller.addEventListener("scroll", onScroll, { passive: true });
  scroller.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  scroller.addEventListener("click", onClick, true);
  updateUi();

  return {
    destroy: () => {
      st.kill();
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      scroller.removeEventListener("click", onClick, true);
      section.style.removeProperty("--v4-hscroll-progress");
    },
  };
}
