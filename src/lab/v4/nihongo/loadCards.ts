import fs from "node:fs";
import path from "node:path";
import {
  DEMO_CARDS,
  DEMO_SETS,
  moduleForNum,
  setSizeOf,
  type PublicReviewCard,
  type PublicSetMeta,
} from "./demoCards";

interface RawQuestion {
  中文?: unknown;
  背景?: unknown;
  情境?: unknown;
  词号?: unknown;
  考点?: unknown;
  关键词?: unknown;
  订正?: unknown;
  错因?: unknown;
  分数?: unknown;
  // 答案 is intentionally never read or forwarded to public pages.
}

interface RawRecordFile {
  词表?: unknown;
  题目?: unknown;
}

const RECORD_FILE_RE = /^\d{4}-\d{2}-\d{2}-\d{2}\.json$/;

function formatWeekRange(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const offset = (dt.getUTCDay() + 6) % 7; // Monday = 0 .. Sunday = 6
  const monday = new Date(Date.UTC(y, m - 1, d - offset));
  const sunday = new Date(Date.UTC(y, m - 1, d - offset + 6));
  const fmt = (t: Date) =>
    `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(t.getUTCDate()).padStart(2, "0")}`;
  return `${fmt(monday)} 至 ${fmt(sunday)}`;
}

export interface LoadedReviewBank {
  cards: PublicReviewCard[];
  sets: Record<string, PublicSetMeta>;
  isDemo: boolean;
}

/**
 * Reads formal `YYYY-MM-DD-NN.json` records from `src/content/zhongfanri/` at build time.
 * Includes non-private vocabulary (`词表` / `词号` / `关键词`) and grammar (`考点`).
 * Privacy guarantee: user's raw `答案` and numeric `分数` are never emitted into public data;
 * only a boolean `isWrong` (`分数 < 5`) is computed for the mistake-book filter.
 */
export function loadNihongoCards(
  dir: string = path.resolve(process.cwd(), "src/content/zhongfanri"),
): LoadedReviewBank {
  if (!fs.existsSync(dir)) {
    return { cards: DEMO_CARDS, sets: DEMO_SETS, isDemo: true };
  }

  let files: string[] = [];
  try {
    files = fs
      .readdirSync(dir)
      .filter((name) => RECORD_FILE_RE.test(name))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return { cards: DEMO_CARDS, sets: DEMO_SETS, isDemo: true };
  }

  if (files.length === 0) {
    return { cards: DEMO_CARDS, sets: DEMO_SETS, isDemo: true };
  }

  const cards: PublicReviewCard[] = [];
  const sets: Record<string, PublicSetMeta> = {};

  for (const filename of files) {
    const fullPath = path.join(dir, filename);
    let parsed: RawRecordFile;
    try {
      parsed = JSON.parse(fs.readFileSync(fullPath, "utf8")) as RawRecordFile;
    } catch {
      continue;
    }
    if (!Array.isArray(parsed.题目)) continue;

    const stem = filename.slice(0, -5); // YYYY-MM-DD-NN
    const week = formatWeekRange(filename.slice(0, 10));
    const vocab = Array.isArray(parsed.词表)
      ? parsed.词表.filter((w): w is string => typeof w === "string" && w.trim().length > 0).map((w) => w.trim())
      : [];
    sets[stem] = { vocab };

    parsed.题目.forEach((rawItem, idx) => {
      const q = (rawItem ?? {}) as RawQuestion;
      const num = idx + 1;
      const cn = typeof q.中文 === "string" ? q.中文 : "";
      if (!cn) return;

      const scene =
        typeof q.情境 === "string" && q.情境.trim() ? q.情境.trim() : "待分类";
      const bg = typeof q.背景 === "string" ? q.背景.trim() : "";
      const answer = typeof q.订正 === "string" ? q.订正.trim() : "";
      const errors = Array.isArray(q.错因)
        ? q.错因.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0)
        : [];
      const wordIds = Array.isArray(q.词号)
        ? q.词号.filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id >= 1 && id <= vocab.length)
        : [];
      const words = wordIds.map((id) => vocab[id - 1]).filter(Boolean);
      const keywords = Array.isArray(q.关键词)
        ? q.关键词.filter((w): w is string => typeof w === "string" && w.trim().length > 0).map((w) => w.trim())
        : [];
      const grammar = typeof q.考点 === "string" ? q.考点.trim() : "";
      const isWrong = typeof q.分数 === "number" && q.分数 < 5;

      cards.push({
        uid: `${stem}-${num}`,
        setStem: stem,
        week,
        num,
        scene,
        type: moduleForNum(num, setSizeOf(parsed.题目!.length)),
        bg,
        cn,
        answer,
        errors,
        isWrong,
        wordIds,
        words,
        keywords,
        grammar,
      });
    });
  }

  if (cards.length === 0) {
    return { cards: DEMO_CARDS, sets: DEMO_SETS, isDemo: true };
  }

  // Match standalone template ordering: newest set first, ascending question number within each set.
  cards.reverse();
  cards.sort((a, b) => b.setStem.localeCompare(a.setStem) || a.num - b.num);

  return { cards, sets, isDemo: false };
}
