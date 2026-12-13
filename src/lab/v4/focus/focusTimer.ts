/**
 * 一刻花火 · Focus timer controller for /notes/.
 *
 * Wall-clock timer (keeps counting in background tabs). The night river is painted by BrushEngine
 * during the first 10% of the session; fireworks bloom one by one through the rest (hanabiPainter).
 * Everything is stored only in this browser (localStorage, wrapped in try/catch).
 */
import type { HanabiGeometry, HanabiPainter as HanabiPainterType } from "./hanabiPainter";

const BACKGROUND_SHARE = 0.1;
const KEY_STATS = "v4-focus-stats";
const KEY_LAST = "v4-focus-last";
const KEY_SOUND = "v4-focus-sound";
const KEY_MINUTES = "v4-focus-minutes";

interface Stats {
  date: string;
  todayCount: number;
  todayMinutes: number;
  totalMinutes: number;
}
interface LastPainting {
  img: string;
  done: boolean;
  minutes: number;
  date: string;
}

const isEn = () => document.documentElement.lang.startsWith("en");
const L = (zh: string, en: string) => (isEn() ? en : zh);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  } catch {
    // Storage full or blocked: the timer still works, it just won't remember.
  }
}
function readStats(): Stats {
  const s = load<Stats>(KEY_STATS);
  const d = today();
  if (!s) return { date: d, todayCount: 0, todayMinutes: 0, totalMinutes: 0 };
  return s.date === d ? s : { date: d, todayCount: 0, todayMinutes: 0, totalMinutes: s.totalMinutes ?? 0 };
}

/** A soft temple-bowl (rin) tone synthesised with Web Audio. */
function ring(audio: AudioContext | null): void {
  if (!audio) return;
  void audio.resume().catch(() => {});
  const now = audio.currentTime;
  const master = audio.createGain();
  master.gain.value = 0.22;
  master.connect(audio.destination);
  for (const [ratio, gain, decay] of [
    [1, 0.6, 5.5],
    [2.76, 0.25, 3.2],
    [5.4, 0.12, 1.8],
    [8.93, 0.05, 1.0],
  ] as const) {
    const osc = audio.createOscillator();
    const g = audio.createGain();
    osc.type = "sine";
    osc.frequency.value = 432 * ratio;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(gain, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + decay + 0.1);
  }
}

function sceneGeometry(width: number, height: number): HanabiGeometry {
  // Mirrors SvgSceneGuideSource "cover" framing for FOCUS_SCENE (1440×900, anchorY 0.62).
  const scale = Math.max(width / 1440, height / 900);
  const offY = (height - 900 * scale) * 0.62;
  const y = (vb: number) => offY + vb * scale;
  return {
    width,
    height,
    skyTop: Math.max(height * 0.04, y(18)),
    skyBottom: y(495),
    horizon: y(592),
    bank: y(804),
  };
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function mountFocusTimer(root: HTMLElement): () => void {
  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const startBtn = q<HTMLButtonElement>("[data-focus-start]");
  const durationBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-focus-minutes]"));
  const statsEl = q("[data-focus-stats]");
  const thumb = q<HTMLImageElement>("[data-focus-thumb]");
  const frameEmpty = q("[data-focus-empty]");
  const caption = q("[data-focus-caption]");
  const saveLink = q<HTMLAnchorElement>("[data-focus-save]");
  const stage = q("[data-focus-stage]");
  const sceneBox = q("[data-focus-scene]");
  const bgCanvas = q<HTMLCanvasElement>("[data-focus-bg]");
  const fwCanvas = q<HTMLCanvasElement>("[data-focus-fw]");
  const clock = q("[data-focus-remaining]");
  const status = q("[data-focus-status]");
  const soundBtn = q<HTMLButtonElement>("[data-focus-sound]");
  const endBtn = q<HTMLButtonElement>("[data-focus-end]");
  const confirmBox = q("[data-focus-confirm]");
  const confirmYes = q<HTMLButtonElement>("[data-focus-confirm-yes]");
  const confirmNo = q<HTMLButtonElement>("[data-focus-confirm-no]");
  const backBtn = q<HTMLButtonElement>("[data-focus-back]");

  let minutes = Number(load<number>(KEY_MINUTES)) || 25;
  if (![25, 45, 60].includes(minutes)) minutes = 25;
  let soundOn = load<string>(KEY_SOUND) !== "off";
  let session: Session | null = null;
  const originalTitle = document.title;

  function renderStats(): void {
    const s = readStats();
    statsEl.textContent = L(
      `今日 ${s.todayCount} 次 · ${s.todayMinutes} 分钟 ／ 累计 ${s.totalMinutes} 分钟`,
      `Today ${s.todayCount} × · ${s.todayMinutes} min / all time ${s.totalMinutes} min`,
    );
  }
  function renderDurations(): void {
    for (const b of durationBtns) b.setAttribute("aria-pressed", String(Number(b.dataset.focusMinutes) === minutes));
  }
  function renderSound(): void {
    soundBtn.textContent = soundOn ? L("声音 · 开", "Sound · on") : L("声音 · 关", "Sound · off");
    soundBtn.setAttribute("aria-pressed", String(soundOn));
  }
  function renderLast(): void {
    const last = load<LastPainting>(KEY_LAST);
    if (!last?.img) {
      thumb.hidden = true;
      frameEmpty.hidden = false;
      caption.textContent = L("河上还没有花火", "No fireworks on the river yet");
      saveLink.hidden = true;
      return;
    }
    thumb.src = last.img;
    thumb.hidden = false;
    frameEmpty.hidden = true;
    caption.textContent = last.done
      ? L(`${last.date} · ${last.minutes} 分钟`, `${last.date} · ${last.minutes} min`)
      : L(`未完成 · ${last.minutes} 分钟`, `Unfinished · ${last.minutes} min`);
    saveLink.hidden = !last.done;
    if (last.done) {
      saveLink.href = last.img;
      saveLink.download = `ichikoku-hanabi-${last.date}.jpg`;
    }
  }
  const renderAll = () => {
    renderStats();
    renderDurations();
    renderSound();
    renderLast();
  };
  renderAll();
  const langObserver = new MutationObserver(renderAll);
  langObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

  for (const b of durationBtns) {
    b.addEventListener("click", () => {
      minutes = Number(b.dataset.focusMinutes);
      save(KEY_MINUTES, String(minutes));
      renderDurations();
    });
  }
  soundBtn.addEventListener("click", () => {
    soundOn = !soundOn;
    save(KEY_SOUND, soundOn ? "on" : "off");
    renderSound();
  });

  class Session {
    readonly startedAt = Date.now();
    readonly durationMs: number;
    finished = false;
    private timer = 0;
    private engine: { setTargetProgress(p: number): void; renderToProgress(p: number, reset?: boolean): void; destroy(): void } | null = null;
    private painter: HanabiPainterType | null = null;
    private resizeObserver: ResizeObserver | null = null;
    private disposed = false;
    readonly audio: AudioContext | null;

    constructor(readonly minutes: number) {
      this.durationMs = minutes * 60_000;
      // Created inside the click gesture so the closing bell is allowed to play.
      let audio: AudioContext | null = null;
      try {
        audio = new AudioContext();
      } catch {
        audio = null;
      }
      this.audio = audio;
    }

    fraction(): number {
      return Math.min(1, (Date.now() - this.startedAt) / this.durationMs);
    }

    async mount(): Promise<void> {
      const [{ BrushEngine }, { SvgSceneGuideSource }, { PaletteSampler }, { FOCUS_SCENE }, { paletteFor }, hanabi] =
        await Promise.all([
          import("../painter/brushEngine"),
          import("../painter/svgGuideSource"),
          import("../painter/paletteSampler"),
          import("../scenes/index"),
          import("../data/ukiyoe"),
          import("./hanabiPainter"),
        ]);
      if (this.disposed) return;

      const images = (
        await Promise.all(
          paletteFor("summer").map(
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
      if (this.disposed) return;
      const palette = PaletteSampler.fromSeasonImages("summer", images, 18);
      const pause = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      // Paint the night river at full stage resolution with broad "scene" oil brushwork.
      const rect = sceneBox.getBoundingClientRect();
      const w = Math.max(48, Math.round(rect.width));
      const h = Math.max(32, Math.round(rect.height));
      const guide = await SvgSceneGuideSource.createAsync(
        { scene: FOCUS_SCENE, width: w, height: h, palette, seed: FOCUS_SCENE.seed, theme: "dark" },
        pause,
      );
      if (this.disposed) return;

      const mobile = matchMedia("(pointer: coarse)").matches || matchMedia("(max-width: 767px)").matches;
      const total = FOCUS_SCENE.strokeCounts.far + FOCUS_SCENE.strokeCounts.mid + FOCUS_SCENE.strokeCounts.near;
      this.engine = new BrushEngine({
        canvas: bgCanvas,
        container: sceneBox,
        sizeElement: sceneBox,
        preset: "scene",
        layerMode: "combined",
        driveMode: "scroll",
        statsKey: "focus-hanabi",
        opaqueGround: true,
        createGuide: (gw, gh, seed) =>
          new SvgSceneGuideSource({ scene: FOCUS_SCENE, width: gw, height: gh, palette, seed, theme: "dark" }),
        sharedGuide: guide,
        targetStrokesOverride: mobile ? Math.round(total * 0.76) : total,
        mobileFastMode: mobile,
        interactive: false,
        seed: FOCUS_SCENE.seed,
      });

      const plan = hanabi.planHanabi(this.minutes, (Math.random() * 2 ** 31) | 0, BACKGROUND_SHARE);
      this.painter = new hanabi.HanabiPainter(fwCanvas, plan);
      const layout = () => {
        const r = sceneBox.getBoundingClientRect();
        this.painter?.resize(sceneGeometry(Math.round(r.width), Math.round(r.height)));
      };
      layout();
      this.resizeObserver = new ResizeObserver(layout);
      this.resizeObserver.observe(sceneBox);

      this.tick();
      this.timer = window.setInterval(() => this.tick(), 250);
    }

    tick(): void {
      if (this.disposed || this.finished) return;
      const f = this.fraction();
      const remaining = this.durationMs - (Date.now() - this.startedAt);
      const clockText = formatClock(remaining);
      clock.textContent = clockText;
      document.title = `${clockText} · ${L("一刻花火", "Fireworks Focus")}`;
      this.engine?.setTargetProgress(Math.min(1, f / BACKGROUND_SHARE));
      this.painter?.paintUntil(f);
      const burst = this.painter?.currentBurst() ?? -1;
      status.textContent =
        f < BACKGROUND_SHARE
          ? L("夜色渐起", "Night is falling")
          : L(`第 ${burst + 1} 朵花火`, `Firework ${burst + 1}`);
      if (f >= 1) this.complete();
    }

    complete(): void {
      this.finished = true;
      window.clearInterval(this.timer);
      this.engine?.renderToProgress(1, false);
      this.painter?.paintUntil(1, Number.POSITIVE_INFINITY);
      clock.textContent = "00:00";
      status.textContent = L("画成了", "Finished");
      document.title = `${L("画成了", "Finished")} · ${L("一刻花火", "Fireworks Focus")}`;
      if (soundOn) ring(this.audio);
      record(this, true);
      stage.dataset.focusState = "done";
      backBtn.focus();
    }

    snapshot(): string | null {
      const r = sceneBox.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      const scale = Math.min(1, 1600 / r.width);
      const out = document.createElement("canvas");
      out.width = Math.round(r.width * scale);
      out.height = Math.round(r.height * scale);
      const ctx = out.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#0B1432";
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(bgCanvas, 0, 0, out.width, out.height);
      ctx.drawImage(fwCanvas, 0, 0, out.width, out.height);
      try {
        return out.toDataURL("image/jpeg", 0.88);
      } catch {
        return null;
      }
    }

    dispose(): void {
      this.disposed = true;
      window.clearInterval(this.timer);
      this.resizeObserver?.disconnect();
      this.engine?.destroy();
      this.engine = null;
      void this.audio?.close().catch(() => {});
      document.title = originalTitle;
    }
  }

  function record(s: Session, done: boolean): void {
    const focused = Math.floor((Math.min(Date.now() - s.startedAt, s.durationMs)) / 60_000);
    const stats = readStats();
    if (done) stats.todayCount += 1;
    stats.todayMinutes += focused;
    stats.totalMinutes += focused;
    save(KEY_STATS, stats);
    const img = s.snapshot();
    if (img) save(KEY_LAST, { img, done, minutes: done ? s.minutes : focused, date: today() } satisfies LastPainting);
    renderStats();
    renderLast();
  }

  function openStage(): void {
    document.body.append(stage); // escape any ancestor stacking context
    stage.hidden = false;
    stage.dataset.focusState = "running";
    confirmBox.hidden = true;
    document.documentElement.classList.add("v4-focus-open");
    requestAnimationFrame(() => stage.classList.add("is-open"));
    endBtn.focus();
  }

  function closeStage(): void {
    stage.classList.remove("is-open");
    document.documentElement.classList.remove("v4-focus-open");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.setTimeout(() => {
      stage.hidden = true;
      session?.dispose();
      session = null;
      root.append(stage);
      startBtn.focus();
    }, reduced ? 0 : 1400);
  }

  function endSession(): void {
    if (!session) return;
    if (!session.finished) record(session, false);
    closeStage();
  }

  startBtn.addEventListener("click", () => {
    if (session) return;
    session = new Session(minutes);
    clock.textContent = formatClock(session.durationMs);
    status.textContent = L("夜色渐起", "Night is falling");
    openStage();
    void session.mount();
  });
  const askEnd = () => {
    if (!session) return;
    if (session.finished) return endSession();
    confirmBox.hidden = false;
    confirmNo.focus();
  };
  endBtn.addEventListener("click", askEnd);
  backBtn.addEventListener("click", endSession);
  confirmYes.addEventListener("click", endSession);
  confirmNo.addEventListener("click", () => {
    confirmBox.hidden = true;
    endBtn.focus();
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !session) return;
    e.preventDefault();
    if (!confirmBox.hidden) {
      confirmBox.hidden = true;
      endBtn.focus();
    } else askEnd();
  };
  document.addEventListener("keydown", onKey);

  return () => {
    document.removeEventListener("keydown", onKey);
    langObserver.disconnect();
    if (session) {
      if (!session.finished) record(session, false);
      session.dispose();
      session = null;
    }
    document.documentElement.classList.remove("v4-focus-open");
    stage.remove();
  };
}
