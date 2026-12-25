/**
 * 方寸山河 · 个人 PPT 工作室前端。
 * 通过本机 Codex 桥（127.0.0.1:8787/decks）读写 ~/Documents/方寸山河 里的作品。
 */

import { mountGallery } from "./gallery";
import { MotionPlayer, type SlideMotion } from "./motion";

const params = new URLSearchParams(window.location.search);
const BRIDGE = `http://127.0.0.1:${params.get("bridge") || "8787"}`;
const isEn = () => document.documentElement.lang.startsWith("en");
const L = (zh: string, en: string) => (isEn() ? en : zh);

interface ExportFile {
  file: string;
  size: number;
  mtime: number;
}
interface DeckSummary {
  id: string;
  title: string;
  project: string | null;
  createdAt: string;
  updatedAt: string;
  pages: string[];
  exports: ExportFile[];
  pagesMtime: number;
  busy: boolean;
  agent?: "claude" | "codex";
}
interface Message {
  role: "user" | "assistant" | "system";
  text: string;
  files?: string[];
  agent?: "claude" | "codex";
  page?: number;
  cut?: boolean;
  outputs?: FileItem[];
  t: string;
}
interface QueueItem {
  id: string;
  text: string;
  files: string[];
  page: number | null;
}
interface Progress {
  phase: string | null;
  seen: string[];
  total: number;
  written: number;
  page: { file: string; n: number | null; title: string } | null;
  log: Array<{ at: number; label: string; detail: string }>;
}
interface FileItem {
  path: string;
  name: string;
  size: number;
  mtime: number;
}
interface PageDraft {
  file: string;
  svg: string;
  done: boolean;
}
interface DeckDetail extends DeckSummary {
  messages: Message[];
  queue?: QueueItem[];
  progress?: Progress | null;
  live: { text: string; steps: string[]; secs: number; draft?: PageDraft | null } | null;
  ui?: { confirm: string | null; editor: string | null };
}
interface LibItem {
  id: string;
  label?: string;
  summary: string;
  color?: string;
  preview: string | null;
  pages?: string[];
  pageTypes?: string[];
  canvas?: string;
  keywords?: string[];
  group?: string;
  count?: number;
  samples?: string[];
  path?: string;
  // 动态
  learn?: string;
  sources?: Array<{ title: string; url: string }>;
  slides?: Record<string, SlideMotion>;
  sample?: string | null;
  // 素材
  assets?: Asset[];
}
interface Asset {
  id: string;
  zh: string;
  title: string;
  author: string;
  date?: string;
  license: string;
  source: string;
  page: string;
  w?: number;
  h?: number;
  file: string;
  thumb: string;
  path: string;
}
interface LibGroup {
  kind: string;
  zh: string;
  en: string;
  note_zh: string;
  items: LibItem[];
  links?: Array<{ title: string; url: string; note: string }>;
}
interface Library {
  skillDir: string;
  groups: LibGroup[];
}

/** 从哪儿开始：全部制作路线 */
const ROUTES: Array<{ zh: string; en: string; desc: string; prompt: string; attach?: string }> = [
  { zh: "从主题或资料生成", en: "Generate", desc: "标准流程：先在「确认方案」里定讲法、模版和风格，再逐页生成，最后导出可编辑 PPTX。", prompt: "做一份 PPT。\n主题：\n给谁看：\n大概页数：\n想要的感觉：" },
  { zh: "快速生成", en: "Quick", desc: "跳过确认，直接按你的描述做出来，适合草稿和小份量。", prompt: "用快速模式做一份 PPT：" },
  { zh: "图片转 PPT", en: "Image → PPTX", desc: "附上每一页的截图或设计图，按顺序还原成可编辑的 PPTX。", prompt: "把我附上的图片按顺序还原成可编辑的 PPTX（Image to PPTX）。", attach: "附上每页的图片" },
  { zh: "美化已有 PPT", en: "Beautify", desc: "附上一份 PPTX，保留文字、页数和顺序，重新设计外观。", prompt: "美化我附上的 PPTX（Beautify）：保留文字、页数和顺序，重新设计视觉。想要的风格：", attach: "附上 PPTX" },
  { zh: "编辑原生 PPTX", en: "Edit native PPTX", desc: "保留原来的设计，只改内容、增删或调整页，或者加备注、配音、转场。", prompt: "编辑我附上的 PPTX（Edit Native PPTX），保留原设计。要改的是：", attach: "附上 PPTX" },
  { zh: "做一套自己的模版", en: "Create template", desc: "从 PPTX、图片、PDF 或文字描述做出可复用的品牌、方法风格、版式或整套模版。", prompt: "帮我做一套可复用的模版（Create Template）。类型（品牌 / 方法风格 / 版式 / 整套）：\n参考材料：", attach: "附上参考材料" },
];

/** 做好之后还能做的：后续阶段 */
const ACTIONS: Array<{ zh: string; en: string; prompt: string }> = [
  { zh: "在线编辑", en: "Live editor", prompt: "打开在线编辑，我想直接改页面或加批注。" },
  { zh: "应用我的批注", en: "Apply annotations", prompt: "应用我在在线编辑器里提交的批注，然后重新导出。" },
  { zh: "演讲备注", en: "Speaker notes", prompt: "给每一页写演讲备注，然后重新导出。" },
  { zh: "动画与转场", en: "Animations", prompt: "加上页面转场和逐项动画，节奏克制，然后重新导出。" },
  { zh: "配音", en: "Narration", prompt: "根据演讲备注生成中文配音，嵌进 PPTX。" },
  { zh: "导出视频", en: "Video", prompt: "导出成带配音和字幕的 MP4 视频。" },
  { zh: "视觉审查", en: "Visual review", prompt: "做一次视觉审查（visual review），把问题修好后重新导出。" },
  { zh: "核对图表", en: "Verify charts", prompt: "核对所有图表的数据和几何（verify charts），有问题就修好再导出。" },
  { zh: "改主色或字体", en: "Recolor / font", prompt: "把整套的主色改成：\n字体改成：\n改完重新导出。" },
];

/** 放进已有作品时说的话 */
const motionAsk = (it: LibItem) => `第  页用动态库里的「${it.label}」（${it.path}），内容不变，改好后重新导出。`;
const assetAsk = (a: Asset) => `第  页用素材库里的「${a.zh}」（${a.path}）：`;

const TEMPLATE_PROMPT: Record<string, (it: LibItem) => string> = {
  motion: (it) => `做一份 PPT，用上动态库里的「${it.label}」（${it.path}）。\n主题：`,
  brand: (it) => `用模版库里的品牌「${it.id}」（${it.path}）做一份 PPT。\n主题：`,
  style: (it) => `用模版库里的方法风格「${it.id}」（${it.path}）做一份 PPT。\n主题：`,
  layout: (it) => `用模版库里的版式「${it.id}」（${it.path}）做一份 PPT。\n主题：`,
  deck: (it) => `用模版库里的整套模版「${it.id}」（${it.path}）做一份 PPT。\n主题：`,
  visual: (it) => `做一份 PPT，视觉风格选「${it.label || it.id}」（${it.id}）。\n主题：`,
  mode: (it) => `做一份 PPT，讲法用「${it.label || it.id}」（${it.id}）。\n主题：`,
  chart: (it) => `做一份 PPT，数据页用图表模版「${it.id}」。\n主题和数据：`,
  table: (it) => `做一份 PPT，表格页用表格模版「${it.id}」。\n主题和内容：`,
};
interface PendingFile {
  name: string;
  file: File;
  size: number;
}
const MAX_FILE = 1024 * 1024 * 1024;

/** 制作的六个阶段（和桥里的 phaseOf 对应） */
const PHASES: Array<[string, string, string]> = [
  ["research", "查资料", "Research"],
  ["plan", "定方案", "Plan"],
  ["images", "配图", "Images"],
  ["pages", "画页面", "Slides"],
  ["check", "检查", "Check"],
  ["export", "导出", "Export"],
];

async function api<T>(pathname: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BRIDGE}${pathname}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init.headers || {}) },
    });
  } catch {
    throw new Error(
      L(
        "连不上本机 Codex 桥。它平时会随开机自动运行；如果没开，双击 tools/zhongfanri/启动Codex桥.command。",
        "Cannot reach the local Codex bridge. Start tools/zhongfanri/启动Codex桥.command.",
      ),
    );
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    if (res.status === 404 && pathname === "/decks") {
      throw new Error(L("本机 Codex 桥是旧版本，请重启它后再刷新。", "The Codex bridge is outdated; restart it."));
    }
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

const libUrl = (rel: string) => `${BRIDGE}/decks-lib/${rel.split("/").map(encodeURIComponent).join("/")}`;
const fileUrl = (id: string, rel: string, v?: number | string) =>
  `${BRIDGE}/decks/${encodeURIComponent(id)}/file/${rel.split("/").map(encodeURIComponent).join("/")}${v ? `?v=${v}` : ""}`;

const fmtDate = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fmtSize = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const pageLabel = (rel: string) => rel.split("/").pop()!.replace(/\.svg$/i, "").replace(/^(\d+)[_-]?/, "$1 · ");

const fmtSecs = (n: number) => (n < 60 ? L(`${n} 秒`, `${n}s`) : L(`${Math.floor(n / 60)} 分 ${n % 60} 秒`, `${Math.floor(n / 60)}m ${n % 60}s`));

/** 回复里的简单 Markdown：段落、列表、小标题、粗体、行内代码、链接。只建 DOM，不拼 HTML。 */
function inlineMd(host: HTMLElement, line: string): void {
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let at = 0;
  for (const m of line.matchAll(re)) {
    host.append(line.slice(at, m.index));
    if (m[1] !== undefined) {
      const b = document.createElement("strong");
      b.textContent = m[1];
      host.append(b);
    } else if (m[2] !== undefined) {
      const c = document.createElement("code");
      c.textContent = m[2];
      host.append(c);
    } else {
      const a = document.createElement("a");
      a.href = m[4];
      a.target = "_blank";
      a.rel = "noreferrer";
      a.textContent = m[3];
      host.append(a);
    }
    at = (m.index ?? 0) + m[0].length;
  }
  host.append(line.slice(at));
}
function renderMd(host: HTMLElement, md: string): void {
  host.replaceChildren();
  let list: HTMLElement | null = null;
  let para: HTMLElement | null = null;
  for (const raw of md.split("\n")) {
    const line = raw.trimEnd();
    const item = /^\s*(?:[-*•]|(\d+)[.、)])\s+(.*)$/.exec(line);
    if (item) {
      para = null;
      const tag = item[1] ? "OL" : "UL";
      if (list?.tagName !== tag) {
        list = document.createElement(tag);
        if (item[1]) list.setAttribute("start", item[1]);
        host.append(list);
      }
      const li = document.createElement("li");
      inlineMd(li, item[2]);
      list.append(li);
      continue;
    }
    list = null;
    if (!line.trim()) {
      para = null;
      continue;
    }
    const head = /^#{1,6}\s+(.*)$/.exec(line);
    if (head) {
      para = null;
      const h = document.createElement("p");
      const b = document.createElement("strong");
      b.textContent = head[1].replace(/\*\*/g, "");
      h.append(b);
      host.append(h);
      continue;
    }
    if (para) para.append(document.createElement("br"));
    else {
      para = document.createElement("p");
      host.append(para);
    }
    inlineMd(para, line);
  }
}

export function mountDeckStudio(root: HTMLElement): () => void {
  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const statusEl = q("[data-dk-status]");
  const libEl = q("[data-dk-library]");
  const gridEl = q<HTMLOListElement>("[data-dk-grid]");
  const emptyEl = q("[data-dk-empty]");
  const studioEl = q("[data-dk-studio]");
  const titleEl = q("[data-dk-title]");
  const stageCanvas = q("[data-dk-stage-canvas]");
  const stageCaption = q("[data-dk-stage-caption]");
  const stripEl = q<HTMLOListElement>("[data-dk-strip]");
  const exportsEl = q("[data-dk-exports]");
  const threadEl = q<HTMLOListElement>("[data-dk-thread]");
  const liveEl = q("[data-dk-live]");
  const phasesEl = q<HTMLOListElement>("[data-dk-phases]");
  const liveNow = q("[data-dk-live-now]");
  const logEl = q<HTMLOListElement>("[data-dk-log]");
  const logToggle = q<HTMLButtonElement>("[data-dk-log-toggle]");
  const queueEl = q<HTMLOListElement>("[data-dk-queue]");
  const contextEl = q("[data-dk-context]");
  const cutBtn = q<HTMLButtonElement>("[data-dk-cut]");
  const hintEl = q("[data-dk-hint]");
  const filesView = q("[data-dk-files-view]");
  const dropEl = q("[data-dk-drop]");
  const form = q<HTMLFormElement>("[data-dk-compose]");
  const input = q<HTMLTextAreaElement>("[data-dk-input]");
  const filesEl = q("[data-dk-files]");
  const fileInput = q<HTMLInputElement>("[data-dk-file]");
  const sendBtn = q<HTMLButtonElement>("[data-dk-send]");
  const stopBtn = q<HTMLButtonElement>("[data-dk-stop]");
  const actionsEl = q("[data-dk-actions]");
  const embedCol = q("[data-dk-embed]");
  const embedFrame = q<HTMLIFrameElement>("[data-dk-embed-frame]");
  const embedNote = q("[data-dk-embed-note]");
  const stageCol = q(".v4-dk-stage-col");
  const bodyEl = q(".v4-dk-body");
  const kindsEl = q("[data-dk-kinds]");
  const kindNote = q("[data-dk-kind-note]");
  const tplGrid = q<HTMLOListElement>("[data-dk-tpl-grid]");
  const tplDetail = q("[data-dk-tpl-detail]");
  const moreLinks = q<HTMLUListElement>("[data-dk-more-links]");
  const galleryCol = q("[data-dk-gallery]");

  let disposed = false;
  let current: DeckDetail | null = null;
  let selectedPage = 0;
  let pollTimer = 0;
  let pending: PendingFile[] = [];
  let lastPagesKey = "";
  let lastThreadLen = -1;
  let lastQueueKey = "";
  let lastFilesKey = "";
  let sending = false;
  let withPage = true; // 发消息时带上正在看的页
  let logOpen = false;
  let justOpened = true;
  let oldOpen = false;
  let stageToken = 0;
  // 实时预览：制作时自动跟着最新一页；用户自己点了别的页就不再跟
  let followLatest = true;
  let wasLive = false;
  let lastDraftLen = -1;
  let libTab: "mine" | "templates" = "mine";
  let library: Library | null = null;
  let libKind = "motion";
  type View = "pages" | "gallery" | "files" | "confirm" | "editor";
  let view: View = "pages";
  let autoSwitched = { confirm: "", editor: "" };
  let prefill = "";
  // 还没发第一句话的新作品只存在网页里，不进作品库
  const NEW_ID = "new";
  let newAgent: "claude" | "codex" = "claude";
  const blankDeck = (): DeckDetail => ({
    id: NEW_ID,
    title: L("新的一份", "New deck"),
    project: null,
    createdAt: "",
    updatedAt: "",
    pages: [],
    exports: [],
    pagesMtime: 0,
    busy: false,
    agent: newAgent,
    messages: [],
    live: null,
    ui: { confirm: null, editor: null },
  });

  const setStatus = (msg: string) => {
    statusEl.textContent = msg;
  };
  const agentName = () => (current?.agent === "codex" ? "Codex" : "Claude");

  const route = () => new URLSearchParams(window.location.search).get("d");
  const go = (id: string | null) => {
    const u = new URL(window.location.href);
    if (id) u.searchParams.set("d", id);
    else u.searchParams.delete("d");
    history.pushState(null, "", u);
    void render();
  };

  // ── 模版库 ──
  function setLibTab(tab: "mine" | "templates"): void {
    libTab = tab;
    root.querySelectorAll<HTMLElement>("[data-dk-tab]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dkTab === tab)));
    root.querySelectorAll<HTMLElement>("[data-dk-pane]").forEach((p) => (p.hidden = p.dataset.dkPane !== tab));
    if (tab === "templates") void renderTemplates();
  }

  async function startFromPrompt(text: string, _title = ""): Promise<void> {
    prefill = text;
    go(NEW_ID);
  }

  const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let detailPlayer: MotionPlayer | null = null;

  function motionPlayer(it: LibItem): MotionPlayer {
    const pages = it.pages || [];
    const base = (pages[0] || "").replace(/svg_output\/[^/]+$/, "");
    return new MotionPlayer({
      names: pages.map((p) => p.split("/").pop()!.replace(/\.svg$/, "")),
      slides: it.slides || {},
      load: async (i) => {
        const res = await fetch(libUrl(pages[i]));
        if (!res.ok) throw new Error(L("动态读不出来", "Cannot load this motion"));
        return res.text();
      },
      href: (h) => (h.startsWith("../") ? libUrl(base + h.slice(3)) : ""),
    });
  }

  const linkBtn = (label: string, run: () => void, use = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `v4-dk-link${use ? " v4-dk-use" : ""}`;
    b.textContent = label;
    b.addEventListener("click", run);
    return b;
  };
  const linkOut = (label: string, href: string, download?: string) => {
    const a = document.createElement("a");
    a.className = "v4-dk-link";
    a.textContent = label;
    a.href = href;
    if (download) a.download = download;
    else {
      a.target = "_blank";
      a.rel = "noreferrer";
    }
    return a;
  };

  /** 放进最近做的那份：打开它，把话先写进输入框，用户补上第几页再发 */
  async function putInRecent(text: string): Promise<void> {
    const { decks } = await api<{ decks: DeckSummary[] }>("/decks");
    const d = decks.filter((x) => x.pages.length).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];
    if (!d) return void startFromPrompt(text);
    prefill = text;
    go(d.id);
  }

  function motionDetail(it: LibItem): HTMLElement {
    const box = document.createElement("div");
    box.className = "v4-dk-motion";
    const stage = document.createElement("div");
    stage.className = "v4-dk-motion-stage";
    const player = motionPlayer(it);
    detailPlayer = player;
    stage.append(player.svg);
    const side = document.createElement("div");
    side.className = "v4-dk-motion-side";
    const para = (k: string, v: string) => {
      const p = document.createElement("p");
      const b = document.createElement("span");
      b.className = "v4-dk-kicker";
      b.textContent = k;
      p.append(b, v);
      return p;
    };
    const from = document.createElement("p");
    const fk = document.createElement("span");
    fk.className = "v4-dk-kicker";
    fk.textContent = L("从哪里学的", "Learned from");
    from.append(fk);
    (it.sources || []).forEach((s, i) => {
      if (i) from.append("、");
      from.append(s.url ? linkOut(s.title, s.url) : s.title);
    });
    const acts = document.createElement("p");
    acts.className = "v4-dk-motion-acts";
    const replay = linkBtn(L("重播", "Replay"), () => void player.play().catch(() => {}));
    acts.append(replay);
    if (it.sample) acts.append(linkOut(L("下载示例 PPTX", "Sample PPTX"), libUrl(it.sample), `${it.label}.pptx`));
    acts.append(
      linkBtn(L("放进最近那份 →", "Add to latest deck →"), () => void putInRecent(motionAsk(it)).catch((e) => setStatus(String(e.message || e))), true),
      linkBtn(L("用它做一份 →", "Use it →"), () => void startFromPrompt(TEMPLATE_PROMPT.motion(it)), true),
    );
    side.append(para(L("什么时候用", "When"), it.summary), para(L("好在哪里", "Why it works"), it.learn || ""), from, acts);
    box.append(stage, side);
    void (calm() ? player.show(0) : player.play()).catch((e) => setStatus(String(e.message || e)));
    return box;
  }

  function assetGrid(it: LibItem): HTMLElement {
    const box = document.createElement("div");
    const ol = document.createElement("ol");
    ol.className = `v4-dk-assets is-${it.id}`;
    const info = document.createElement("p");
    info.className = "v4-dk-asset-info";
    info.textContent = L("点一张看来源和许可", "Pick one to see its source and licence");
    const pick = (a: Asset, b: HTMLElement) => {
      ol.querySelectorAll("[aria-pressed=true]").forEach((x) => x.setAttribute("aria-pressed", "false"));
      b.setAttribute("aria-pressed", "true");
      const t = document.createElement("strong");
      t.textContent = a.zh;
      const m = document.createElement("span");
      m.className = "v4-dk-card-meta";
      m.textContent = [a.title !== a.zh ? a.title : "", a.author, a.date, a.w && a.h ? `${a.w} × ${a.h}` : "", a.license].filter(Boolean).join(" · ");
      const acts = document.createElement("span");
      acts.className = "v4-dk-motion-acts";
      acts.append(
        linkOut(L(`来源：${a.source}`, `Source: ${a.source}`), a.page),
        linkOut(L("下载", "Download"), libUrl(a.file), a.file.split("/").pop()),
        linkBtn(L("放进最近那份 →", "Add to latest deck →"), () => void putInRecent(assetAsk(a)).catch((e) => setStatus(String(e.message || e))), true),
        linkBtn(L("用它做一份 →", "Use it →"), () => void startFromPrompt(`做一份 PPT，用上素材库里的「${a.zh}」（${a.path}）。\n主题：`), true),
      );
      info.replaceChildren(t, m, acts);
    };
    (it.assets || []).forEach((a) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      b.setAttribute("aria-label", a.zh);
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.src = libUrl(a.thumb);
      const cap = document.createElement("span");
      cap.textContent = a.zh;
      b.append(img, cap);
      b.addEventListener("click", () => pick(a, b));
      li.append(b);
      ol.append(li);
    });
    box.append(info, ol);
    return box;
  }

  function tplCard(g: LibGroup, it: LibItem): HTMLLIElement {
    const li = document.createElement("li");
    li.className = `v4-dk-card v4-dk-tpl is-${g.kind}`;
    const thumb = document.createElement("span");
    thumb.className = "v4-dk-thumb";
    if (g.kind === "motion") {
      thumb.classList.add("is-motion");
      const player = motionPlayer(it);
      const still = Math.min(1, (it.pages || []).length - 1);
      thumb.append(player.svg);
      void player.show(still).catch(() => {});
      // 指到就播，离开就停在代表的那一页
      li.addEventListener("pointerenter", () => !calm() && void player.play(0.7).catch(() => {}));
      li.addEventListener("pointerleave", () => void player.show(still).catch(() => {}));
      thumb.addEventListener("click", () => showTplDetail(g, it));
    } else if (g.kind === "icon" || g.kind === "material") {
      thumb.classList.add("is-icons");
      (it.samples || []).slice(0, 12).forEach((rel) => {
        const img = document.createElement("img");
        img.alt = "";
        img.loading = "lazy";
        img.src = libUrl(rel);
        thumb.append(img);
      });
    } else if (it.preview) {
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.src = libUrl(it.preview);
      thumb.append(img);
      if (g.kind === "brand") thumb.classList.add("is-logo");
    } else {
      thumb.classList.add("is-blank", "is-text");
      const t = document.createElement("span");
      t.textContent = it.label || it.id;
      thumb.append(t);
    }
    if (it.color) thumb.style.setProperty("--dk-swatch", it.color);
    const h = document.createElement("span");
    h.className = "v4-dk-card-title";
    h.textContent = it.label && it.label !== it.id ? `${it.label}` : it.id;
    const meta = document.createElement("span");
    meta.className = "v4-dk-card-meta";
    const bits: string[] = [];
    if (it.label && it.label !== it.id) bits.push(it.id);
    if (it.group) bits.push(it.group);
    if (it.canvas) bits.push(it.canvas);
    if (it.pages?.length) bits.push(L(`${it.pages.length} 页`, `${it.pages.length} pages`));
    if (typeof it.count === "number") bits.push(L(`${it.count} 个`, `${it.count} items`));
    if (it.color) bits.push(it.color);
    meta.textContent = bits.join(" · ");
    const sum = document.createElement("span");
    sum.className = "v4-dk-card-sum";
    sum.textContent = it.summary;
    li.append(thumb, h, meta, sum);
    const row = document.createElement("span");
    row.className = "v4-dk-card-actions";
    if (g.kind === "motion" || g.kind === "material") {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "v4-dk-link";
      more.textContent = g.kind === "motion" ? L("放大看", "Watch") : L(`看全部 ${it.count} 个`, `All ${it.count}`);
      more.addEventListener("click", () => showTplDetail(g, it));
      row.append(more);
    } else if (it.pages && it.pages.length > 1) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "v4-dk-link";
      more.textContent = L(`看全部 ${it.pages.length} 页`, `All ${it.pages.length} pages`);
      more.addEventListener("click", () => showTplDetail(g, it));
      row.append(more);
    }
    const mk = TEMPLATE_PROMPT[g.kind];
    if (mk) {
      const use = document.createElement("button");
      use.type = "button";
      use.className = "v4-dk-link v4-dk-use";
      use.textContent = L("用它做一份 →", "Use it →");
      use.addEventListener("click", () => void startFromPrompt(mk(it)).catch((e) => setStatus(String(e.message || e))));
      row.append(use);
    }
    if (row.childNodes.length) li.append(row);
    return li;
  }

  function showTplDetail(g: LibGroup, it: LibItem): void {
    tplDetail.hidden = false;
    tplDetail.replaceChildren();
    const head = document.createElement("div");
    head.className = "v4-dk-tpl-detail-head";
    const h = document.createElement("h3");
    h.textContent = it.label || it.id;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "v4-dk-link";
    close.textContent = L("收起 ×", "Close ×");
    close.addEventListener("click", () => {
      detailPlayer?.stop();
      tplDetail.hidden = true;
    });
    head.append(h, close);
    const sum = document.createElement("p");
    sum.className = "v4-dk-tpl-detail-sum";
    sum.textContent = [it.summary, it.pageTypes?.length ? `${L("页型", "Page types")}：${it.pageTypes.join(" · ")}` : ""].filter(Boolean).join("\n");
    const ol = document.createElement("ol");
    ol.className = "v4-dk-tpl-pages";
    (it.pages || []).forEach((rel) => {
      const li = document.createElement("li");
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.src = libUrl(rel);
      const cap = document.createElement("span");
      cap.textContent = rel.split("/").pop()!.replace(/\.svg$/, "");
      li.append(img, cap);
      ol.append(li);
    });
    detailPlayer?.stop();
    detailPlayer = null;
    if (g.kind === "motion") {
      tplDetail.append(head, motionDetail(it));
      tplDetail.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
      return;
    }
    if (g.kind === "material") {
      tplDetail.append(head, sum, assetGrid(it));
      tplDetail.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
      return;
    }
    tplDetail.append(head, sum, ol);
    const mk = TEMPLATE_PROMPT[g.kind];
    if (mk) {
      const use = document.createElement("button");
      use.type = "button";
      use.className = "v4-dk-link v4-dk-use";
      use.textContent = L("用它做一份 →", "Use it →");
      use.addEventListener("click", () => void startFromPrompt(mk(it)).catch((e) => setStatus(String(e.message || e))));
      tplDetail.append(use);
    }
    tplDetail.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function renderTemplates(): Promise<void> {
    if (!library) library = await api<Library>("/decks-library");
    if (disposed) return;
    kindsEl.replaceChildren();
    library.groups.forEach((g, i) => {
      if (i > 0) {
        const sep = document.createElement("span");
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "·";
        kindsEl.append(sep);
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "v4-dk-tab";
      b.setAttribute("aria-pressed", String(g.kind === libKind));
      b.textContent = `${L(g.zh, g.en)} ${g.items.length}`;
      b.addEventListener("click", () => {
        libKind = g.kind;
        detailPlayer?.stop();
        tplDetail.hidden = true;
        void renderTemplates();
      });
      kindsEl.append(b);
    });
    const g = library.groups.find((x) => x.kind === libKind) || library.groups[0];
    kindNote.textContent = g.note_zh;
    tplGrid.replaceChildren(...g.items.map((it) => tplCard(g, it)));
    moreLinks.hidden = !g.links?.length;
    moreLinks.replaceChildren();
    if (g.links?.length) {
      const k = document.createElement("li");
      k.className = "v4-dk-kicker";
      k.textContent = L("去哪里找更多", "Where to find more");
      moreLinks.append(
        k,
        ...g.links.map((x) => {
          const li = document.createElement("li");
          li.append(linkOut(x.title, x.url), `：${x.note}`);
          return li;
        }),
      );
    }
  }

  // ── 作品库 ──
  async function deleteDeck(id: string, force = false): Promise<void> {
    await api(`/decks/${encodeURIComponent(id)}/delete`, { method: "POST", body: JSON.stringify({ force }) });
  }

  // 卡片上的「删除」：就地确认，不弹窗
  function cardDelete(d: DeckSummary, li: HTMLLIElement): HTMLElement {
    const row = document.createElement("span");
    row.className = "v4-dk-card-actions";
    const del = document.createElement("button");
    del.type = "button";
    del.className = "v4-dk-link";
    del.textContent = L("删除", "Delete");
    del.addEventListener("click", () => {
      row.replaceChildren();
      const ask = document.createElement("span");
      ask.className = "v4-dk-card-ask";
      ask.textContent = d.busy ? L("还在制作，停止并删除？", "Still working — stop and delete?") : L("删除这份？", "Delete this deck?");
      const yes = document.createElement("button");
      yes.type = "button";
      yes.className = "v4-dk-link v4-dk-danger";
      yes.textContent = L("确定", "Delete");
      yes.addEventListener("click", async () => {
        yes.disabled = true;
        try {
          await deleteDeck(d.id, d.busy);
          li.classList.add("is-leaving");
          window.setTimeout(() => void renderLibrary(), 260);
        } catch (err) {
          yes.disabled = false;
          setStatus(err instanceof Error ? err.message : String(err));
        }
      });
      const sep = document.createElement("span");
      sep.setAttribute("aria-hidden", "true");
      sep.textContent = "·";
      const no = document.createElement("button");
      no.type = "button";
      no.className = "v4-dk-link";
      no.textContent = L("取消", "Cancel");
      no.addEventListener("click", () => row.replaceWith(cardDelete(d, li)));
      row.append(ask, yes, sep, no);
      yes.focus();
    });
    row.append(del);
    return row;
  }

  // 最近删除：可以恢复（文件都在「方寸山河/.trash」里）
  async function renderTrash(): Promise<void> {
    const box = q("[data-dk-trash]");
    let items: { id: string; title: string; deletedAt: string }[] = [];
    try {
      items = (await api<{ items: typeof items }>("/decks/_trash")).items;
    } catch {
      items = [];
    }
    box.replaceChildren();
    box.hidden = items.length === 0;
    if (!items.length) return;
    const head = document.createElement("button");
    head.type = "button";
    head.className = "v4-dk-link v4-dk-trash-toggle";
    head.setAttribute("aria-expanded", "false");
    head.textContent = L(`最近删除 · ${items.length}`, `Recently deleted · ${items.length}`);
    const ol = document.createElement("ol");
    ol.className = "v4-dk-trash-list";
    ol.hidden = true;
    head.addEventListener("click", () => {
      ol.hidden = !ol.hidden;
      head.setAttribute("aria-expanded", String(!ol.hidden));
    });
    for (const t of items) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = t.title;
      const meta = document.createElement("span");
      meta.className = "v4-dk-card-meta";
      meta.textContent = `${L("删除于", "deleted")} ${fmtDate(t.deletedAt)}`;
      const back = document.createElement("button");
      back.type = "button";
      back.className = "v4-dk-link";
      back.textContent = L("恢复", "Restore");
      back.addEventListener("click", async () => {
        try {
          await api(`/decks/_trash/${encodeURIComponent(t.id)}/restore`, { method: "POST", body: "{}" });
          await renderLibrary();
        } catch (err) {
          setStatus(err instanceof Error ? err.message : String(err));
        }
      });
      li.append(name, meta, back);
      ol.append(li);
    }
    const note = document.createElement("p");
    note.className = "v4-dk-card-meta";
    note.textContent = L("文件都在「文稿 / 方寸山河 / .trash」里，想彻底清掉可以直接删那个文件夹。", "Files stay in Documents / 方寸山河 / .trash until you empty it.");
    box.append(head, ol);
    ol.append(note);
  }

  function renderDrafts(drafts: DeckSummary[]): void {
    const box = q("[data-dk-drafts]");
    box.replaceChildren();
    box.hidden = drafts.length === 0;
    if (!drafts.length) return;
    const busyN = drafts.filter((d) => d.busy).length;
    const head = document.createElement("button");
    head.type = "button";
    head.className = "v4-dk-link v4-dk-trash-toggle";
    head.setAttribute("aria-expanded", "false");
    head.textContent = L(`未完成 · ${drafts.length}${busyN ? `（${busyN} 份正在做）` : ""}`, `Unfinished · ${drafts.length}${busyN ? ` (${busyN} working)` : ""}`);
    const ol = document.createElement("ol");
    ol.className = "v4-dk-trash-list";
    ol.hidden = true;
    head.addEventListener("click", () => {
      ol.hidden = !ol.hidden;
      head.setAttribute("aria-expanded", String(!ol.hidden));
    });
    for (const d of drafts) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = d.title;
      const meta = document.createElement("span");
      meta.className = "v4-dk-card-meta";
      meta.textContent = d.busy ? L("正在做", "working") : fmtDate(d.updatedAt);
      const open = document.createElement("button");
      open.type = "button";
      open.className = "v4-dk-link";
      open.textContent = L("继续", "Continue");
      open.addEventListener("click", () => go(d.id));
      const sep = document.createElement("span");
      sep.setAttribute("aria-hidden", "true");
      sep.textContent = "·";
      const del = document.createElement("button");
      del.type = "button";
      del.className = "v4-dk-link";
      del.textContent = L("删除", "Delete");
      del.addEventListener("click", async () => {
        if (!window.confirm(L(`删除「${d.title}」？`, `Delete “${d.title}”?`))) return;
        try {
          await deleteDeck(d.id, d.busy);
          await renderLibrary();
        } catch (err) {
          setStatus(err instanceof Error ? err.message : String(err));
        }
      });
      const acts = document.createElement("span");
      acts.className = "v4-dk-draft-acts";
      acts.append(open, sep, del);
      li.append(name, meta, acts);
      ol.append(li);
    }
    box.append(head, ol);
  }

  async function renderLibrary(): Promise<void> {
    studioEl.hidden = true;
    libEl.hidden = false;
    if (libTab === "templates") {
      setLibTab("templates");
      return;
    }
    const { decks } = await api<{ decks: DeckSummary[] }>("/decks");
    if (disposed) return;
    gridEl.replaceChildren();
    // 只有真正做出页面或导出了 PPTX 的才进「我的作品」；没做完的放「未完成」
    const done = decks.filter((d) => d.pages.length > 0 || d.exports.length > 0);
    const drafts = decks.filter((d) => !(d.pages.length > 0 || d.exports.length > 0));
    emptyEl.hidden = done.length > 0;
    renderDrafts(drafts);
    for (const d of done) {
      const li = document.createElement("li");
      li.className = "v4-dk-card";
      const a = document.createElement("a");
      a.href = `?d=${encodeURIComponent(d.id)}`;
      a.addEventListener("click", (ev) => {
        ev.preventDefault();
        go(d.id);
      });
      const thumb = document.createElement("span");
      thumb.className = "v4-dk-thumb";
      if (d.pages.length > 0) {
        const img = document.createElement("img");
        img.alt = "";
        img.loading = "lazy";
        img.src = fileUrl(d.id, d.pages[0], d.pagesMtime);
        thumb.append(img);
      } else {
        thumb.classList.add("is-blank");
        thumb.textContent = d.busy ? L("制作中…", "In progress…") : L("尚无页面", "No slides yet");
      }
      const h = document.createElement("span");
      h.className = "v4-dk-card-title";
      h.textContent = d.title;
      const meta = document.createElement("span");
      meta.className = "v4-dk-card-meta";
      const bits = [fmtDate(d.updatedAt)];
      if (d.pages.length) bits.push(L(`${d.pages.length} 页`, `${d.pages.length} slides`));
      if (d.exports.length) bits.push("PPTX");
      if (d.busy) bits.push(L("制作中", "working"));
      meta.textContent = bits.join(" · ");
      a.append(thumb, h, meta);
      li.append(a, cardDelete(d, li));
      gridEl.append(li);
    }
    void renderTrash();
  }

  // ── 工作台 ──
  function renderThread(d: DeckDetail): void {
    const nearEnd = threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight < 80;
    if (d.messages.length === lastThreadLen) {
      renderSaying(d);
      if (nearEnd && d.live) threadEl.scrollTop = threadEl.scrollHeight;
      return;
    }
    lastThreadLen = d.messages.length;
    threadEl.replaceChildren();
    if (d.messages.length === 0) {
      const li = document.createElement("li");
      li.className = "v4-dk-msg is-hint";
      const p = document.createElement("p");
      p.className = "v4-dk-kicker";
      p.textContent = L("从哪儿开始", "Start from");
      li.append(p);
      const ol = document.createElement("ol");
      ol.className = "v4-dk-routes";
      for (const r of ROUTES) {
        const item = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        b.className = "v4-dk-link v4-dk-route";
        b.textContent = `${L(r.zh, r.en)} →`;
        b.addEventListener("click", () => {
          input.value = r.prompt;
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
          if (r.attach) setStatus(L(`记得${r.attach}：直接把文件拖进网页就行。`, `Remember to drop your files in.`));
        });
        const desc = document.createElement("span");
        desc.className = "v4-dk-route-desc";
        desc.textContent = r.desc;
        item.append(b, desc);
        ol.append(item);
      }
      li.append(ol);
      threadEl.append(li);
    }
    for (const m of d.messages) {
      const li = document.createElement("li");
      li.className = `v4-dk-msg is-${m.role}`;
      const who = document.createElement("span");
      who.className = "v4-dk-msg-who";
      who.textContent = m.role === "user" ? L("我", "Me") : m.role === "assistant" ? (m.agent === "claude" || (!m.agent && d.agent === "claude") ? "Claude" : "Codex") : L("提示", "Note");
      const tags = [m.page ? L(`第 ${m.page} 页`, `Slide ${m.page}`) : "", m.cut ? L("插队", "interrupt") : ""].filter(Boolean);
      if (tags.length) who.textContent += ` · ${tags.join(" · ")}`;
      const body = document.createElement("div");
      body.className = "v4-dk-msg-text";
      if (m.role === "assistant") renderMd(body, m.text);
      else {
        body.classList.add("is-plain");
        body.textContent = m.text;
      }
      li.append(who, body);
      if (m.files && m.files.length) {
        const f = document.createElement("p");
        f.className = "v4-dk-msg-files";
        f.textContent = `${L("附件", "Files")}：${m.files.join("、")}`;
        li.append(f);
      }
      if (m.outputs?.length) li.append(outputList(d, m.outputs));
      threadEl.append(li);
    }
    renderSaying(d);
    threadEl.scrollTop = threadEl.scrollHeight;
  }

  // 输入区变高变矮时，本来在底部的对话继续贴着底部
  let threadAtEnd = true;
  threadEl.addEventListener("scroll", () => {
    threadAtEnd = threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight < 40;
  });
  const threadSize = new ResizeObserver(() => {
    if (threadAtEnd && current?.messages.length) threadEl.scrollTop = threadEl.scrollHeight;
  });
  threadSize.observe(threadEl);

  // 聊天里直接下载的文件
  function outputList(d: DeckDetail, items: FileItem[]): HTMLElement {
    const ol = document.createElement("ol");
    ol.className = "v4-dk-msg-outputs";
    for (const f of items) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.className = "v4-dk-msg-output";
      a.href = `${fileUrl(d.id, f.path)}?download=1`;
      a.textContent = L(`下载 ${f.name}`, `Download ${f.name}`);
      const meta = document.createElement("span");
      meta.className = "v4-dk-exports-meta";
      meta.textContent = fmtSize(f.size);
      const show = document.createElement("button");
      show.type = "button";
      show.className = "v4-dk-link";
      show.textContent = L("在访达中显示", "Show in Finder");
      show.addEventListener("click", () => reveal(d.id, f.path));
      li.append(a, meta, show);
      ol.append(li);
    }
    return ol;
  }
  const reveal = (id: string, rel: string) =>
    void api(`/decks/${encodeURIComponent(id)}/reveal`, { method: "POST", body: JSON.stringify({ path: rel }) }).catch((e) => setStatus(String(e.message || e)));

  // 正在说的话：接在对话最后，一边做一边更新
  function renderSaying(d: DeckDetail): void {
    let li = threadEl.querySelector<HTMLElement>("[data-dk-saying]");
    const text = (d.live?.text || "").replace(/\[\[文件[:：][^\]]*(?:\]\])?/g, "").trim();
    if (!text) {
      li?.remove();
      return;
    }
    if (!li) {
      li = document.createElement("li");
      li.className = "v4-dk-msg is-assistant is-saying";
      li.dataset.dkSaying = "";
      const who = document.createElement("span");
      who.className = "v4-dk-msg-who";
      who.textContent = agentName();
      const body = document.createElement("div");
      body.className = "v4-dk-msg-text";
      li.append(who, body);
      threadEl.append(li);
    }
    if (li.dataset.dkSaying === text) return;
    li.dataset.dkSaying = text;
    renderMd(li.querySelector<HTMLElement>(".v4-dk-msg-text")!, text);
  }

  // 排队的消息：插队 · 修改 · 撤回
  function renderQueue(d: DeckDetail): void {
    const items = d.queue || [];
    const busy = Boolean(d.live) || d.busy;
    const key = `${busy}#${isEn()}#${items.map((x) => `${x.id}:${x.text}`).join("|")}`;
    if (key === lastQueueKey || (queueEl.querySelector("textarea") && items.length > 0)) return;
    lastQueueKey = key;
    queueEl.replaceChildren();
    const act = async (it: QueueItem, op: string, body: object = {}) => {
      try {
        await api(`/decks/${encodeURIComponent(d.id)}/queue/${it.id}/${op}`, { method: "POST", body: JSON.stringify(body) });
        setStatus("");
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
      lastQueueKey = "";
      await refreshStudio(d.id);
    };
    const ctl = (label: string, fn: () => void, cls = "") => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `v4-dk-link ${cls}`;
      b.textContent = label;
      b.addEventListener("click", fn);
      return b;
    };
    const dot = () => {
      const s = document.createElement("span");
      s.setAttribute("aria-hidden", "true");
      s.textContent = "·";
      return s;
    };
    items.forEach((it, i) => {
      const li = document.createElement("li");
      const text = document.createElement("p");
      text.className = "v4-dk-queue-text";
      const extra = [it.page ? L(`第 ${it.page} 页`, `Slide ${it.page}`) : "", it.files.length ? L(`${it.files.length} 个附件`, `${it.files.length} files`) : ""].filter(Boolean);
      const lab = document.createElement("span");
      lab.className = "v4-dk-kicker";
      lab.textContent = [busy ? L(`排队 ${i + 1}`, `Queued ${i + 1}`) : L("还没发", "Not sent"), ...extra].join(" · ");
      text.textContent = it.text;
      const acts = document.createElement("span");
      acts.className = "v4-dk-queue-acts";
      acts.append(
        ctl(busy ? L("插队", "Interrupt") : L("现在发", "Send now"), () => void act(it, "now"), "v4-dk-danger"),
        dot(),
        ctl(L("修改", "Edit"), () => {
          const ta = document.createElement("textarea");
          ta.className = "v4-dk-input";
          ta.rows = 2;
          ta.value = it.text;
          text.replaceWith(ta);
          acts.replaceChildren(
            ctl(L("保存", "Save"), () => {
              const v = ta.value.trim();
              if (!v) return;
              ta.remove();
              void act(it, "edit", { text: v });
            }, "v4-dk-danger"),
            dot(),
            ctl(L("取消", "Cancel"), () => {
              ta.remove();
              lastQueueKey = "";
              if (current) renderQueue(current);
            }),
          );
          ta.focus();
        }),
        dot(),
        ctl(L("撤回", "Withdraw"), () => void act(it, "remove")),
      );
      li.append(lab, text, acts);
      queueEl.append(li);
    });
  }

  // 发消息会带上正在看的页
  function pageContext(): { n: number; file: string } | null {
    if (!current || (view !== "pages" && view !== "editor") || !withPage) return null;
    const rel = current.pages[selectedPage];
    return rel ? { n: selectedPage + 1, file: rel.split("/").pop()! } : null;
  }
  function renderContext(): void {
    const rel = view === "pages" || view === "editor" ? current?.pages[selectedPage] : undefined;
    contextEl.hidden = !rel;
    if (!rel) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "v4-dk-link";
    b.textContent = withPage ? L("不带上", "Leave out") : L("带上", "Include");
    b.addEventListener("click", () => {
      withPage = !withPage;
      renderContext();
    });
    const t = document.createElement("span");
    t.textContent = withPage ? L(`说的是第 ${selectedPage + 1} 页`, `About slide ${selectedPage + 1}`) : L("不指定页", "No slide attached");
    contextEl.replaceChildren(t, " · ", b);
  }

  // ── 文件 ──
  async function renderFilesView(d: DeckDetail): Promise<void> {
    if (d.id === NEW_ID) return;
    const key = `${d.id}#${d.exports.length}#${d.messages.length}#${d.busy}#${isEn()}`;
    if (key === lastFilesKey) return;
    lastFilesKey = key;
    const { groups } = await api<{ groups: Array<{ id: string; items: FileItem[] }> }>(`/decks/${encodeURIComponent(d.id)}/files`);
    if (disposed || current?.id !== d.id) return;
    const names: Record<string, [string, string]> = {
      decks: ["成品", "Exports"],
      docs: ["演讲稿和文档", "Documents"],
      uploads: ["我上传的", "My uploads"],
      sources: ["做 PPT 时查到和整理的资料", "Research"],
    };
    filesView.replaceChildren();
    for (const g of groups) {
      if (g.items.length === 0) continue;
      const h = document.createElement("h3");
      h.className = "v4-dk-files-head";
      h.textContent = L(...names[g.id]);
      const ol = document.createElement("ol");
      ol.className = "v4-dk-files-list";
      for (const f of g.items) {
        const li = document.createElement("li");
        const a = document.createElement("a");
        a.className = "v4-dk-files-name";
        a.href = `${fileUrl(d.id, f.path)}?download=1`;
        a.textContent = f.name;
        const meta = document.createElement("span");
        meta.className = "v4-dk-exports-meta";
        meta.textContent = `${fmtSize(f.size)} · ${fmtDate(new Date(f.mtime).toISOString())}`;
        const acts = document.createElement("span");
        acts.className = "v4-dk-draft-acts";
        const dl = document.createElement("a");
        dl.className = "v4-dk-link";
        dl.href = a.href;
        dl.textContent = L("下载", "Download");
        const show = document.createElement("button");
        show.type = "button";
        show.className = "v4-dk-link";
        show.textContent = L("在访达中显示", "Show in Finder");
        show.addEventListener("click", () => reveal(d.id, f.path));
        acts.append(dl, "·", show);
        li.append(a, meta, acts);
        ol.append(li);
      }
      filesView.append(h, ol);
      // 成品只露出每种格式最新的一份，旧版本收起来
      if (g.id === "decks") {
        const seen = new Set<string>();
        const old = g.items.map((f, i) => {
          const ext = f.path.split(".").pop()!;
          const first = !seen.has(ext);
          seen.add(ext);
          return first ? null : (ol.children[i] as HTMLElement);
        }).filter((x): x is HTMLElement => Boolean(x));
        if (old.length) {
          const li = document.createElement("li");
          const b = document.createElement("button");
          b.type = "button";
          b.className = "v4-dk-link";
          const paint = () => {
            old.forEach((x) => (x.hidden = !oldOpen));
            b.textContent = oldOpen ? L("收起旧版本", "Hide older") : L(`另有 ${old.length} 个旧版本`, `${old.length} older`);
            b.setAttribute("aria-expanded", String(oldOpen));
          };
          b.addEventListener("click", () => {
            oldOpen = !oldOpen;
            paint();
          });
          paint();
          li.append(b);
          ol.append(li);
        }
      }
    }
    if (!filesView.childElementCount) {
      const p = document.createElement("p");
      p.className = "v4-dk-empty";
      p.textContent = L("还没有文件。做好的 PPTX、演讲稿和你附上的资料都会放在这里。", "No files yet.");
      filesView.append(p);
    }
  }

  // 内联 SVG，并把相对引用（图片、字体）改成桥上的绝对地址，这样插图也能显示（<img> 里的 SVG 读不到外部图片）
  async function inlineSvg(d: DeckDetail, rel: string): Promise<HTMLElement> {
    const res = await fetch(fileUrl(d.id, rel, d.pagesMtime));
    return svgHolder(d, await res.text(), rel);
  }

  function svgHolder(d: DeckDetail, svg: string, rel: string): HTMLElement {
    const dir = rel.split("/").slice(0, -1).join("/");
    svg = svg.replace(/(\s(?:href|xlink:href)=")(?!data:|https?:|#|\/)([^"]+)"/g, (_m, pre: string, ref: string) => {
      const parts = [...dir.split("/"), ...ref.split("/")];
      const out: string[] = [];
      for (const seg of parts) {
        if (seg === "..") out.pop();
        else if (seg && seg !== ".") out.push(seg);
      }
      return `${pre}${fileUrl(d.id, out.join("/"))}"`;
    });
    const holder = document.createElement("div");
    holder.className = "v4-dk-svg";
    holder.innerHTML = svg;
    const el = holder.querySelector("svg");
    if (el) {
      if (!el.getAttribute("viewBox")) {
        const w = parseFloat(el.getAttribute("width") || "1280");
        const h = parseFloat(el.getAttribute("height") || "720");
        el.setAttribute("viewBox", `0 0 ${w} ${h}`);
      }
      el.removeAttribute("width");
      el.removeAttribute("height");
      holder.querySelectorAll("script").forEach((x) => x.remove());
    }
    return holder;
  }

  // 正在写的这一页：返回它在页面列表里的位置（新页排在最后）
  function activeDraft(d: DeckDetail): { draft: PageDraft; index: number } | null {
    const draft = d.live?.draft;
    if (!draft) return null;
    const at = d.pages.findIndex((p) => p.split("/").pop() === draft.file);
    if (draft.done && at >= 0) return null; // 已经写进文件，直接看成品
    return { draft, index: at >= 0 ? at : d.pages.length };
  }

  function showDraft(d: DeckDetail, a: { draft: PageDraft; index: number }): void {
    let svg = a.draft.svg;
    if (svg.length === lastDraftLen && stageCanvas.dataset.draft === a.draft.file) return;
    lastDraftLen = svg.length;
    ++stageToken;
    // 去掉还没写完的半个标签，浏览器会把没闭合的元素自动补齐
    const lt = svg.lastIndexOf("<");
    if (lt > svg.lastIndexOf(">")) svg = svg.slice(0, lt);
    const opened = /<svg[^>]*>/i.test(svg);
    stageCanvas.dataset.draft = a.draft.file;
    stageCanvas.classList.add("is-drawing");
    if (opened) stageCanvas.replaceChildren(svgHolder(d, svg, `svg_output/${a.draft.file}`));
    else {
      const p = document.createElement("p");
      p.className = "v4-dk-stage-empty";
      p.textContent = L("正在起笔…", "Starting…");
      stageCanvas.replaceChildren(p);
    }
    stageCaption.textContent = `FIG. ${String(a.index + 1).padStart(2, "0")} · ${L("正在画", "Drawing")} ${pageLabel(a.draft.file)} · ${Math.round(a.draft.svg.length / 102.4) / 10} KB`;
  }

  async function showStage(d: DeckDetail): Promise<void> {
    const a = activeDraft(d);
    if (a && selectedPage === a.index) return showDraft(d, a);
    stageCanvas.classList.remove("is-drawing");
    delete stageCanvas.dataset.draft;
    lastDraftLen = -1;
    const rel = d.pages[selectedPage];
    const token = ++stageToken;
    if (!rel) {
      stageCanvas.replaceChildren();
      const p = document.createElement("p");
      p.className = "v4-dk-stage-empty";
      p.textContent = d.busy ? L("正在制作，页面画好后会出现在这里…", "Slides will appear here as they are made…") : L("还没有页面", "No slides yet");
      stageCanvas.append(p);
      stageCaption.textContent = "";
      return;
    }
    try {
      const holder = await inlineSvg(d, rel);
      if (token !== stageToken || disposed) return;
      stageCanvas.replaceChildren(holder);
    } catch {
      const img = document.createElement("img");
      img.alt = "";
      img.src = fileUrl(d.id, rel, d.pagesMtime);
      stageCanvas.replaceChildren(img);
    }
    stageCaption.textContent = `FIG. ${String(selectedPage + 1).padStart(2, "0")} · ${pageLabel(rel)} · ${L(`共 ${d.pages.length} 页`, `${d.pages.length} slides`)}`;
  }

  function pickPage(i: number, total: number): void {
    selectedPage = i;
    // 点最后一页（或正在画的那页）= 继续跟着最新进度
    followLatest = i >= total - 1;
    stripEl.querySelectorAll("button").forEach((x, j) => x.setAttribute("aria-pressed", String(j === i)));
    if (current) void showStage(current);
    if (view === "editor" && embedFrame.dataset.src) embedFrame.src = editorUrl(embedFrame.dataset.src);
    renderContext();
  }

  function renderPages(d: DeckDetail): void {
    const a = activeDraft(d);
    bodyEl.classList.toggle("has-pages", d.pages.length > 0 || Boolean(a));
    const key = `${d.pages.join("|")}@${d.pagesMtime}#${a ? `${a.draft.file}@${a.index}` : ""}`;
    if (key === lastPagesKey) {
      // 只有正在写的内容变了：只重画舞台
      if (a && selectedPage === a.index) showDraft(d, a);
      return;
    }
    lastPagesKey = key;
    const total = d.pages.length + (a && a.index === d.pages.length ? 1 : 0);
    if (followLatest && (d.live || d.busy)) selectedPage = a ? a.index : Math.max(0, d.pages.length - 1);
    if (selectedPage >= total) selectedPage = Math.max(0, total - 1);
    stripEl.replaceChildren();
    d.pages.forEach((rel, i) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "v4-dk-strip-item";
      b.setAttribute("aria-pressed", String(i === selectedPage));
      b.setAttribute("aria-label", L(`第 ${i + 1} 页`, `Slide ${i + 1}`));
      const img = document.createElement("img");
      img.alt = "";
      img.loading = "lazy";
      img.src = fileUrl(d.id, rel, d.pagesMtime);
      const n = document.createElement("span");
      n.textContent = String(i + 1).padStart(2, "0");
      b.append(img, n);
      void inlineSvg(d, rel)
        .then((holder) => {
          if (holder.querySelector("image")) img.replaceWith(holder);
        })
        .catch(() => {});
      if (a && a.index === i) b.classList.add("is-drawing");
      b.addEventListener("click", () => pickPage(i, total));
      li.append(b);
      stripEl.append(li);
    });
    if (a && a.index === d.pages.length) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "v4-dk-strip-item is-drawing is-new";
      b.setAttribute("aria-pressed", String(selectedPage === a.index));
      b.setAttribute("aria-label", L(`第 ${a.index + 1} 页（正在画）`, `Slide ${a.index + 1} (drawing)`));
      const box = document.createElement("i");
      box.className = "v4-dk-strip-ink";
      box.setAttribute("aria-hidden", "true");
      const n = document.createElement("span");
      n.textContent = `${String(a.index + 1).padStart(2, "0")} ${L("正在画", "drawing")}`;
      b.append(box, n);
      b.addEventListener("click", () => pickPage(a.index, total));
      li.append(b);
      stripEl.append(li);
    }
    void showStage(d);

    exportsEl.replaceChildren();
    if (d.exports.length > 0) {
      const latest = d.exports[0];
      const a = document.createElement("a");
      a.className = "v4-dk-link";
      a.href = `${fileUrl(d.id, latest.file)}?download=1`;
      a.textContent = L("下载 PPTX →", "Download PPTX →");
      const meta = document.createElement("span");
      meta.className = "v4-dk-exports-meta";
      meta.textContent = ` ${d.title}.${latest.file.split(".").pop()} · ${fmtSize(latest.size)} · ${fmtDate(new Date(latest.mtime).toISOString())}`;
      exportsEl.append(a, meta);
      if (d.exports.length > 1) {
        const older = document.createElement("button");
        older.type = "button";
        older.className = "v4-dk-link v4-dk-exports-older";
        older.textContent = L(`另有 ${d.exports.length - 1} 个旧版本`, `${d.exports.length - 1} older`);
        older.addEventListener("click", () => {
          oldOpen = true;
          lastFilesKey = "";
          setView("files");
        });
        exportsEl.append(" · ", older);
      }
    }
  }

  function renderActions(d: DeckDetail): void {
    actionsEl.replaceChildren();
    if (!d.project) return;
    const lab = document.createElement("span");
    lab.className = "v4-dk-kicker";
    lab.textContent = L("接着做", "Next");
    actionsEl.append(lab);
    ACTIONS.forEach((a, i) => {
      if (i > 0) {
        const sep = document.createElement("span");
        sep.setAttribute("aria-hidden", "true");
        sep.textContent = "·";
        actionsEl.append(sep);
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "v4-dk-link";
      b.textContent = L(a.zh, a.en);
      b.addEventListener("click", () => {
        input.value = a.prompt;
        input.focus();
      });
      actionsEl.append(b);
    });
  }

  const gallery = mountGallery(galleryCol, {
    bridge: BRIDGE,
    L,
    onStatus: (m) => setStatus(m),
    onUse: (text) => {
      input.value = text;
      input.focus();
      input.setSelectionRange(text.length, text.length);
    },
  });

  // 编辑器打开的就是左边选中的那一页
  function editorUrl(base: string): string {
    const rel = current?.pages[selectedPage];
    return rel ? `${base}#slide=${encodeURIComponent(rel.split("/").pop()!)}` : base;
  }

  function setView(v: View): void {
    view = v;
    root.querySelectorAll<HTMLElement>("[data-dk-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dkView === v)));
    const url = v === "confirm" ? current?.ui?.confirm : v === "editor" ? current?.ui?.editor : null;
    const showEmbed = Boolean(url);
    const showGallery = v === "gallery";
    embedCol.hidden = !showEmbed;
    const showFiles = v === "files";
    stageCol.hidden = showEmbed || showGallery || showFiles;
    galleryCol.hidden = !showGallery;
    filesView.hidden = !showFiles;
    if (showFiles && current) {
      void renderFilesView(current).catch((e) => setStatus(String(e.message || e)));
    }
    gallery.show(showGallery);
    bodyEl.classList.toggle("is-side", (showEmbed && v !== "editor") || showGallery || showFiles);
    renderContext();
    if (url && embedFrame.dataset.src !== url) {
      embedFrame.dataset.src = url;
      embedFrame.src = v === "editor" ? editorUrl(url) : url;
    }
    if (!url) {
      embedFrame.dataset.src = "";
      embedFrame.removeAttribute("src");
    }
    embedNote.textContent =
      v === "confirm"
        ? L(`选好讲法、模版和风格后点页面底部的提交，${agentName()} 会接着做。`, `Submit at the bottom and ${agentName()} continues.`)
        : v === "editor"
          ? L("直接改：选中元素后在右侧改，点「应用修改」。需要 AI 判断的改动用批注，提交后在右边说「应用我的批注」。", "Edit directly, or annotate and then say “apply my annotations”.")
          : "";
  }

  function renderViews(d: DeckDetail): void {
    const has = { confirm: Boolean(d.ui?.confirm), editor: Boolean(d.ui?.editor) };
    for (const k of ["confirm", "editor"] as const) {
      const b = root.querySelector<HTMLElement>(`[data-dk-view="${k}"]`);
      const sep = root.querySelector<HTMLElement>(`[data-dk-view-sep="${k}"]`);
      if (b) b.hidden = !has[k];
      if (sep) sep.hidden = !has[k];
      // 新出现的页面自动切过去（每个地址只切一次）
      const url = d.ui?.[k] || "";
      if (url && autoSwitched[k] !== url) {
        autoSwitched[k] = url;
        // 制作途中会开在线编辑器，但实时预览已经在「页面」里了，不打断用户
        // 打开作品时编辑器本来就开着的，也留在「页面」
        if (k === "editor" && (d.live || d.busy || justOpened)) continue;
        if (view === "pages" || view === "confirm" || view === "editor") {
          setView(k);
          return;
        }
      }
    }
    if ((view === "confirm" && !has.confirm) || (view === "editor" && !has.editor)) setView("pages");
    else if (view !== "gallery" && view !== "pages") setView(view);
  }

  function renderLive(d: DeckDetail): void {
    const busy = Boolean(d.live) || d.busy;
    liveEl.hidden = !busy;
    stopBtn.hidden = !busy;
    cutBtn.hidden = !busy;
    sendBtn.disabled = sending;
    sendBtn.textContent = busy ? L("排队发送 →", "Queue →") : L("发送 →", "Send →");
    hintEl.textContent = busy
      ? L("⌘ Enter 排队，做完这一轮自动处理 · ⌘ ⇧ Enter 插队，马上调整", "⌘ Enter queues · ⌘ ⇧ Enter interrupts")
      : L("⌘ Enter 发送 · 文件可以直接拖进来", "⌘ Enter to send · drop files anywhere");
    if (!busy) return;
    const pr = d.progress;
    phasesEl.replaceChildren(
      ...PHASES.map(([id, zh, en]) => {
        const li = document.createElement("li");
        li.textContent = L(zh, en);
        if (pr?.phase === id) li.setAttribute("aria-current", "step");
        else if (pr?.seen.includes(id)) li.className = "is-done";
        return li;
      }),
    );
    const last = pr?.log[pr.log.length - 1];
    const total = pr?.total || 0;
    const bits: string[] = [];
    if (pr?.page) bits.push(L(`正在画第 ${pr.page.n ?? "?"} 页${total ? ` / 共 ${total} 页` : ""}${pr.page.title ? `「${pr.page.title}」` : ""}`, `Drawing slide ${pr.page.n ?? "?"}${total ? ` of ${total}` : ""}`));
    else if (last) bits.push(last.detail && last.label === "运行命令" ? last.detail : last.label);
    else bits.push(L("正在开始", "Starting"));
    if (d.live) bits.push(fmtSecs(d.live.secs));
    liveNow.textContent = bits.join(" · ");
    logToggle.hidden = !pr?.log.length;
    logToggle.textContent = logOpen ? L("收起记录", "Hide details") : L("详细记录", "Details");
    logToggle.setAttribute("aria-expanded", String(logOpen));
    logEl.hidden = !logOpen || !pr?.log.length;
    if (!logEl.hidden && pr) {
      const nearEnd = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40 || !logEl.childElementCount;
      logEl.replaceChildren(
        ...pr.log.map((x) => {
          const li = document.createElement("li");
          const t = document.createElement("time");
          t.textContent = `${Math.floor(x.at / 60)}:${String(x.at % 60).padStart(2, "0")}`;
          li.append(t, `${x.label}${x.detail ? ` · ${x.detail}` : ""}`);
          return li;
        }),
      );
      if (nearEnd) logEl.scrollTop = logEl.scrollHeight;
    }
  }

  async function refreshStudio(id: string): Promise<void> {
    const isNew = id === NEW_ID;
    const d = isNew ? blankDeck() : await api<DeckDetail>(`/decks/${encodeURIComponent(id)}`);
    if (disposed || route() !== id) return;
    current = d;
    if (d.live && !wasLive) followLatest = true;
    wasLive = Boolean(d.live);
    root.querySelectorAll<HTMLElement>("[data-dk-saved-only]").forEach((el) => (el.hidden = isNew));
    titleEl.textContent = d.title;
    const fresh = d.messages.length !== lastThreadLen;
    renderThread(d);
    renderPages(d);
    renderActions(d);
    renderViews(d);
    justOpened = false;
    renderLive(d);
    renderQueue(d);
    renderContext();
    // 下面的进度、排队会改变对话框高度，最后再滚到底
    if (fresh) threadEl.scrollTop = d.messages.length ? threadEl.scrollHeight : 0;
    if (view === "files") void renderFilesView(d).catch(() => {});
    root.querySelectorAll<HTMLElement>("[data-dk-agent-opt]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dkAgentOpt === (d.agent || "codex"))));
    window.clearTimeout(pollTimer);
    const drawing = Boolean(d.live?.draft && !d.live.draft.done);
    if (d.busy || d.live || d.ui?.confirm || d.ui?.editor) pollTimer = window.setTimeout(() => void refreshStudio(id).catch((e) => setStatus(String(e.message || e))), drawing ? 450 : 1500);
  }

  // 聊天栏：拖分隔线改宽窄，也可以收起；记住上次的选择
  const chatCol = q(".v4-dk-chat-col");
  const grip = q("[data-dk-grip]");
  const chatToggle = q<HTMLButtonElement>("[data-dk-chat-toggle]");
  const CHAT_KEY = "chiko-dk-chat";
  let chatWidth = 320;
  let chatHidden = false;
  try {
    const saved = JSON.parse(localStorage.getItem(CHAT_KEY) || "{}") as { w?: number; hidden?: boolean };
    if (saved.w) chatWidth = saved.w;
    chatHidden = Boolean(saved.hidden);
  } catch {
    /* 没存过 */
  }
  function applyChat(): void {
    chatWidth = Math.round(Math.min(Math.max(chatWidth, 260), Math.max(260, Math.min(640, window.innerWidth * 0.5))));
    bodyEl.style.setProperty("--dk-chat", `${chatWidth}px`);
    bodyEl.classList.toggle("no-chat", chatHidden);
    chatToggle.textContent = chatHidden ? L("打开聊天", "Show chat") : L("收起聊天", "Hide chat");
    chatToggle.setAttribute("aria-expanded", String(!chatHidden));
    grip.setAttribute("aria-valuenow", String(chatWidth));
  }
  const keepChat = () => localStorage.setItem(CHAT_KEY, JSON.stringify({ w: chatWidth, hidden: chatHidden }));
  chatToggle.addEventListener("click", () => {
    chatHidden = !chatHidden;
    applyChat();
    keepChat();
  });
  grip.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    grip.setPointerCapture(ev.pointerId);
    bodyEl.classList.add("is-resizing"); // 拖的时候别让嵌入页抢走鼠标
    const right = chatCol.getBoundingClientRect().right;
    const move = (e: PointerEvent) => {
      chatWidth = right - e.clientX;
      applyChat();
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      bodyEl.classList.remove("is-resizing");
      keepChat();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("lostpointercapture", up, { once: true });
  });
  grip.addEventListener("keydown", (ev) => {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    ev.preventDefault();
    chatWidth += ev.key === "ArrowLeft" ? 24 : -24;
    applyChat();
    keepChat();
  });
  applyChat();

  // 放大看：幻灯片占满整个窗口，← → 翻页，Esc 返回
  const zoomBtn = q<HTMLButtonElement>("[data-dk-zoom]");
  let zoomed = false;
  function setZoom(on: boolean): void {
    zoomed = on;
    stageCol.classList.toggle("is-zoomed", on);
    zoomBtn.textContent = on ? L("返回 Esc", "Back (Esc)") : L("放大看", "Full view");
  }
  zoomBtn.addEventListener("click", () => setZoom(!zoomed));
  stageCanvas.addEventListener("dblclick", () => setZoom(!zoomed));
  const onKey = (ev: KeyboardEvent) => {
    if (studioEl.hidden || view !== "pages" || !current) return;
    const t = ev.target as HTMLElement;
    if (!zoomed && t.closest("input, textarea, [contenteditable], [role=separator]")) return;
    if (ev.key === "Escape" && zoomed) setZoom(false);
    else if (["ArrowRight", "ArrowDown", "PageDown", "ArrowLeft", "ArrowUp", "PageUp"].includes(ev.key) && stripEl.childElementCount) {
      ev.preventDefault();
      const next = selectedPage + (/Right|Down/.test(ev.key) ? 1 : -1);
      if (next < 0 || next >= stripEl.childElementCount) return;
      pickPage(next, stripEl.childElementCount);
      stripEl.children[next]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  };
  window.addEventListener("keydown", onKey);

  // 进入作品后整页换成工作台；作品库保持原来的版式
  function setBench(on: boolean): void {
    const h = document.documentElement;
    if (on) {
      if (!("dkBench" in h.dataset)) window.scrollTo(0, 0);
      h.dataset.dkBench = "";
    } else {
      delete h.dataset.dkBench;
      setZoom(false);
    }
  }

  async function renderStudio(id: string): Promise<void> {
    setBench(true);
    libEl.hidden = true;
    studioEl.hidden = false;
    lastPagesKey = "";
    lastThreadLen = -1;
    selectedPage = 0;
    followLatest = true;
    wasLive = false;
    lastDraftLen = -1;
    lastQueueKey = "";
    lastFilesKey = "";
    withPage = true;
    view = new URLSearchParams(window.location.search).get("v") === "gallery" ? "gallery" : "pages";
    autoSwitched = { confirm: "", editor: "" };
    justOpened = true;
    if (id === NEW_ID) view = "pages";
    else gallery.setDeck(id);
    setView(view);
    await refreshStudio(id);
    if (prefill) {
      input.value = prefill;
      prefill = "";
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (!input.value) input.focus({ preventScroll: true });
  }

  async function render(): Promise<void> {
    window.clearTimeout(pollTimer);
    setStatus("");
    try {
      const id = route();
      if (id) await renderStudio(id);
      else {
        setBench(false);
        await renderLibrary();
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  }

  // ── 事件 ──
  q("[data-dk-new]").addEventListener("click", () => go(NEW_ID));
  q("[data-dk-back]").addEventListener("click", () => go(null));
  root.querySelectorAll<HTMLElement>("[data-dk-tab]").forEach((b) =>
    b.addEventListener("click", () => setLibTab(b.dataset.dkTab === "templates" ? "templates" : "mine")),
  );
  root.querySelectorAll<HTMLElement>("[data-dk-view]").forEach((b) =>
    b.addEventListener("click", () => setView((b.dataset.dkView as View) || "pages")),
  );
  root.querySelectorAll<HTMLElement>("[data-dk-agent-opt]").forEach((b) =>
    b.addEventListener("click", async () => {
      if (!current || current.agent === b.dataset.dkAgentOpt) return;
      if (current.id === NEW_ID) {
        newAgent = b.dataset.dkAgentOpt === "codex" ? "codex" : "claude";
        await refreshStudio(NEW_ID);
        return;
      }
      try {
        await api(`/decks/${encodeURIComponent(current.id)}/agent`, { method: "POST", body: JSON.stringify({ agent: b.dataset.dkAgentOpt }) });
        await refreshStudio(current.id);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : String(err));
      }
    }),
  );
  q("[data-dk-rename]").addEventListener("click", async () => {
    if (!current) return;
    const t = window.prompt(L("新名字（留空就恢复自动起名）", "New name (leave empty for automatic naming)"), current.title);
    if (t === null) return;
    try {
      const r = await api<{ title: string }>(`/decks/${encodeURIComponent(current.id)}/rename`, { method: "POST", body: JSON.stringify({ title: t }) });
      titleEl.textContent = r.title;
      current.title = r.title;
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  });
  q("[data-dk-delete]").addEventListener("click", async () => {
    if (!current) return;
    const busyNow = Boolean(current.busy || current.live);
    const msg = busyNow
      ? L(`「${current.title}」还在制作中。停止并删除？可以在作品库底部的「最近删除」里恢复。`, `“${current.title}” is still working. Stop and delete? You can restore it from “Recently deleted”.`)
      : L(`删除「${current.title}」？可以在作品库底部的「最近删除」里恢复。`, `Delete “${current.title}”? You can restore it from “Recently deleted”.`);
    if (!window.confirm(msg)) return;
    try {
      await deleteDeck(current.id, busyNow);
      go(null);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    }
  });
  stopBtn.addEventListener("click", () => {
    if (current) void api(`/decks/${encodeURIComponent(current.id)}/stop`, { method: "POST", body: "{}" }).catch(() => {});
  });

  const renderFiles = () => {
    filesEl.replaceChildren();
    pending.forEach((f, i) => {
      const s = document.createElement("span");
      s.className = "v4-dk-file";
      s.textContent = `${f.name}（${fmtSize(f.size)}）`;
      const x = document.createElement("button");
      x.type = "button";
      x.className = "v4-dk-link";
      x.textContent = "×";
      x.setAttribute("aria-label", L(`移除 ${f.name}`, `Remove ${f.name}`));
      x.addEventListener("click", () => {
        pending.splice(i, 1);
        renderFiles();
      });
      s.append(x);
      filesEl.append(s);
    });
  };
  const addFiles = (list: FileList | File[]) => {
    for (const f of Array.from(list)) {
      if (f.size > MAX_FILE) {
        setStatus(L(`「${f.name}」超过 1 GB，附不上。`, `${f.name} is over 1 GB.`));
        continue;
      }
      // 同名文件以后放的为准
      pending = pending.filter((x) => x.name !== f.name);
      pending.push({ name: f.name, size: f.size, file: f });
    }
    renderFiles();
  };
  // 拖进来的可能有文件夹：逐层展开，跳过隐藏文件
  const readEntry = async (e: FileSystemEntry): Promise<File[]> => {
    if (e.name.startsWith(".")) return [];
    if (e.isFile) return [await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no))];
    const reader = (e as FileSystemDirectoryEntry).createReader();
    const out: File[] = [];
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (batch.length === 0) return out;
      for (const x of batch) out.push(...(await readEntry(x)));
    }
  };
  let dragDepth = 0;
  const hasFiles = (ev: DragEvent) => Array.from(ev.dataTransfer?.types || []).includes("Files");
  const showDrop = (on: boolean) => {
    if (!on) dragDepth = 0;
    dropEl.hidden = !on;
  };
  const onDragEnter = (ev: DragEvent) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth += 1;
    showDrop(true);
  };
  const onDragOver = (ev: DragEvent) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
  };
  const onDragLeave = (ev: DragEvent) => {
    if (!hasFiles(ev)) return;
    dragDepth -= 1;
    if (dragDepth <= 0) showDrop(false);
  };
  const onDrop = (ev: DragEvent) => {
    if (!hasFiles(ev) || !ev.dataTransfer) return;
    ev.preventDefault();
    showDrop(false);
    // 条目必须在事件里同步取出来
    const entries = Array.from(ev.dataTransfer.items || []).map((i) => i.webkitGetAsEntry?.() || null);
    const plain = Array.from(ev.dataTransfer.files);
    if (studioEl.hidden) go(NEW_ID); // 在作品库里放下文件 = 用它新建一份
    void (async () => {
      const dirs = entries.some((e) => e?.isDirectory);
      const files = dirs ? (await Promise.all(entries.filter((e): e is FileSystemEntry => Boolean(e)).map(readEntry))).flat() : plain;
      addFiles(files);
      input.focus({ preventScroll: true });
    })().catch((e) => setStatus(String(e?.message || e)));
  };
  window.addEventListener("dragenter", onDragEnter);
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("dragleave", onDragLeave);
  window.addEventListener("drop", onDrop);
  fileInput.addEventListener("change", () => {
    if (fileInput.files) addFiles(fileInput.files);
    fileInput.value = "";
  });
  const onPaste = (ev: ClipboardEvent) => {
    if (studioEl.hidden || !ev.clipboardData) return;
    const files = Array.from(ev.clipboardData.files || []);
    if (files.length === 0) return;
    ev.preventDefault();
    addFiles(files);
  };
  document.addEventListener("paste", onPaste);

  const submit = async (now = false) => {
    if (!current || sending) return;
    const text = input.value.trim();
    if (!text) {
      input.focus();
      if (pending.length) setStatus(L("再写一句想用这些文件做什么。", "Add a line about what to do with these files."));
      return;
    }
    sending = true;
    sendBtn.disabled = true;
    setStatus("");
    const page = pageContext();
    try {
      if (current.id === NEW_ID) {
        // 第一句话发出时才真正建立作品
        const created = await api<DeckSummary>("/decks", { method: "POST", body: JSON.stringify({ agent: newAgent }) });
        const u = new URL(window.location.href);
        u.searchParams.set("d", created.id);
        history.replaceState(null, "", u);
        current = { ...current, id: created.id };
        gallery.setDeck(created.id);
        root.querySelectorAll<HTMLElement>("[data-dk-saved-only]").forEach((el) => (el.hidden = false));
      }
      const id = current.id;
      const files: Array<{ stored: string }> = [];
      for (const [i, f] of pending.entries()) {
        setStatus(L(`正在上传 ${i + 1} / ${pending.length}：${f.name}`, `Uploading ${i + 1} / ${pending.length}: ${f.name}`));
        files.push(await api<{ stored: string }>(`/decks/${encodeURIComponent(id)}/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f.file, headers: { "Content-Type": "application/octet-stream" } }));
      }
      setStatus("");
      const r = await api<{ note?: string }>(`/decks/${encodeURIComponent(id)}/say`, { method: "POST", body: JSON.stringify({ text, files, page, now }) });
      if (r.note) setStatus(r.note);
      input.value = "";
      pending = [];
      renderFiles();
      sending = false;
      await refreshStudio(id);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      sending = false;
      sendBtn.disabled = false;
    }
  };
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    void submit();
  });
  cutBtn.addEventListener("click", () => void submit(true));
  logToggle.addEventListener("click", () => {
    logOpen = !logOpen;
    if (current) renderLive(current);
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
      ev.preventDefault();
      void submit(ev.shiftKey && !cutBtn.hidden);
    }
  });
  input.placeholder = L("例如：做一份 8 页的 PPT，介绍我的求职方向，给面试官看，简洁商务风", "e.g. An 8-slide deck about my career plan for interviewers, clean business style");

  const onPop = () => void render();
  window.addEventListener("popstate", onPop);
  let lastEn = isEn();
  const langObserver = new MutationObserver(() => {
    if (isEn() === lastEn) return;
    lastEn = isEn();
    applyChat();
    setZoom(zoomed);
    lastFilesKey = "";
    lastPagesKey = "";
    lastThreadLen = -1;
    void render();
  });
  langObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

  void render();

  return () => {
    disposed = true;
    window.clearTimeout(pollTimer);
    gallery.dispose();
    window.removeEventListener("popstate", onPop);
    document.removeEventListener("paste", onPaste);
    window.removeEventListener("dragenter", onDragEnter);
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("dragleave", onDragLeave);
    window.removeEventListener("drop", onDrop);
    window.removeEventListener("keydown", onKey);
    setBench(false);
    threadSize.disconnect();
    langObserver.disconnect();
  };
}
