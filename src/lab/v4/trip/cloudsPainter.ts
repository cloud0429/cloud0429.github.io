/**
 * Paints the 万里云程 dawn cloud sea (`TRIP_SCENE`) in three BrushEngine layers,
 * same rhythm as `stationPainter.ts`. The engine sizes itself from a hidden 640×400
 * stage and CSS scales the canvases down, so the small plane stays legible in the frame.
 */
export function mountTripPainting(container: HTMLElement): () => void {
  const baseCanvas = container.querySelector<HTMLCanvasElement>("[data-trip-canvas]");
  const stage = container.querySelector<HTMLElement>("[data-trip-stage]");
  if (!baseCanvas || !stage) return () => {};

  let disposed = false;
  const engines: Array<{ destroy(): void }> = [];
  const extraCanvases: HTMLCanvasElement[] = [];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const mobile =
    window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(max-width: 767px)").matches;

  const pause = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

  void (async () => {
    try {
      const [{ BrushEngine }, { SvgSceneGuideSource }, { PaletteSampler }, { TRIP_SCENE }, { paletteFor }] =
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
          paletteFor(TRIP_SCENE.season).map(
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

      const palette = PaletteSampler.fromSeasonImages(TRIP_SCENE.season, images, 16);
      const rect = stage.getBoundingClientRect();
      const w = Math.max(96, Math.round(rect.width || 640));
      const h = Math.max(64, Math.round(rect.height || 400));

      const guide = await SvgSceneGuideSource.createAsync(
        { scene: TRIP_SCENE, width: w, height: h, palette, seed: TRIP_SCENE.seed, theme: TRIP_SCENE.theme },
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
        { mode: "far" as const, canvas: baseCanvas, strokes: Math.round(TRIP_SCENE.strokeCounts.far * scale), opaque: true, dur: 900 },
        { mode: "mid" as const, canvas: midCanvas, strokes: Math.round(TRIP_SCENE.strokeCounts.mid * scale), opaque: false, dur: 1250 },
        { mode: "near" as const, canvas: nearCanvas, strokes: Math.round(TRIP_SCENE.strokeCounts.near * scale), opaque: false, dur: 1550 },
      ];

      for (const spec of layerSpecs) {
        const inst = new BrushEngine({
          canvas: spec.canvas,
          container,
          sizeElement: stage,
          preset: "scene",
          layerMode: spec.mode,
          driveMode: "scroll",
          statsKey: `trip-clouds-${spec.mode}`,
          opaqueGround: spec.opaque,
          createGuide: (gw, gh, seed) =>
            new SvgSceneGuideSource({
              scene: TRIP_SCENE,
              width: gw,
              height: gh,
              palette,
              seed,
              theme: TRIP_SCENE.theme,
            }),
          sharedGuide: guide,
          targetStrokesOverride: spec.strokes,
          mobileFastMode: mobile,
          interactive: false,
          seed: TRIP_SCENE.seed + (spec.mode === "far" ? 0 : spec.mode === "mid" ? 17 : 31),
          onFirstFrame: spec.mode === "far"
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
