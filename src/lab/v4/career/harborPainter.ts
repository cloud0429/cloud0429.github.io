/**
 * Paints the 求职情报 Morning Trade Harbor scene (`CAREER_SCENE`)
 * using three stacked BrushEngine layers (far -> mid -> near) with `scene` oil brushwork:
 * dawn indigo/persimmon sky & bay water -> container vessel & sunrise shimmer ->
 * vermilion port gantry cranes, stacked containers, stone quay, and beacon.
 */
export function mountHarborPainting(container: HTMLElement): () => void {
  const baseCanvas = container.querySelector<HTMLCanvasElement>("[data-career-canvas]");
  if (!baseCanvas) return () => {};

  let disposed = false;
  const engines: Array<{ destroy(): void }> = [];
  const extraCanvases: HTMLCanvasElement[] = [];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const mobile =
    window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(max-width: 767px)").matches;

  const pause = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

  void (async () => {
    try {
      const [{ BrushEngine }, { SvgSceneGuideSource }, { PaletteSampler }, { CAREER_SCENE }, { paletteFor }] =
        await Promise.all([
          import("../painter/brushEngine"),
          import("../painter/svgGuideSource"),
          import("../painter/paletteSampler"),
          import("../scenes/index"),
          import("../data/ukiyoe"),
        ]);
      if (disposed) return;

      const images = (
        await Promise.all(
          paletteFor(CAREER_SCENE.season).map(
            (src) =>
              new Promise<HTMLImageElement | null>((resolve) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = () => resolve(null);
                img.src = src;
              }),
          ),
        )
      ).filter((img): img is HTMLImageElement => img !== null);
      if (disposed) return;

      const palette = PaletteSampler.fromSeasonImages(CAREER_SCENE.season, images, 16);
      const rect = container.getBoundingClientRect();
      const w = Math.max(96, Math.round(rect.width || 720));
      const h = Math.max(64, Math.round(rect.height || 220));

      const guide = await SvgSceneGuideSource.createAsync(
        { scene: CAREER_SCENE, width: w, height: h, palette, seed: CAREER_SCENE.seed, theme: "dark" },
        pause,
      );
      if (disposed) return;

      const midCanvas = document.createElement("canvas");
      const nearCanvas = document.createElement("canvas");
      midCanvas.setAttribute("aria-hidden", "true");
      nearCanvas.setAttribute("aria-hidden", "true");
      container.append(midCanvas, nearCanvas);
      extraCanvases.push(midCanvas, nearCanvas);

      const scale = mobile ? 0.62 : 1;
      const layerSpecs = [
        { mode: "far" as const, canvas: baseCanvas, strokes: Math.round(CAREER_SCENE.strokeCounts.far * scale), opaque: true, dur: 900 },
        { mode: "mid" as const, canvas: midCanvas, strokes: Math.round(CAREER_SCENE.strokeCounts.mid * scale), opaque: false, dur: 1250 },
        { mode: "near" as const, canvas: nearCanvas, strokes: Math.round(CAREER_SCENE.strokeCounts.near * scale), opaque: false, dur: 1550 },
      ];

      for (const spec of layerSpecs) {
        const inst = new BrushEngine({
          canvas: spec.canvas,
          container,
          sizeElement: container,
          preset: "scene",
          layerMode: spec.mode,
          driveMode: "scroll",
          statsKey: `career-harbor-${spec.mode}`,
          opaqueGround: spec.opaque,
          createGuide: (gw, gh, seed) =>
            new SvgSceneGuideSource({
              scene: CAREER_SCENE,
              width: gw,
              height: gh,
              palette,
              seed,
              theme: "dark",
            }),
          sharedGuide: guide,
          targetStrokesOverride: spec.strokes,
          mobileFastMode: mobile,
          interactive: false,
          seed: CAREER_SCENE.seed + (spec.mode === "far" ? 0 : spec.mode === "mid" ? 19 : 37),
          onFirstFrame:
            spec.mode === "far"
              ? () => {
                  if (!disposed) container.setAttribute("data-painted", "true");
                }
              : undefined,
        });
        engines.push(inst);
        if (reduced) {
          inst.renderToProgress(1, false);
        } else {
          inst.startDraft(1, spec.dur);
        }
      }

      if (reduced) {
        container.setAttribute("data-painted", "true");
      }
    } catch {
      // Static fallback image remains visible if painter initialization fails.
    }
  })();

  return () => {
    disposed = true;
    for (const e of engines) e.destroy();
    engines.length = 0;
    for (const c of extraCanvases) c.remove();
    extraCanvases.length = 0;
  };
}
