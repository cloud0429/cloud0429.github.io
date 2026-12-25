/**
 * 日语复习室 · Interactive controller for /notes/nihongo/.
 *
 * Storage keys:
 * - `jpReview`     : `{ [uid]: { text?, flag?, done? } }` (shared with standalone offline template)
 * - `jpReviewSets` : `{ [stem]: LocalRecordFile }` (browser-local sets created/imported by user)
 * - `jpReviewAI`   : `{ key, model }` (optional BYOK OpenAI API config; stays strictly in browser)
 *
 * Default workflow: ChatGPT Relay (copy prompt -> paste JSON -> validate & save).
 * Optional workflow: Direct OpenAI Responses API when API key is configured (or `?mockai` test mode).
 * Privacy: public build-time cards NEVER contain or display user's original `答案` or numeric `分数`.
 */
import {
  DEMO_CARDS,
  DEMO_SETS,
  formatSetLabel,
  formatVocabEntry,
  moduleRangeForNum,
  moduleRanges,
  MODULES,
  setSizeOf,
  vocabHeadword,
  type PublicReviewCard,
  type PublicSetMeta,
  type SetSize,
} from "./demoCards";
import {
  buildExportableRecord,
  buildGenerateRelayPrompt,
  buildGradeRelayPrompt,
  buildMockRelayGradeJson,
  buildMockRelaySetJson,
  clearProviderKey,
  compressImageFile,
  computeLevelReport,
  defaultModelFor,
  extractJsonFromPaste,
  flattenLocalSets,
  generateQuestionSet,
  generateSetAdvice,
  getActiveKey,
  getActiveTextModel,
  getActiveVisionModel,
  gradeQuestions,
  groupScoresOf,
  isValidSetLength,
  loadLastGenerated,
  loadSetSize,
  saveLastGenerated,
  saveSetSize,
  recognizeHandwrittenAnswers,
  askAboutQuestion,
  askProviderConfig,
  loadAskThreads,
  saveAskThreads,
  type AskThreads,
  isMockAIMode,
  mergeKeyNote,
  loadAIConfig,
  loadLocalSets,
  MOCK_WORDS,
  MODEL_PRESETS,
  nextSetStem,
  providerLabel,
  recognizeVocabFromImages,
  saveAIConfig,
  saveLocalSets,
  testAIConnection,
  todayISO,
  validateGradingJson,
  validateQuestionSetJson,
  VisionUnsupportedError,
  type AIProvider,
  type GradeItemResult,
  type LocalRecordFile,
  type LocalSetMap,
  type ReviewCard,
} from "./gptEngine";
import { mountStationPainting } from "./stationPainter";

const STORAGE_KEY = "jpReview";

interface CardProgress {
  text?: string;
  flag?: boolean;
  done?: boolean;
}

type ReviewState = Record<string, CardProgress>;
type ReviewMode = "all" | "wrong" | "saved";

interface EmbeddedPayload {
  cards: PublicReviewCard[];
  sets?: Record<string, PublicSetMeta>;
  isDemo: boolean;
}

const isEn = () => document.documentElement.lang.startsWith("en");
const L = (zh: string, en: string) => (isEn() ? en : zh);

function readState(): { state: ReviewState; storageBlocked: boolean } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: {}, storageBlocked: false };
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { state: parsed as ReviewState, storageBlocked: false };
    }
    return { state: {}, storageBlocked: false };
  } catch {
    return { state: {}, storageBlocked: true };
  }
}

function writeState(state: ReviewState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function downloadRecordJson(stem: string, record: LocalRecordFile): void {
  const clean = buildExportableRecord(record);
  const blob = new Blob([JSON.stringify(clean, null, 2) + "\n"], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${stem}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountNihongoRoom(root: HTMLElement): () => void {
  const dataEl = root.querySelector<HTMLScriptElement>("[data-nihongo-data]");
  let payload: EmbeddedPayload = { cards: DEMO_CARDS, sets: DEMO_SETS, isDemo: true };
  if (dataEl?.textContent) {
    try {
      payload = JSON.parse(dataEl.textContent) as EmbeddedPayload;
    } catch {
      payload = { cards: DEMO_CARDS, sets: DEMO_SETS, isDemo: true };
    }
  }

  const forceDemo = new URLSearchParams(window.location.search).has("demo");
  const mockAI = isMockAIMode();
  const buildCards: ReviewCard[] =
    payload.isDemo || payload.cards.length === 0
      ? []
      : payload.cards.map((c) => ({ ...c, source: "public" as const }));
  const buildSets: Record<string, PublicSetMeta> = payload.isDemo ? {} : (payload.sets ?? {});

  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const banner = root.querySelector<HTMLElement>("[data-nihongo-banner]");
  const modeNoteEl = q("[data-nihongo-mode-note]");
  const summaryEl = q("[data-nihongo-summary]");
  const progressFillEl = q("[data-nihongo-progress-fill]");
  const progressBarEl = q("[data-nihongo-progressbar]");
  const modeBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-nihongo-mode]"));
  const setSel = q<HTMLSelectElement>("[data-nihongo-filter='set']");
  const weekSel = q<HTMLSelectElement>("[data-nihongo-filter='week']");
  const sceneSel = q<HTMLSelectElement>("[data-nihongo-filter='scene']");
  const typeSel = q<HTMLSelectElement>("[data-nihongo-filter='type']");
  const moreFiltersBtn = q<HTMLButtonElement>("[data-nh-more-filters]");
  const moreFiltersBody = q("[data-nh-more-filters-body]");
  const setNotesEl = q<HTMLDetailsElement>("[data-nh-set-notes]");
  const setNotesMetaEl = q("[data-nh-set-notes-meta]");
  const setNotesBodyEl = q("[data-nh-set-notes-body]");
  const noticeEl = q("[data-nh-notice]");
  const cardEl = q("[data-nihongo-card]");
  const setSummaryEl = q("[data-nh-set-summary]");
  const countEl = q("[data-nihongo-count]");
  const listEl = q("[data-nihongo-list]");
  const footNoteEl = q("[data-nihongo-footnote]");

  // Drawer & Workshop elements
  const studioDrawer = q("[data-nh-drawer='studio']");
  const setsDrawer = q("[data-nh-drawer='sets']");
  const drawerTriggers = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-nh-toggle-drawer]"));
  const setsTriggerBtn = q<HTMLButtonElement>("[data-nh-sets-trigger]");
  const levelLineEl = q("[data-nh-level-line]");
  const studioTitleEl = q("[data-nh-studio-title]");
  const leadEl = q("[data-nh-lead]");
  const sizeBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-nh-size]"));
  const sizePlanEl = q("[data-nh-size-plan]");
  const dropzoneEl = q("[data-nh-dropzone]");
  const photoInput = q<HTMLInputElement>("[data-nh-photo-input]");
  const photoPickBtn = q<HTMLButtonElement>("[data-nh-photo-pick]");
  const photoClearBtn = q<HTMLButtonElement>("[data-nh-photo-clear]");
  const thumbsEl = q("[data-nh-thumbs]");
  const copyGenBtn = q<HTMLButtonElement>("[data-nh-copy-gen]");
  const copyGenMsg = q("[data-nh-copy-gen-msg]");
  const pasteGenArea = q<HTMLTextAreaElement>("[data-nh-paste-gen]");
  const applyGenBtn = q<HTMLButtonElement>("[data-nh-apply-gen]");
  const fillMockGenBtn = q<HTMLButtonElement>("[data-nh-fill-mock-gen]");
  const genFeedbackEl = q("[data-nh-gen-feedback]");

  // Optional API Key elements (DeepSeek / OpenAI)
  const apiGenBox = q("[data-nh-api-gen]");
  const apiModeTag = q("[data-nh-api-mode-tag]");
  const apiOcrBtn = q<HTMLButtonElement>("[data-nh-api-ocr]");
  const manualVocabBtn = q<HTMLButtonElement>("[data-nh-manual-vocab]");
  const vocabStageEl = q("[data-nh-vocab-stage]");
  const ocrNotesEl = q("[data-nh-ocr-notes]");
  const vocabEditor = q<HTMLTextAreaElement>("[data-nh-vocab-editor]");
  const vocabCountEl = q("[data-nh-vocab-count]");
  const fillMockVocabBtn = q<HTMLButtonElement>("[data-nh-fill-mock-vocab]");
  const apiGenerateBtn = q<HTMLButtonElement>("[data-nh-api-generate]");
  const apiWashEl = q("[data-nh-api-wash]");
  const apiWashLabel = q("[data-nh-api-wash-label]");
  const apiFeedbackEl = q("[data-nh-api-feedback]");
  const apiSummaryEl = q("[data-nh-api-summary]");
  const providerBtns = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-nh-provider]"));
  const providerHintEl = q("[data-nh-provider-hint]");
  const keyLabelEl = q("[data-nh-key-label]");
  const apiKeyInput = q<HTMLInputElement>("[data-nh-api-key]");
  const apiVisionSelect = q<HTMLSelectElement>("[data-nh-api-vision-select]");
  const apiVisionInput = q<HTMLInputElement>("[data-nh-api-vision-model]");
  const apiTextSelect = q<HTMLSelectElement>("[data-nh-api-text-select]");
  const apiTextInput = q<HTMLInputElement>("[data-nh-api-text-model]");
  const apiSaveBtn = q<HTMLButtonElement>("[data-nh-api-save]");
  const apiTestBtn = q<HTMLButtonElement>("[data-nh-api-test]");
  const apiForgetBtn = q<HTMLButtonElement>("[data-nh-api-forget]");
  const apiConfigMsg = q("[data-nh-api-config-msg]");

  // Local sets manager elements
  const importInput = q<HTMLInputElement>("[data-nh-import-input]");
  const importBtn = q<HTMLButtonElement>("[data-nh-import-btn]");
  const setsFeedbackEl = q("[data-nh-sets-feedback]");
  const setsListEl = q("[data-nh-sets-list]");

  const cleanupPainting = banner ? mountStationPainting(banner) : () => {};

  const loaded = readState();
  const state: ReviewState = loaded.state;
  let storageBlocked = loaded.storageBlocked;
  let localSets: LocalSetMap = loadLocalSets();
  let aiConfig = loadAIConfig();
  let setSize: SetSize = loadSetSize();
  // 每句追问（GPT）：线程存在浏览器本地 jpReviewAsk，按题目 uid
  const askThreads: AskThreads = loadAskThreads();
  const askOpen = new Set<string>();
  const askBusy = new Set<string>();
  const askDrafts: Record<string, string> = {};
  const askErrors: Record<string, string> = {};
  const askPending: Record<string, { q: string; a: string }> = {};
  let bank: ReviewCard[] = [];
  let setVocabMap: Record<string, string[]> = {};
  let setOrder: string[] = [];
  let setInitialized = false;
  let isDemo = false;
  let mode: ReviewMode = "all";
  let rows: ReviewCard[] = [];
  let pos = 0;
  let answerOpen = false;
  let moreGradingOpen = false;
  let relayGradeOpen = false;
  // 手写答卷：整页拍照，一次识别整套
  let handwritingOpen = false;
  let handwritingBusy = false;
  let handwritingPhotos: Array<{ name: string; dataUrl: string }> = [];
  let handwritingMessage = "";
  let handwritingErrors: string[] = [];
  // 手写答卷的文件选择框只建一次，放在题卡外面。若放进每次重画的题卡里，
  // 有的浏览器会对新建的文件框反复触发 change，导致题卡不停重画、闪烁
  const hwFileInput = document.createElement("input");
  hwFileInput.type = "file";
  hwFileInput.accept = "image/*";
  hwFileInput.multiple = true;
  hwFileInput.hidden = true;
  root.append(hwFileInput);
  hwFileInput.addEventListener("change", () => {
    const files = Array.from(hwFileInput.files ?? []);
    hwFileInput.value = "";
    if (files.length > 0) void addHandwritingFiles(files);
  });
  let relayGradeDraft = "";
  let gradingBusy = false;
  let gradingMessage = "";
  let gradingErrors: string[] = [];
  let apiBusy = false;
  let uploadedPhotos: Array<{ name: string; dataUrl: string }> = [];

  const hasDirectAPI = () => mockAI || Boolean(getActiveKey(aiConfig));

  function rebuildBank(): void {
    const localCards = flattenLocalSets(localSets);
    if (forceDemo || (buildCards.length === 0 && localCards.length === 0)) {
      isDemo = true;
      bank = DEMO_CARDS.map((c) => ({ ...c, source: "demo" as const }));
      setVocabMap = { demo: [...(DEMO_SETS.demo?.vocab ?? [])] };
      setOrder = ["demo"];
    } else {
      isDemo = false;
      const byUid = new Map<string, ReviewCard>();
      for (const c of buildCards) byUid.set(c.uid, c);
      for (const c of localCards) byUid.set(c.uid, c);
      bank = Array.from(byUid.values()).sort(
        (a, b) => b.setStem.localeCompare(a.setStem) || a.num - b.num,
      );
      setVocabMap = {};
      for (const [stem, meta] of Object.entries(buildSets)) {
        setVocabMap[stem] = [...meta.vocab];
      }
      for (const [stem, rec] of Object.entries(localSets)) {
        setVocabMap[stem] = Array.isArray(rec.词表) ? [...rec.词表] : [];
      }
      setOrder = Array.from(new Set(bank.map((c) => c.setStem))).sort((a, b) => b.localeCompare(a));
    }
  }

  function populateSelect(el: HTMLSelectElement, allZh: string, allEn: string, values: string[]): void {
    const prev = el.value;
    el.replaceChildren();
    el.add(new Option(L(allZh, allEn), ""));
    for (const v of values) el.add(new Option(v, v));
    el.value = values.includes(prev) ? prev : "";
  }

  function populateSetSelect(preferStem?: string): void {
    const prev = preferStem !== undefined ? preferStem : setSel.value;
    setSel.replaceChildren();
    for (const stem of setOrder) {
      setSel.add(new Option(formatSetLabel(stem, isEn()), stem));
    }
    setSel.add(new Option(L("全部套次", "All sets"), ""));

    if (!setInitialized) {
      setInitialized = true;
      setSel.value = setOrder[0] ?? "";
    } else if (prev === "" || setOrder.includes(prev)) {
      setSel.value = prev;
    } else {
      setSel.value = setOrder[0] ?? "";
    }
  }

  function populateAllSelects(preferStem?: string): void {
    populateSetSelect(preferStem);
    populateSelect(weekSel, "全部周次", "All weeks", Array.from(new Set(bank.map((c) => c.week))));
    populateSelect(sceneSel, "全部情境", "All contexts", Array.from(new Set(bank.map((c) => c.scene))));
    populateSelect(typeSel, "全部模块", "All modules", Array.from(new Set(bank.map((c) => c.type))));
  }

  /**
   * Resolves display words for a single question card:
   * words from 词号 -> 词表 (first half only; empty for the rest), plus any unique extra 关键词.
   */
  function wordsForCard(item: ReviewCard): string[] {
    const rawList = [...item.words, ...item.keywords];
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const w of rawList) {
      const key = vocabHeadword(w);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push(w);
    }
    return unique;
  }

  function renderSetNotes(): void {
    const stem = setSel.value;
    if (!stem) {
      setNotesEl.hidden = true;
      setNotesEl.open = false;
      setNotesBodyEl.replaceChildren();
      return;
    }

    const setCards = bank
      .filter((c) => c.setStem === stem)
      .sort((a, b) => a.num - b.num);
    if (setCards.length === 0) {
      setNotesEl.hidden = true;
      return;
    }

    // Collect deduplicated words used across the set with question numbers
    const wordMap = new Map<string, { raw: string; nums: number[] }>();
    const usedWordIds = new Set<number>();
    for (const c of setCards) {
      for (const id of c.wordIds) usedWordIds.add(id);
      for (const rawWord of wordsForCard(c)) {
        const key = vocabHeadword(rawWord);
        if (!key) continue;
        const existing = wordMap.get(key);
        if (existing) {
          if (!existing.nums.includes(c.num)) existing.nums.push(c.num);
        } else {
          wordMap.set(key, { raw: rawWord, nums: [c.num] });
        }
      }
    }

    const vocab = setVocabMap[stem] ?? [];
    const unusedVocab = vocab.filter((_, idx) => !usedWordIds.has(idx + 1));
    const grammarItems = setCards
      .filter((c) => Boolean(c.grammar))
      .map((c) => ({ num: c.num, grammar: c.grammar }));

    setNotesEl.hidden = false;
    const metaParts: string[] = [];
    metaParts.push(L(`${wordMap.size} 词`, `${wordMap.size} words`));
    metaParts.push(L(`${grammarItems.length} 语法点`, `${grammarItems.length} grammar points`));
    if (unusedVocab.length > 0) {
      metaParts.push(L(`未用 ${unusedVocab.length} 词`, `${unusedVocab.length} unused`));
    }
    setNotesMetaEl.textContent = metaParts.join(" · ");

    setNotesBodyEl.replaceChildren();

    // Section 1: Words used in this set
    const wordsSec = document.createElement("div");
    wordsSec.className = "v4-nh-notes-sec";
    const wordsHead = document.createElement("h3");
    wordsHead.className = "v4-nh-notes-heading";
    wordsHead.textContent = L("本套用到的单词", "Words used in this set");
    wordsSec.append(wordsHead);

    if (wordMap.size === 0) {
      const empty = document.createElement("p");
      empty.className = "v4-nh-muted-note";
      empty.textContent = L("本套暂未收录单词（后半套批改后会自动补充关键词）。", "No vocabulary recorded yet.");
      wordsSec.append(empty);
    } else {
      const ul = document.createElement("ul");
      ul.className = "v4-nh-notes-list";
      for (const { raw, nums } of wordMap.values()) {
        const li = document.createElement("li");
        const wordSpan = document.createElement("span");
        wordSpan.className = "v4-nh-notes-word";
        wordSpan.lang = "ja";
        wordSpan.textContent = formatVocabEntry(raw);
        const refSpan = document.createElement("span");
        refSpan.className = "v4-nh-notes-ref";
        const numText = nums.map((n) => String(n).padStart(2, "0")).join("、");
        refSpan.textContent = L(`第 ${numText} 题`, `#${nums.map((n) => String(n).padStart(2, "0")).join(", ")}`);
        li.append(wordSpan, refSpan);
        ul.append(li);
      }
      wordsSec.append(ul);
    }
    setNotesBodyEl.append(wordsSec);

    // Section 2: All grammar points in this set
    const gramSec = document.createElement("div");
    gramSec.className = "v4-nh-notes-sec";
    const gramHead = document.createElement("h3");
    gramHead.className = "v4-nh-notes-heading";
    gramHead.textContent = L("全部语法点", "Grammar points");
    gramSec.append(gramHead);

    if (grammarItems.length === 0) {
      const empty = document.createElement("p");
      empty.className = "v4-nh-muted-note";
      empty.textContent = L("本套暂未标注考点。", "No grammar notes recorded yet.");
      gramSec.append(empty);
    } else {
      const ul = document.createElement("ul");
      ul.className = "v4-nh-notes-list v4-nh-notes-grammar";
      for (const g of grammarItems) {
        const li = document.createElement("li");
        const numSpan = document.createElement("span");
        numSpan.className = "v4-nh-notes-num";
        numSpan.textContent = String(g.num).padStart(2, "0");
        const gSpan = document.createElement("span");
        gSpan.className = "v4-nh-notes-gtext";
        gSpan.lang = "zh-CN";
        gSpan.textContent = g.grammar;
        li.append(numSpan, gSpan);
        ul.append(li);
      }
      gramSec.append(ul);
    }
    setNotesBodyEl.append(gramSec);

    // Section 3: Unused vocabulary from 词表
    if (unusedVocab.length > 0) {
      const unusedSec = document.createElement("div");
      unusedSec.className = "v4-nh-notes-sec v4-nh-notes-unused";
      const uHead = document.createElement("h3");
      uHead.className = "v4-nh-notes-heading";
      uHead.textContent = L(`未用到的词（${unusedVocab.length}）`, `Unused vocabulary (${unusedVocab.length})`);
      unusedSec.append(uHead);

      const line = document.createElement("p");
      line.className = "v4-nh-unused-line";
      line.lang = "ja";
      line.textContent = unusedVocab.map(formatVocabEntry).join(" · ");
      unusedSec.append(line);
      setNotesBodyEl.append(unusedSec);
    }
  }

  function buildAskSection(item: ReviewCard, entry: { text?: string }, isLocal: boolean): HTMLElement {
    const uid = item.uid;
    const fold = document.createElement("details");
    fold.className = "v4-nh-ask";
    fold.open = askOpen.has(uid);
    fold.addEventListener("toggle", () => {
      if (fold.open) {
        askOpen.add(uid);
        body.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
      } else askOpen.delete(uid);
    });
    const summary = document.createElement("summary");
    summary.className = "v4-nh-api-summary v4-nh-ask-summary";
    fold.append(summary);
    const body = document.createElement("div");
    body.className = "v4-nh-ask-body";
    fold.append(body);

    const who = () => (askProviderConfig(aiConfig).provider === "openai" ? "GPT · OpenAI" : "GPT · Codex（本机）");

    const paint = () => {
      const thread = askThreads[uid] ?? [];
      summary.textContent = thread.length > 0 ? L(`追问 GPT（${thread.length}）`, `Ask GPT (${thread.length})`) : L("追问 GPT", "Ask GPT");
      body.replaceChildren();

      thread.forEach((turn) => {
        const qEl = document.createElement("p");
        qEl.className = "v4-nh-ask-q";
        qEl.textContent = turn.q;
        const aEl = document.createElement("p");
        aEl.className = "v4-nh-ask-a";
        aEl.textContent = turn.a;
        body.append(qEl, aEl);
      });

      const pending = askPending[uid];
      if (pending) {
        const qEl = document.createElement("p");
        qEl.className = "v4-nh-ask-q";
        qEl.textContent = pending.q;
        const liveEl = document.createElement("p");
        liveEl.className = "v4-nh-ask-a is-live";
        liveEl.textContent = pending.a || L("GPT 思考中…", "Thinking…");
        body.append(qEl, liveEl);
      }

      const input = document.createElement("textarea");
      input.className = "v4-nh-input v4-nh-ask-input";
      input.rows = 2;
      input.placeholder = L(
        "对这句有什么疑问？比如：为什么用「に」不用「で」？换成敬语怎么说？",
        "Any question about this sentence? e.g. why に and not で?",
      );
      input.setAttribute("aria-label", L("追问这一句", "Ask about this sentence"));
      input.value = askDrafts[uid] ?? "";
      input.disabled = askBusy.has(uid);
      input.addEventListener("input", () => {
        askDrafts[uid] = input.value;
      });

      const row = document.createElement("div");
      row.className = "v4-nh-ask-row";
      const send = document.createElement("button");
      send.type = "button";
      send.className = "v4-nh-text-btn";
      send.textContent = askBusy.has(uid) ? L("GPT 思考中…", "Thinking…") : L("问 →", "Ask →");
      send.disabled = askBusy.has(uid);
      const via = document.createElement("span");
      via.className = "v4-nh-ask-via";
      via.textContent = who();
      row.append(send);
      if (thread.length > 0 && !askBusy.has(uid)) {
        const clear = document.createElement("button");
        clear.type = "button";
        clear.className = "v4-nh-text-btn";
        clear.textContent = L("清空追问", "Clear");
        clear.addEventListener("click", () => {
          if (!window.confirm(L("清空这一句的追问记录？", "Clear this thread?"))) return;
          delete askThreads[uid];
          saveAskThreads(askThreads);
          paint();
        });
        row.append(clear);
      }
      row.append(via);

      const submit = async () => {
        const question = input.value.trim();
        if (!question || askBusy.has(uid)) return;
        askBusy.add(uid);
        delete askErrors[uid];
        askPending[uid] = { q: question, a: "" };
        askDrafts[uid] = "";
        paint();
        try {
          const ans = await askAboutQuestion(
            aiConfig,
            {
              bg: item.bg,
              cn: item.cn,
              words: (item.words ?? []).map(formatVocabEntry),
              grammar: item.grammar,
              answer: item.answer,
              draft: entry.text,
              reason: isLocal ? item.reason : undefined,
            },
            askThreads[uid] ?? [],
            question,
            mockAI,
            (partial) => {
              const pend = askPending[uid];
              if (!pend) return;
              pend.a = partial;
              const live = fold.querySelector<HTMLParagraphElement>(".v4-nh-ask-a.is-live");
              if (live) live.textContent = partial;
            },
          );
          (askThreads[uid] ??= []).push({ q: question, a: ans || L("（没有返回内容）", "(empty)"), t: new Date().toISOString() });
          saveAskThreads(askThreads);
        } catch (err) {
          askErrors[uid] = err instanceof Error ? err.message : String(err);
          askDrafts[uid] = question;
        } finally {
          delete askPending[uid];
          askBusy.delete(uid);
          if (fold.isConnected) paint();
        }
      };
      send.addEventListener("click", () => void submit());
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
          ev.preventDefault();
          void submit();
        }
      });

      body.append(input, row);
      if (askErrors[uid]) {
        const err = document.createElement("p");
        err.className = "v4-nh-feedback v4-nh-ask-error";
        err.textContent = askErrors[uid];
        body.append(err);
      }
    };
    paint();
    return fold;
  }

  function persistState(): void {
    if (!writeState(state)) {
      storageBlocked = true;
      renderChrome();
    }
  }

  function persistSets(): void {
    if (!saveLocalSets(localSets)) {
      storageBlocked = true;
      renderChrome();
    }
  }

  function renderFeedback(el: HTMLElement, messages: string[], kind: "error" | "ok"): void {
    el.replaceChildren();
    if (messages.length === 0) return;
    el.dataset.kind = kind;
    messages.forEach((msg) => {
      const p = document.createElement("p");
      p.textContent = msg;
      el.append(p);
    });
  }

  function openDrawer(name: "studio" | "sets" | null): void {
    studioDrawer.hidden = name !== "studio";
    setsDrawer.hidden = name !== "sets";
    leadEl.hidden = name === "studio"; // 工坊就展开在主入口的位置
    for (const btn of drawerTriggers) {
      btn.setAttribute("aria-expanded", String(btn.dataset.nhToggleDrawer === name));
    }
    if (name === "sets") renderSetsList();
    if (name) renderStudioMeta();
  }

  const CUSTOM_MODEL_VALUE = "__custom__";

  function populateModelSelect(
    selectEl: HTMLSelectElement,
    inputEl: HTMLInputElement,
    presets: readonly { id: string; zh: string; en: string }[],
    currentModel: string,
  ): void {
    selectEl.replaceChildren();
    for (const item of presets) {
      selectEl.add(new Option(isEn() ? item.en : item.zh, item.id));
    }
    selectEl.add(new Option(L("自定义…", "Custom…"), CUSTOM_MODEL_VALUE));

    const matched = presets.some((item) => item.id === currentModel);
    if (matched) {
      selectEl.value = currentModel;
      inputEl.hidden = true;
      inputEl.value = currentModel;
    } else {
      selectEl.value = CUSTOM_MODEL_VALUE;
      inputEl.hidden = false;
      inputEl.value = currentModel;
    }
  }

  function readModelSelection(selectEl: HTMLSelectElement, inputEl: HTMLInputElement, fallback: string): string {
    if (selectEl.value === CUSTOM_MODEL_VALUE) {
      return inputEl.value.trim() || fallback;
    }
    return selectEl.value || fallback;
  }

  function syncApiInputsFromConfig(): void {
    const p = aiConfig.provider;
    for (const btn of providerBtns) {
      btn.setAttribute("aria-pressed", String(btn.dataset.nhProvider === p));
    }
    keyLabelEl.textContent = `${providerLabel(p)} API Key`;
    // Codex 走本机桥，不需要 Key
    const keyField = apiKeyInput.closest<HTMLElement>(".v4-nh-field");
    if (keyField) keyField.hidden = p === "codex";
    apiForgetBtn.hidden = p === "codex";
    const storedKey = p === "codex" ? "" : (aiConfig.keys[p] ?? "");
    if (apiKeyInput.value !== storedKey) apiKeyInput.value = storedKey;
    populateModelSelect(apiVisionSelect, apiVisionInput, MODEL_PRESETS[p].vision, getActiveVisionModel(aiConfig));
    populateModelSelect(apiTextSelect, apiTextInput, MODEL_PRESETS[p].text, getActiveTextModel(aiConfig));
    apiVisionInput.placeholder = L(`自定义识图模型（如 ${defaultModelFor(p)}）`, `Custom vision model (e.g. ${defaultModelFor(p)})`);
    apiTextInput.placeholder = L(
      p === "deepseek" ? "自定义模型（如 deepseek-v4-pro）" : "自定义模型（如 gpt-5）",
      p === "deepseek" ? "Custom model (e.g. deepseek-v4-pro)" : "Custom model (e.g. gpt-5)",
    );
    providerHintEl.textContent =
      p === "codex"
        ? L(
            "Codex（本机）：用你电脑上已登录 ChatGPT 的 Codex CLI 识图、出题和批改，不用 API Key，也不另外花钱（占用订阅额度）。使用前先双击 tools/zhongfanri/启动Codex桥.command 并保持窗口开着。只能在这台电脑上用，每步约 1 分钟。",
            "Codex (local): uses the Codex CLI signed in with your ChatGPT plan. Start tools/zhongfanri/启动Codex桥.command first and keep it open. Works only on this computer.",
          )
        : p === "deepseek"
        ? L(
            "当前服务商：DeepSeek（Chat Completions）。识图模型只列支持图片的模型，出题与批改可选更强的仅文字模型。密钥仅存在当前浏览器（jpReviewAI）。",
            "Provider: DeepSeek (Chat Completions). Vision lists image-capable models only; text & grading can use a stronger text-only model. Keys stay in jpReviewAI.",
          )
        : L(
            "当前服务商：OpenAI（Responses API）。识图与出题批改均支持按需选模型或自定义模型 ID。密钥仅存在当前浏览器（jpReviewAI）。",
            "Provider: OpenAI (Responses API). Choose preset models or enter a custom model ID. Keys stay in jpReviewAI.",
          );
  }

  /** 本套句数（10 / 20）和对应的内容分配 */
  function renderSetSize(): void {
    for (const btn of sizeBtns) {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.nhSize) === setSize));
    }
    const plan = moduleRanges(setSize);
    sizePlanEl.textContent = L(
      plan.map((m) => `${m.name} ${m.count} 句`).join(" · "),
      plan.map((m) => `${m.en} ${m.count}`).join(" · "),
    );
    studioTitleEl.textContent = L(`从词表照片生成一套 ${setSize} 题`, `Create a ${setSize}-sentence set from vocab photos`);
    apiGenerateBtn.textContent = L(`生成 ${setSize} 句 →`, `Generate ${setSize} questions →`);
  }

  function renderStudioMeta(): void {
    renderSetSize();
    const report = computeLevelReport(localSets);
    const errText =
      report.topErrors.length > 0
        ? report.topErrors.map(([tag, n]) => `${tag}×${n}`).join(" · ")
        : L("暂无历史错因", "No recurring errors yet");
    levelLineEl.textContent = L(
      `当前等级：[${report.levels.join(", ")}]（日常语法 / 词汇口语 / 商务日语 / 生活口语） · 高频错因：${errText}`,
      `Current levels: [${report.levels.join(", ")}] · Frequent errors: ${errText}`,
    );

    const direct = hasDirectAPI();
    const pName = providerLabel(aiConfig.provider);
    const vModel = getActiveVisionModel(aiConfig);
    const tModel = getActiveTextModel(aiConfig);
    const modelPair = vModel === tModel ? tModel : `${vModel} / ${tModel}`;

    void direct;
    fillMockGenBtn.hidden = !mockAI;
    fillMockVocabBtn.hidden = !mockAI;
    apiModeTag.hidden = !mockAI;
    apiModeTag.textContent = mockAI
      ? L(`API 模拟模式（?mockai） · ${pName}（${modelPair}）`, `API mock mode (?mockai) · ${pName} (${modelPair})`)
      : L(`API 直连模式 · ${pName}（${modelPair}）`, `Direct API · ${pName} (${modelPair})`);
    apiSummaryEl.textContent = getActiveKey(aiConfig)
      ? L(`连接设置 · ${pName}`, `Connection · ${pName}`)
      : mockAI
        ? L(`连接设置 · ${pName}（模拟）`, `Connection · ${pName} (mock)`)
        : L("连接设置 · 先填入 Key", "Connection · enter your key first");
    syncApiInputsFromConfig();
  }

  function renderThumbs(): void {
    thumbsEl.replaceChildren();
    photoClearBtn.hidden = uploadedPhotos.length === 0;
    thumbsEl.hidden = uploadedPhotos.length === 0;
    updateVocabCount();
    for (const photo of uploadedPhotos) {
      const fig = document.createElement("figure");
      fig.className = "v4-nh-thumb";
      const img = document.createElement("img");
      img.src = photo.dataUrl;
      img.alt = photo.name;
      const cap = document.createElement("figcaption");
      cap.textContent = photo.name;
      fig.append(img, cap);
      thumbsEl.append(fig);
    }
  }

  function updateVocabCount(): void {
    const lines = vocabEditor.value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    vocabCountEl.textContent = lines.length > 0 ? L(`${lines.length} 词`, `${lines.length} words`) : "";
    // 一次只给一个主要动作：有照片还没词表时先识图，其余时候直接出题
    const hasPhotos = uploadedPhotos.length > 0;
    apiOcrBtn.hidden = !hasPhotos;
    apiGenerateBtn.hidden = hasPhotos && lines.length === 0;
  }

  function setApiBusy(busy: boolean, labelText = ""): void {
    apiBusy = busy;
    apiWashEl.hidden = !busy;
    apiWashLabel.textContent = labelText;
    apiOcrBtn.disabled = busy;
    manualVocabBtn.disabled = busy;
    apiGenerateBtn.disabled = busy;
    apiTestBtn.disabled = busy;
  }

  function renderSetsList(): void {
    setsListEl.replaceChildren();
    const stems = Object.keys(localSets).sort((a, b) => b.localeCompare(a));
    if (stems.length === 0) {
      const empty = document.createElement("p");
      empty.className = "v4-nh-muted-note";
      empty.textContent = L(
        "浏览器里还没有本地套题。可以用「出一套新题」生成，或导入已有的 YYYY-MM-DD-NN.json。",
        "No browser-local sets yet. Generate a new set or import an existing YYYY-MM-DD-NN.json file.",
      );
      setsListEl.append(empty);
      return;
    }

    for (const stem of stems) {
      const rec = localSets[stem];
      const graded = rec.题目.filter((q) => typeof q.分数 === "number").length;
      const totalScore =
        graded === rec.题目.length ? rec.题目.reduce((sum, q) => sum + (q.分数 ?? 0), 0) : null;

      const row = document.createElement("div");
      row.className = "v4-nh-set-row";

      const info = document.createElement("div");
      info.className = "v4-nh-set-info";
      const nameSpan = document.createElement("span");
      nameSpan.className = "v4-nh-set-stem";
      nameSpan.textContent = stem;
      const metaSpan = document.createElement("span");
      metaSpan.className = "v4-nh-muted-note";
      metaSpan.textContent =
        totalScore !== null
          ? L(`已批改 ${graded}/${rec.题目.length} · 总分 ${totalScore}/${rec.题目.length * 5}`, `Graded ${graded}/${rec.题目.length} · ${totalScore}/${rec.题目.length * 5}`)
          : L(`已批改 ${graded}/${rec.题目.length} · 等级 [${rec.等级.join(",")}]`, `Graded ${graded}/${rec.题目.length} · levels [${rec.等级.join(",")}]`);
      info.append(nameSpan, metaSpan);

      const ops = document.createElement("div");
      ops.className = "v4-nh-inline-actions";

      const viewBtn = document.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "v4-nh-text-btn";
      viewBtn.textContent = L("切换查看", "Open");
      viewBtn.addEventListener("click", () => {
        mode = "all";
        setSel.value = stem;
        weekSel.value = "";
        sceneSel.value = "";
        typeSel.value = "";
        applyFilter(0);
        openDrawer(null);
      });

      const sep1 = document.createElement("span");
      sep1.className = "v4-nh-sep";
      sep1.textContent = "·";

      const exportBtn = document.createElement("button");
      exportBtn.type = "button";
      exportBtn.className = "v4-nh-text-btn v4-nh-inline-accent";
      exportBtn.textContent = L("导出 JSON ↓", "Export JSON ↓");
      exportBtn.addEventListener("click", () => {
        downloadRecordJson(stem, rec);
        renderFeedback(setsFeedbackEl, [L(`已导出 ${stem}.json`, `Exported ${stem}.json`)], "ok");
      });

      const sep2 = document.createElement("span");
      sep2.className = "v4-nh-sep";
      sep2.textContent = "·";

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "v4-nh-text-btn";
      delBtn.textContent = L("删除", "Delete");
      delBtn.addEventListener("click", () => {
        if (!window.confirm(L(`确定删除 ${stem} 这一套（${rec.题目.length} 题和批改记录）吗？删除后不能恢复，需要的话先导出 JSON。`, `Delete set ${stem}? This cannot be undone.`))) return;
        delete localSets[stem];
        persistSets();
        refreshAll(0);
        renderSetsList();
      });

      ops.append(viewBtn, sep1, exportBtn, sep2, delBtn);
      row.append(info, ops);
      setsListEl.append(row);
    }
  }

  function renderChrome(): void {
    renderSetSize();
    const localCount = Object.keys(localSets).length;
    setsTriggerBtn.textContent =
      localCount > 0 ? L(`本地套题 (${localCount})`, `Local sets (${localCount})`) : L("本地套题", "Local sets");

    modeNoteEl.textContent = isDemo
      ? L("体验模式 · 示例不计成绩", "Demo mode · examples are not scored")
      : localCount > 0 && buildCards.length === 0
        ? L(`浏览器本地题库 · ${bank.length} 句`, `Local archive · ${bank.length} sentences`)
        : L(`已收录 ${bank.length} 句`, `${bank.length} sentences archived`);

    if (storageBlocked) {
      footNoteEl.textContent = L(
        "当前浏览器禁止本地保存，练习草稿、套题与进度仅在本次访问有效。",
        "Local storage is unavailable in this browser; drafts, sets, and progress apply to this session only.",
      );
    } else if (isDemo) {
      footNoteEl.textContent = L(
        "现在是 5 道示例。点「出一套新题」，用自己的词表出 10 或 20 句。",
        "These are 5 examples. Use “Start a new set” to make 10 or 20 sentences from your own words.",
      );
    } else {
      footNoteEl.textContent = L(
        "草稿、答案和分数只存在这个浏览器里，不会公开。",
        "Drafts, answers and scores stay in this browser and are never published.",
      );
    }
    renderStudioMeta();
  }

  function renderQueue(): void {
    const done = rows.filter((c) => state[c.uid]?.done).length;
    const remain = rows.length - done;
    const pct = rows.length ? Math.round((done / rows.length) * 100) : 0;

    summaryEl.textContent = L(
      `已掌握 ${done} / ${rows.length} 句 · 待复习 ${remain} 句`,
      `Mastered ${done} / ${rows.length} · ${remain} to review`,
    );
    progressFillEl.style.width = `${pct}%`;
    progressBarEl.setAttribute("aria-valuenow", String(done));
    progressBarEl.setAttribute("aria-valuemax", String(rows.length));
    countEl.textContent = L(`${rows.length} 句`, `${rows.length} items`);

    listEl.replaceChildren();
    const isSetView = Boolean(setSel.value);

    const createQueueButton = (item: ReviewCard, idx: number): HTMLButtonElement => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = idx === pos ? "v4-nh-qitem is-selected" : "v4-nh-qitem";
      btn.setAttribute("aria-current", idx === pos ? "true" : "false");

      const marker = document.createElement("span");
      marker.className = "v4-nh-qmark";
      const st = state[item.uid];

      if (isSetView) {
        marker.textContent = String(item.num).padStart(2, "0");
      } else if (st?.done) {
        marker.textContent = "✓";
        marker.dataset.state = "done";
      } else if (st?.flag) {
        marker.textContent = "★";
        marker.dataset.state = "flag";
      } else if (item.source === "local" && typeof item.score === "number") {
        marker.textContent = `${item.score}`;
        marker.dataset.state = item.score < 5 ? "wrong" : "done";
      } else {
        marker.textContent = String(idx + 1).padStart(2, "0");
      }

      const labelSpan = document.createElement("span");
      labelSpan.className = "v4-nh-qtext";
      labelSpan.lang = "zh-CN";
      labelSpan.textContent = item.cn;

      btn.append(marker, labelSpan);

      if (isSetView) {
        const badge = document.createElement("span");
        badge.className = "v4-nh-qstate";
        if (st?.done) {
          badge.textContent = "✓";
          badge.dataset.state = "done";
        } else if (st?.flag) {
          badge.textContent = "★";
          badge.dataset.state = "flag";
        } else if (item.source === "local" && typeof item.score === "number") {
          badge.textContent = `${item.score}/5`;
          badge.dataset.state = item.score < 5 ? "wrong" : "done";
        }
        if (badge.textContent) btn.append(badge);
      }

      btn.addEventListener("click", () => show(idx));
      return btn;
    };

    if (isSetView) {
      const viewStem = setSel.value;
      const viewSize = setSizeOf(bank.filter((c) => c.setStem === viewStem).length);
      for (const mod of moduleRanges(viewSize)) {
        const groupItems = rows
          .map((item, idx) => ({ item, idx }))
          .filter(({ item }) => item.num >= mod.start && item.num <= mod.end);
        if (groupItems.length === 0) continue;

        const heading = document.createElement("p");
        heading.className = "v4-nh-qgroup";
        heading.textContent = L(`${mod.name} · ${mod.range}`, `${mod.en} · ${mod.range}`);
        listEl.append(heading);

        for (const { item, idx } of groupItems) {
          listEl.append(createQueueButton(item, idx));
        }
      }
    } else {
      rows.forEach((item, idx) => {
        listEl.append(createQueueButton(item, idx));
      });
    }

    const active = listEl.querySelector<HTMLElement>(".v4-nh-qitem.is-selected");
    if (active) {
      const targetTop = active.offsetTop - listEl.offsetTop - 96;
      listEl.scrollTop = Math.max(0, targetTop);
    }
  }

  function renderSetSummary(stem: string | undefined): void {
    setSummaryEl.replaceChildren();
    if (!stem || !localSets[stem]) {
      setSummaryEl.hidden = true;
      return;
    }
    const rec = localSets[stem];
    if (!isValidSetLength(rec.题目.length) || rec.题目.some((q) => typeof q.分数 !== "number")) {
      setSummaryEl.hidden = true;
      return;
    }

    setSummaryEl.hidden = false;
    const { scores: groupScores, max: groupMax } = groupScoresOf(rec.题目);
    const total = groupScores.reduce((a, b) => a + b, 0);
    const { levels: nextLevels } = computeLevelReport(localSets);

    const head = document.createElement("div");
    head.className = "v4-nh-drawer-head";
    const hWrap = document.createElement("div");
    const kicker = document.createElement("p");
    kicker.className = "v4-nh-kicker";
    kicker.textContent = L(`整套完成 · ${stem}`, `Set completed · ${stem}`);
    const title = document.createElement("h3");
    title.className = "v4-nh-drawer-title";
    title.textContent = L(`总分 ${total} / ${rec.题目.length * 5} · 下次等级 [${nextLevels.join(", ")}]`, `Total ${total}/${rec.题目.length * 5} · Next levels [${nextLevels.join(", ")}]`);
    hWrap.append(kicker, title);

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "v4-nh-text-btn v4-nh-inline-accent";
    exportBtn.textContent = L("导出本套 JSON ↓", "Export JSON ↓");
    exportBtn.addEventListener("click", () => downloadRecordJson(stem, rec));
    head.append(hWrap, exportBtn);

    const groupsLine = document.createElement("p");
    groupsLine.className = "v4-nh-drawer-meta";
    groupsLine.textContent = MODULES.map((m, i) => `${m} ${groupScores[i]}/${groupMax[i]}`).join(" · ");

    setSummaryEl.append(head, groupsLine);

    if (rec.建议.length > 0) {
      const list = document.createElement("ol");
      list.className = "v4-nh-advice-list";
      rec.建议.forEach((item) => {
        const li = document.createElement("li");
        li.lang = "zh-CN";
        li.textContent = item;
        list.append(li);
      });
      setSummaryEl.append(list);
    }
  }

  function mergeGradingResults(
    stem: string,
    submissions: Array<{ num: number; answer: string }>,
    results: GradeItemResult[],
    advice: string[],
  ): { completedNow: boolean } {
    const rec = localSets[stem];
    if (!rec) return { completedNow: false };
    const wasComplete = isValidSetLength(rec.题目.length) && rec.题目.every((q) => typeof q.分数 === "number");
    const answerByNum = new Map(submissions.map((s) => [s.num, s.answer.trim()]));
    const today = todayISO();

    for (const r of results) {
      const q = rec.题目[r.num - 1];
      if (!q) continue;
      const submitted = answerByNum.get(r.num) || state[`${stem}-${r.num}`]?.text?.trim() || "（放弃）";
      if (typeof q.分数 !== "number") {
        // First grading: write primary fields
        q.答案 = submitted;
        q.分数 = r.分数;
        q.错因 = r.错因;
        q.订正 = r.订正;
        if (r.理由) q.理由 = r.理由;
        if (r.口语) q.口语 = r.口语;
        if (r.句型) q.句型 = r.句型;
        if (r.单词) q.单词 = r.单词;
        if (r.要点) q.要点 = r.要点;
        if (Array.isArray(r.关键词) && r.关键词.length > 0) q.关键词 = r.关键词;
      } else {
        // Re-attempt: keep first score untouched, append to 重答
        if (!Array.isArray(q.重答)) q.重答 = [];
        q.重答.push({
          日期: today,
          回答: submitted,
          分数: r.分数,
          错因: r.错因,
          订正: r.订正,
          理由: r.理由 || undefined,
          ...(r.口语 ? { 口语: r.口语 } : {}),
          ...(r.句型 ? { 句型: r.句型 } : {}),
          ...(r.单词 ? { 单词: r.单词 } : {}),
          ...(r.要点 ? { 要点: r.要点 } : {}),
          ...(Array.isArray(r.关键词) && r.关键词.length > 0 ? { 关键词: r.关键词 } : {}),
        });
        if ((!q.关键词 || q.关键词.length === 0) && Array.isArray(r.关键词) && r.关键词.length > 0) {
          q.关键词 = r.关键词;
        }
      }
    }

    if (advice.length > 0) {
      rec.建议 = advice.slice(0, 3);
    }

    persistSets();
    const isNowComplete = isValidSetLength(rec.题目.length) && rec.题目.every((q) => typeof q.分数 === "number");
    return { completedNow: !wasComplete && isNowComplete };
  }

  function collectSubmissionsFor(card: ReviewCard, scope: "single" | "group" | "set"): Array<{ num: number; answer: string }> {
    const stem = card.setStem;
    if (!stem || !localSets[stem]) return [];
    const rec = localSets[stem];
    if (scope === "set") {
      // 整套：只批还没批改过的题
      return rec.题目
        .map((q, idx) => ({ q, num: idx + 1 }))
        .filter(({ q }) => typeof q.分数 !== "number")
        .map(({ num }) => ({ num, answer: state[`${stem}-${num}`]?.text ?? "" }));
    }
    if (scope === "single") {
      const text = state[card.uid]?.text ?? "";
      return [{ num: card.num, answer: text }];
    }
    const group = moduleRangeForNum(card.num, setSizeOf(rec.题目.length));
    const out: Array<{ num: number; answer: string }> = [];
    for (let num = group.start; num <= group.end && num <= rec.题目.length; num++) {
      const uid = `${stem}-${num}`;
      out.push({ num, answer: state[uid]?.text ?? "" });
    }
    return out;
  }

  function willCompleteWith(stem: string, nums: number[]): boolean {
    const rec = localSets[stem];
    if (!rec || !isValidSetLength(rec.题目.length)) return false;
    const incoming = new Set(nums);
    return rec.题目.every((q, idx) => typeof q.分数 === "number" || incoming.has(idx + 1));
  }

  async function addHandwritingFiles(files: File[]): Promise<void> {
    const imgs = files.filter((f) => f.type.startsWith("image/"));
    if (imgs.length === 0) return;
    for (const f of imgs) {
      try {
        handwritingPhotos.push({ name: f.name || `答卷-${handwritingPhotos.length + 1}`, dataUrl: await compressImageFile(f, 2000) });
      } catch {
        handwritingErrors = [L("有一张图片读取失败，请换一张。", "Could not read one image.")];
      }
    }
    handwritingMessage = L(`已加入 ${imgs.length} 张，共 ${handwritingPhotos.length} 张。`, `Added ${imgs.length}.`);
    renderCard(true);
  }

  async function runHandwritingOcr(stem: string): Promise<void> {
    const rec = localSets[stem];
    if (!rec || handwritingBusy || handwritingPhotos.length === 0) return;
    handwritingBusy = true;
    handwritingErrors = [];
    handwritingMessage = L(`正在用 ${providerLabel(aiConfig.provider)} 识别手写答卷…`, `Reading handwriting via ${providerLabel(aiConfig.provider)}…`);
    renderCard(true);
    try {
      const res = await recognizeHandwrittenAnswers(
        aiConfig,
        handwritingPhotos.map((p) => p.dataUrl),
        rec.题目.map((q, idx) => ({ num: idx + 1, 中文: q.中文 })),
        mockAI,
      );
      const filled: number[] = [];
      for (const a of res.answers ?? []) {
        const num = Number(a.num);
        const text = String(a.答案 ?? "").trim();
        if (!Number.isInteger(num) || num < 1 || num > rec.题目.length || !text) continue;
        const uid = `${stem}-${num}`;
        (state[uid] ??= {}).text = text;
        filled.push(num);
      }
      persistState();
      const missing = rec.题目.map((_, i) => i + 1).filter((n) => !filled.includes(n));
      handwritingPhotos = [];
      handwritingMessage =
        L(`已识别并填入 ${filled.length} / ${rec.题目.length} 题。`, `Filled ${filled.length} / ${rec.题目.length}.`) +
        (missing.length ? L(`第 ${missing.join("、")} 题没找到，可以手动补上。`, ` Missing: ${missing.join(", ")}.`) : "") +
        (res.notes ? ` ${res.notes}` : "") +
        L(" 翻几题核对一下，没问题就点「批改整套」。", " Review, then grade the whole set.");
    } catch (err) {
      handwritingErrors = [err instanceof Error ? err.message : L("识别失败，请重试。", "Recognition failed.")];
      handwritingMessage = "";
    } finally {
      handwritingBusy = false;
      renderCard(true);
    }
  }

  /** 旧题补讲解：用当时的答案重新请求，只写入「地道说法」「要记住的」，分数和原批改不动 */
  function missingNotesNums(stem: string): number[] {
    const rec = localSets[stem];
    if (!rec) return [];
    return rec.题目
      .map((q, i) => ({ q, num: i + 1 }))
      .filter(({ q }) => typeof q.分数 === "number" && !q.口语 && !mergeKeyNote(q))
      .map(({ num }) => num);
  }

  async function runFillNotes(card: ReviewCard): Promise<void> {
    const stem = card.setStem;
    if (!stem || !localSets[stem] || gradingBusy) return;
    if (!hasDirectAPI()) {
      gradingErrors = [L("补讲解需要先在「连接设置」里连好 Codex 或 API。", "Connect Codex or an API first.")];
      renderCard(true);
      return;
    }
    const rec = localSets[stem];
    const nums = missingNotesNums(stem);
    if (nums.length === 0) return;
    const submissions = nums.map((num) => {
      const a = rec.题目[num - 1].答案 ?? "";
      return { num, answer: a === "（放弃）" ? "" : a };
    });
    gradingBusy = true;
    gradingErrors = [];
    gradingMessage = L(`正在给 ${nums.length} 道旧题补上「地道说法」和「要记住的」（分数不变）…`, `Adding notes to ${nums.length} graded questions…`);
    renderCard(true);
    try {
      const chunks: Array<typeof submissions> = [];
      for (let k = 0; k < submissions.length; k += 5) chunks.push(submissions.slice(k, k + 5));
      const results = (await Promise.all(chunks.map((chunk) => gradeQuestions(aiConfig, rec, chunk, mockAI)))).flat();
      for (const r of results) {
        const q = rec.题目[r.num - 1];
        if (!q) continue;
        if (r.口语) q.口语 = r.口语;
        if (r.要点) q.要点 = r.要点;
      }
      persistSets();
      gradingBusy = false;
      gradingMessage = L("讲解已补上。", "Notes added.");
      const targetUid = card.uid;
      rebuildBank();
      populateAllSelects();
      applyFilterKeepUid(targetUid, true);
    } catch (err) {
      gradingBusy = false;
      gradingMessage = "";
      gradingErrors = [err instanceof Error ? err.message : L("补讲解失败，请重试。", "Failed.")];
      renderCard(true);
    }
  }

  async function runApiGrading(card: ReviewCard, scope: "single" | "group" | "set"): Promise<void> {
    const stem = card.setStem;
    if (!stem || !localSets[stem] || gradingBusy) return;
    const rec = localSets[stem];
    const submissions = collectSubmissionsFor(card, scope);
    if (
      scope === "single" &&
      !submissions[0]?.answer.trim() &&
      !window.confirm(L("这句还没有写答案，批改会记 0 分。确定吗？", "This answer is empty and will score 0. Grade anyway?"))
    ) {
      return;
    }
    if (scope === "set") {
      if (submissions.length === 0) {
        gradingErrors = [L(`这一套 ${rec.题目.length} 题都已经批改过了。`, `All ${rec.题目.length} questions are already graded.`)];
        renderCard(true);
        return;
      }
      const empty = submissions.filter((s) => !s.answer.trim()).map((s) => s.num);
      if (
        empty.length > 0 &&
        !window.confirm(L(`第 ${empty.join("、")} 题还没有答案，批改时会按「未作答」记 0 分。确定现在批改整套吗？`, `Questions ${empty.join(", ")} are empty and will score 0. Grade now?`))
      ) {
        return;
      }
    }

    gradingBusy = true;
    gradingErrors = [];
    const pName = providerLabel(aiConfig.provider);
    gradingMessage =
      scope === "set"
        ? L(`正在用 ${pName} 分 ${Math.ceil(submissions.length / 5)} 组同时批改 ${submissions.length} 题，大约半分钟到一分钟…`, `Grading ${submissions.length} questions in parallel via ${pName}…`)
        : scope === "group"
        ? L(`正在用 ${pName} 批改本组 ${submissions.length} 题…`, `Grading this ${submissions.length}-question group via ${pName}…`)
        : L(`正在用 ${pName} 批改本题…`, `Grading this sentence via ${pName}…`);
    renderCard(true);

    try {
      // 整套批改：按 5 题一组并行发出，比一次批整套快好几倍
      const chunks: Array<typeof submissions> = [];
      for (let k = 0; k < submissions.length; k += 5) chunks.push(submissions.slice(k, k + 5));
      const results = (
        await Promise.all(chunks.map((chunk) => gradeQuestions(aiConfig, rec, chunk, mockAI)))
      ).flat();
      const { completedNow } = mergeGradingResults(stem, submissions, results, []);
      if (completedNow && rec.建议.length === 0) {
        gradingMessage = L("整套已完成，正在生成复盘建议…", "Set complete, generating review suggestions…");
        renderCard(true);
        const { levels: nextLevels } = computeLevelReport(localSets);
        rec.建议 = await generateSetAdvice(aiConfig, rec, nextLevels, mockAI);
        persistSets();
      }
      gradingBusy = false;
      gradingMessage = L("批改已合并入本地记录。", "Grading saved to local set.");
      const targetUid = card.uid;
      rebuildBank();
      populateAllSelects();
      applyFilterKeepUid(targetUid, true);
    } catch (err) {
      gradingBusy = false;
      gradingMessage = "";
      gradingErrors = [err instanceof Error ? err.message : L("批改失败，请重试。", "Grading failed.")];
      renderCard(true);
    }
  }

  function applyFilterKeepUid(targetUid: string, openAnswer = false): void {
    for (const btn of modeBtns) {
      btn.setAttribute("aria-pressed", String(btn.dataset.nihongoMode === mode));
    }
    const st = setSel.value;
    const w = weekSel.value;
    const sc = sceneSel.value;
    const tp = typeSel.value;
    rows = bank.filter(
      (item) =>
        (!st || item.setStem === st) &&
        (!w || item.week === w) &&
        (!sc || item.scene === sc) &&
        (!tp || item.type === tp) &&
        (mode === "all" || (mode === "wrong" ? item.isWrong : Boolean(state[item.uid]?.flag))),
    );
    const found = rows.findIndex((c) => c.uid === targetUid);
    pos = found >= 0 ? found : Math.max(0, Math.min(pos, Math.max(0, rows.length - 1)));
    answerOpen = openAnswer;
    renderChrome();
    renderSetNotes();
    renderQueue();
    renderCard(true);
  }

  function makeSep(): HTMLElement {
    const sep = document.createElement("span");
    sep.className = "v4-nh-sep";
    sep.setAttribute("aria-hidden", "true");
    sep.textContent = "·";
    return sep;
  }

  /** 没有接 API 时：复制批改指令，再把 ChatGPT 的结果粘回来 */
  async function copyGradePrompt(item: ReviewCard, scope: "single" | "group"): Promise<void> {
    const rec = localSets[item.setStem];
    if (!rec) return;
    const subs = collectSubmissionsFor(item, scope);
    const ok = await copyTextToClipboard(buildGradeRelayPrompt(rec, subs, willCompleteWith(item.setStem, subs.map((s) => s.num))));
    relayGradeOpen = true;
    gradingErrors = [];
    gradingMessage = ok
      ? L(`已复制 ${subs.length} 句的批改指令。粘到 ChatGPT，再把返回的 JSON 贴到下面。`, "Prompt copied. Paste it into ChatGPT, then paste the JSON below.")
      : L("复制失败，请检查剪贴板权限。", "Copy failed.");
    renderCard(true);
  }

  function renderCard(preserveLocalUI = false): void {
    const item = rows[pos];
    if (!preserveLocalUI) {
      answerOpen = false;
      relayGradeOpen = false;
      relayGradeDraft = "";
      gradingMessage = "";
      gradingErrors = [];
    }
    // 重绘前记住输入框焦点和光标，重绘后还原，打字不被打断
    const prevTa = cardEl.querySelector<HTMLTextAreaElement>("textarea[data-nh-uid]");
    const keepFocus =
      prevTa && document.activeElement === prevTa
        ? { uid: prevTa.dataset.nhUid, start: prevTa.selectionStart, end: prevTa.selectionEnd }
        : null;
    cardEl.replaceChildren();
    renderSetSummary(item?.source === "local" ? item.setStem : undefined);

    if (!item) {
      const wrap = document.createElement("div");
      wrap.className = "v4-nh-empty";

      const h3 = document.createElement("h2");
      h3.className = "v4-nh-empty-title";
      h3.textContent = L("这里还没有句子", "No sentences here yet");

      const p = document.createElement("p");
      p.className = "v4-nh-empty-copy";
      p.textContent =
        mode === "wrong"
          ? L("首次批改未满分的题目会收在错题本里。", "Sentences that needed correction appear in Mistakes.")
          : mode === "saved"
            ? L("在题卡右上角点「☆ 再练」即可加入此清单。", "Use “☆ Retry” on any card to collect sentences here.")
            : L("可以换一个周次、情境或模块看看。", "Try choosing a different week, context, or module.");

      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "v4-nh-action-emphasis";
      resetBtn.textContent = L("查看全部句子 →", "View all sentences →");
      resetBtn.addEventListener("click", () => {
        setSel.value = "";
        weekSel.value = "";
        sceneSel.value = "";
        typeSel.value = "";
        mode = "all";
        applyFilter(0);
      });

      wrap.append(h3, p, resetBtn);
      cardEl.append(wrap);
      return;
    }

    const entry = (state[item.uid] ??= {});
    const isLocal = item.source === "local" && Boolean(item.setStem && localSets[item.setStem]);

    // Meta row
    const headRow = document.createElement("div");
    headRow.className = "v4-nh-card-head";

    const tag = document.createElement("span");
    tag.className = "v4-nh-tag";
    const dab = document.createElement("i");
    dab.className = "v4-nh-dab";
    dab.setAttribute("aria-hidden", "true");
    const tagText = document.createElement("span");
    tagText.lang = "zh-CN";
    const origin = !setSel.value && !isDemo ? ` · ${formatSetLabel(item.setStem, isEn())}` : "";
    tagText.textContent = `${item.scene} · ${item.type}${origin}`;
    tag.append(dab, tagText);

    const flagBtn = document.createElement("button");
    flagBtn.type = "button";
    flagBtn.className = "v4-nh-text-btn v4-nh-flag";
    flagBtn.setAttribute("aria-pressed", String(Boolean(entry.flag)));
    flagBtn.textContent = entry.flag ? L("★ 再练", "★ Retry") : L("☆ 再练", "☆ Retry");
    flagBtn.addEventListener("click", () => {
      entry.flag = !entry.flag;
      if (entry.flag) entry.done = false;
      persistState();
      applyFilter(pos);
    });

    const knowBtn = document.createElement("button");
    knowBtn.type = "button";
    knowBtn.className = "v4-nh-text-btn v4-nh-know";
    knowBtn.setAttribute("aria-pressed", String(Boolean(entry.done)));
    knowBtn.textContent = entry.done
      ? L("✓ 已掌握", "✓ Mastered")
      : L("掌握了", "Got it");
    knowBtn.addEventListener("click", () => {
      entry.done = !entry.done;
      if (entry.done) entry.flag = false;
      persistState();
      const nextPos = entry.done && mode !== "saved" && pos + 1 < rows.length ? pos + 1 : pos;
      applyFilter(nextPos);
    });


    const marks = document.createElement("div");
    marks.className = "v4-nh-nav-group";
    marks.append(flagBtn, makeSep(), knowBtn);
    headRow.append(tag, marks);
    cardEl.append(headRow);

    // Context (背景)
    if (item.bg) {
      const bg = document.createElement("p");
      bg.className = "v4-nh-bg";
      bg.lang = "zh-CN";
      bg.textContent = item.bg;
      cardEl.append(bg);
    }

    // Chinese prompt (中文)
    const cn = document.createElement("h2");
    cn.className = "v4-nh-cn";
    cn.lang = "zh-CN";
    cn.textContent = item.cn;
    cardEl.append(cn);

    // 作答提示：本题要用的单词（来自拍的词表）和语法，直接写在中文下面
    const hintWords = item.words ?? [];
    if (hintWords.length > 0 || item.grammar) {
      const hint = document.createElement("div");
      hint.className = "v4-nh-study-notes v4-nh-prompt-hint";
      if (hintWords.length > 0) {
        const r = document.createElement("p");
        r.className = "v4-nh-study-row";
        const l = document.createElement("span");
        l.className = "v4-nh-study-label";
        l.textContent = L("用词", "Use");
        const v = document.createElement("span");
        v.className = "v4-nh-study-val";
        v.lang = "ja";
        v.textContent = hintWords.map(formatVocabEntry).join(" · ");
        r.append(l, v);
        hint.append(r);
      }
      if (item.grammar) {
        const r = document.createElement("p");
        r.className = "v4-nh-study-row";
        const l = document.createElement("span");
        l.className = "v4-nh-study-label";
        l.textContent = L("语法", "Grammar");
        const v = document.createElement("span");
        v.className = "v4-nh-study-val";
        v.textContent = item.grammar;
        r.append(l, v);
        hint.append(r);
      }
      cardEl.append(hint);
    }

    // Japanese draft textarea
    const textarea = document.createElement("textarea");
    textarea.className = "v4-nh-input";
    textarea.lang = "ja";
    textarea.rows = 3;
    textarea.placeholder = L(
      "先试着说一遍，或在这里写下日语译文…",
      "Say it aloud first, or draft your Japanese translation here…",
    );
    textarea.setAttribute("aria-label", L("日语译文草稿", "Japanese translation draft"));
    textarea.value = entry.text ?? "";
    textarea.dataset.nhUid = item.uid;
    textarea.addEventListener("input", () => {
      entry.text = textarea.value;
      persistState();
    });
    cardEl.append(textarea);
    if (keepFocus && keepFocus.uid === item.uid) {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(keepFocus.start ?? textarea.value.length, keepFocus.end ?? textarea.value.length);
    }

    // Reference answer & grading feedback box
    const answerBox = document.createElement("div");
    answerBox.className = "v4-nh-answer";
    answerBox.hidden = !answerOpen;
    if (answerOpen) answerBox.classList.add("is-open");

    if (item.answer) {
      const ansLabel = document.createElement("p");
      ansLabel.className = "v4-nh-answer-label";
      ansLabel.textContent =
        isLocal && typeof item.score === "number"
          ? L(`参考译文 · 首次得分 ${item.score} / 5`, `Reference Japanese · First score ${item.score} / 5`)
          : L("参考译文", "Reference Japanese");

      const ansBody = document.createElement("p");
      ansBody.className = "v4-nh-answer-ja";
      ansBody.lang = "ja";
      ansBody.textContent = item.answer;
      answerBox.append(ansLabel, ansBody);

      // 翻开后补充：批改给出的「值得记」关键词（作答提示里已列过的单词不重复）
      const hinted = new Set((item.words ?? []).map(vocabHeadword));
      const cardWords = wordsForCard(item).filter((w) => !hinted.has(vocabHeadword(w)));
      if (cardWords.length > 0) {
        const studyBlock = document.createElement("div");
        studyBlock.className = "v4-nh-study-notes";

        if (cardWords.length > 0) {
          const wRow = document.createElement("p");
          wRow.className = "v4-nh-study-row";
          const wLbl = document.createElement("span");
          wLbl.className = "v4-nh-study-label";
          wLbl.textContent = L("值得记", "Keep");
          const wVal = document.createElement("span");
          wVal.className = "v4-nh-study-val";
          wVal.lang = "ja";
          wVal.textContent = cardWords.map(formatVocabEntry).join(" · ");
          wRow.append(wLbl, wVal);
          studyBlock.append(wRow);
        }


        answerBox.append(studyBlock);
      }

      // Privacy rule: ONLY show rawAnswer / score / reason / retries for browser-local sets!
      if (isLocal && item.rawAnswer) {
        const orig = document.createElement("p");
        orig.className = "v4-nh-local-detail";
        orig.textContent = `${L("首次回答：", "First attempt: ")}${item.rawAnswer}`;
        answerBox.append(orig);
      }

      if (isLocal && (item.reason || item.spoken || item.keyNote)) {
        // 批改分三部分：批改 · 地道说法 · 要记住的（最近一次重答有新的就用新的）
        const last = item.retries && item.retries.length > 0 ? item.retries[item.retries.length - 1] : undefined;
        const parts: Array<[string, string, string | undefined]> = [
          [L("批改", "Feedback"), "zh-CN", item.reason],
          [L("地道说法", "Natural speech"), "zh-CN", last?.口语 || item.spoken],
          [L("要记住的", "Remember"), "zh-CN", mergeKeyNote(last) || item.keyNote],
        ];
        const fb = document.createElement("div");
        fb.className = "v4-nh-grade-parts";
        for (const [label, lang, text] of parts) {
          if (!text) continue;
          const sec = document.createElement("div");
          sec.className = "v4-nh-grade-part";
          const h = document.createElement("p");
          h.className = "v4-nh-grade-part-label";
          h.textContent = label;
          const t = document.createElement("p");
          t.className = "v4-nh-grade-part-text";
          t.lang = lang;
          t.textContent = text;
          sec.append(h, t);
          fb.append(sec);
        }
        answerBox.append(fb);
        if (item.setStem && !item.spoken && !item.keyNote) {
          const missing = missingNotesNums(item.setStem).length;
          if (missing > 0) {
            const fill = document.createElement("button");
            fill.type = "button";
            fill.className = "v4-nh-text-btn v4-nh-fill-notes";
            fill.disabled = gradingBusy;
            fill.textContent = L(
              `+ 补上「地道说法」「要记住的」（本套 ${missing} 题是旧批改，分数不变）`,
              `+ Add natural speech & notes (${missing} older questions, scores unchanged)`,
            );
            fill.addEventListener("click", () => void runFillNotes(item));
            answerBox.append(fill);
          }
        }
      }

      if (item.errors.length > 0) {
        const errWrap = document.createElement("p");
        errWrap.className = "v4-nh-errors";
        const errTitle = document.createElement("span");
        errTitle.className = "v4-nh-errors-kicker";
        errTitle.textContent = L("留意", "Focus");
        errWrap.append(errTitle);
        item.errors.forEach((tagStr) => {
          const chip = document.createElement("span");
          chip.className = "v4-nh-error-tag";
          chip.lang = "zh-CN";
          chip.textContent = tagStr;
          errWrap.append(chip);
        });
        answerBox.append(errWrap);
      }

      if (isLocal && item.retries && item.retries.length > 0) {
        const retryBox = document.createElement("div");
        retryBox.className = "v4-nh-retries";
        const rk = document.createElement("p");
        rk.className = "v4-nh-errors-kicker";
        rk.textContent = L(`重答记录（${item.retries.length} 次，不覆盖首次成绩）`, `Retries (${item.retries.length}, first score preserved)`);
        retryBox.append(rk);
        item.retries.forEach((rt, idx) => {
          const line = document.createElement("p");
          line.className = "v4-nh-local-detail";
          line.textContent = `#${idx + 1}（${rt.日期} · ${rt.分数}/5）${rt.回答}${rt.理由 ? ` — ${rt.理由}` : ""}`;
          retryBox.append(line);
        });
        answerBox.append(retryBox);
      }
    }
    cardEl.append(answerBox);
    cardEl.append(buildAskSection(item, entry, isLocal));

    // Primary navigation + reveal actions
    const actionRow = document.createElement("div");
    actionRow.className = "v4-nh-actions";

    const navGroup = document.createElement("div");
    navGroup.className = "v4-nh-nav-group";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "v4-nh-text-btn";
    prevBtn.textContent = L("← 上一句", "← Prev");
    prevBtn.disabled = pos === 0;
    prevBtn.addEventListener("click", () => show(pos - 1));

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "v4-nh-text-btn";
    nextBtn.textContent = L("下一句 →", "Next →");
    nextBtn.disabled = pos >= rows.length - 1;
    nextBtn.addEventListener("click", () => show(pos + 1));

    const status = document.createElement("span");
    status.className = "v4-nh-status";
    status.textContent = `${pos + 1} / ${rows.length}`;
    navGroup.append(prevBtn, status, nextBtn);

    const flipBtn = document.createElement("button");
    flipBtn.type = "button";
    flipBtn.className = "v4-nh-action-emphasis";
    if (!item.answer) {
      // 还没批改：主要动作就是批改这一句
      if (!isLocal) {
        flipBtn.hidden = true;
      } else if (hasDirectAPI()) {
        flipBtn.disabled = gradingBusy;
        flipBtn.textContent = L("批改这句 →", "Grade this →");
        flipBtn.addEventListener("click", () => void runApiGrading(item, "single"));
      } else {
        flipBtn.textContent = L("复制批改指令 →", "Copy grade prompt →");
        flipBtn.addEventListener("click", () => void copyGradePrompt(item, "single"));
      }
    } else {
      flipBtn.setAttribute("aria-expanded", String(answerOpen));
      flipBtn.textContent = answerOpen ? L("隐藏译文", "Hide translation") : L("查看译文", "Show translation");
      flipBtn.addEventListener("click", () => {
        answerOpen = !answerOpen;
        flipBtn.setAttribute("aria-expanded", String(answerOpen));
        flipBtn.textContent = answerOpen ? L("隐藏译文", "Hide translation") : L("查看译文", "Show translation");
        if (answerOpen) {
          answerBox.hidden = false;
          answerBox.classList.remove("is-open");
          void answerBox.offsetWidth;
          answerBox.classList.add("is-open");
        } else {
          answerBox.classList.remove("is-open");
          answerBox.hidden = true;
        }
      });
    }

    actionRow.append(navGroup, flipBtn);
    cardEl.append(actionRow);

    // Grading bar for browser-local sets (ChatGPT relay by default + direct API if configured)
    if (isLocal && item.setStem) {
      const stem = item.setStem;
      const rec = localSets[stem];
      const gradeBar = document.createElement("div");
      gradeBar.className = "v4-nh-grade-bar";

      const ungraded = rec.题目.filter((q) => typeof q.分数 !== "number").length;
      const isRetry = typeof item.score === "number";
      const groupCount = moduleRangeForNum(item.num, setSizeOf(rec.题目.length)).count;
      const direct = hasDirectAPI();

      const textBtn = (label: string, onClick: () => void, disabled = false): HTMLButtonElement => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "v4-nh-text-btn";
        btn.textContent = label;
        btn.disabled = disabled;
        btn.addEventListener("click", onClick);
        return btn;
      };
      const actionLine = (items: HTMLElement[]): HTMLElement => {
        const line = document.createElement("div");
        line.className = "v4-nh-inline-actions";
        items.forEach((el, idx) => line.append(...(idx > 0 ? [makeSep(), el] : [el])));
        return line;
      };

      const handwritingBtn = textBtn(
        handwritingOpen ? L("− 手写答卷", "− Handwritten sheet") : L("+ 手写答卷", "+ Handwritten sheet"),
        () => {
          handwritingOpen = !handwritingOpen;
          renderCard(true);
        },
      );
      const relayBtn = textBtn(
        relayGradeOpen ? L("− 粘贴批改结果", "− Paste grading") : L("+ 粘贴批改结果", "+ Paste grading"),
        () => {
          relayGradeOpen = !relayGradeOpen;
          renderCard(true);
        },
      );
      const moreBtn = textBtn(
        moreGradingOpen ? L("− 其他方式", "− More ways") : L("+ 其他方式", "+ More ways"),
        () => {
          moreGradingOpen = !moreGradingOpen;
          renderCard(true);
        },
      );
      moreBtn.setAttribute("aria-expanded", String(moreGradingOpen));

      // 平时只露出最常用的，其余收在「其他方式」里
      const main: HTMLElement[] = [];
      const more: HTMLElement[] = [];
      if (direct) {
        if (isRetry) main.push(textBtn(L("重答批改", "Grade retry"), () => void runApiGrading(item, "single"), gradingBusy));
        if (ungraded > 0) {
          main.push(
            handwritingBtn,
            textBtn(
              L(`批改整套（剩 ${ungraded} 句）`, `Grade whole set (${ungraded} left)`),
              () => void runApiGrading(item, "set"),
              gradingBusy || handwritingBusy,
            ),
          );
        } else {
          more.push(handwritingBtn);
        }
        more.push(
          textBtn(L(`批改这一组（${groupCount} 句）`, `Grade group (${groupCount})`), () => void runApiGrading(item, "group"), gradingBusy),
          textBtn(L("复制批改指令给 ChatGPT", "Copy prompt for ChatGPT"), () => void copyGradePrompt(item, "single")),
          relayBtn,
        );
      } else {
        const openChatLink = document.createElement("a");
        openChatLink.className = "v4-nh-text-btn";
        openChatLink.href = "https://chatgpt.com/";
        openChatLink.target = "_blank";
        openChatLink.rel = "noopener noreferrer";
        openChatLink.textContent = L("打开 ChatGPT ↗", "Open ChatGPT ↗");
        if (isRetry) main.push(textBtn(L("复制重答批改指令", "Copy retry prompt"), () => void copyGradePrompt(item, "single")));
        main.push(openChatLink, relayBtn);
        more.push(textBtn(L(`复制这一组的批改指令（${groupCount} 句）`, `Copy group prompt (${groupCount})`), () => void copyGradePrompt(item, "group")));
      }
      gradeBar.append(actionLine([...main, moreBtn]));
      if (moreGradingOpen) gradeBar.append(actionLine(more));

      if (direct) {
        if (handwritingOpen) {
          const panel = document.createElement("div");
          panel.className = "v4-nh-dropzone v4-nh-hw-panel";
          const tip = document.createElement("p");
          tip.className = "v4-nh-drop-copy";
          const pick = document.createElement("button");
          pick.type = "button";
          pick.className = "v4-nh-text-btn v4-nh-inline-accent";
          pick.textContent = L("粘贴（⌘V）或选择答卷照片", "Paste (⌘V) or choose photos");
          pick.addEventListener("click", () => hwFileInput.click());
          const tipText = document.createElement("span");
          tipText.className = "v4-nh-muted-note";
          tipText.textContent = L(
            ` · 写好题号，整页拍照。识别后核对一遍，再批改整套。`,
            ` · Write answers 1–${rec.题目.length} with numbers, photograph the pages, then review before grading.`,
          );
          tip.append(pick, tipText);
          panel.append(tip);
          panel.addEventListener("dragover", (e) => e.preventDefault());
          panel.addEventListener("drop", (e) => {
            e.preventDefault();
            if (e.dataTransfer?.files) void addHandwritingFiles(Array.from(e.dataTransfer.files));
          });

          if (handwritingPhotos.length > 0) {
            const thumbs = document.createElement("div");
            thumbs.className = "v4-nh-thumbs";
            for (const ph of handwritingPhotos) {
              const fig = document.createElement("figure");
              fig.className = "v4-nh-thumb";
              const img = document.createElement("img");
              img.src = ph.dataUrl;
              img.alt = ph.name;
              const cap = document.createElement("figcaption");
              cap.textContent = ph.name;
              fig.append(img, cap);
              thumbs.append(fig);
            }
            panel.append(thumbs);
          }

          const ops = document.createElement("div");
          ops.className = "v4-nh-inline-actions";
          const ocrBtn = document.createElement("button");
          ocrBtn.type = "button";
          ocrBtn.className = "v4-nh-action-emphasis";
          ocrBtn.disabled = handwritingBusy || gradingBusy || handwritingPhotos.length === 0;
          ocrBtn.textContent = L(`识别手写答案（${handwritingPhotos.length} 张）→`, `Read handwriting (${handwritingPhotos.length}) →`);
          ocrBtn.addEventListener("click", () => void runHandwritingOcr(stem));
          ops.append(ocrBtn);
          if (handwritingPhotos.length > 0) {
            const clr = document.createElement("button");
            clr.type = "button";
            clr.className = "v4-nh-text-btn";
            clr.textContent = L("清空照片", "Clear");
            clr.addEventListener("click", () => {
              handwritingPhotos = [];
              renderCard(true);
            });
            const sp = document.createElement("span");
            sp.className = "v4-nh-sep";
            sp.textContent = "·";
            ops.append(sp, clr);
          }
          panel.append(ops);

          if (handwritingBusy || handwritingMessage) {
            const m = document.createElement(handwritingBusy ? "div" : "p");
            if (handwritingBusy) {
              m.className = "v4-nh-wash";
              m.innerHTML = `<span class="v4-nh-wash-track" aria-hidden="true"><i class="v4-nh-wash-stroke"></i></span><span class="v4-nh-wash-label"></span>`;
              m.querySelector(".v4-nh-wash-label")!.textContent = handwritingMessage;
            } else {
              m.className = "v4-nh-inline-ok";
              m.textContent = handwritingMessage;
            }
            panel.append(m);
          }
          if (handwritingErrors.length > 0) {
            const eb = document.createElement("div");
            eb.className = "v4-nh-feedback";
            renderFeedback(eb, handwritingErrors, "error");
            panel.append(eb);
          }
          gradeBar.append(panel);
        }
      }

      if (gradingBusy) {
        const wash = document.createElement("div");
        wash.className = "v4-nh-wash";
        wash.innerHTML = `<span class="v4-nh-wash-track" aria-hidden="true"><i class="v4-nh-wash-stroke"></i></span><span class="v4-nh-wash-label"></span>`;
        wash.querySelector(".v4-nh-wash-label")!.textContent = gradingMessage;
        gradeBar.append(wash);
      } else if (gradingMessage) {
        const msg = document.createElement("p");
        msg.className = "v4-nh-inline-ok";
        msg.textContent = gradingMessage;
        gradeBar.append(msg);
      }

      if (gradingErrors.length > 0) {
        const errBox = document.createElement("div");
        errBox.className = "v4-nh-feedback";
        renderFeedback(errBox, gradingErrors, "error");
        gradeBar.append(errBox);
      }

      if (relayGradeOpen) {
        const pasteWrap = document.createElement("div");
        pasteWrap.className = "v4-nh-relay-paste";

        const gArea = document.createElement("textarea");
        gArea.className = "v4-nh-input v4-nh-json-input";
        gArea.rows = 4;
        gArea.placeholder = L("粘贴 ChatGPT 返回的批改 JSON 代码块…", "Paste grading JSON from ChatGPT…");
        gArea.value = relayGradeDraft;
        gArea.addEventListener("input", () => {
          relayGradeDraft = gArea.value;
        });

        const gOps = document.createElement("div");
        gOps.className = "v4-nh-inline-actions";

        const mergeBtn = document.createElement("button");
        mergeBtn.type = "button";
        mergeBtn.className = "v4-nh-action-emphasis";
        mergeBtn.textContent = L("合并批改结果 →", "Merge grading →");
        mergeBtn.addEventListener("click", () => {
          const parsed = extractJsonFromPaste(gArea.value);
          if (!parsed.ok) {
            gradingErrors = parsed.errors;
            gradingMessage = "";
            renderCard(true);
            return;
          }
          const valid = validateGradingJson(parsed.data);
          if (!valid.ok) {
            gradingErrors = valid.errors;
            gradingMessage = "";
            renderCard(true);
            return;
          }
          const subs = valid.data.results.map((r) => ({
            num: r.num,
            answer: state[`${stem}-${r.num}`]?.text ?? "",
          }));
          mergeGradingResults(stem, subs, valid.data.results, valid.data.advice);
          relayGradeDraft = "";
          relayGradeOpen = false;
          gradingErrors = [];
          gradingMessage = L(`已合并 ${valid.data.results.length} 题批改结果。`, `Merged ${valid.data.results.length} graded items.`);
          const uid = item.uid;
          rebuildBank();
          populateAllSelects();
          applyFilterKeepUid(uid, true);
        });

        gOps.append(mergeBtn);

        if (mockAI) {
          const s = document.createElement("span");
          s.className = "v4-nh-sep";
          s.textContent = "·";
          const mockFill = document.createElement("button");
          mockFill.type = "button";
          mockFill.className = "v4-nh-text-btn";
          mockFill.textContent = L("填入模拟批改 JSON", "Fill mock grade JSON");
          mockFill.addEventListener("click", () => {
            const subs = collectSubmissionsFor(item, "single");
            relayGradeDraft = buildMockRelayGradeJson(subs, willCompleteWith(stem, [item.num]), setSizeOf(rec.题目.length));
            gArea.value = relayGradeDraft;
          });
          gOps.append(s, mockFill);
        }

        pasteWrap.append(gArea, gOps);
        gradeBar.append(pasteWrap);
      }

      cardEl.append(gradeBar);
    }
  }

  function show(index: number): void {
    pos = Math.max(0, Math.min(index, Math.max(0, rows.length - 1)));
    renderQueue();
    renderCard(false);
  }

  function renderMoreFilters(): void {
    const open = !moreFiltersBody.hidden;
    const active = [weekSel, sceneSel, typeSel].filter((s) => s.value).length;
    moreFiltersBtn.setAttribute("aria-expanded", String(open));
    moreFiltersBtn.textContent =
      (open ? "− " : "+ ") + L("筛选", "Filter") + (active > 0 ? L(`（${active}）`, ` (${active})`) : "");
  }

  function applyFilter(near = 0): void {
    renderMoreFilters();
    for (const btn of modeBtns) {
      btn.setAttribute("aria-pressed", String(btn.dataset.nihongoMode === mode));
    }
    const st = setSel.value;
    const w = weekSel.value;
    const sc = sceneSel.value;
    const tp = typeSel.value;
    rows = bank.filter(
      (item) =>
        (!st || item.setStem === st) &&
        (!w || item.week === w) &&
        (!sc || item.scene === sc) &&
        (!tp || item.type === tp) &&
        (mode === "all" || (mode === "wrong" ? item.isWrong : Boolean(state[item.uid]?.flag))),
    );
    renderSetNotes();
    show(Math.max(0, Math.min(near, rows.length - 1)));
  }

  function refreshAll(selectStem?: string | number): void {
    rebuildBank();
    populateAllSelects(typeof selectStem === "string" ? selectStem : undefined);
    renderChrome();
    if (typeof selectStem === "string") {
      mode = "all";
      setSel.value = selectStem;
      weekSel.value = "";
      sceneSel.value = "";
      typeSel.value = "";
      applyFilter(0);
    } else {
      applyFilter(typeof selectStem === "number" ? selectStem : 0);
    }
  }

  function saveNewLocalSet(record: LocalRecordFile, preferredStem?: string): string {
    const existingStems = new Set<string>([
      ...Object.keys(localSets),
      ...buildCards.map((c) => c.uid.slice(0, 13)),
    ]);
    const stem =
      preferredStem && /^\d{4}-\d{2}-\d{2}-\d{2}$/.test(preferredStem)
        ? preferredStem
        : nextSetStem(existingStems);
    localSets[stem] = buildExportableRecord(record);
    persistSets();
    return stem;
  }

  /** 一句都没动过：没有草稿、批改、标记，也没有追问 */
  function isUntouchedSet(stem: string): boolean {
    const rec = localSets[stem];
    if (!rec) return false;
    return rec.题目.every((item, idx) => {
      const uid = `${stem}-${idx + 1}`;
      const mark = state[uid];
      return (
        typeof item.分数 !== "number" &&
        !item.答案 &&
        !item.重答?.length &&
        !mark?.text?.trim() &&
        !mark?.flag &&
        !mark?.done &&
        !askThreads[uid]?.length &&
        !askDrafts[uid]?.trim()
      );
    });
  }

  /** 存入新生成的一套；上次生成的如果一句都没写，就换掉它（可撤销） */
  function saveGeneratedSet(record: LocalRecordFile): string {
    const last = loadLastGenerated(localSets);
    const dropped = last && handwritingPhotos.length === 0 && isUntouchedSet(last) ? localSets[last] : undefined;
    if (last && dropped) delete localSets[last];
    const stem = saveNewLocalSet(record);
    saveLastGenerated(stem);

    noticeEl.replaceChildren();
    noticeEl.hidden = !dropped;
    if (last && dropped) {
      const label = document.createElement("span");
      label.textContent = L(`上次那套（${last}）一句都没写，已经删掉。`, `The last set (${last}) was untouched, so it was removed.`);
      const undo = document.createElement("button");
      undo.type = "button";
      undo.className = "v4-nh-text-btn";
      undo.textContent = L("撤销", "Undo");
      undo.addEventListener("click", () => {
        // 原编号可能已经给了新的一套，那就顺延一个编号
        saveNewLocalSet(dropped, localSets[last] ? undefined : last);
        noticeEl.hidden = true;
        refreshAll(stem);
      });
      noticeEl.append(label, makeSep(), undo);
    }
    return stem;
  }

  // ---- Event bindings ----

  for (const btn of drawerTriggers) {
    btn.addEventListener("click", () => {
      const target = btn.dataset.nhToggleDrawer as "studio" | "sets";
      const isOpen = (target === "studio" && !studioDrawer.hidden) || (target === "sets" && !setsDrawer.hidden);
      openDrawer(isOpen ? null : target);
      if (target === "studio" && !isOpen) studioTitleEl.focus({ preventScroll: true });
    });
  }
  root.querySelectorAll<HTMLButtonElement>("[data-nh-close-drawer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const from = studioDrawer.hidden ? "sets" : "studio";
      openDrawer(null);
      drawerTriggers.find((t) => t.dataset.nhToggleDrawer === from)?.focus({ preventScroll: true });
    });
  });

  // Photo picker & drag-and-drop
  const handlePhotoFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (list.length === 0) return;
    for (const file of list) {
      try {
        const dataUrl = await compressImageFile(file, 1600);
        uploadedPhotos.push({ name: file.name, dataUrl });
      } catch (err) {
        renderFeedback(
          apiFeedbackEl,
          [err instanceof Error ? err.message : L("图片处理失败", "Image load failed")],
          "error",
        );
      }
    }
    renderThumbs();
  };

  photoPickBtn.addEventListener("click", () => photoInput.click());
  photoInput.addEventListener("change", () => {
    if (photoInput.files) void handlePhotoFiles(photoInput.files);
    photoInput.value = "";
  });
  photoClearBtn.addEventListener("click", () => {
    uploadedPhotos = [];
    renderThumbs();
  });
  // 直接粘贴图片：截图后在本页任意位置按 ⌘V / Ctrl+V
  const onPaste = (e: ClipboardEvent) => {
    if (!root.isConnected) return;
    const files = Array.from(e.clipboardData?.items ?? [])
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item, i) => {
        const f = item.getAsFile();
        return f ? new File([f], f.name && f.name !== "image.png" ? f.name : `粘贴图片-${uploadedPhotos.length + i + 1}.png`, { type: f.type }) : null;
      })
      .filter((f): f is File => f !== null);
    if (files.length === 0) return;
    e.preventDefault();
    if (handwritingOpen && studioDrawer.hidden) {
      void addHandwritingFiles(files);
      return;
    }
    if (studioDrawer.hidden) openDrawer("studio");
    void handlePhotoFiles(files).then(() => {
      renderFeedback(apiFeedbackEl, [L(`已粘贴 ${files.length} 张照片，共 ${uploadedPhotos.length} 张。点「识图整理词表」继续。`, `Pasted ${files.length} photo(s).`)], "ok");
      dropzoneEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  };
  document.addEventListener("paste", onPaste);

  dropzoneEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzoneEl.classList.add("is-dragover");
  });
  dropzoneEl.addEventListener("dragleave", () => dropzoneEl.classList.remove("is-dragover"));
  dropzoneEl.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzoneEl.classList.remove("is-dragover");
    if (e.dataTransfer?.files) void handlePhotoFiles(e.dataTransfer.files);
  });

  for (const btn of sizeBtns) {
    btn.addEventListener("click", () => {
      setSize = setSizeOf(Number(btn.dataset.nhSize));
      saveSetSize(setSize);
      copyGenMsg.textContent = "";
      renderSetSize();
    });
  }

  // Relay: Copy generation prompt
  copyGenBtn.addEventListener("click", async () => {
    const report = computeLevelReport(localSets);
    const existingScenes = Array.from(new Set(bank.map((c) => c.scene)));
    const prompt = buildGenerateRelayPrompt(report.levels, report.topErrors, existingScenes, setSize, uploadedPhotos.length);
    const ok = await copyTextToClipboard(prompt);
    copyGenMsg.textContent = ok
      ? L("已复制出题指令，去 ChatGPT 粘贴并附上词表照片即可。", "Prompt copied — paste into ChatGPT with your photos.")
      : L("复制失败，请检查浏览器剪贴板权限。", "Copy failed.");
  });

  // Mock relay helper
  fillMockGenBtn.addEventListener("click", () => {
    const { levels } = computeLevelReport(localSets);
    pasteGenArea.value = buildMockRelaySetJson(levels, setSize);
    renderFeedback(genFeedbackEl, [L(`已填入一套 ${setSize} 题模拟 JSON，点击「校验并入库」即可测试。`, `Filled mock ${setSize}-question JSON.`)], "ok");
  });

  // Relay: Validate & save pasted JSON
  applyGenBtn.addEventListener("click", () => {
    const extracted = extractJsonFromPaste(pasteGenArea.value);
    if (!extracted.ok) {
      renderFeedback(genFeedbackEl, extracted.errors, "error");
      return;
    }
    const { levels } = computeLevelReport(localSets);
    const validated = validateQuestionSetJson(extracted.data, levels);
    if (!validated.ok) {
      renderFeedback(genFeedbackEl, validated.errors, "error");
      return;
    }
    const stem = saveGeneratedSet(validated.data);
    pasteGenArea.value = "";
    renderFeedback(genFeedbackEl, [L(`校验通过，已入库为 ${stem}（${validated.data.题目.length} 题）。`, `Saved as ${stem} (${validated.data.题目.length} questions).`)], "ok");
    refreshAll(stem);
    openDrawer(null);
  });

  // Optional API Key config (DeepSeek default / OpenAI)
  syncApiInputsFromConfig();
  q<HTMLDetailsElement>("[data-nh-api-fold]").open = !getActiveKey(aiConfig) && !mockAI;
  updateVocabCount();

  function captureActiveInputs(): void {
    const p = aiConfig.provider;
    if (p !== "codex") aiConfig.keys[p] = apiKeyInput.value.replace(/[\s\u200b-\u200d\ufeff]+/g, "");
    const vVal = readModelSelection(apiVisionSelect, apiVisionInput, defaultModelFor(p));
    const tVal = readModelSelection(apiTextSelect, apiTextInput, vVal);
    aiConfig.models[p] = { vision: vVal, text: tVal };
  }

  const bindModelSelect = (selectEl: HTMLSelectElement, inputEl: HTMLInputElement) => {
    selectEl.addEventListener("change", () => {
      if (selectEl.value === CUSTOM_MODEL_VALUE) {
        inputEl.hidden = false;
        inputEl.focus();
      } else {
        inputEl.hidden = true;
        inputEl.value = selectEl.value;
        captureActiveInputs();
        saveAIConfig(aiConfig);
        renderStudioMeta();
      }
    });
  };
  bindModelSelect(apiVisionSelect, apiVisionInput);
  bindModelSelect(apiTextSelect, apiTextInput);

  for (const btn of providerBtns) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.nhProvider as AIProvider | undefined;
      if (!next || next === aiConfig.provider) return;
      captureActiveInputs();
      aiConfig.provider = next;
      saveAIConfig(aiConfig);
      apiConfigMsg.textContent = "";
      renderStudioMeta();
      renderCard(true);
    });
  }

  apiSaveBtn.addEventListener("click", () => {
    captureActiveInputs();
    saveAIConfig(aiConfig);
    const pName = providerLabel(aiConfig.provider);
    const vModel = getActiveVisionModel(aiConfig);
    const tModel = getActiveTextModel(aiConfig);
    const mSummary = vModel === tModel ? tModel : `识图 ${vModel} / 出题批改 ${tModel}`;
    apiConfigMsg.dataset.kind = "ok";
    apiConfigMsg.textContent = getActiveKey(aiConfig)
      ? L(`已保存 ${pName} 配置（${mSummary}）。`, `Saved ${pName} (${mSummary}).`)
      : L(`未填写 ${pName} 密钥，当前继续使用 ChatGPT 中转模式。`, `No key entered for ${pName}; using ChatGPT relay.`);
    renderStudioMeta();
    renderCard(true);
    if (getActiveKey(aiConfig) || mockAI) apiTestBtn.click();
  });

  // 填完 Key 不用手动保存：离开输入框即自动保存
  apiKeyInput.addEventListener("change", () => {
    // 只在 Key 真的变了时保存；不重画题卡（浏览器自动填充会反复触发 change）
    if (aiConfig.provider === "codex") return;
    const next = apiKeyInput.value.replace(/[\s\u200b-\u200d\ufeff]+/g, "");
    if (next === (aiConfig.keys[aiConfig.provider] ?? "")) return;
    captureActiveInputs();
    saveAIConfig(aiConfig);
    renderStudioMeta();
  });

  apiTestBtn.addEventListener("click", async () => {
    if (apiBusy) return;
    captureActiveInputs();
    if (!mockAI && !getActiveKey(aiConfig)) {
      apiConfigMsg.dataset.kind = "error";
      apiConfigMsg.textContent = L("请先填写 API Key 再测试连接。", "Enter an API key before testing.");
      return;
    }
    apiConfigMsg.dataset.kind = "ok";
    apiConfigMsg.textContent = L("正在测试连接…", "Testing connection…");
    apiTestBtn.disabled = true;
    try {
      const okMsg = await testAIConnection(aiConfig, mockAI);
      apiConfigMsg.dataset.kind = "ok";
      apiConfigMsg.textContent = okMsg;
      apiSummaryEl.textContent += L(" · 连接正常", " · connected");
    } catch (err) {
      apiConfigMsg.dataset.kind = "error";
      apiConfigMsg.textContent = err instanceof Error ? err.message : L("连接测试失败。", "Connection test failed.");
    } finally {
      apiTestBtn.disabled = false;
    }
  });

  apiForgetBtn.addEventListener("click", () => {
    const pName = providerLabel(aiConfig.provider);
    aiConfig = clearProviderKey(aiConfig);
    apiKeyInput.value = "";
    apiConfigMsg.dataset.kind = "ok";
    apiConfigMsg.textContent = L(`已清除本地保存的 ${pName} 密钥。`, `${pName} key cleared.`);
    renderStudioMeta();
    renderCard(true);
  });

  // Manual vocabulary input fallback (skip photo OCR)
  manualVocabBtn.addEventListener("click", () => {
    vocabStageEl.hidden = false;
    ocrNotesEl.textContent = L(
      "手动输入词表：每行写「原形｜读音｜词义」（如：間に合う｜まにあう｜赶得上），写完直接出题。",
      "Manual vocab entry: one entry per line as word｜reading｜meaning.",
    );
    updateVocabCount();
    vocabEditor.focus();
  });

  fillMockVocabBtn.addEventListener("click", () => {
    vocabEditor.value = MOCK_WORDS.join("\n");
    updateVocabCount();
  });

  // Direct API Step 1: OCR photos -> editable vocab list
  vocabEditor.addEventListener("input", updateVocabCount);
  apiOcrBtn.addEventListener("click", async () => {
    if (apiBusy) return;
    captureActiveInputs();
    if (!mockAI && !getActiveKey(aiConfig)) {
      renderFeedback(apiFeedbackEl, [L("还没连接：请在下面的「连接设置」里选好服务商并保存，或者用「ChatGPT 中转」。", "Set up a provider under Connection below, or use the ChatGPT relay.")], "error");
      return;
    }
    if (!mockAI && uploadedPhotos.length === 0) {
      renderFeedback(
        apiFeedbackEl,
        [L("还没有照片：截图后在本页按 ⌘V 粘贴、拖入或选择照片；也可以直接在下面手动输入词表，再点「生成」。", "No photos yet: paste (⌘V), drop or choose photos, or type the list below.")],
        "error",
      );
      return;
    }
    renderFeedback(apiFeedbackEl, [], "ok");
    setApiBusy(
      true,
      L(
        `正在用 ${providerLabel(aiConfig.provider)}（${getActiveVisionModel(aiConfig)}）辨认词表照片…`,
        `Reading photos via ${providerLabel(aiConfig.provider)} (${getActiveVisionModel(aiConfig)})…`,
      ),
    );
    try {
      const res = await recognizeVocabFromImages(
        aiConfig,
        uploadedPhotos.map((p) => p.dataUrl),
        mockAI,
      );
      vocabEditor.value = res.words.join("\n");
      ocrNotesEl.textContent = res.notes || L("词表已识别，可直接删改或补充后再出题。", "Vocab recognized. Edit if needed before generating.");
      vocabStageEl.hidden = false;
      updateVocabCount();
    } catch (err) {
      const msg = err instanceof Error ? err.message : L("识图失败", "OCR failed");
      renderFeedback(apiFeedbackEl, [msg], "error");
      if (err instanceof VisionUnsupportedError) {
        vocabStageEl.hidden = false;
        ocrNotesEl.textContent = L(
          "也可以直接在这里手动输入词表（每行：原形｜读音｜词义）跳过识图：",
          "You can type or paste vocabulary manually below to skip OCR:",
        );
        updateVocabCount();
      }
    } finally {
      setApiBusy(false);
    }
  });

  // Direct API Step 2: Generate questions
  apiGenerateBtn.addEventListener("click", async () => {
    if (apiBusy) return;
    captureActiveInputs();
    if (!mockAI && !getActiveKey(aiConfig)) {
      renderFeedback(apiFeedbackEl, [L("还没连接：请在下面的「连接设置」里选好服务商并保存，或者用「ChatGPT 中转」。", "Set up a provider under Connection below, or use the ChatGPT relay.")], "error");
      return;
    }
    const words = vocabEditor.value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (words.length === 0) {
      renderFeedback(apiFeedbackEl, [L("词表不能为空，请先识图或手动输入词条。", "Vocabulary list cannot be empty.")], "error");
      return;
    }
    renderFeedback(apiFeedbackEl, [], "ok");
    setApiBusy(
      true,
      L(
        `正在用 ${providerLabel(aiConfig.provider)}（${getActiveTextModel(aiConfig)}）按规则生成 ${setSize} 题…`,
        `Generating ${setSize} questions via ${providerLabel(aiConfig.provider)} (${getActiveTextModel(aiConfig)})…`,
      ),
    );
    try {
      const report = computeLevelReport(localSets);
      const existingScenes = Array.from(new Set(bank.map((c) => c.scene)));
      const record = await generateQuestionSet(aiConfig, words, report.levels, report.topErrors, existingScenes, setSize, mockAI);
      const checked = validateQuestionSetJson(record, report.levels);
      if (!checked.ok) {
        renderFeedback(apiFeedbackEl, checked.errors, "error");
        return;
      }
      const stem = saveGeneratedSet(checked.data);
      vocabEditor.value = "";
      uploadedPhotos = [];
      renderThumbs();
      updateVocabCount();
      renderFeedback(apiFeedbackEl, [L(`已生成并入库 ${stem}（${checked.data.题目.length} 题）。`, `Generated and saved ${stem}.`)], "ok");
      refreshAll(stem);
      openDrawer(null);
    } catch (err) {
      renderFeedback(apiFeedbackEl, [err instanceof Error ? err.message : L("出题失败", "Generation failed")], "error");
    } finally {
      setApiBusy(false);
    }
  });

  // Import JSON set
  importBtn.addEventListener("click", () => importInput.click());
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const extracted = extractJsonFromPaste(text);
      if (!extracted.ok) {
        renderFeedback(setsFeedbackEl, extracted.errors, "error");
        return;
      }
      const { levels } = computeLevelReport(localSets);
      const validated = validateQuestionSetJson(extracted.data, levels);
      if (!validated.ok) {
        renderFeedback(setsFeedbackEl, validated.errors, "error");
        return;
      }
      const rawStem = file.name.replace(/\.json$/i, "");
      const stem = saveNewLocalSet(validated.data, /^\d{4}-\d{2}-\d{2}-\d{2}$/.test(rawStem) ? rawStem : undefined);
      renderFeedback(setsFeedbackEl, [L(`已导入套题 ${stem}（${validated.data.题目.length} 题）。`, `Imported set ${stem}.`)], "ok");
      refreshAll(stem);
      renderSetsList();
    } catch {
      renderFeedback(setsFeedbackEl, [L("读取文件失败，请确认是有效的 JSON 文件。", "Failed to read JSON file.")], "error");
    }
  });

  // Filter controls
  for (const btn of modeBtns) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.nihongoMode as ReviewMode | undefined;
      if (!next) return;
      mode = next;
      applyFilter(0);
    });
  }
  moreFiltersBtn.addEventListener("click", () => {
    moreFiltersBody.hidden = !moreFiltersBody.hidden;
    renderMoreFilters();
  });
  setSel.addEventListener("change", () => {
    setNotesEl.open = false;
    applyFilter(0);
  });
  weekSel.addEventListener("change", () => applyFilter(0));
  sceneSel.addEventListener("change", () => applyFilter(0));
  typeSel.addEventListener("change", () => applyFilter(0));

  // Initial boot
  rebuildBank();
  populateAllSelects();
  renderChrome();
  applyFilter(0);

  // Sync UI copy on Masthead 中/EN toggle
  // 只在中/EN 真正切换时重绘；浏览器插件或输入法改动 lang 属性时不重绘，
  // 否则输入框会被重建，打字时焦点丢失、字打不进去
  let lastIsEn = isEn();
  const langObserver = new MutationObserver(() => {
    if (isEn() === lastIsEn) return;
    lastIsEn = isEn();
    populateAllSelects();
    renderChrome();
    renderSetNotes();
    renderQueue();
    renderCard(true);
    if (!setsDrawer.hidden) renderSetsList();
    renderStudioMeta();
    renderMoreFilters();
    updateVocabCount();
  });
  langObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

  return () => {
    document.removeEventListener("paste", onPaste);
    hwFileInput.remove();
    langObserver.disconnect();
    cleanupPainting();
  };
}
