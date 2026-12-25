export interface PublicReviewCard {
  uid: string;
  setStem: string;
  week: string;
  num: number;
  scene: string;
  type: string;
  bg: string;
  cn: string;
  answer: string;
  errors: string[];
  isWrong: boolean;
  wordIds: number[];
  words: string[];
  keywords: string[];
  grammar: string;
}

export interface PublicSetMeta {
  vocab: string[];
}

export const MODULES = ["日常语法", "词汇口语", "商务日语", "生活口语"] as const;

const MODULES_EN = ["Daily Grammar", "Vocab & Spoken", "Business Japanese", "Everyday Spoken"] as const;

export type SetSize = 10 | 20;
export const SET_SIZES: readonly SetSize[] = [10, 20];

/** 每个模块分到几句。前一半句子用当天词表，后一半独立命题。 */
export const MODULE_COUNTS: Record<SetSize, readonly [number, number, number, number]> = {
  10: [3, 2, 3, 2],
  20: [5, 5, 5, 5],
};

export interface ModuleRange {
  name: (typeof MODULES)[number];
  en: string;
  range: string;
  start: number;
  end: number;
  count: number;
}

function buildRanges(size: SetSize): ModuleRange[] {
  let start = 1;
  return MODULES.map((name, i) => {
    const count = MODULE_COUNTS[size][i];
    const end = start + count - 1;
    const pad = (n: number) => String(n).padStart(2, "0");
    const out = { name, en: MODULES_EN[i], range: `${pad(start)}–${pad(end)}`, start, end, count };
    start = end + 1;
    return out;
  });
}

const MODULE_RANGES: readonly ModuleRange[] = buildRanges(20);
const MODULE_RANGES_10: readonly ModuleRange[] = buildRanges(10);

/** 一套 10 或 20 句；旧记录和示例都按 20 句的编号 */
export function setSizeOf(count: number): SetSize {
  return count === 10 ? 10 : 20;
}

export function moduleRanges(size: SetSize): readonly ModuleRange[] {
  return size === 10 ? MODULE_RANGES_10 : MODULE_RANGES;
}

export function moduleRangeForNum(num: number, size: SetSize = 20): ModuleRange {
  const ranges = moduleRanges(size);
  return ranges.find((r) => num <= r.end) ?? ranges[ranges.length - 1];
}

export function moduleForNum(num: number, size: SetSize = 20): string {
  return moduleRangeForNum(num, size).name;
}

/**
 * Formats `"原形｜读音｜词义"` as `"原形（读音）词义"`.
 * Gracefully handles ASCII `|` or partial entries.
 */
export function formatVocabEntry(raw: string): string {
  const parts = raw
    .split(/[｜|]/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 3) {
    return `${parts[0]}（${parts[1]}）${parts.slice(2).join("、")}`;
  }
  if (parts.length === 2) {
    return `${parts[0]}（${parts[1]}）`;
  }
  return parts[0] ?? raw.trim();
}

export function vocabHeadword(raw: string): string {
  const idx = raw.search(/[｜|]/);
  return (idx === -1 ? raw : raw.slice(0, idx)).trim();
}

/**
 * Formats a set filename stem (`2026-12-20-01`) as `"2026-12-20 · 第 1 套"`.
 */
export function formatSetLabel(stem: string, en = false): string {
  if (stem === "demo") return en ? "Demo" : "示例";
  const m = /^(\d{4}-\d{2}-\d{2})-(\d+)$/.exec(stem);
  if (!m) return stem;
  const setNum = Number.parseInt(m[2], 10);
  return en ? `${m[1]} · Set ${setNum}` : `${m[1]} · 第 ${setNum} 套`;
}

/**
 * Demo vocab contains only words actually appearing in the 5 built-in sample sentences.
 */
export const DEMO_VOCAB: string[] = [
  "自炊｜じすい｜自己做饭",
  "混む｜こむ｜拥挤、堵车",
];

interface RawDemoItem {
  scene: string;
  bg: string;
  cn: string;
  answer: string;
  num: number;
  wordIds: number[];
  grammar: string;
  keywords: string[];
}

const RAW_EXAMPLES: readonly RawDemoItem[] = [
  {
    scene: "朋友邀约",
    bg: "约好一起吃晚饭，朋友说会迟到半小时。",
    cn: "没事，你慢慢来，我先过去排队。",
    answer: "大丈夫、急がなくていいよ。先に行って並んでるね。",
    num: 16,
    wordIds: [],
    grammar: "～なくていい（不必）",
    keywords: ["急ぐ｜いそぐ｜着急、赶忙", "並ぶ｜ならぶ｜排队"],
  },
  {
    scene: "交通出行",
    bg: "下班后，和同事在堵车的出租车里。",
    cn: "早知道这么堵，我就坐电车过来了。",
    answer: "こんなに混むんだったら、電車で来ればよかった。",
    num: 6,
    wordIds: [2],
    grammar: "～ばよかった（早知道就…）",
    keywords: ["混む｜こむ｜拥挤、堵车", "電車｜でんしゃ｜电车"],
  },
  {
    scene: "客户沟通",
    bg: "客户来电询问上次提案的进展。",
    cn: "关于上次的提案，能否再给我们两天时间考虑一下？",
    answer: "先日のご提案について、あと二日ほど検討のお時間をいただけますか。",
    num: 11,
    wordIds: [],
    grammar: "～について／お～いただけますか（商务请求）",
    keywords: ["先日｜せんじつ｜前几天、上次", "提案｜ていあん｜提案", "検討｜けんとう｜考虑、商讨"],
  },
  {
    scene: "居家邻里",
    bg: "跟朋友聊自己搬出来以后的变化。",
    cn: "自从开始一个人住，我就渐渐学会自己做饭了。",
    answer: "一人暮らしを始めてから、少しずつ自炊ができるようになった。",
    num: 1,
    wordIds: [1],
    grammar: "～てから／～ようになる（变化）",
    keywords: ["一人暮らし｜ひとりぐらし｜独居、一个人住", "自炊｜じすい｜自己做饭"],
  },
  {
    scene: "餐饮购物",
    bg: "便利店结账时，店员问你需不需要袋子。",
    cn: "不用了，我自己带了袋子。",
    answer: "大丈夫です。マイバッグを持ってきたので。",
    num: 17,
    wordIds: [],
    grammar: "～ので（委婉说明理由）",
    keywords: ["マイバッグ｜まいばっぐ｜自带环保袋", "持ってくる｜もってくる｜带来"],
  },
];

export const DEMO_CARDS: PublicReviewCard[] = RAW_EXAMPLES.map((item, i) => ({
  uid: `demo${i}`,
  setStem: "demo",
  week: "示例周",
  num: item.num,
  scene: item.scene,
  type: moduleForNum(item.num),
  bg: item.bg,
  cn: item.cn,
  answer: item.answer,
  errors: [],
  isWrong: false,
  wordIds: [...item.wordIds],
  words: item.wordIds.map((id) => DEMO_VOCAB[id - 1]).filter(Boolean),
  keywords: [...item.keywords],
  grammar: item.grammar,
}));

export const DEMO_SETS: Record<string, PublicSetMeta> = {
  demo: { vocab: [...DEMO_VOCAB] },
};
