/**
 * BYOK DeepSeek Chat Completions & OpenAI Responses API client + 进度.py level logic + ?mockai simulator
 * for 日语复习室 (/notes/nihongo/).
 *
 * Security: API keys stay exclusively in browser localStorage (`jpReviewAI`)
 * and are sent directly from the browser to the selected provider endpoint.
 */
import {
  moduleForNum,
  moduleRanges,
  MODULES,
  setSizeOf,
  SET_SIZES,
  type PublicReviewCard,
  type SetSize,
} from "./demoCards";

export const AI_STORAGE_KEY = "jpReviewAI";
export const SETS_STORAGE_KEY = "jpReviewSets";
export const SET_SIZE_STORAGE_KEY = "v4-nihongo-set-size";
export const DEFAULT_DEEPSEEK_MODEL = "deepseek-flash";
export const DEFAULT_OPENAI_MODEL = "gpt-5";
const DEEPSEEK_CHAT_URL = "https://api.deepseek.com/chat/completions";
const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";

export type AIProvider = "deepseek" | "openai" | "codex";

/** Codex 本机桥（tools/zhongfanri/codex-bridge.mjs），用 ChatGPT 订阅登录的 Codex CLI */
export const CODEX_BRIDGE_URL = "http://127.0.0.1:8787";
const CODEX_DEFAULT_MODEL = "default";

export interface ModelPreset {
  id: string;
  zh: string;
  en: string;
  vision: boolean;
}

export const MODEL_PRESETS: Record<AIProvider, { vision: readonly ModelPreset[]; text: readonly ModelPreset[] }> = {
  codex: {
    vision: [{ id: "default", zh: "默认 · 跟随 Codex 配置 · 支持识图", en: "Default · follows Codex config · vision", vision: true }],
    text: [{ id: "default", zh: "默认 · 跟随 Codex 配置", en: "Default · follows Codex config", vision: true }],
  },
  deepseek: {
    vision: [
      { id: "deepseek-flash", zh: "deepseek-flash · 支持识图 · 快、便宜", en: "deepseek-flash · Vision · fast & affordable", vision: true },
    ],
    text: [
      { id: "deepseek-flash", zh: "deepseek-flash · 支持识图 · 快、便宜", en: "deepseek-flash · Vision · fast & affordable", vision: true },
      { id: "deepseek-v4-pro", zh: "deepseek-v4-pro · 仅文字 · 批改更细", en: "deepseek-v4-pro · Text only · deeper grading", vision: false },
    ],
  },
  openai: {
    vision: [
      { id: "gpt-5", zh: "gpt-5 · 支持识图 · 综合强", en: "gpt-5 · Vision · flagship", vision: true },
      { id: "gpt-5-mini", zh: "gpt-5-mini · 支持识图 · 快、便宜", en: "gpt-5-mini · Vision · fast & affordable", vision: true },
      { id: "gpt-4.1", zh: "gpt-4.1 · 支持识图 · 稳定均衡", en: "gpt-4.1 · Vision · balanced", vision: true },
      { id: "gpt-4.1-mini", zh: "gpt-4.1-mini · 支持识图 · 轻量省费", en: "gpt-4.1-mini · Vision · lightweight", vision: true },
    ],
    text: [
      { id: "gpt-5", zh: "gpt-5 · 支持识图 · 批改更细", en: "gpt-5 · Vision · deeper grading", vision: true },
      { id: "gpt-5-mini", zh: "gpt-5-mini · 支持识图 · 快、便宜", en: "gpt-5-mini · Vision · fast & affordable", vision: true },
      { id: "gpt-4.1", zh: "gpt-4.1 · 支持识图 · 遵循规则稳", en: "gpt-4.1 · Vision · steady rules", vision: true },
      { id: "gpt-4.1-mini", zh: "gpt-4.1-mini · 支持识图 · 轻量省费", en: "gpt-4.1-mini · Vision · lightweight", vision: true },
    ],
  },
};

export interface ProviderModels {
  vision: string;
  text: string;
}

export interface AIConfig {
  provider: AIProvider;
  keys: {
    deepseek: string;
    openai: string;
  };
  models: {
    deepseek: ProviderModels;
    openai: ProviderModels;
    codex: ProviderModels;
  };
}

export class VisionUnsupportedError extends Error {
  constructor() {
    super("这个模型不支持图片，请换成支持识图的模型，或者手动输入词表。");
    this.name = "VisionUnsupportedError";
  }
}

export function defaultModelFor(provider: AIProvider): string {
  return provider === "deepseek" ? DEFAULT_DEEPSEEK_MODEL : provider === "codex" ? CODEX_DEFAULT_MODEL : DEFAULT_OPENAI_MODEL;
}

export function defaultAIConfig(): AIConfig {
  return {
    provider: "deepseek",
    keys: { deepseek: "", openai: "" },
    models: {
      deepseek: { vision: DEFAULT_DEEPSEEK_MODEL, text: DEFAULT_DEEPSEEK_MODEL },
      openai: { vision: DEFAULT_OPENAI_MODEL, text: DEFAULT_OPENAI_MODEL },
      codex: { vision: CODEX_DEFAULT_MODEL, text: CODEX_DEFAULT_MODEL },
    },
  };
}

export function providerLabel(provider: AIProvider): string {
  return provider === "deepseek" ? "DeepSeek" : provider === "codex" ? "Codex（本机）" : "OpenAI";
}

export function getActiveKey(config: AIConfig): string {
  if (config.provider === "codex") return "local"; // 不需要 Key，走本机桥
  return (config.keys[config.provider] ?? "").trim();
}

export function getActiveVisionModel(config: AIConfig): string {
  return (config.models[config.provider]?.vision ?? "").trim() || defaultModelFor(config.provider);
}

export function getActiveTextModel(config: AIConfig): string {
  return (
    (config.models[config.provider]?.text ?? "").trim() ||
    getActiveVisionModel(config) ||
    defaultModelFor(config.provider)
  );
}

function normalizeProviderModels(raw: unknown, fallback: string): ProviderModels {
  if (typeof raw === "string" && raw.trim()) {
    const m = raw.trim();
    return { vision: m, text: m };
  }
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const vision = typeof obj.vision === "string" && obj.vision.trim() ? obj.vision.trim() : fallback;
    const text = typeof obj.text === "string" && obj.text.trim() ? obj.text.trim() : vision;
    return { vision, text };
  }
  return { vision: fallback, text: fallback };
}

export interface RetryEntry {
  日期: string;
  回答: string;
  分数: number;
  错因: string[];
  订正: string;
  理由?: string;
  口语?: string;
  句型?: string;
  单词?: string;
  要点?: string;
  关键词?: string[];
}

export interface LocalQuestion {
  中文: string;
  词号: number[];
  考点: string;
  情境: string;
  背景: string;
  关键词?: string[];
  答案?: string;
  分数?: number;
  错因?: string[];
  订正?: string;
  理由?: string;
  口语?: string;
  句型?: string;
  单词?: string;
  要点?: string;
  重答?: RetryEntry[];
}

export interface LocalRecordFile {
  词表: string[];
  等级: [number, number, number, number];
  题目: LocalQuestion[];
  建议: string[];
}

export type LocalSetMap = Record<string, LocalRecordFile>;

export interface ReviewCard extends PublicReviewCard {
  source: "public" | "local" | "demo";
  rawAnswer?: string; // 首次答案 (local only, NEVER populated for public)
  score?: number; // 首次分数 (local only, NEVER populated for public)
  reason?: string; // 批改理由 (local only)
  spoken?: string; // 口语学习 (local only)
  pattern?: string; // 句型学习 (local only)
  vocabNote?: string; // 单词学习 (local only, legacy)
  keyNote?: string; // 要记住的：句型＋关键词 (local only)
  retries?: RetryEntry[]; // 重答记录 (local only)
}

export interface OcrResult {
  words: string[];
  notes: string;
}

export interface GradeItemResult {
  num: number;
  分数: number;
  错因: string[];
  订正: string;
  理由: string;
  口语?: string;
  句型?: string;
  单词?: string;
  要点?: string;
  关键词?: string[];
}

export function isMockAIMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).has("mockai");
  } catch {
    return false;
  }
}

export function loadAIConfig(): AIConfig {
  const base = defaultAIConfig();
  try {
    const raw = localStorage.getItem(AI_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return base;

    // Migrate legacy `{ key, model }` structure automatically to OpenAI provider.
    if (typeof parsed.key === "string" && !parsed.keys) {
      const legacyKey = parsed.key.trim();
      const legacyModel =
        typeof parsed.model === "string" && parsed.model.trim()
          ? parsed.model.trim()
          : DEFAULT_OPENAI_MODEL;
      return {
        provider: legacyKey ? "openai" : "deepseek",
        keys: { deepseek: "", openai: legacyKey },
        models: {
          deepseek: { vision: DEFAULT_DEEPSEEK_MODEL, text: DEFAULT_DEEPSEEK_MODEL },
          openai: { vision: legacyModel, text: legacyModel },
          codex: { vision: CODEX_DEFAULT_MODEL, text: CODEX_DEFAULT_MODEL },
        },
      };
    }

    const provider: AIProvider =
      parsed.provider === "openai" ? "openai" : parsed.provider === "codex" ? "codex" : "deepseek";
    const keysObj = (parsed.keys && typeof parsed.keys === "object" ? parsed.keys : {}) as Record<string, unknown>;
    const modelsObj = (parsed.models && typeof parsed.models === "object" ? parsed.models : {}) as Record<string, unknown>;

    return {
      provider,
      keys: {
        deepseek: typeof keysObj.deepseek === "string" ? keysObj.deepseek.trim() : "",
        openai: typeof keysObj.openai === "string" ? keysObj.openai.trim() : "",
      },
      models: {
        deepseek: normalizeProviderModels(modelsObj.deepseek, DEFAULT_DEEPSEEK_MODEL),
        openai: normalizeProviderModels(modelsObj.openai, DEFAULT_OPENAI_MODEL),
        codex: normalizeProviderModels(modelsObj.codex, CODEX_DEFAULT_MODEL),
      },
    };
  } catch {
    return base;
  }
}

export function saveAIConfig(config: AIConfig): boolean {
  try {
    const clean: AIConfig = {
      provider: config.provider === "openai" ? "openai" : config.provider === "codex" ? "codex" : "deepseek",
      keys: {
        deepseek: (config.keys.deepseek ?? "").trim(),
        openai: (config.keys.openai ?? "").trim(),
      },
      models: {
        deepseek: normalizeProviderModels(config.models.deepseek, DEFAULT_DEEPSEEK_MODEL),
        openai: normalizeProviderModels(config.models.openai, DEFAULT_OPENAI_MODEL),
        codex: normalizeProviderModels(config.models.codex, CODEX_DEFAULT_MODEL),
      },
    };
    localStorage.setItem(AI_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function clearProviderKey(config: AIConfig): AIConfig {
  const next: AIConfig = {
    provider: config.provider,
    keys: { ...config.keys, [config.provider]: "" },
    models: {
      deepseek: { ...config.models.deepseek },
      openai: { ...config.models.openai },
      codex: { ...config.models.codex },
    },
  };
  try {
    if (!next.keys.deepseek && !next.keys.openai && next.provider !== "codex") {
      localStorage.removeItem(AI_STORAGE_KEY);
    } else {
      saveAIConfig(next);
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

export function loadLocalSets(): LocalSetMap {
  try {
    const raw = localStorage.getItem(SETS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as LocalSetMap;
  } catch {
    return {};
  }
}

export function saveLocalSets(sets: LocalSetMap): boolean {
  try {
    localStorage.setItem(SETS_STORAGE_KEY, JSON.stringify(sets));
    return true;
  } catch {
    return false;
  }
}

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function formatWeekRange(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const offset = (dt.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(y, m - 1, d - offset));
  const sunday = new Date(Date.UTC(y, m - 1, d - offset + 6));
  const fmt = (t: Date) =>
    `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
  return `${fmt(monday)} 至 ${fmt(sunday)}`;
}

export function nextSetStem(existingStems: Iterable<string>, dateStr = todayISO()): string {
  let maxNum = 0;
  const prefix = `${dateStr}-`;
  for (const stem of existingStems) {
    if (stem.startsWith(prefix)) {
      const n = Number.parseInt(stem.slice(prefix.length), 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `${dateStr}-${String(maxNum + 1).padStart(2, "0")}`;
}

export function loadSetSize(): SetSize {
  try {
    return setSizeOf(Number(window.localStorage.getItem(SET_SIZE_STORAGE_KEY)));
  } catch {
    return 20;
  }
}

export function saveSetSize(size: SetSize): void {
  try {
    window.localStorage.setItem(SET_SIZE_STORAGE_KEY, String(size));
  } catch {
    // 浏览器禁止本地保存时，只在本次访问有效
  }
}

const LAST_GENERATED_KEY = "v4-nihongo-last-generated";

/** 最近一次生成的那一套；旧版本没有记录时，取编号最新的一套 */
export function loadLastGenerated(sets: LocalSetMap): string | undefined {
  let stem: string | null = null;
  try {
    stem = window.localStorage.getItem(LAST_GENERATED_KEY);
  } catch {
    // 读不到就按编号找
  }
  return stem ?? Object.keys(sets).sort().at(-1);
}

export function saveLastGenerated(stem: string): void {
  try {
    window.localStorage.setItem(LAST_GENERATED_KEY, stem);
  } catch {
    // 浏览器禁止本地保存时忽略
  }
}

export function isValidSetLength(count: number): boolean {
  return SET_SIZES.some((n) => n === count);
}

/** 四组得分和各组满分，按本套句数（10 / 20）分组 */
export function groupScoresOf(items: LocalQuestion[]): { scores: number[]; max: number[] } {
  const ranges = moduleRanges(setSizeOf(items.length));
  return {
    scores: ranges.map((r) => items.slice(r.start - 1, r.end).reduce((sum, q) => sum + (q.分数 ?? 0), 0)),
    max: ranges.map((r) => r.count * 5),
  };
}

/**
 * Exact JS port of `tools/zhongfanri/进度.py` level progression & frequent errors.
 */
export function computeLevelReport(sets: LocalSetMap): {
  levels: [number, number, number, number];
  topErrors: Array<[string, number]>;
} {
  const levels: [number, number, number, number] = [3, 3, 3, 3];
  const streak: [number, number, number, number] = [0, 0, 0, 0];
  const errorCounts = new Map<string, number>();

  const stems = Object.keys(sets)
    .filter((k) => /^\d{4}-\d{2}-\d{2}-\d{2}$/.test(k))
    .sort((a, b) => a.localeCompare(b));

  for (const stem of stems) {
    const data = sets[stem];
    if (
      !data ||
      !Array.isArray(data.题目) ||
      !isValidSetLength(data.题目.length) ||
      !Array.isArray(data.等级) ||
      data.等级.length !== 4
    ) {
      continue;
    }
    const items = data.题目;
    for (const q of items) {
      if (typeof q.分数 === "number" && Array.isArray(q.错因)) {
        for (const tag of q.错因) {
          if (tag) errorCounts.set(tag, (errorCounts.get(tag) ?? 0) + 1);
        }
      }
    }
    if (items.some((q) => typeof q.分数 !== "number")) continue;

    // 满分 25 时即 22 分升、16 分降；10 句一套按同样比例换算
    const { scores, max } = groupScoresOf(items);
    for (let i = 0; i < 4; i++) {
      if (data.等级[i] !== levels[i]) continue;
      const high = scores[i] * 25 >= 22 * max[i];
      const low = scores[i] * 25 < 16 * max[i];
      streak[i] = high ? streak[i] + 1 : 0;
      if (low || streak[i] >= 2) {
        levels[i] = Math.min(5, Math.max(1, levels[i] + (high ? 1 : -1)));
        streak[i] = 0;
      }
    }
  }

  const topErrors = Array.from(errorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  return { levels, topErrors };
}

export function flattenLocalSets(sets: LocalSetMap): ReviewCard[] {
  const out: ReviewCard[] = [];
  const stems = Object.keys(sets).sort((a, b) => a.localeCompare(b));
  for (const stem of stems) {
    const data = sets[stem];
    if (!data || !Array.isArray(data.题目)) continue;
    const datePart = /^\d{4}-\d{2}-\d{2}/.test(stem) ? stem.slice(0, 10) : todayISO();
    const week = formatWeekRange(datePart);
    const vocab = Array.isArray(data.词表)
      ? data.词表.filter((w): w is string => typeof w === "string" && w.trim().length > 0).map((w) => w.trim())
      : [];
    data.题目.forEach((q, idx) => {
      const num = idx + 1;
      const scene = typeof q.情境 === "string" && q.情境.trim() ? q.情境.trim() : "待分类";
      const hasScore = typeof q.分数 === "number";
      const wordIds = Array.isArray(q.词号)
        ? q.词号.filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id >= 1 && id <= vocab.length)
        : [];
      const words = wordIds.map((id) => vocab[id - 1]).filter(Boolean);
      const keywords = Array.isArray(q.关键词)
        ? q.关键词.filter((w): w is string => typeof w === "string" && w.trim().length > 0).map((w) => w.trim())
        : [];
      out.push({
        uid: `${stem}-${num}`,
        setStem: stem,
        week,
        num,
        scene,
        type: moduleForNum(num, setSizeOf(data.题目.length)),
        bg: typeof q.背景 === "string" ? q.背景.trim() : "",
        cn: typeof q.中文 === "string" ? q.中文 : "",
        answer: typeof q.订正 === "string" ? q.订正.trim() : "",
        errors: Array.isArray(q.错因) ? q.错因.filter((x): x is string => typeof x === "string" && x.length > 0) : [],
        isWrong: hasScore && (q.分数 as number) < 5,
        wordIds,
        words,
        keywords,
        grammar: typeof q.考点 === "string" ? q.考点.trim() : "",
        source: "local",
        rawAnswer: typeof q.答案 === "string" ? q.答案 : undefined,
        score: hasScore ? q.分数 : undefined,
        reason: typeof q.理由 === "string" ? q.理由 : undefined,
        spoken: typeof q.口语 === "string" && q.口语 ? q.口语 : undefined,
        pattern: typeof q.句型 === "string" && q.句型 ? q.句型 : undefined,
        vocabNote: typeof q.单词 === "string" && q.单词 ? q.单词 : undefined,
        keyNote: mergeKeyNote(q),
        retries: Array.isArray(q.重答) ? q.重答 : undefined,
      });
    });
  }
  return out;
}

/** 模型有时会把「第1题【日常语法】」写进背景或题干，入库前去掉 */
const stripNumbering = (s: string) => s.replace(/^\s*第\s*\d+\s*题\s*(?:【[^】]*】)?[\s：:·]*/, "");

/**
 * Clean JSON export strictly conforming to `tools/zhongfanri/训练规则.md` and `进度.py` assertions.
 */
export function buildExportableRecord(record: LocalRecordFile): LocalRecordFile {
  const words = Array.isArray(record.词表) ? record.词表 : [];
  const maxWordIdx = Math.max(1, words.length);
  const size = setSizeOf(record.题目.length);
  const questions: LocalQuestion[] = record.题目.slice(0, size).map((q, idx) => {
    let ids = Array.isArray(q.词号)
      ? q.词号.filter((n) => Number.isInteger(n) && n >= 1 && n <= words.length).slice(0, 3)
      : [];
    if (ids.length === 0 && idx < size / 2) ids = [(idx % maxWordIdx) + 1];
    const base: LocalQuestion = {
      中文: stripNumbering(q.中文),
      词号: ids,
      考点: (q.考点 || "").trim() || moduleForNum(idx + 1, size),
      情境: q.情境 || "待分类",
      背景: stripNumbering(q.背景 || ""),
    };
    if (Array.isArray(q.关键词) && q.关键词.length > 0) {
      base.关键词 = q.关键词.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
    }
    if (typeof q.分数 === "number") {
      base.答案 = q.答案 && q.答案.trim() ? q.答案 : "（放弃）";
      base.分数 = Math.max(0, Math.min(5, Math.round(q.分数)));
      base.错因 = Array.isArray(q.错因) ? q.错因 : [];
      base.订正 = q.订正 || "";
      if (q.理由) base.理由 = q.理由;
      if (q.口语) base.口语 = q.口语;
      if (q.句型) base.句型 = q.句型;
      if (q.单词) base.单词 = q.单词;
      if (q.要点) base.要点 = q.要点;
    }
    if (Array.isArray(q.重答) && q.重答.length > 0) {
      base.重答 = q.重答;
    }
    return base;
  });

  return {
    词表: words,
    等级: record.等级,
    题目: questions,
    建议: Array.isArray(record.建议) ? record.建议 : [],
  };
}

/**
 * Browser-side image compression to max long edge ~1600px JPEG data URL.
 */
export async function compressImageFile(file: File, maxEdge = 1600): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("无法读取图片文件"));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("图片解码失败，请确认格式为 JPG/PNG/WebP"));
    el.src = dataUrl;
  });

  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return dataUrl;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.85);
}

// ============================================================================
// DeepSeek Chat Completions & OpenAI Responses API structured call
// ============================================================================

function extractOpenAIResponseText(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === "string" && payload.output_text.trim()) {
    return payload.output_text;
  }
  const output = payload.output;
  if (Array.isArray(output)) {
    for (const item of output) {
      if (!item || typeof item !== "object") continue;
      const content = (item as { content?: unknown }).content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (!block || typeof block !== "object") continue;
        const b = block as { type?: string; text?: string };
        if ((b.type === "output_text" || b.type === "text") && typeof b.text === "string" && b.text.trim()) {
          return b.text;
        }
      }
    }
  }
  throw new Error("模型返回的 JSON 内容为空，请重试一次。");
}

/** 读取 DeepSeek SSE 流，拼回和非流式相同的 {choices:[{message:{content}}]} 结构 */
async function readDeepSeekStream(response: Response): Promise<Record<string, unknown>> {
  if (!response.body) return (await response.json()) as Record<string, unknown>;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let finish = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string }; finish_reason?: string | null }[] };
        const c = chunk.choices?.[0];
        if (c?.delta?.content) content += c.delta.content;
        if (c?.finish_reason) finish = c.finish_reason;
      } catch {
        // 忽略 keep-alive 等非 JSON 行
      }
    }
  }
  if (finish === "length") {
    throw new Error("DeepSeek 输出被长度上限截断，请再试一次（或词表少一些）。");
  }
  return { choices: [{ message: { content } }] };
}

function extractDeepSeekResponseText(payload: Record<string, unknown>): string {
  const choices = payload.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as { message?: { content?: unknown } };
    const content = first?.message?.content;
    if (typeof content === "string" && content.trim()) {
      return content.trim();
    }
  }
  throw new Error("模型返回的 JSON 内容为空（DeepSeek JSON 模式在无法对齐结构时可能返回空白），请重试一次。");
}

function isVisionUnsupportedMessage(status: number, detail: string): boolean {
  const low = detail.toLowerCase();
  if (
    low.includes("image_url") ||
    low.includes("image") ||
    low.includes("vision") ||
    low.includes("multimodal") ||
    low.includes("unknown variant") ||
    low.includes("does not support") ||
    low.includes("not support")
  ) {
    return true;
  }
  return status === 422;
}

function mapProviderHttpError(provider: AIProvider, status: number, detail: string, hasImages: boolean): Error {
  const name = providerLabel(provider);
  if (status === 401) {
    return new Error(`${name} API Key 无效或已过期（401），请检查后重新保存。`);
  }
  if (status === 402) {
    return new Error(`${name} 账户余额不足（402），请先前往控制台充值后再试。`);
  }
  if (status === 429) {
    return new Error(`${name} 请求过于频繁或触发额度限制（429），请稍后再试。`);
  }
  if (hasImages && (status === 400 || status === 422 || isVisionUnsupportedMessage(status, detail))) {
    return new VisionUnsupportedError();
  }
  if (status === 404 || status === 400) {
    return new Error(
      `${name} 请求参数或模型名有误（${status}）${detail ? `：${detail}` : "，请检查模型名是否正确。"}`,
    );
  }
  return new Error(`${name} 接口返回错误（${status}）${detail ? `：${detail}` : "。"}`);
}

interface StructuredCallOptions {
  config: AIConfig;
  schemaName: string;
  schema: Record<string, unknown>;
  jsonExample: string;
  systemPrompt: string;
  userText: string;
  imageUrls?: string[];
  maxTokens?: number;
  task?: "vision" | "text";
  /** DeepSeek 思考模式：出题和批改开，识图和测试关 */
  thinking?: boolean;
}

async function callProviderStructured<T>(opts: StructuredCallOptions): Promise<T> {
  const { config, schemaName, schema, jsonExample, systemPrompt, userText, imageUrls = [], maxTokens = 4096, task, thinking = false } = opts;
  const provider = config.provider;
  const key = getActiveKey(config);
  const useVision = task ? task === "vision" : imageUrls.length > 0;
  const model = useVision ? getActiveVisionModel(config) : getActiveTextModel(config);

  if (!key) {
    throw new Error(`尚未填写 ${providerLabel(provider)} API Key，请先在「① 连接 API」中配置。`);
  }
  if (/[^\x21-\x7E]/.test(key)) {
    throw new Error(`${providerLabel(provider)} API Key 里混进了空格、换行或中文字符，请回控制台重新复制（只复制 sk- 开头那一串），粘贴后再保存。`);
  }

  if (provider === "codex") {
    const rawText = await callCodexBridge({
      task: schemaName,
      system: systemPrompt,
      user: `${userText}\n\n输出 JSON 结构示例：\n${jsonExample}`,
      schema,
      images: imageUrls,
      model,
      effort: useVision ? "low" : thinking ? "medium" : "low",
    });
    const parsed = extractJsonFromPaste(rawText);
    if (!parsed.ok) throw new Error("Codex 返回的 JSON 解析失败，请重试一次。");
    return parsed.data as T;
  }

  let response: Response;
  const startedAt = Date.now();
  try {
    if (provider === "deepseek") {
      // DeepSeek official docs: POST https://api.deepseek.com/chat/completions
      // Vision format: user.content = [{ type: "text", text }, { type: "image_url", image_url: { url: "data:image/jpeg;base64,..." } }]
      // JSON Mode: response_format: { type: "json_object" } + explicit "json" word & example in prompt.
      const deepseekSystem = `${systemPrompt}\n\n请务必只输出合法的 JSON 对象（json），严格符合以下结构示例：\n${jsonExample}`;
      const userContent =
        imageUrls.length > 0
          ? [
              { type: "text", text: userText },
              ...imageUrls.map((url) => ({ type: "image_url", image_url: { url } })),
            ]
          : userText;

      response = await fetch(DEEPSEEK_CHAT_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: deepseekSystem },
            { role: "user", content: userContent },
          ],
          response_format: { type: "json_object" },
          // DeepSeek 默认开启思考，思考过程也算输出长度。思考模式不设上限（官方默认 64K），
          // 关闭思考时用较宽的上限，避免 60 词的词表被截断。
          thinking: { type: thinking ? "enabled" : "disabled" },
          ...(thinking ? {} : { max_tokens: Math.max(maxTokens, 8192) }),
          // 流式返回：整套出题要几十秒，非流式长时间无数据容易被网关断开，浏览器只会报「网络请求失败」
          stream: true,
        }),
      });
    } else {
      const userContent: Array<Record<string, unknown>> = [
        { type: "input_text", text: userText },
        ...imageUrls.map((url) => ({
          type: "input_image",
          image_url: url,
          detail: "high",
        })),
      ];

      response = await fetch(OPENAI_RESPONSES_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
        body: JSON.stringify({
          model,
          input: [
            { role: "system", content: [{ type: "input_text", text: systemPrompt }] },
            { role: "user", content: userContent },
          ],
          text: {
            format: {
              type: "json_schema",
              name: schemaName,
              strict: true,
              schema,
            },
          },
          max_output_tokens: maxTokens,
        }),
      });
    }
  } catch (err) {
    const secs = Math.round((Date.now() - startedAt) / 1000);
    const why = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    throw new Error(
      `网络请求失败（${why}，${secs} 秒后断开）。请检查：网络或代理/VPN 是否能访问 ${provider === "deepseek" ? "api.deepseek.com" : "api.openai.com"}；浏览器广告拦截插件是否拦截了请求。`,
    );
  }

  if (!response.ok) {
    let detail = "";
    try {
      const errJson = (await response.json()) as { error?: { message?: string }; message?: string };
      detail = errJson.error?.message ?? errJson.message ?? "";
    } catch {
      // ignore parse failure
    }
    throw mapProviderHttpError(provider, response.status, detail, imageUrls.length > 0);
  }

  let jsonPayload: Record<string, unknown>;
  try {
    jsonPayload =
      provider === "deepseek"
        ? await readDeepSeekStream(response)
        : ((await response.json()) as Record<string, unknown>);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("DeepSeek")) throw err;
    const secs = Math.round((Date.now() - startedAt) / 1000);
    throw new Error(`接收结果时连接中断（${secs} 秒），请再试一次。`);
  }

  const rawText =
    provider === "deepseek"
      ? extractDeepSeekResponseText(jsonPayload)
      : extractOpenAIResponseText(jsonPayload);

  const extracted = extractJsonFromPaste(rawText);
  if (!extracted.ok) {
    throw new Error("模型返回的 JSON 解析失败，请重试一次。");
  }
  return extracted.data as T;
}

const CODEX_BRIDGE_DOWN =
  "连不上 Codex 本机桥。请先双击 tools/zhongfanri/启动Codex桥.command（或在终端运行 node tools/zhongfanri/codex-bridge.mjs），保持那个窗口开着，再试一次。";

async function callCodexBridge(payload: Record<string, unknown>): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${CODEX_BRIDGE_URL}/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error(CODEX_BRIDGE_DOWN);
  }
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!res.ok || !data.text) throw new Error(data.error || `Codex 本机桥返回错误（${res.status}）。`);
  return data.text;
}

export async function testAIConnection(config: AIConfig, mock = false): Promise<string> {
  if (config.provider === "codex" && !mock) {
    try {
      const res = await fetch(`${CODEX_BRIDGE_URL}/health`);
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      throw new Error(CODEX_BRIDGE_DOWN);
    }
    return "已连上 Codex 本机桥：识图、出题和批改会用你的 ChatGPT 订阅运行（每步约 1 分钟）。";
  }
  const provider = config.provider;
  const textModel = getActiveTextModel(config);
  const visionModel = getActiveVisionModel(config);
  const modelSummary = visionModel === textModel ? textModel : `识图 ${visionModel} / 出题批改 ${textModel}`;
  if (mock) {
    await mockDelay();
    return `（模拟测试）连接成功：${providerLabel(provider)}（${modelSummary}）可正常返回 JSON。`;
  }
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["ok"],
    properties: { ok: { type: "boolean" } },
  };
  await callProviderStructured<{ ok: boolean }>({
    config,
    schemaName: "Ping",
    schema,
    jsonExample: '{"ok": true}',
    systemPrompt: "You are a connectivity test endpoint. Reply with valid json.",
    userText: 'Return {"ok": true} in json.',
    maxTokens: 64,
    task: "text",
  });
  return `连接成功：${providerLabel(provider)}（${modelSummary}）可正常响应。`;
}

// ============================================================================
// Prompts derived directly from tools/zhongfanri/训练规则.md
// ============================================================================

const OCR_SYSTEM_PROMPT = `你是「每日中翻日 · N2 起步」的词表识图助手。
请按照照片从上到下、从左到右的顺序，准确识别图中出现的日语词汇。
每条词严格按「日语原形｜平假名读音｜图中指定中文词义」的格式输出，例如：
間に合う｜まにあう｜赶得上
如果多张图片中有重复词，请去重保留首次出现的一条；如果有模糊或遮挡看不清的词，请在 notes 中简短提醒用户核对。`;

/** 出题规则按句数分配：10 句 = 3/2/3/2，20 句 = 5/5/5/5 */
function buildGenerateSystemPrompt(size: SetSize): string {
  const [grammar, vocab, business, daily] = moduleRanges(size);
  const half = size / 2;
  const sceneMin = size === 10 ? "后半部分的情境尽量不重复" : "生活口语至少覆盖三种生活情境";
  return `你是「每日中翻日 · N2 起步」的命题助手，必须严格遵守以下训练规则：

## 收词与出题
- 本套固定生成 ${size} 道中文题，按四组连续编号，每题一句，标明对象或情境。严禁在中文题干或背景里泄露日语译文、目标词或语法提示，也不要写题号或模块名（界面会自己显示）。
- ${grammar.start}–${grammar.end} 题【日常语法】共 ${grammar.count} 题：每题选当天词表 1–3 个适合搭配的不同词，分别练 ${grammar.count} 个不同的实用句型（从条件、变化、原因、推测、习惯中选），中文语境让句型自然出现。
- ${vocab.start}–${vocab.end} 题【词汇口语】共 ${vocab.count} 题：每题选当天词表 1–3 个适合搭配的不同词，练朋友或熟人间的接话、解释、婉拒、追问、提议，各题功能不同。
- ${business.start}–${business.end} 题【商务日语】共 ${business.count} 题：明确客户、上司或同事，从改期、确认、汇报、致歉、协商中轮换，各题功能不同；能自然放进商务语境的当天单词也要用上。
- ${daily.start}–${daily.end} 题【生活口语】共 ${daily.count} 题：从购物、约饭、出行、家务、人际互动中轮换，避免与前面同义；每题先在「背景」写出简短中文对话背景（在哪里、和谁、刚发生了什么或对方说了什么），再在「中文」单列你想说的一句话（只写你要说的话本身）。${sceneMin}。
- 【尽量多用当天单词】整套要用上尽可能多的不同单词：词表不超过 ${size * 2} 个词时争取全部用上，超过时至少用上 ${size * 2} 个。每题优先安排 2–3 个能自然搭配的词，还有没用过的词时不要重复选词；先通盘分配单词再写句子。
- 词号从 1 开始指向当天词表，每题最多 3 个，只填译文里真正会用到的词。前 ${half} 题至少 1 个；后 ${half} 题也尽量用，实在放不进去才填空数组 []。句子必须自然，不要为了凑词写生硬的话。
- 等级 1–5 尺度：1 单一意图短句；2 带理由或条件的常用句；3 N2 起步的自然复句与场景语气；4 加入隐含意图或委婉协商；5 复杂立场、语气分寸与简洁表达。

## 情境题与双重归档
- 所有 ${size} 题都必须提供「情境」（一个主类，优先复用：交通出行、餐饮购物、居家邻里、朋友邀约、预约改期、职场协作、客户沟通）和「背景」（中文，标明关系、场合，不重复题干）。
- **所有 ${size} 题都必须填写「考点」**：用简短中文写清本题核心句型或语法表达，例如「～ば（条件）」「～ようになる（变化）」「お～いただけますか（请求）」「～てしまう（遗憾）」。`;
}

const GRADE_SYSTEM_PROMPT = `你是「每日中翻日 · N2 起步」的批改老师，必须严格遵守以下批改与反馈规则：
- 评分标准（满分 5 分，整数 0–5）：意思准确 2 分、语法搭配 2 分、自然度与语域 1 分。
- 允许同义自然译法：如果没用目标词但译得准确自然，不扣分，在理由中顺带补充目标词表达即可。
- 正确自然的答案直接给 5 分并简短认可，错因为空数组 []。
- 若学习者明确放弃或留空，计 0 分，错因记 ["未作答"]，给出自然参考译文（订正）。
- 错因必须使用具体一致的中文短标签，例如："助词搭配"、"请求时敬语过重"、"自他动词混淆"、"条件句选择"、"时态与体"。
- 每题必须返回「关键词」数组（1–3 个）：从「订正」译文中挑出最值得记住的单词，格式与词表相同，为「原形｜读音｜词义」（例如 "間に合う｜まにあう｜赶得上"）；有目标词的题可与目标词重复。
- 每题按三个部分写反馈（都用中文，日语部分用日文，难读汉字在括号里注假名；不要用 Markdown 记号）：
  · 「理由」批改：对照学习者的答案指出哪里错，错处写成「错误片段 → 正确写法」，并说明扣分（意思/语法搭配/自然度）。满分题只写一句简短认可；分数越低写得越具体（2–4 句）。
  · 「口语」地道说法：这句话在这个场景里日本人口头最自然的说法，必要时给更随意或更礼貌的另一版，并点明语气差别（句末助词、缩约形、敬语程度等）。满分题也要写，作为进阶。
  · 「要点」要记住的：先写本题核心句型（接续＋意思＋1 个新例句，日文后附中文），换行后写 1–2 个关键单词的用法或易混点（搭配、助词、近义词区别）。题目已给出的词义和考点名称不要原样重复，只补充用法；学习者用错的词优先讲。
- 不评价发音。`;

const ADVICE_SYSTEM_PROMPT = `你是「每日中翻日 · N2 起步」的复盘教练。
根据本套全部题目的得分、错因频次和原句，给出 1–3 条具体的复盘建议。
每条建议必须包含：1) 针对的问题或进阶点；2) 一个可立即跟读的自然日语例句；3) 明天的具体练习动作。
如果接近满分或满分，则给语域分寸或更地道口语的进阶建议。只凭文字不评价发音。`;

// ============================================================================
// Mock AI helpers (?mockai) — zero network, zero key needed
// ============================================================================

const mockDelay = () =>
  new Promise<void>((r) =>
    setTimeout(r, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 320),
  );

export const MOCK_WORDS: string[] = [
  "間に合う｜まにあう｜赶得上",
  "片付ける｜かたづける｜收拾整理",
  "慣れる｜なれる｜习惯",
  "断る｜ことわる｜拒绝",
  "誘う｜さそう｜邀请",
  "確かめる｜たしかめる｜确认核实",
  "迷う｜まよう｜犹豫、迷路",
  "届く｜とどく｜送达、寄到",
  "預ける｜あずける｜寄存、托付",
  "見直す｜みなおす｜重新审视",
  "申し込む｜もうしこむ｜申请、报名",
  "気にする｜きにする｜在意、介意",
];

/** 10 句模拟套题取自 20 句样例的题号（3/2/3/2） */
const MOCK_PICK_10 = [1, 2, 3, 6, 7, 11, 12, 13, 16, 17];

const mockSourceNum = (num: number, size: SetSize) => (size === 10 ? MOCK_PICK_10[num - 1] ?? num : num);

function buildMockQuestions(words: string[], size: SetSize): LocalQuestion[] {
  const all = buildMockQuestions20(words);
  return size === 10 ? MOCK_PICK_10.map((n) => all[n - 1]) : all;
}

function buildMockQuestions20(words: string[]): LocalQuestion[] {
  const n = Math.max(1, words.length);
  const w = (i: number) => [((i - 1) % n) + 1];
  return [
    { 中文: "现在跑过去的话，应该还赶得上末班车吧？", 词号: w(1), 考点: "～ば／～よね（条件与推测）", 情境: "交通出行", 背景: "下班聚餐后，和同事一起往车站赶。" },
    { 中文: "自从把书桌收拾干净以后，晚上看书专注多了。", 词号: w(2), 考点: "～てから／～ようになる（变化）", 情境: "居家邻里", 背景: "和朋友聊天，说起最近整理房间的变化。" },
    { 中文: "刚来东京那会儿听不懂电车广播，现在已经慢慢习惯了。", 词号: w(3), 考点: "～たばかり／～てくる（渐进变化）", 情境: "交通出行", 背景: "和来访的老同学聊起在日本生活的近况。" },
    { 中文: "因为临时要加班，我只好婉拒了朋友周末的聚会。", 词号: w(4), 考点: "～から／～しかない（原因与无奈）", 情境: "朋友邀约", 背景: "周五傍晚，跟室友解释周末不出门的原因。" },
    { 中文: "每次出门前，我都会再确认一遍窗户有没有关好。", 词号: w(6), 考点: "～ようにしている（习惯）", 情境: "居家邻里", 背景: "玄关换鞋时，随口和同住的家人说。" },
    { 中文: "对了，下周六去镰仓看海，你要不要也一起？", 词号: w(5), 考点: "よかったら～ない？（口语邀请）", 情境: "朋友邀约", 背景: "午休喝咖啡时，向关系不错的同事发出邀请。" },
    { 中文: "其实我一直在犹豫，要不要趁打折把这双鞋买下来。", 词号: w(7), 考点: "～ようかどうか（犹豫抉择）", 情境: "餐饮购物", 背景: "和朋友逛街，站在鞋店橱窗前。" },
    { 中文: "不好意思，你上次寄的包裹好像还没送到。", 词号: w(8), 考点: "～みたいなんだ（委婉追问）", 情境: "居家邻里", 背景: "在群里礼貌地问朋友快递进度。" },
    { 中文: "行李太重的话，先寄存在车站的储物柜里吧？", 词号: w(9), 考点: "～なら／～ようか（提议）", 情境: "交通出行", 背景: "刚出新干线检票口，对提着大箱子的朋友说。" },
    { 中文: "那点小事你别往心里去啦，下次注意就好。", 词号: w(12), 考点: "～ないでよ（口语安慰）", 情境: "朋友邀约", 背景: "朋友因为记错集合时间一直道歉。" },
    { 中文: "关于明天的线上会议，方便改到后天下午两点吗？", 词号: [], 考点: "～ていただけますでしょうか（商务改期）", 情境: "预约改期", 背景: "给合作方负责人发邮件或打电话商量改期。" },
    { 中文: "附件里的报价单已经更新，烦请您查收确认。", 词号: [], 考点: "ご確認のほどよろしくお願いいたします（书面确认）", 情境: "客户沟通", 背景: "修改完客户需求的报价后，发送跟进消息。" },
    { 中文: "刚才的调查数据已经整理完毕，稍后我向您汇报重点。", 词号: [], 考点: "～いたしましたので（商务汇报）", 情境: "职场协作", 背景: "在工位旁向直属上司口头同步进度。" },
    { 中文: "由于我方核对疏漏导致延迟回复，实在非常抱歉。", 词号: [], 考点: "～により／誠に申し訳ございません（商务致歉）", 情境: "客户沟通", 背景: "漏看客户邮件半天后，致电表达歉意。" },
    { 中文: "如果预算有难度，我们也可以先从第一期范围开始推进。", 词号: [], 考点: "～ようでしたら／～ことも可能です（委婉协商）", 情境: "客户沟通", 背景: "提案会上，客户表示整体费用超出预期。" },
    { 中文: "不用加热了，麻烦直接给我一双筷子就好。", 词号: [], 考点: "～は大丈夫です／～をいただけますか（点单）", 情境: "餐饮购物", 背景: "在便利店买便当结账，店员问要不要加热。" },
    { 中文: "这家店的拉面汤头很清爽，下次再带同事来吃吧。", 词号: [], 考点: "～てて／～てこよう（日常闲聊）", 情境: "餐饮购物", 背景: "和朋友在公司附近的新拉面店吃完走出来。" },
    { 中文: "请问去新宿方向是在三号站台乘车吗？", 词号: [], 考点: "～ばいいですか（出行确认）", 情境: "交通出行", 背景: "在换乘通道里，向站务员快速确认站台。" },
    { 中文: "阳台上的衣服好像快干了，趁天黑前收进来吧。", 词号: [], 考点: "～そうだから／～前に（家务沟通）", 情境: "居家邻里", 背景: "傍晚起风了，在客厅提醒同住的家人。" },
    { 中文: "谢谢你特意送我到车站，路上小心，回去早点休息。", 词号: [], 考点: "わざわざ～てくれてありがとう（道别致谢）", 情境: "朋友邀约", 背景: "聚餐结束后，朋友一直把你送到检票口。" },
  ];
}

const MOCK_KEYWORDS: Record<number, string[]> = {
  1: ["終電｜しゅうでん｜末班车", "間に合う｜まにあう｜赶得上"],
  2: ["片付ける｜かたづける｜收拾整理", "集中｜しゅうちゅう｜专注"],
  3: ["アナウンス｜あなうんす｜广播", "慣れる｜なれる｜习惯"],
  4: ["急に｜きゅうに｜临时、突然", "断る｜ことわる｜拒绝"],
  5: ["出かける｜でかける｜出门", "確かめる｜たしかめる｜确认"],
  6: ["誘う｜さそう｜邀请", "一緒｜いっしょ｜一起"],
  7: ["セール｜せーる｜打折促销", "迷う｜まよう｜犹豫"],
  8: ["荷物｜にもつ｜包裹、行李", "届く｜とどく｜送达"],
  9: ["ロッカー｜ろっかー｜储物柜", "預ける｜あずける｜寄存"],
  10: ["気にする｜きにする｜在意", "気をつける｜きをつける｜注意"],
  11: ["変更｜へんこう｜变更、改期", "明後日｜あさって｜后天"],
  12: ["添付｜てんぷ｜附件", "見積書｜みつもりしょ｜报价单"],
  13: ["調査｜ちょうさ｜调查", "要点｜ようてん｜重点"],
  14: ["確認漏れ｜かくにんもれ｜核对疏漏", "返信｜へんしん｜回复"],
  15: ["予算｜よさん｜预算", "範囲｜はんい｜范围"],
  16: ["温め｜あたため｜加热", "一膳｜いちぜん｜一双（筷子）"],
  17: ["あっさり｜あっさり｜清爽", "同僚｜どうりょう｜同事"],
  18: ["方面｜ほうめん｜方向", "番線｜ばんせん｜站台号"],
  19: ["洗濯物｜せんたくもの｜洗好的衣物", "取り込む｜とりこむ｜收进屋"],
  20: ["わざわざ｜わざわざ｜特意", "見送る｜みおくる｜送行"],
};

const MOCK_CORRECTIONS: Record<number, string> = {
  1: "今から走れば、終電に間に合うよね？",
  2: "机をきれいに片付けてから、夜の読書にずっと集中できるようになった。",
  3: "東京に来たばかりの頃は電車のアナウンスが聞き取れなかったけど、今はもう慣れてきた。",
  4: "急に仕事が入ったから、週末の集まりは断るしかなかったんだ。",
  5: "出かける前にいつも窓が閉まっているか確かめるようにしている。",
  6: "そういえば、来週の土曜日、鎌倉に海を見に行くんだけど、よかったら一緒に行かない？",
  7: "セールだし、この靴を買おうかどうかずっと迷ってるんだよね。",
  8: "ごめん、この前送ってくれた荷物、まだ届いてないみたいなんだ。",
  9: "荷物が重いなら、先に駅のロッカーに預けようか。",
  10: "そんな小さいこと気にしないでよ、次から気をつければいいんだから。",
  11: "明日のオンライン会議ですが、明後日の午後二時に変更していただけますでしょうか。",
  12: "添付のお見積書を更新いたしましたので、ご確認のほどよろしくお願いいたします。",
  13: "先ほどの調査データの整理が終わりましたので、後ほど要点を報告いたします。",
  14: "弊社の確認漏れにより返信が遅れまして、誠に申し訳ございません。",
  15: "ご予算の調整が難しいようでしたら、まずは第一期の範囲から進めることも可能です。",
  16: "温めは大丈夫です。お箸を一膳いただけますか。",
  17: "ここのラーメン、スープがあっさりしてておいしいね。今度同僚も連れてこよう。",
  18: "すみません、新宿方面は三番線から乗ればいいですか。",
  19: "ベランダの洗濯物、もう乾きそうだから暗くなる前に取り込もうか。",
  20: "わざわざ駅まで送ってくれてありがとう。気をつけて帰って、ゆっくり休んでね。",
};

// ============================================================================
// Public API functions
// ============================================================================

export async function recognizeVocabFromImages(
  config: AIConfig,
  dataUrls: string[],
  mock = false,
): Promise<OcrResult> {
  if (mock) {
    await mockDelay();
    const model = getActiveVisionModel(config).toLowerCase();
    if (config.provider === "deepseek" && model.includes("pro")) {
      throw new VisionUnsupportedError();
    }
    return {
      words: [...MOCK_WORDS],
      notes: `（${providerLabel(config.provider)} 模拟识图 · ${getActiveVisionModel(config)}）已从照片整理出 12 个示例词汇，可直接增删修改后出题。`,
    };
  }

  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["words", "notes"],
    properties: {
      words: {
        type: "array",
        items: { type: "string" },
        description: "按顺序识别的词条数组，每条格式为 原形｜读音｜中文词义",
      },
      notes: {
        type: "string",
        description: "如有模糊、重复或需用户核对的项目在此说明；没有则为空字符串",
      },
    },
  };

  return callProviderStructured<OcrResult>({
    config,
    schemaName: "VocabOCR",
    schema,
    jsonExample: '{"words": ["間に合う｜まにあう｜赶得上"], "notes": ""}',
    systemPrompt: OCR_SYSTEM_PROMPT,
    userText: `请识别这 ${dataUrls.length} 张词表照片中的日语词汇，按顺序输出「原形｜读音｜词义」，以 JSON 格式返回。`,
    imageUrls: dataUrls,
    maxTokens: 2048,
  });
}

export async function generateQuestionSet(
  config: AIConfig,
  words: string[],
  levels: [number, number, number, number],
  topErrors: Array<[string, number]>,
  existingScenes: string[],
  size: SetSize,
  mock = false,
): Promise<LocalRecordFile> {
  if (mock) {
    await mockDelay();
    return {
      词表: words,
      等级: levels,
      题目: buildMockQuestions(words, size),
      建议: [],
    };
  }

  const numberedWords = words.map((w, i) => `${i + 1}. ${w}`).join("\n");
  const errSummary =
    topErrors.length > 0
      ? topErrors.map(([tag, c]) => `${tag}(${c}次)`).join("、")
      : "暂无历史错因";
  const sceneHint = existingScenes.length > 0 ? existingScenes.join("、") : "交通出行、餐饮购物、居家邻里、朋友邀约、预约改期、职场协作、客户沟通";

  const userText = `当天词表（共 ${words.length} 词，1-based 编号）：
${numberedWords}

当前四组等级（日常语法、词汇口语、商务日语、生活口语）：[${levels.join(", ")}]
近期高频错因：${errSummary}
已有情境主类（优先复用）：${sceneHint}

请严格生成一套 ${size} 题中翻日练习，${size} 题全部必须填写「考点」，并尽量多用上面的单词，只返回合法 JSON。`;

  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["题目"],
    properties: {
      题目: {
        type: "array",
        minItems: size,
        maxItems: size,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["中文", "词号", "考点", "情境", "背景"],
          properties: {
            中文: { type: "string" },
            词号: { type: "array", items: { type: "integer" } },
            考点: { type: "string" },
            情境: { type: "string" },
            背景: { type: "string" },
          },
        },
      },
    },
  };

  const result = await callProviderStructured<{ 题目: LocalQuestion[] }>({
    config,
    thinking: true,
    schemaName: `NihongoSet${size}`,
    schema,
    jsonExample:
      '{"题目": [{"中文": "现在跑过去的话，应该还赶得上末班车吧？", "词号": [1], "考点": "～ば／～よね（条件与推测）", "情境": "交通出行", "背景": "下班聚餐后，和同事一起往车站赶。"}]}',
    systemPrompt: buildGenerateSystemPrompt(size),
    userText,
    maxTokens: 8192,
  });

  // 先核对句数，再整理格式，免得多出或缺少的题被悄悄截掉
  const items = Array.isArray(result.题目) ? result.题目 : [];
  if (items.length !== size) {
    throw new Error(`这次应出 ${size} 题，模型返回了 ${items.length} 题，请再试一次。`);
  }
  return buildExportableRecord({ 词表: words, 等级: levels, 题目: items, 建议: [] });
}

export interface HandwritingResult {
  answers: Array<{ num: number; 答案: string }>;
  notes: string;
}

/** 识别手写答卷：按题号把手写日语原样转写出来（不纠错），交给后续批改 */
export async function recognizeHandwrittenAnswers(
  config: AIConfig,
  dataUrls: string[],
  questions: Array<{ num: number; 中文: string }>,
  mock = false,
): Promise<HandwritingResult> {
  if (mock) {
    await mockDelay();
    return {
      answers: questions.map(({ num }) => ({ num, 答案: num % 7 === 0 ? "" : MOCK_CORRECTIONS[mockSourceNum(num, setSizeOf(questions.length))] ?? "テスト回答です。" })),
      notes: `（模拟识别）第 ${questions.length === 10 ? "7" : "7、14"} 题没有找到答案。`,
    };
  }
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["answers", "notes"],
    properties: {
      answers: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["num", "答案"],
          properties: {
            num: { type: "integer", description: `题号 1-${questions.length}` },
            答案: { type: "string", description: "该题手写日语的逐字转写；找不到则为空字符串" },
          },
        },
      },
      notes: { type: "string", description: "看不清、缺题或题号对不上的说明；没有则为空字符串" },
    },
  };
  // 不把中文题目给模型，免得它按「正确答案」去脑补、纠正手写内容
  const list = questions.map((q) => q.num).join("、");
  return callProviderStructured<HandwritingResult>({
    config,
    schemaName: "HandwrittenAnswers",
    schema,
    jsonExample: '{"answers": [{"num": 1, "答案": "今から走れば、終電に間に合うよね？"}], "notes": ""}',
    systemPrompt: `你是日语手写答卷的转写员。照片里是学习者手写的中译日答案，通常每题前写着题号。
规则：
1. 你是 OCR，不是老师。逐字照抄纸上实际写的字形：写成「会う」就输出「会う」，即使正确写法是「合う」；错字、同音错字、错误的假名、语法错误、漏写的标点都原样保留，不要改正，不要补全，不要按你认为「应该」的写法输出。这些答案接下来要被批改，你改了就等于替学习者作弊。
2. 按题号对应；如果没写题号，按书写顺序依次对应第 1、2、3… 题，并在 notes 里说明。
3. 涂改过的部分只转写最终保留的内容。看不清的字用「？」代替，并在 notes 里写明题号。
4. 照片里找不到的题，答案留空字符串，并在 notes 里列出题号。
5. ${questions.length} 题都要出现在 answers 里。`,
    userText: `本套共 ${questions.length} 题，题号为：${list}。\n请逐字照抄这 ${dataUrls.length} 张手写答卷照片（保留所有错字），以 JSON 格式返回。`,
    imageUrls: dataUrls,
    task: "vision",
    maxTokens: 4096,
  });
}

export async function gradeQuestions(
  config: AIConfig,
  record: LocalRecordFile,
  submissions: Array<{ num: number; answer: string }>,
  mock = false,
): Promise<GradeItemResult[]> {
  if (mock) {
    await mockDelay();
    return submissions.map(({ num, answer }) => {
      const trimmed = answer.trim();
      const src = mockSourceNum(num, setSizeOf(record.题目.length));
      const ref = MOCK_CORRECTIONS[src] ?? "自然な日本語の表現で確認してみましょう。";
      const kws = MOCK_KEYWORDS[src] ?? [];
      if (!trimmed) {
        return {
          num,
          分数: 0,
          错因: ["未作答"],
          订正: ref,
          理由: "（模拟批改）本题未填写译文，可先朗读参考译文感受句末语气。", 口语: "（模拟）口头可以说得更随意一些，比如省略「は」。", 要点: "（模拟）句型：动词て形＋もらえる？，向熟人请求。例：「ちょっと手伝ってもらえる？」\n間に合う：对象用「に」。",
          关键词: kws,
        };
      }
      if (trimmed.length < 10) {
        return {
          num,
          分数: 3,
          错因: ["表达偏简略", "语域衔接"],
          订正: ref,
          理由: "（模拟批改）核心意思已传达，但句尾语气与场景分寸可以再补完整一些。", 口语: "（模拟）口头可以说得更随意一些，比如省略「は」。", 要点: "（模拟）句型：动词て形＋もらえる？，向熟人请求。例：「ちょっと手伝ってもらえる？」\n間に合う：对象用「に」。",
          关键词: kws,
        };
      }
      return {
        num,
        分数: 5,
        错因: [],
        订正: ref,
        理由: "（模拟批改）意思完整、搭配自然，语域符合当前对话关系。", 口语: "（模拟）口头可以说得更随意一些，比如省略「は」。", 要点: "（模拟）句型：动词て形＋もらえる？，向熟人请求。例：「ちょっと手伝ってもらえる？」\n間に合う：对象用「に」。",
        关键词: kws,
      };
    });
  }

  const lines = submissions
    .map(({ num, answer }) => {
      const q = record.题目[num - 1];
      const targetWords = (q.词号 ?? [])
        .map((id) => record.词表[id - 1])
        .filter(Boolean)
        .join("；");
      return `【第 ${num} 题 · ${moduleForNum(num, setSizeOf(record.题目.length))}】
情境：${q.情境}
背景：${q.背景 || "无"}
中文：${q.中文}
考点：${q.考点 || "无"}
目标词：${targetWords || "无"}
学习者答案：${answer.trim() || "（未作答 / 放弃）"}`;
    })
    .join("\n\n");

  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["results"],
    properties: {
      results: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["num", "分数", "错因", "订正", "理由", "口语", "要点", "关键词"],
          properties: {
            num: { type: "integer" },
            分数: { type: "integer", minimum: 0, maximum: 5 },
            错因: { type: "array", items: { type: "string" } },
            订正: { type: "string" },
            理由: { type: "string" },
            口语: { type: "string" },
            要点: { type: "string" },
            关键词: {
              type: "array",
              items: { type: "string" },
              description: "订正译文中值得记的 1–3 个单词，格式：原形｜读音｜词义",
            },
          },
        },
      },
    },
  };

  const res = await callProviderStructured<{ results: GradeItemResult[] }>({
    config,
    thinking: true,
    schemaName: "NihongoGrading",
    schema,
    jsonExample:
      '{"results": [{"num": 1, "分数": 5, "错因": [], "订正": "今から走れば、終電に間に合うよね？", "理由": "意思准确，「間に合う」用得对；句末「よね」向朋友确认，语气自然。", "口语": "朋友间口头更常说「今から走ったら終電間に合うよね？」，「走れば」换成「走ったら」更随意。", "要点": "句型「〜ば」：动词假定形＋ば，满足前项就能实现后项。例：「早く出れば、座れるよ。」（早点出门就有座。）\\n間に合う：对象用「に」——「終電に間に合う」；「間に合わせる」是“凑合、赶出来”，别混。", "关键词": ["終電｜しゅうでん｜末班车", "間に合う｜まにあう｜赶得上"]}]}',
    systemPrompt: GRADE_SYSTEM_PROMPT,
    userText: `请逐题批改以下作答，并只输出合法 JSON：\n\n${lines}`,
    maxTokens: 8192,
  });
  const checked = validateGradingJson(res);
  if (!checked.ok) {
    throw new Error(checked.errors.join(" "));
  }
  return checked.data.results;
}

export interface ValidationSuccess<T> {
  ok: true;
  data: T;
}

export interface ValidationFailure {
  ok: false;
  errors: string[];
}

export type ValidationResult<T> = ValidationSuccess<T> | ValidationFailure;

export interface ParsedGradingPayload {
  results: GradeItemResult[];
  advice: string[];
}

/**
 * Extracts a JSON value from pasted ChatGPT output (tolerates markdown fences and surrounding prose).
 */
export function extractJsonFromPaste(raw: string): ValidationResult<unknown> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, errors: ["请先粘贴 ChatGPT 返回的 JSON 内容。"] };
  }

  const candidates: string[] = [];
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    if (match[1]?.trim()) candidates.push(match[1].trim());
  }
  candidates.push(trimmed);

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }

  for (const candidate of candidates) {
    try {
      return { ok: true, data: JSON.parse(candidate) };
    } catch {
      // try next candidate
    }
  }

  return {
    ok: false,
    errors: ["未能解析 JSON，请确认已完整复制 ChatGPT 输出的 JSON 代码块（检查括号与引号是否完整）。"],
  };
}

/**
 * Validates a 10- or 20-question set JSON strictly against `tools/zhongfanri/训练规则.md` and `进度.py`.
 * Shared by both ChatGPT relay mode, JSON import, and OpenAI API mode.
 */
export function validateQuestionSetJson(
  raw: unknown,
  fallbackLevels: [number, number, number, number] = [3, 3, 3, 3],
): ValidationResult<LocalRecordFile> {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, errors: ["顶层必须是 JSON 对象，包含「词表」「等级」「题目」「建议」字段。"] };
  }

  const obj = raw as Record<string, unknown>;

  if (!Array.isArray(obj.词表) || obj.词表.length === 0) {
    errors.push("缺少非空的「词表」数组（每项格式为：原形｜读音｜词义）。");
  }
  const words: string[] = Array.isArray(obj.词表)
    ? obj.词表.map((w) => (typeof w === "string" ? w.trim() : "")).filter(Boolean)
    : [];
  if (Array.isArray(obj.词表) && obj.词表.length > 0 && words.length === 0) {
    errors.push("「词表」中的条目必须为非空字符串。");
  }

  let levels: [number, number, number, number] = [...fallbackLevels] as [number, number, number, number];
  if (obj.等级 !== undefined) {
    if (
      !Array.isArray(obj.等级) ||
      obj.等级.length !== 4 ||
      obj.等级.some((n) => typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 5)
    ) {
      errors.push("「等级」必须是包含 4 个 1–5 整数的数组，例如 [3, 3, 3, 3]。");
    } else {
      levels = [obj.等级[0], obj.等级[1], obj.等级[2], obj.等级[3]];
    }
  }

  if (!Array.isArray(obj.题目)) {
    errors.push("缺少「题目」数组。");
    return { ok: false, errors };
  }

  if (!isValidSetLength(obj.题目.length)) {
    return { ok: false, errors: [...errors, `「题目」必须是 10 题或 20 题，当前共有 ${obj.题目.length} 题。`] };
  }
  const size = setSizeOf(obj.题目.length);
  const half = size / 2;

  const questions: LocalQuestion[] = [];
  obj.题目.forEach((item, idx) => {
    const num = idx + 1;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`第 ${num} 题格式不是对象。`);
      return;
    }
    const q = item as Record<string, unknown>;
    const cn = typeof q.中文 === "string" ? q.中文.trim() : "";
    const scene = typeof q.情境 === "string" ? q.情境.trim() : "";
    const bg = typeof q.背景 === "string" ? q.背景.trim() : "";
    const topic = typeof q.考点 === "string" ? q.考点.trim() : "";

    if (!cn) errors.push(`第 ${num} 题缺少「中文」题干。`);
    if (!topic) errors.push(`第 ${num} 题缺少「考点」（需写清句型或表达，如 ～ば（条件））。`);
    if (!scene) errors.push(`第 ${num} 题缺少「情境」主类。`);
    if (!bg) errors.push(`第 ${num} 题缺少「背景」说明。`);

    const ids = q.词号;
    if (!Array.isArray(ids)) {
      errors.push(`第 ${num} 题缺少「词号」数组。`);
    } else {
      // 前一半至少用 1 个词；后一半可以不用
      const min = idx < half ? 1 : 0;
      if (ids.length < min || ids.length > 3) {
        errors.push(`第 ${num} 题的「词号」需包含 ${min}–3 个词表序号，当前为 ${ids.length} 个。`);
      } else if (
        words.length > 0 &&
        ids.some((id) => typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > words.length)
      ) {
        errors.push(`第 ${num} 题的「词号」超出词表范围（有效范围 1–${words.length}）。`);
      }
    }

    const built: LocalQuestion = {
      中文: cn,
      词号: Array.isArray(ids) ? (ids as number[]) : [],
      考点: topic,
      情境: scene,
      背景: bg,
    };

    if (Array.isArray(q.关键词)) {
      const kws = q.关键词
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .map((x) => x.trim());
      if (kws.length > 0) built.关键词 = kws;
    }

    if (typeof q.分数 === "number") {
      if (!Number.isFinite(q.分数) || q.分数 < 0 || q.分数 > 5) {
        errors.push(`第 ${num} 题的「分数」需在 0–5 之间。`);
      } else {
        built.分数 = Math.round(q.分数);
        built.答案 = typeof q.答案 === "string" && q.答案.trim() ? q.答案.trim() : "（放弃）";
        built.错因 = Array.isArray(q.错因)
          ? q.错因.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          : [];
        built.订正 = typeof q.订正 === "string" ? q.订正.trim() : "";
        if (typeof q.理由 === "string" && q.理由.trim()) built.理由 = q.理由.trim();
        for (const k of ["口语", "句型", "单词", "要点"] as const) {
          const v = (q as Record<string, unknown>)[k];
          if (typeof v === "string" && v.trim()) built[k] = v.trim();
        }
      }
    }

    if (Array.isArray(q.重答) && q.重答.length > 0) {
      built.重答 = q.重答 as RetryEntry[];
    }

    questions.push(built);
  });

  if (errors.length > 0) {
    return { ok: false, errors: errors.slice(0, 8) };
  }

  const advice = Array.isArray(obj.建议)
    ? obj.建议.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    : [];

  return {
    ok: true,
    data: {
      词表: words,
      等级: levels,
      题目: questions,
      建议: advice,
    },
  };
}

/**
 * Validates pasted or API-returned grading JSON.
 */
export function validateGradingJson(raw: unknown): ValidationResult<ParsedGradingPayload> {
  const errors: string[] = [];
  let list: unknown[] | null = null;
  let advice: string[] = [];

  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.results)) list = obj.results;
    else if (Array.isArray(obj.批改)) list = obj.批改;
    else if (Array.isArray(obj.题目)) list = obj.题目;
    else if (typeof obj.num === "number" || typeof obj.题号 === "number") list = [obj];

    if (Array.isArray(obj.建议)) {
      advice = obj.建议.filter((x): x is string => typeof x === "string" && x.trim().length > 0);
    }
  }

  if (!list || list.length === 0) {
    return {
      ok: false,
      errors: ["未找到批改结果数组，请确认 JSON 包含 \"results\": [ ... ]（含 num、分数、错因、订正、理由）。"],
    };
  }

  const parsed: GradeItemResult[] = [];
  list.forEach((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      errors.push(`第 ${idx + 1} 条批改项格式不是对象。`);
      return;
    }
    const r = item as Record<string, unknown>;
    const numVal = typeof r.num === "number" ? r.num : typeof r.题号 === "number" ? r.题号 : NaN;
    const scoreVal = typeof r.分数 === "number" ? r.分数 : NaN;
    const correction = typeof r.订正 === "string" ? r.订正.trim() : "";
    const reason = typeof r.理由 === "string" ? r.理由.trim() : "";
    const extra: Pick<GradeItemResult, "口语" | "句型" | "单词" | "要点"> = {};
    for (const k of ["口语", "句型", "单词", "要点"] as const) {
      if (typeof r[k] === "string" && (r[k] as string).trim()) extra[k] = (r[k] as string).trim();
    }
    const tags = Array.isArray(r.错因)
      ? r.错因.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
    const keywords = Array.isArray(r.关键词)
      ? r.关键词.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
      : undefined;

    if (!Number.isInteger(numVal) || numVal < 1 || numVal > 20) {
      errors.push(`第 ${idx + 1} 条缺少有效题号 num（应为 1–20 的整数）。`);
    }
    if (!Number.isFinite(scoreVal) || scoreVal < 0 || scoreVal > 5) {
      errors.push(`第 ${Number.isInteger(numVal) ? numVal : idx + 1} 题缺少有效「分数」（0–5 整数）。`);
    }
    if (!correction) {
      errors.push(`第 ${Number.isInteger(numVal) ? numVal : idx + 1} 题缺少「订正」（自然日语参考译文）。`);
    }

    parsed.push({
      num: numVal,
      分数: Math.round(scoreVal),
      错因: tags,
      订正: correction,
      理由: reason,
      ...extra,
      ...(keywords && keywords.length > 0 ? { 关键词: keywords } : {}),
    });
  });

  if (errors.length > 0) {
    return { ok: false, errors: errors.slice(0, 8) };
  }

  return { ok: true, data: { results: parsed, advice } };
}

/**
 * Builds the copy-paste prompt for ChatGPT relay mode (photo -> 10- or 20-question JSON).
 */
export function buildGenerateRelayPrompt(
  levels: [number, number, number, number],
  topErrors: Array<[string, number]>,
  existingScenes: string[],
  size: SetSize,
  photoCount = 0,
): string {
  const errText =
    topErrors.length > 0 ? topErrors.map(([t, c]) => `${t}(${c}次)`).join("、") : "暂无";
  const sceneText =
    existingScenes.length > 0
      ? existingScenes.join("、")
      : "交通出行、餐饮购物、居家邻里、朋友邀约、预约改期、职场协作、客户沟通";
  const photoLine =
    photoCount > 0
      ? `我已附上 ${photoCount} 张词表照片，请按照片顺序识别「日语原形｜平假名读音｜图中词义」填入「词表」，去重后直接出 ${size} 题。`
      : `我将随本消息附上词表照片，请按照片顺序识别「日语原形｜平假名读音｜图中词义」填入「词表」，去重后直接出 ${size} 题。`;

  return `${buildGenerateSystemPrompt(size)}

## 本次参数
- ${photoLine}
- 当前四组等级（日常语法、词汇口语、商务日语、生活口语）：[${levels.join(", ")}]
- 近期高频错因：${errText}
- 优先复用的情境主类：${sceneText}

## 输出要求（严格遵守）
请只输出**一个合法的 JSON 代码块**，不要附加任何多余解释文字；不要预先填写答案、分数、错因或订正。结构如下：

\`\`\`json
{
  "词表": ["間に合う｜まにあう｜赶得上"],
  "等级": [${levels.join(", ")}],
  "题目": [
    {
      "中文": "现在跑过去的话，应该还赶得上末班车吧？",
      "词号": [1],
      "考点": "～ば／～よね（条件与推测）",
      "情境": "交通出行",
      "背景": "下班聚餐后，和同事一起往车站赶。"
    }
  ],
  "建议": []
}
\`\`\`

请再次确认：题目正好 ${size} 题；「词号」是 1-based 有效词表序号，每题最多 3 个，1–${size / 2} 题至少 1 个；整套已经用上尽可能多的不同单词；**${size} 题全部必须填写「考点」**（简短中文写清句型或表达，如 ～ば（条件）、お～いただけますか（请求））；每题都具备「中文」「情境」「背景」，且题干与背景中不泄露任何日语译文。`;
}

/**
 * Builds the copy-paste prompt for ChatGPT relay mode (answers -> grading JSON).
 */
export function buildGradeRelayPrompt(
  record: LocalRecordFile,
  submissions: Array<{ num: number; answer: string }>,
  willCompleteSet: boolean,
): string {
  const itemsText = submissions
    .map(({ num, answer }) => {
      const q = record.题目[num - 1];
      const targetWords = (q.词号 ?? [])
        .map((id) => record.词表[id - 1])
        .filter(Boolean)
        .join("；");
      return `【第 ${num} 题 · ${moduleForNum(num, setSizeOf(record.题目.length))}】
情境：${q.情境}
背景：${q.背景 || "无"}
中文：${q.中文}
考点：${q.考点 || "无"}
目标词：${targetWords || "无"}
我的答案：${answer.trim() || "（未作答 / 放弃）"}`;
    })
    .join("\n\n");

  const adviceNote = willCompleteSet
    ? "本次批改后整套题目将全部完成，请在 JSON 的「建议」数组中给出 1–3 条针对性复盘建议（每条包含可立即跟读的日语例句和明天的练习动作）。"
    : "本次仅批改部分题目，「建议」数组留空 [] 即可。";

  return `${GRADE_SYSTEM_PROMPT}

${adviceNote}

请逐题批改以下作答，并只输出**一个合法的 JSON 代码块**（不要附加其他文字）：

\`\`\`json
{
  "results": [
    {
      "num": 1,
      "分数": 5,
      "错因": [],
      "订正": "今から走れば、終電に間に合うよね？",
      "理由": "意思准确、搭配自然，语域贴合同事间对话。",
      "口语": "口头更常说「今から走ったら終電間に合うよね？」。",
      "要点": "句型「〜ば」：动词假定形＋ば，满足前项即可实现后项。例：「早く出れば、座れるよ。」\\n間に合う：对象用「に」；「間に合わせる」是“凑合、赶出来”，别混。",
      "关键词": ["終電｜しゅうでん｜末班车", "間に合う｜まにあう｜赶得上"]
    }
  ],
  "建议": []
}
\`\`\`

以下是待批改题目与我的答案：

${itemsText}`;
}

export function buildMockRelaySetJson(levels: [number, number, number, number], size: SetSize): string {
  return JSON.stringify(
    {
      词表: [...MOCK_WORDS],
      等级: levels,
      题目: buildMockQuestions(MOCK_WORDS, size),
      建议: [],
    },
    null,
    2,
  );
}

export function buildMockRelayGradeJson(
  submissions: Array<{ num: number; answer: string }>,
  includeAdvice: boolean,
  size: SetSize,
): string {
  const results = submissions.map(({ num, answer }) => {
    const trimmed = answer.trim();
    const src = mockSourceNum(num, size);
    const ref = MOCK_CORRECTIONS[src] ?? "自然な日本語の表現で確認してみましょう。";
    const kws = MOCK_KEYWORDS[src] ?? [];
    if (!trimmed) {
      return {
        num,
        分数: 0,
        错因: ["未作答"],
        订正: ref,
        理由: "（模拟批改）本题未填写译文，可先朗读参考译文感受句末语气。", 口语: "（模拟）口头可以说得更随意一些，比如省略「は」。", 要点: "（模拟）句型：动词て形＋もらえる？，向熟人请求。例：「ちょっと手伝ってもらえる？」\n間に合う：对象用「に」。",
        关键词: kws,
      };
    }
    if (trimmed.length < 10) {
      return {
        num,
        分数: 3,
        错因: ["表达偏简略", "语域衔接"],
        订正: ref,
        理由: "（模拟批改）核心意思已传达，但句尾语气与场景分寸可以再补完整一些。", 口语: "（模拟）口头可以说得更随意一些，比如省略「は」。", 要点: "（模拟）句型：动词て形＋もらえる？，向熟人请求。例：「ちょっと手伝ってもらえる？」\n間に合う：对象用「に」。",
        关键词: kws,
      };
    }
    return {
      num,
      分数: 5,
      错因: [],
      订正: ref,
      理由: "（模拟批改）意思完整、搭配自然，语域符合当前对话关系。", 口语: "（模拟）口头可以说得更随意一些，比如省略「は」。", 要点: "（模拟）句型：动词て形＋もらえる？，向熟人请求。例：「ちょっと手伝ってもらえる？」\n間に合う：对象用「に」。",
      关键词: kws,
    };
  });
  const advice = includeAdvice
    ? [
        "【口语缓冲与句末语气】朋友间提议或安慰时，善用「〜ようか」「〜ないでよ」柔化语气。跟读例句：「荷物が重いなら、先に駅のロッカーに預けようか。」明天动作：复习错题本中的 3 句口语题并大声跟读两遍。",
        "【商务确认与改期分寸】对客户请求改期或确认时，优先使用「〜ていただけますでしょうか」「ご確認のほど」。跟读例句：「明後日の午後二時に変更していただけますでしょうか。」明天动作：挑 2 道商务题不看订正重新口译一次。",
      ]
    : [];
  return JSON.stringify({ results, 建议: advice }, null, 2);
}

export async function generateSetAdvice(
  config: AIConfig,
  record: LocalRecordFile,
  nextLevels: [number, number, number, number],
  mock = false,
): Promise<string[]> {
  if (mock) {
    await mockDelay();
    return [
      "【口语缓冲与句末语气】朋友间提议或安慰时，善用「〜ようか」「〜ないでよ」柔化语气。跟读例句：「荷物が重いなら、先に駅のロッカーに預けようか。」明天动作：复习错题本中的 3 句口语题并大声跟读两遍。",
      "【商务确认与改期分寸】对客户请求改期或确认时，优先使用「〜ていただけますでしょうか」「ご確認のほど」。跟读例句：「明後日の午後二時に変更していただけますでしょうか。」明天动作：挑 2 道商务题不看订正重新口译一次。",
    ];
  }

  const { scores, max } = groupScoresOf(record.题目);
  const groupText = MODULES.map((m, i) => `${m} ${scores[i]}/${max[i]}`).join("，");
  const total = scores.reduce((a, b) => a + b, 0);

  const summaryLines = record.题目
    .map(
      (q, i) =>
        `${i + 1}. [${q.分数 ?? 0}/5] 错因:${(q.错因 ?? []).join("、") || "无"} | 中文:${q.中文} | 答案:${q.答案 ?? ""} | 订正:${q.订正 ?? ""}`,
    )
    .join("\n");

  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["建议"],
    properties: {
      建议: {
        type: "array",
        minItems: 1,
        maxItems: 3,
        items: { type: "string" },
      },
    },
  };

  const res = await callProviderStructured<{ 建议: string[] }>({
    config,
    thinking: true,
    schemaName: "NihongoAdvice",
    schema,
    jsonExample: '{"建议": ["【句末语气】...跟读例句：「...」明天动作：..."]}',
    systemPrompt: ADVICE_SYSTEM_PROMPT,
    userText: `本套各组得分：${groupText}；总分 ${total} / ${record.题目.length * 5}。下次等级：[${nextLevels.join(", ")}]。\n\n逐题记录：\n${summaryLines}\n\n请写出 1–3 条建议，只返回合法 JSON。`,
    maxTokens: 1024,
  });
  return Array.isArray(res.建议) ? res.建议 : [];
}

/* ───────────── 每句追问（GPT） ───────────── */

export const ASK_STORAGE_KEY = "jpReviewAsk";

export interface AskTurn {
  q: string;
  a: string;
  t: string;
}

export type AskThreads = Record<string, AskTurn[]>;

export function loadAskThreads(): AskThreads {
  try {
    const raw = JSON.parse(localStorage.getItem(ASK_STORAGE_KEY) || "{}") as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as AskThreads) : {};
  } catch {
    return {};
  }
}

export function saveAskThreads(threads: AskThreads): boolean {
  try {
    localStorage.setItem(ASK_STORAGE_KEY, JSON.stringify(threads));
    return true;
  } catch {
    return false;
  }
}

/** 要记住的：新数据用「要点」，旧数据把「句型」「单词」合在一起显示 */
export function mergeKeyNote(q: { 要点?: string; 句型?: string; 单词?: string } | undefined): string | undefined {
  if (!q) return undefined;
  if (typeof q.要点 === "string" && q.要点.trim()) return q.要点.trim();
  const parts = [q.句型, q.单词].filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
  return parts.length > 0 ? parts.join("\n") : undefined;
}

export interface AskContext {
  bg?: string;
  cn: string;
  words?: string[];
  grammar?: string;
  answer?: string;
  draft?: string;
  reason?: string;
}

const ASK_SYSTEM_PROMPT =
  "你是耐心的日语老师，学生在做中译日练习，正在就其中一句向你追问。用简体中文回答，日语例句用日文书写，难读的汉字在括号里注假名。" +
  "紧扣这一句和学生的问题，讲清楚用法区别、语气分寸、为什么这样说；需要时给 1–2 个短例句。不要重复整段题目，不要客套，一般 3–8 行。" +
  "只用纯文本分行书写，不要用 Markdown（不要 **、#、表格）。";

/** 去掉模型偶尔带出的 Markdown 记号，页面按纯文本显示 */
export function plainAnswer(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "· ")
    .replace(/^\|?\s*-{3,}.*$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function streamCodexAsk(system: string, user: string, onDelta?: (full: string) => void): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${CODEX_BRIDGE_URL}/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ system, user, effort: "low" }),
    });
  } catch {
    throw new Error(CODEX_BRIDGE_DOWN);
  }
  if (res.status === 404) throw new Error("Codex 本机桥是旧版本，请重启它（双击 启动Codex桥.command）。");
  if (!res.ok || !res.body) throw new Error(`Codex 本机桥返回错误（${res.status}）。`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let full = "";
  let finalText = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg: { d?: string; done?: boolean; text?: string; error?: string };
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.error) throw new Error(msg.error);
      if (msg.d) {
        full += msg.d;
        onDelta?.(plainAnswer(full));
      }
      if (msg.done) finalText = msg.text || full;
    }
  }
  const out = plainAnswer(finalText || full);
  if (!out) throw new Error("Codex 没有返回内容，请再试一次。");
  return out;
}

/** 追问一律走 GPT：已连 OpenAI 就用 OpenAI，否则用 Codex 本机桥（ChatGPT 订阅登录）。 */
export function askProviderConfig(config: AIConfig): AIConfig {
  if (config.provider === "openai" && config.keys.openai) return config;
  return { ...config, provider: "codex" };
}

export async function askAboutQuestion(
  config: AIConfig,
  ctx: AskContext,
  history: AskTurn[],
  question: string,
  mock = false,
  onDelta?: (partial: string) => void,
): Promise<string> {
  if (mock) {
    await mockDelay();
    return `（模拟回答）关于「${question.slice(0, 20)}」：这里用「〜ていただけますか」比「〜てください」更客气，适合对客户。例：「資料（しりょう）を送っていただけますか。」`;
  }
  const lines = [
    ctx.bg ? `背景：${ctx.bg}` : "",
    `中文：${ctx.cn}`,
    ctx.words && ctx.words.length > 0 ? `本题用词：${ctx.words.join("、")}` : "",
    ctx.grammar ? `本题语法：${ctx.grammar}` : "",
    ctx.answer ? `参考译文：${ctx.answer}` : "",
    ctx.draft ? `学生的译文：${ctx.draft}` : "",
    ctx.reason ? `批改理由：${ctx.reason}` : "",
  ].filter(Boolean);
  const past = history
    .slice(-6)
    .map((turn) => `学生问：${turn.q}\n老师答：${turn.a}`)
    .join("\n\n");
  const userText = `${lines.join("\n")}\n\n${past ? `之前的追问：\n${past}\n\n` : ""}学生现在问：${question}`;

  const askConfig = askProviderConfig(config);
  if (askConfig.provider === "codex") return streamCodexAsk(ASK_SYSTEM_PROMPT, userText, onDelta);

  const res = await callProviderStructured<{ 回答: string }>({
    config: askConfig,
    schemaName: "NihongoAsk",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["回答"],
      properties: { 回答: { type: "string" } },
    },
    jsonExample: '{"回答": "这里用「〜に間に合う」……"}',
    systemPrompt: ASK_SYSTEM_PROMPT,
    userText,
    task: "text",
    maxTokens: 2048,
  });
  return plainAnswer(String(res.回答 ?? ""));
}
