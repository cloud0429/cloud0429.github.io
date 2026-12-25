/**
 * 方寸山河 · 配图
 * 在网页里直接调用两个生图引擎（本机桥 → agy / codex CLI），画完在这里看效果，
 * 可以描述改动让 AI 再改一版，也可以自己动手改（裁切、旋转、调色），每一版都留着。
 */

type Lang = (zh: string, en: string) => string;

interface GalleryItem {
  id: string;
  file: string;
  path: string;
  kind: "gen" | "revise" | "edit" | "upload";
  engine: string | null;
  by?: string;
  prompt: string;
  note?: string;
  ratio: string | null;
  parentId: string | null;
  createdAt: string;
  secs?: number;
  w?: number;
  h?: number;
}
interface GalleryJob {
  id: string;
  engine: string;
  by?: string;
  prompt: string;
  ratio: string;
  parentId: string | null;
  status: "running" | "done" | "failed";
  step: string;
  error: string;
  itemId: string | null;
  secs: number;
}
interface GalleryData {
  dir: string;
  engines: { id: string; label: string }[];
  items: GalleryItem[];
  jobs: GalleryJob[];
}

export interface GalleryOptions {
  bridge: string;
  L: Lang;
  /** 交给右边的对话框（「用到 PPT 里」） */
  onUse: (text: string) => void;
  onStatus: (msg: string) => void;
}

const RATIOS = ["16:9", "4:3", "1:1", "3:4", "9:16"];
const ENGINE_NAME: Record<string, [string, string]> = {
  banana: ["Banana", "Banana"],
  codex: ["GPT · Codex 生图", "GPT · Codex image"],
};

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v);
  }
  for (const c of kids) if (c) el.append(c);
  return el;
}

function link(text: string, onClick: () => void, extra = ""): HTMLButtonElement {
  const b = h("button", { type: "button", class: `v4-dk-link ${extra}`.trim(), text });
  b.addEventListener("click", onClick);
  return b;
}

/** 一组文字式单选：「A · B · C」，选中朱色下划线 */
function choices(options: { id: string; label: string }[], value: string, onChange: (v: string) => void, aria: string): HTMLElement {
  const wrap = h("span", { class: "v4-dk-choices", role: "group", "aria-label": aria });
  const paint = (v: string) => wrap.querySelectorAll<HTMLElement>("[data-v]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === v)));
  options.forEach((o, i) => {
    if (i > 0) wrap.append(h("span", { "aria-hidden": "true", text: "·" }));
    const b = h("button", { type: "button", class: "v4-dk-tab", "data-v": o.id, text: o.label });
    b.addEventListener("click", () => {
      paint(o.id);
      onChange(o.id);
    });
    wrap.append(b);
  });
  paint(value);
  return wrap;
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

const fmtTime = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function mountGallery(host: HTMLElement, opts: GalleryOptions) {
  const { bridge, L } = opts;
  let deckId = "";
  let data: GalleryData | null = null;
  let active = false;
  let timer = 0;
  let engine = localStorage.getItem("dkImgEngine") || "banana";
  let ratio = "16:9";
  let uploads: { name: string; data: string }[] = [];
  let openId: string | null = null; // 正在看的那一张
  let editing = false;
  let lastKey = "";
  let detailKey = "";
  const seenDone = new Set<string>();

  const api = async <T>(p: string, init: RequestInit = {}): Promise<T> => {
    const res = await fetch(`${bridge}/decks/${encodeURIComponent(deckId)}/images${p}`, { ...init, headers: { "Content-Type": "application/json" } });
    const j = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
    return j;
  };
  const imgUrl = (it: GalleryItem, dl = false) => `${bridge}/decks/${encodeURIComponent(deckId)}/images/file/${encodeURIComponent(it.id)}${dl ? "?download" : ""}`;
  const engineLabel = (id: string | null) => (id ? L(...(ENGINE_NAME[id] || [id, id])) : L("自己改", "Hand edit"));
  const kindLabel = (k: GalleryItem["kind"]) => ({ gen: L("新画", "New"), revise: L("改一版", "Revised"), edit: L("手改", "Hand edit"), upload: L("上传", "Upload") })[k] || "";

  // ── 骨架 ──
  const composeInput = h("textarea", { class: "v4-dk-input", rows: "3", "aria-label": L("想画什么", "What to draw") }) as HTMLTextAreaElement;
  composeInput.placeholder = L("例如：黄昏的京都小巷，石板路，远处一盏灯笼，油画笔触，暖色，留出右侧放标题", "e.g. A Kyoto alley at dusk, oil-paint strokes, warm, space on the right for a title");
  const uploadsEl = h("p", { class: "v4-dk-files" });
  const fileIn = h("input", { type: "file", accept: "image/*", multiple: "", hidden: "" }) as HTMLInputElement;
  const jobsEl = h("ol", { class: "v4-dk-img-jobs", "aria-live": "polite" });
  const gridEl = h("ol", { class: "v4-dk-img-grid" });
  const emptyEl = h("p", { class: "v4-dk-img-empty", text: L("还没有配图。写下想要的画面，选一个引擎，点「画一张」。大约一两分钟画好。", "No images yet. Describe a scene, pick an engine and draw — about a minute or two.") });
  const detailEl = h("div", { class: "v4-dk-img-detail", hidden: "" });

  const renderUploads = () => {
    uploadsEl.replaceChildren();
    uploads.forEach((u, i) => {
      const s = h("span", { class: "v4-dk-file", text: `${L("参考图", "Ref")}：${u.name}` });
      s.append(
        link("×", () => {
          uploads.splice(i, 1);
          renderUploads();
        }),
      );
      uploadsEl.append(s);
    });
  };
  fileIn.addEventListener("change", async () => {
    for (const f of Array.from(fileIn.files || []).slice(0, 4)) uploads.push({ name: f.name, data: await readAsDataUrl(f) });
    fileIn.value = "";
    renderUploads();
  });

  async function generate(body: { prompt: string; engine: string; ratio: string; parentId?: string; uploads?: { name: string; data: string }[] }) {
    opts.onStatus("");
    try {
      await api("/generate", { method: "POST", body: JSON.stringify(body) });
      await refresh();
    } catch (err) {
      opts.onStatus(err instanceof Error ? err.message : String(err));
    }
  }

  const drawBtn = link(L("画一张 →", "Draw →"), () => {
    const prompt = composeInput.value.trim();
    if (!prompt) return composeInput.focus();
    void generate({ prompt, engine, ratio, uploads }).then(() => {
      uploads = [];
      renderUploads();
    });
  }, "v4-dk-send");
  const bothBtn = link(L("两个都画", "Draw with both"), () => {
    const prompt = composeInput.value.trim();
    if (!prompt) return composeInput.focus();
    const u = uploads;
    void Promise.all(["banana", "codex"].map((e) => generate({ prompt, engine: e, ratio, uploads: u }))).then(() => {
      uploads = [];
      renderUploads();
    });
  });

  const engineOptions = [
    { id: "banana", label: L("Banana · Antigravity", "Banana · Antigravity") },
    { id: "codex", label: L("GPT · Codex 生图", "GPT · Codex image") },
  ];
  host.append(
    h(
      "div",
      { class: "v4-dk-img-compose" },
      h("p", { class: "v4-dk-kicker", text: L("配图 · 画好后在下面看效果，可以再改", "Images · review below, then revise") }),
      composeInput,
      uploadsEl,
      h(
        "div",
        { class: "v4-dk-img-opts" },
        h("span", { class: "v4-dk-img-opt" }, h("span", { class: "v4-dk-img-opt-label", text: L("引擎", "Engine") }), choices(engineOptions, engine, (v) => {
          engine = v;
          localStorage.setItem("dkImgEngine", v);
        }, L("引擎", "Engine"))),
        h("span", { class: "v4-dk-img-opt" }, h("span", { class: "v4-dk-img-opt-label", text: L("比例", "Ratio") }), choices(RATIOS.map((r) => ({ id: r, label: r })), ratio, (v) => (ratio = v), L("比例", "Ratio"))),
      ),
      h(
        "div",
        { class: "v4-dk-compose-row" },
        h("label", { class: "v4-dk-link v4-dk-attach" }, fileIn, h("span", { text: L("+ 参考图", "+ Reference") })),
        h("span", { class: "v4-dk-compose-actions" }, bothBtn, h("span", { "aria-hidden": "true", text: "·" }), drawBtn),
      ),
    ),
    jobsEl,
    detailEl,
    emptyEl,
    gridEl,
  );

  // ── 进行中 ──
  function renderJobs() {
    jobsEl.replaceChildren();
    for (const j of data?.jobs || []) {
      if (j.status === "done") continue;
      const li = h("li", { class: `v4-dk-img-job is-${j.status}` });
      const what = `${j.by === "claude" ? L("Claude 指挥 → ", "Claude → ") : ""}${engineLabel(j.engine)} · ${j.parentId ? L("改一版", "revising") : L("新画", "new")} · ${j.ratio}`;
      if (j.status === "running") {
        li.append(
          h("span", { class: "v4-dk-img-job-ink", "aria-hidden": "true" }),
          h("span", { text: `${what} · ${j.step || L("准备", "starting")} · ${j.secs}s` }),
          h("span", { class: "v4-dk-img-job-prompt", text: `「${j.prompt.slice(0, 40)}${j.prompt.length > 40 ? "…" : ""}」` }),
          link(L("停止", "Stop"), () => void api(`/cancel/${j.id}`, { method: "POST", body: "{}" }).then(refresh)),
        );
      } else {
        li.append(
          h("span", { text: `${what} · ${L("没画成", "failed")}：${j.error}` }),
          link(L("重试", "Retry"), () => {
            void api(`/dismiss/${j.id}`, { method: "POST", body: "{}" });
            void generate({ prompt: j.prompt, engine: j.engine, ratio: j.ratio, parentId: j.parentId || undefined });
          }),
          h("span", { "aria-hidden": "true", text: "·" }),
          link(L("知道了", "Dismiss"), () => void api(`/dismiss/${j.id}`, { method: "POST", body: "{}" }).then(refresh)),
        );
      }
      jobsEl.append(li);
    }
  }

  // ── 画廊 ──
  function renderGrid() {
    const items = data?.items || [];
    emptyEl.hidden = items.length > 0 || (data?.jobs || []).some((j) => j.status === "running");
    const key = items.map((i) => i.id).join(",");
    if (key === lastKey) return;
    lastKey = key;
    gridEl.replaceChildren();
    items.forEach((it, n) => {
      const img = h("img", { crossorigin: "anonymous", src: imgUrl(it), alt: it.prompt.slice(0, 80), loading: "lazy", decoding: "async" });
      const b = h("button", { type: "button", class: "v4-dk-img-card", "aria-pressed": String(it.id === openId) }, h("span", { class: "v4-dk-img-frame" }, img));
      b.addEventListener("click", () => openItem(it.id));
      const cap = h("p", { class: "v4-art-caption", text: `FIG. ${String(items.length - n).padStart(2, "0")} · ${it.by === "claude" ? "Claude → " : ""}${engineLabel(it.engine)} · ${kindLabel(it.kind)}${it.ratio ? ` · ${it.ratio}` : ""}` });
      gridEl.append(h("li", {}, b, cap));
    });
  }

  function lineage(it: GalleryItem): GalleryItem[] {
    const byId = new Map((data?.items || []).map((i) => [i.id, i]));
    const chain: GalleryItem[] = [];
    let cur: GalleryItem | undefined = it;
    while (cur && chain.length < 12) {
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    // 也列出从这一张改出来的后续版本
    const kids = (data?.items || []).filter((i) => i.parentId === it.id).reverse();
    return [...chain, ...kids];
  }

  function openItem(id: string | null) {
    openId = id;
    editing = false;
    lastKey = "";
    detailKey = `${id}|${(data?.items || []).map((i) => i.id).join(",")}`;
    renderGrid();
    renderDetail();
    if (id) detailEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function renderDetail() {
    const it = data?.items.find((i) => i.id === openId);
    detailEl.hidden = !it;
    detailEl.replaceChildren();
    if (!it) return;
    if (editing) return void mountEditor(it);

    const big = h("img", { crossorigin: "anonymous", src: imgUrl(it), alt: it.prompt.slice(0, 120) });
    const fig = h("figure", { class: "v4-dk-img-big" }, h("span", { class: "v4-dk-img-frame" }, big));
    const meta = h("p", {
      class: "v4-art-caption",
      text: [it.by === "claude" ? L("Claude 指挥", "Directed by Claude") : "", engineLabel(it.engine), kindLabel(it.kind), it.w && it.h ? `${it.w}×${it.h}` : "", it.secs ? `${it.secs}s` : "", fmtTime(it.createdAt)].filter(Boolean).join(" · "),
    });
    const promptEl = h("p", { class: "v4-dk-img-prompt", text: it.note && it.kind === "edit" ? `${it.prompt}（${L("手改", "hand edit")}：${it.note}）` : it.prompt });

    // 版本链
    const chain = lineage(it);
    const chainEl = h("ol", { class: "v4-dk-img-chain", "aria-label": L("版本", "Versions") });
    if (chain.length > 1) {
      chain.forEach((c) => {
        const b = h("button", { type: "button", "aria-pressed": String(c.id === it.id), title: c.prompt.slice(0, 80) }, h("img", { crossorigin: "anonymous", src: imgUrl(c), alt: "" }));
        b.addEventListener("click", () => openItem(c.id));
        chainEl.append(h("li", {}, b, h("span", { text: kindLabel(c.kind) })));
      });
    }

    // 改一版
    const revise = h("textarea", { class: "v4-dk-input", rows: "2", "aria-label": L("想怎么改", "What to change") }) as HTMLTextAreaElement;
    revise.placeholder = L("想怎么改，例如：灯笼换成红色，天色再暗一点，右边留更多空白", "What to change, e.g. make the lantern red, darker sky, more empty space on the right");
    let revEngine = it.engine && ENGINE_NAME[it.engine] ? it.engine : engine;
    const revRow = h(
      "div",
      { class: "v4-dk-compose-row" },
      h("span", { class: "v4-dk-img-opt" }, h("span", { class: "v4-dk-img-opt-label", text: L("用", "With") }), choices(engineOptions, revEngine, (v) => (revEngine = v), L("引擎", "Engine"))),
      link(L("改一版 →", "Revise →"), () => {
        const t = revise.value.trim();
        if (!t) return revise.focus();
        void generate({ prompt: `${t}\n（上一版的画面要求：${it.prompt}）`, engine: revEngine, ratio: it.ratio || ratio, parentId: it.id });
        revise.value = "";
      }, "v4-dk-send"),
    );

    const acts = h(
      "p",
      { class: "v4-dk-actions" },
      h("span", { class: "v4-dk-kicker", text: L("这一张", "This image") }),
      link(L("自己动手改", "Edit by hand"), () => {
        editing = true;
        renderDetail();
      }),
      h("span", { "aria-hidden": "true", text: "·" }),
      link(L("用到 PPT 里", "Use in deck"), () => opts.onUse(L(`请把配图里的这张图用到 PPT 里：${it.path}\n用在：`, `Please use this image in the deck: ${it.path}\nUse it on: `))),
      h("span", { "aria-hidden": "true", text: "·" }),
      link(L("同样的描述再画一张", "Draw again"), () => void generate({ prompt: it.prompt, engine: it.engine && ENGINE_NAME[it.engine] ? it.engine : engine, ratio: it.ratio || ratio })),
      h("span", { "aria-hidden": "true", text: "·" }),
      h("a", { class: "v4-dk-link", href: imgUrl(it, true), text: L("下载", "Download") }),
      h("span", { "aria-hidden": "true", text: "·" }),
      link(L("删除", "Delete"), async () => {
        if (!window.confirm(L("删除这一版？会移到画廊的 .trash 里。", "Delete this version? It moves to .trash."))) return;
        await api(`/delete/${it.id}`, { method: "POST", body: "{}" }).catch((e) => opts.onStatus(String(e.message || e)));
        openItem(null);
        await refresh();
      }),
      h("span", { "aria-hidden": "true", text: "·" }),
      link(L("收起", "Close"), () => openItem(null)),
    );

    detailEl.append(fig, meta, promptEl, chain.length > 1 ? chainEl : "", h("div", { class: "v4-dk-img-revise" }, h("p", { class: "v4-dk-kicker", text: L("改一版 · 以这张为底，让 AI 照你说的改", "Revise · AI redraws from this one") }), revise, revRow), acts);
  }

  // ── 自己动手改：裁切 · 旋转 · 翻转 · 调色 ──
  function mountEditor(it: GalleryItem) {
    const st = { rot: 0, flipX: false, flipY: false, ratio: "orig", size: 1, cx: 0.5, cy: 0.5, bright: 100, contrast: 100, sat: 100, warm: 0, vignette: 0 };
    const img = new Image();
    img.crossOrigin = "anonymous";
    const view = h("canvas", { class: "v4-dk-img-canvas" }) as HTMLCanvasElement;
    const oriented = document.createElement("canvas");

    function orient() {
      const swap = st.rot % 180 !== 0;
      oriented.width = swap ? img.naturalHeight : img.naturalWidth;
      oriented.height = swap ? img.naturalWidth : img.naturalHeight;
      const c = oriented.getContext("2d")!;
      c.save();
      c.translate(oriented.width / 2, oriented.height / 2);
      c.rotate((st.rot * Math.PI) / 180);
      c.scale(st.flipX ? -1 : 1, st.flipY ? -1 : 1);
      c.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      c.restore();
    }
    function cropRect() {
      const W = oriented.width;
      const H = oriented.height;
      let rw = W;
      let rh = H;
      if (st.ratio !== "orig") {
        const [a, b] = st.ratio.split(":").map(Number);
        const r = a / b;
        if (W / H > r) {
          rh = H;
          rw = H * r;
        } else {
          rw = W;
          rh = W / r;
        }
      }
      rw *= st.size;
      rh *= st.size;
      const x = Math.min(Math.max(st.cx * W - rw / 2, 0), W - rw);
      const y = Math.min(Math.max(st.cy * H - rh / 2, 0), H - rh);
      return { x, y, w: rw, h: rh };
    }
    function paintEffects(c: CanvasRenderingContext2D, w: number, hgt: number) {
      if (st.warm !== 0) {
        c.save();
        c.globalCompositeOperation = "soft-light";
        c.fillStyle = st.warm > 0 ? `rgba(255,140,40,${st.warm / 100})` : `rgba(40,120,255,${-st.warm / 100})`;
        c.fillRect(0, 0, w, hgt);
        c.restore();
      }
      if (st.vignette > 0) {
        const g = c.createRadialGradient(w / 2, hgt / 2, Math.min(w, hgt) * 0.3, w / 2, hgt / 2, Math.hypot(w, hgt) / 2);
        g.addColorStop(0, "rgba(22,17,14,0)");
        g.addColorStop(1, `rgba(22,17,14,${st.vignette / 100})`);
        c.save();
        c.fillStyle = g;
        c.fillRect(0, 0, w, hgt);
        c.restore();
      }
    }
    const filter = () => `brightness(${st.bright}%) contrast(${st.contrast}%) saturate(${st.sat}%)`;

    function draw() {
      if (!img.naturalWidth) return;
      const maxW = view.parentElement?.clientWidth || 800;
      const scale = Math.min(1, maxW / oriented.width, 560 / oriented.height);
      view.width = Math.round(oriented.width * scale);
      view.height = Math.round(oriented.height * scale);
      const c = view.getContext("2d")!;
      c.filter = filter();
      c.drawImage(oriented, 0, 0, view.width, view.height);
      c.filter = "none";
      const r = cropRect();
      const rx = r.x * scale;
      const ry = r.y * scale;
      const rw = r.w * scale;
      const rh = r.h * scale;
      c.save();
      c.beginPath();
      c.rect(rx, ry, rw, rh);
      c.clip();
      paintEffects(c, view.width, view.height);
      c.restore();
      if (st.ratio !== "orig" || st.size < 1) {
        c.save();
        c.fillStyle = "rgba(246,240,228,0.72)";
        c.beginPath();
        c.rect(0, 0, view.width, view.height);
        c.rect(rx, ry, rw, rh);
        c.fill("evenodd");
        c.strokeStyle = "#9e2610";
        c.lineWidth = 1.5;
        c.strokeRect(rx + 0.75, ry + 0.75, rw - 1.5, rh - 1.5);
        c.restore();
      }
      sizeNote.textContent = `${Math.round(r.w)}×${Math.round(r.h)}`;
    }

    // 拖动裁切框
    let drag: { x: number; y: number; cx: number; cy: number } | null = null;
    view.addEventListener("pointerdown", (e) => {
      drag = { x: e.clientX, y: e.clientY, cx: st.cx, cy: st.cy };
      view.setPointerCapture(e.pointerId);
    });
    view.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const rect = view.getBoundingClientRect();
      st.cx = Math.min(1, Math.max(0, drag.cx + (e.clientX - drag.x) / rect.width));
      st.cy = Math.min(1, Math.max(0, drag.cy + (e.clientY - drag.y) / rect.height));
      draw();
    });
    view.addEventListener("pointerup", () => (drag = null));

    const slider = (label: string, key: "bright" | "contrast" | "sat" | "warm" | "vignette" | "size", min: number, max: number, step = 1) => {
      const inp = h("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(key === "size" ? st.size * 100 : st[key]) }) as HTMLInputElement;
      inp.addEventListener("input", () => {
        const v = Number(inp.value);
        if (key === "size") st.size = v / 100;
        else st[key] = v;
        draw();
      });
      return h("label", { class: "v4-dk-img-slider" }, h("span", { text: label }), inp);
    };
    const sizeNote = h("span", { class: "v4-dk-exports-meta" });
    const noteIn = h("input", { type: "text", class: "v4-dk-img-note", placeholder: L("备注这一版改了什么（可选）", "Note what changed (optional)") }) as HTMLInputElement;

    const save = link(L("存为新一版 →", "Save as new version →"), async () => {
      if (!img.naturalWidth || !oriented.width) return opts.onStatus(L("图片还没载入，稍等再存。", "The image hasn’t loaded yet."));
      const r = cropRect();
      const out = document.createElement("canvas");
      out.width = Math.round(r.w);
      out.height = Math.round(r.h);
      const c = out.getContext("2d")!;
      c.filter = filter();
      c.drawImage(oriented, r.x, r.y, r.w, r.h, 0, 0, out.width, out.height);
      c.filter = "none";
      paintEffects(c, out.width, out.height);
      const blob: Blob | null = await new Promise((res) => out.toBlob(res, "image/png"));
      if (!blob) return opts.onStatus(L("导出失败", "Export failed"));
      try {
        const item = await api<GalleryItem>("/edit", { method: "POST", body: JSON.stringify({ parentId: it.id, data: await readAsDataUrl(blob), note: noteIn.value.trim() }) });
        await refresh();
        openItem(item.id);
      } catch (err) {
        opts.onStatus(err instanceof Error ? err.message : String(err));
      }
    }, "v4-dk-send");

    const reset = () => {
      Object.assign(st, { rot: 0, flipX: false, flipY: false, ratio: "orig", size: 1, cx: 0.5, cy: 0.5, bright: 100, contrast: 100, sat: 100, warm: 0, vignette: 0 });
      editing = true;
      renderDetail();
    };

    detailEl.append(
      h("p", { class: "v4-dk-kicker", text: L("自己动手改 · 拖动裁切框调整位置，存为新一版不会覆盖原图", "Edit by hand · drag the crop box; saving keeps the original") }),
      h("div", { class: "v4-dk-img-canvas-wrap" }, view),
      h(
        "div",
        { class: "v4-dk-img-opts" },
        h("span", { class: "v4-dk-img-opt" }, h("span", { class: "v4-dk-img-opt-label", text: L("裁切", "Crop") }), choices([{ id: "orig", label: L("原比例", "Original") }, ...RATIOS.map((r) => ({ id: r, label: r }))], st.ratio, (v) => {
          st.ratio = v;
          draw();
        }, L("裁切", "Crop")), sizeNote),
        h(
          "span",
          { class: "v4-dk-img-opt" },
          h("span", { class: "v4-dk-img-opt-label", text: L("方向", "Orient") }),
          link(L("向右转", "Rotate"), () => {
            st.rot = (st.rot + 90) % 360;
            orient();
            draw();
          }),
          h("span", { "aria-hidden": "true", text: "·" }),
          link(L("左右翻", "Flip H"), () => {
            st.flipX = !st.flipX;
            orient();
            draw();
          }),
          h("span", { "aria-hidden": "true", text: "·" }),
          link(L("上下翻", "Flip V"), () => {
            st.flipY = !st.flipY;
            orient();
            draw();
          }),
        ),
      ),
      h(
        "div",
        { class: "v4-dk-img-sliders" },
        slider(L("裁切大小", "Crop size"), "size", 30, 100),
        slider(L("亮度", "Brightness"), "bright", 50, 150),
        slider(L("对比度", "Contrast"), "contrast", 50, 150),
        slider(L("饱和度", "Saturation"), "sat", 0, 200),
        slider(L("冷暖", "Warmth"), "warm", -60, 60),
        slider(L("暗角", "Vignette"), "vignette", 0, 80),
      ),
      noteIn,
      h("div", { class: "v4-dk-compose-row" }, h("span", {}, link(L("重来", "Reset"), reset), h("span", { "aria-hidden": "true", text: " · " }), link(L("取消", "Cancel"), () => {
        editing = false;
        renderDetail();
      })), save),
    );
    img.onload = () => {
      orient();
      draw();
    };
    img.onerror = () => opts.onStatus(L("图片载入失败", "Image failed to load"));
    img.src = imgUrl(it);
  }

  async function refresh() {
    if (!deckId) return;
    window.clearTimeout(timer);
    const id = deckId;
    try {
      const d = await api<GalleryData>("");
      if (id !== deckId) return;
      data = d;
      // 刚画好的自动打开
      for (const j of d.jobs) {
        if (j.status === "done" && j.itemId && !seenDone.has(j.id)) {
          seenDone.add(j.id);
          if (!editing) openId = j.itemId;
          lastKey = "";
        }
      }
      renderJobs();
      renderGrid();
      const dk = `${openId}|${d.items.map((i) => i.id).join(",")}`;
      if (!editing && dk !== detailKey) {
        detailKey = dk;
        renderDetail();
      }
    } catch (err) {
      opts.onStatus(err instanceof Error ? err.message : String(err));
    }
    // Claude 也会在后台派图，所以打开时一直轻量轮询
    if (active) timer = window.setTimeout(() => void refresh(), (data?.jobs || []).some((j) => j.status === "running") ? 2000 : 5000);
  }

  return {
    setDeck(id: string) {
      if (id === deckId) return;
      deckId = id;
      data = null;
      openId = null;
      editing = false;
      lastKey = "";
      seenDone.clear();
      jobsEl.replaceChildren();
      gridEl.replaceChildren();
      detailEl.hidden = true;
    },
    show(on: boolean) {
      active = on;
      if (on) {
        // 已经画完的旧任务不再自动打开
        void refresh();
      } else window.clearTimeout(timer);
    },
    dispose() {
      active = false;
      window.clearTimeout(timer);
    },
  };
}
