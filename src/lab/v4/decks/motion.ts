// 方寸山河 · 动态预览：按 animations.json 在网页里播放页面 SVG。
// 时间轴规则和导出一致（同时／接着上一个／点击触发），平滑切换按两页同名对象逐属性插值。
// 只是预览：最终效果以 PowerPoint 播放为准。

export interface Row {
  effect: string;
  order?: number;
  trigger?: string;
  trigger_shape?: string;
  delay?: number;
  duration?: number;
  effect_options?: { direction?: string; size?: number; relative?: boolean };
  auto_reverse?: boolean;
  repeat_count?: number;
  accelerate?: number;
  decelerate?: number;
}
export interface SlideMotion {
  transition?: { effect: string; duration?: number };
  morph?: { from: string; pairs: Record<string, { from: string; to: string }> };
  groups?: Record<string, Row | { effects: Row[] } | Record<string, never>>;
}
export interface MotionData {
  names: string[];
  slides: Record<string, SlideMotion>;
  load: (i: number) => Promise<string>;
  /** 把页面里的相对图片地址换成能访问的 */
  href: (h: string) => string;
}
interface Timed extends Row {
  id: string;
  start: number;
  span: number;
  click: boolean;
}

const NS = "http://www.w3.org/2000/svg";
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
/** PowerPoint 的「平滑开始／平滑结束」：前 a 段匀加速，后 d 段匀减速 */
function ramp(t: number, a = 0, d = 0): number {
  const v = 1 / (1 - a / 2 - d / 2);
  if (a && t < a) return (v * t * t) / (2 * a);
  if (d && t > 1 - d) return 1 - (v * (1 - t) ** 2) / (2 * d);
  return v * (t - a / 2);
}

function timeline(m: SlideMotion): Timed[] {
  const rows: Array<Row & { id: string }> = [];
  for (const [id, g] of Object.entries(m.groups || {})) {
    const list = "effects" in g ? (g as { effects: Row[] }).effects : [g as Row];
    list.forEach((r) => r.effect && r.effect !== "none" && rows.push({ ...r, id }));
  }
  rows.sort((a, b) => (a.order || 0) - (b.order || 0));
  let beat = 0;
  let end = 0;
  return rows.map((r) => {
    const dur = r.duration ?? 0.5;
    const span = dur * (r.auto_reverse ? 2 : 1) * (r.repeat_count || 1);
    const click = !!r.trigger_shape || r.trigger === "on-click";
    if (click) return { ...r, duration: dur, span, click, start: r.delay || 0 };
    if (r.trigger !== "with-previous") beat = end;
    const start = beat + (r.delay || 0);
    end = Math.max(end, start + span);
    return { ...r, duration: dur, span, click, start };
  });
}

/** 两个同名对象之间逐属性插值；对不上的子元素淡入淡出 */
type Tween = (t: number) => void;
const NUM = /-?\d*\.?\d+/g;
function lerpAttr(a: string, b: string): ((t: number) => string) | null {
  if (a === b) return null;
  if (/^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b)) {
    const c = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
    const [x, y] = [c(a), c(b)];
    return (t) => `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(",")})`;
  }
  const na = a.match(NUM);
  const nb = b.match(NUM);
  if (!na || !nb || na.length !== nb.length || a.replace(NUM, "#") !== b.replace(NUM, "#")) return null;
  const [fa, fb] = [na.map(Number), nb.map(Number)];
  return (t) => {
    let i = 0;
    return b.replace(NUM, () => String(+(fa[i] + (fb[i++] - fa[i - 1]) * t).toFixed(3)));
  };
}
function tweenPair(a: Element, b: Element, out: Tween[]): void {
  for (const { name, value } of Array.from(b.attributes)) {
    if (name.startsWith("data-") || name === "id" || name === "href") continue;
    const f = a.hasAttribute(name) ? lerpAttr(a.getAttribute(name)!, value) : null;
    if (f) out.push((t) => b.setAttribute(name, t >= 1 ? value : f(t)));
  }
  const key = (e: Element) => e.tagName + "|" + (e.getAttribute("href") || (e.children.length ? "" : e.textContent));
  const left = Array.from(a.children);
  for (const cb of Array.from(b.children)) {
    const i = left.findIndex((ca) => key(ca) === key(cb));
    if (i >= 0) tweenPair(left.splice(i, 1)[0], cb, out);
    else out.push((t) => cb.setAttribute("opacity", String(t)));
  }
  left.forEach((ca) => {
    const ghost = ca.cloneNode(true) as Element;
    b.append(ghost);
    out.push((t) => (t >= 1 ? ghost.remove() : ghost.setAttribute("opacity", String(1 - t))));
  });
}

export class MotionPlayer {
  readonly svg: SVGSVGElement;
  private docs: SVGSVGElement[] = [];
  private frame = 0;
  private run = 0;
  private uid = `m${Math.random().toString(36).slice(2, 8)}`;
  onstep: (i: number) => void = () => {};
  onend: () => void = () => {};

  constructor(private data: MotionData) {
    this.svg = document.createElementNS(NS, "svg");
    this.svg.setAttribute("viewBox", "0 0 1280 720");
    this.svg.setAttribute("preserveAspectRatio", "xMidYMid slice");
    this.svg.setAttribute("aria-hidden", "true");
  }

  async ready(): Promise<void> {
    if (this.docs.length) return;
    const texts = await Promise.all(this.data.names.map((_, i) => this.data.load(i)));
    this.docs = texts.map((s) => {
      const el = new DOMParser().parseFromString(s, "image/svg+xml").documentElement as unknown as SVGSVGElement;
      if (el.tagName !== "svg") throw new Error("页面读不出来");
      el.querySelectorAll("script,foreignObject").forEach((x) => x.remove());
      el.querySelectorAll("image").forEach((x) => x.setAttribute("href", this.data.href(x.getAttribute("href") || "")));
      return el;
    });
  }

  private mount(i: number): void {
    const doc = this.docs[i];
    ["font-family", "lang"].forEach((k) => doc.hasAttribute(k) && this.svg.setAttribute(k, doc.getAttribute(k)!));
    this.svg.replaceChildren(...Array.from(doc.children).map((c) => document.importNode(c, true)));
  }

  /** 停在某一页的最终样子（不播；自动退场的对象不画） */
  async show(i: number): Promise<void> {
    this.stop();
    const token = this.run;
    await this.ready();
    if (token !== this.run) return;
    this.mount(i);
    const last = new Map(timeline(this.data.slides[this.data.names[i]] || {}).map((r) => [r.id, r]));
    last.forEach((r, id) => {
      if (r.effect.startsWith("exit_") && !r.click) Array.from(this.svg.children).find((e) => e.id === id)?.remove();
    });
  }

  stop(): void {
    this.run++;
    cancelAnimationFrame(this.frame);
  }

  private tick(seconds: number, token: number, draw: (sec: number) => void): Promise<boolean> {
    return new Promise((done) => {
      const t0 = performance.now();
      const step = (now: number) => {
        if (token !== this.run || !this.svg.isConnected) return done(false);
        const s = Math.min(seconds, Math.max(0, (now - t0) / 1000));
        draw(s);
        if (s >= seconds) return done(true);
        this.frame = requestAnimationFrame(step);
      };
      this.frame = requestAnimationFrame(step);
    });
  }

  /** 从头播到尾，页与页之间停 hold 秒 */
  async play(hold = 1.1): Promise<void> {
    this.stop();
    const token = this.run;
    await this.ready();
    for (let i = 0; i < this.docs.length; i++) {
      if (token !== this.run) return;
      this.onstep(i);
      const m = this.data.slides[this.data.names[i]] || {};
      this.mount(i);
      const objects = this.prepare(timeline(m));
      if (!(await this.enter(i, m, token))) return;
      if (!(await objects(token))) return;
      if (!(await this.tick(hold, token, () => {}))) return;
    }
    if (token === this.run) this.onend();
  }

  /** 进入这一页：平滑或淡入 */
  private async enter(i: number, m: SlideMotion, token: number): Promise<boolean> {
    if (i === 0) return true;
    const secs = m.transition?.duration ?? 0.4;
    const tweens: Tween[] = [];
    const before = Array.from(this.docs[i - 1].children);
    const now = Array.from(this.svg.children);
    const paired = new Set<Element>();
    if (m.transition?.effect === "morph") {
      const pairs = [{ from: "bg", to: "bg" }, ...Object.values(m.morph?.pairs || {})];
      for (const p of pairs) {
        const a = before.find((e) => e.id === p.from);
        const b = now.find((e) => e.id === p.to);
        if (!a || !b) continue;
        paired.add(a).add(b);
        tweenPair(a, b, tweens);
      }
    }
    // 没配对的：旧的淡出，新的淡入
    const first = now[0];
    before.filter((e) => !paired.has(e) && e.tagName !== "defs").forEach((e) => {
      const ghost = document.importNode(e, true);
      ghost.removeAttribute("id");
      if (paired.size) first.after(ghost);
      else this.svg.prepend(ghost);
      tweens.push((t) => (t >= 1 ? ghost.remove() : ghost.setAttribute("opacity", String(paired.size ? clamp(1 - t * 2) : 1))));
    });
    now.filter((e) => !paired.has(e) && e.tagName !== "defs").forEach((e) => tweens.push((t) => e.setAttribute("opacity", String(paired.size ? clamp(t * 2 - 1) : t))));
    const draw = (t: number) => tweens.forEach((f) => f(t));
    draw(0);
    return this.tick(secs, token, (s) => draw(inOut(s / secs)));
  }

  /** 页面内的动画：先摆好初始状态，返回开始播放的函数 */
  private prepare(rows: Timed[]): (token: number) => Promise<boolean> {
    if (!rows.length) return async () => true;
    const targets = new Map<string, { rows: Timed[]; paint: (at: (r: Timed) => number) => void }>();
    for (const id of new Set(rows.map((r) => r.id))) {
      const el = Array.from(this.svg.children).find((e) => e.id === id) as SVGGElement | undefined;
      if (!el) continue;
      const box = el.getBBox();
      const inner = document.createElementNS(NS, "g");
      inner.append(...Array.from(el.childNodes));
      el.append(inner);
      const clip = document.createElementNS(NS, "clipPath");
      clip.id = `${this.uid}-${id}`;
      const rect = document.createElementNS(NS, "rect");
      clip.append(rect);
      el.append(clip);
      const mine = rows.filter((r) => r.id === id).sort((a, b) => a.start - b.start);
      const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
      const paint = (at: (r: Timed) => number) => {
        let [op, tx, ty, sx, sy] = [1, 0, 0, 1, 1];
        let win: [number, number, number, number] | null = null; // 左上右下各裁掉多少（0–1）
        let clipped = false;
        mine.forEach((r, n) => {
          const sec = at(r);
          const kind = r.effect.split("_")[0];
          const name = r.effect.slice(kind.length + 1);
          const dir = r.effect_options?.direction || "down";
          if (sec < 0) {
            if (kind === "entrance" && n === 0) op = 0;
            return;
          }
          const dur = r.duration || 0.5;
          let k = clamp(sec / dur);
          if (r.auto_reverse || r.repeat_count) {
            const cycle = dur * (r.auto_reverse ? 2 : 1);
            const c = sec >= r.span ? cycle : sec % cycle;
            k = r.auto_reverse ? 1 - Math.abs(1 - c / dur) : clamp(c / dur);
          }
          const path = kind === "path";
          const t = ramp(k, r.accelerate ?? (path ? 0.5 : 0), r.decelerate ?? (path ? 0.5 : 0));
          if (kind === "emphasis" && name === "grow_shrink") {
            const z = 1 + ((r.effect_options?.size ?? 150) / 100 - 1) * t;
            sx *= z;
            sy *= z;
          } else if (path) {
            const d = { left: [-320, 0], right: [320, 0], up: [0, -180], down: [0, 180] }[name] || [0, 0];
            tx += d[0] * t;
            ty += d[1] * t;
          } else {
            const s = kind === "exit" ? 1 - t : t; // 1 = 完全出现
            if (name === "faded_zoom" || name === "zoom") {
              sx *= s;
              sy *= s;
              if (name === "faded_zoom") op *= s;
            } else if (name === "ascend") {
              ty += 72 * (1 - s);
              op *= s;
            } else if (name === "stretch") sx *= s;
            else if (name === "fly") {
              const out = { up: [0, -(box.y + box.height)], down: [0, 720 - box.y], left: [-(box.x + box.width), 0], right: [1280 - box.x, 0] }[dir] || [0, 0];
              tx += out[0] * (1 - s);
              ty += out[1] * (1 - s);
            } else if (name === "wipe") {
              const cut = 1 - s;
              win = { left: [0, 0, cut, 0], right: [cut, 0, 0, 0], up: [0, 0, 0, cut], down: [0, cut, 0, 0] }[dir] as [number, number, number, number];
            } else if (name === "split") {
              const c = (1 - s) / 2;
              win = dir.startsWith("vertical") ? [c, 0, c, 0] : [0, c, 0, c];
            } else if (name === "peek") {
              const far = 1.125 * (1 - s);
              if (dir === "down") ty += box.height * far;
              if (dir === "up") ty -= box.height * far;
              if (dir === "left") tx -= box.width * far;
              if (dir === "right") tx += box.width * far;
              clipped = s < 1;
            } else op *= s;
            if (kind === "exit" && k >= 1) op = 0;
          }
        });
        inner.setAttribute("opacity", String(op));
        inner.setAttribute("transform", `translate(${cx + tx} ${cy + ty}) scale(${Math.max(sx, 0.0001)} ${Math.max(sy, 0.0001)}) translate(${-cx} ${-cy})`);
        const w = (win || [0, 0, 0, 0]) as [number, number, number, number];
        if (win || clipped) {
          const pad = 8;
          rect.setAttribute("x", String(box.x - pad + w[0] * (box.width + pad * 2)));
          rect.setAttribute("y", String(box.y - pad + w[1] * (box.height + pad * 2)));
          rect.setAttribute("width", String((box.width + pad * 2) * Math.max(0, 1 - w[0] - w[2])));
          rect.setAttribute("height", String((box.height + pad * 2) * Math.max(0, 1 - w[1] - w[3])));
          el.setAttribute("clip-path", `url(#${clip.id})`);
        } else el.removeAttribute("clip-path");
      };
      targets.set(id, { rows: mine, paint });
    }
    const paintAll = (main: number, click: number) => targets.forEach((t) => t.paint((r) => (r.click ? click : main) - r.start));
    paintAll(-1, -1e6);
    const auto = Math.min(9, Math.max(0, ...rows.filter((r) => !r.click).map((r) => r.start + r.span)));
    const clicks = rows.filter((r) => r.click);
    return async (token) => {
      if (auto > 0 && !(await this.tick(auto, token, (s) => paintAll(s, -1e6)))) return false;
      if (!clicks.length) return true;
      // 点击触发的：预览里停一下自动点
      if (!(await this.tick(1.2, token, () => paintAll(auto, -1e6)))) return false;
      return this.tick(Math.max(...clicks.map((r) => r.start + r.span)), token, (s) => paintAll(auto, s));
    };
  }
}
