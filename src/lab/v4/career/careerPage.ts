import { mountHarborPainting } from "./harborPainter";
import {
  adviceToTsv,
  allTablesToTsv,
  buildJobLookup,
  competitorsToTsv,
  industryToTsv,
  jobsToTsv,
  skillsToTsv,
  summaryToTsv,
} from "./tsv";
import {
  DEFAULT_DIRECTIONS,
  TABLE_COLUMNS,
  isValidHttpUrl,
  type CareerIntelIssue,
  type JobItem,
} from "./types";

const JOB_TYPE_GROUPS = [
  { key: "all", zh: "全部", en: "All" },
  { key: "实习", zh: "实习", en: "Internship" },
  { key: "校招", zh: "校招", en: "Campus" },
  { key: "社招", zh: "社招", en: "Experienced" },
] as const;

const LONG_TEXT_THRESHOLD = 68;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isEn(): boolean {
  return document.documentElement.lang.startsWith("en");
}

function dashHtml(value: string): string {
  const v = value.trim();
  return v ? escapeHtml(v) : `<span class="v4-ci-muted">—</span>`;
}

function clampCellHtml(value: string, en: boolean): string {
  const v = value.trim();
  if (!v) return `<span class="v4-ci-muted">—</span>`;
  if (v.length <= LONG_TEXT_THRESHOLD) return escapeHtml(v);
  const expandLabel = en ? "Expand" : "展开";
  return `<div class="v4-ci-clamp" data-ci-clamp data-expanded="false"><div class="v4-ci-clamp-text">${escapeHtml(v)}</div><button type="button" class="v4-ci-clamp-toggle" data-ci-clamp-btn aria-expanded="false">${expandLabel}</button></div>`;
}

function extLinkHtml(url: string, en: boolean, sourceType?: string): string {
  const hasUrl = isValidHttpUrl(url);
  const label = en ? "Source ↗" : "原文 ↗";
  const linkPart = hasUrl
    ? `<a class="v4-ci-ext-link" href="${escapeHtml(url.trim())}" target="_blank" rel="noopener">${label}</a>`
    : `<span class="v4-ci-muted">—</span>`;
  const typePart = sourceType?.trim()
    ? `<span class="v4-ci-source-type">${escapeHtml(sourceType.trim())}</span>`
    : "";
  return `${linkPart}${typePart}`;
}

function jobRefsHtml(jobIds: readonly string[], jobMap: Map<string, JobItem>, en: boolean): string {
  if (!jobIds.length) return `<span class="v4-ci-muted">—</span>`;
  const srcLabel = en ? "Source ↗" : "原文 ↗";
  const pairs = jobIds.map((id) => {
    const cleanId = id.trim();
    const job = jobMap.get(cleanId);
    const anchor = `<a class="v4-ci-jump-link" href="#job-${escapeHtml(cleanId)}" data-ci-jump="${escapeHtml(cleanId)}">${escapeHtml(cleanId)}</a>`;
    const ext =
      job && isValidHttpUrl(job.url)
        ? `<a class="v4-ci-ext-link" href="${escapeHtml(job.url.trim())}" target="_blank" rel="noopener">${srcLabel}</a>`
        : "";
    return `<span class="v4-ci-ref-pair">${anchor}${ext}</span>`;
  });
  return `<div class="v4-ci-ref-stack">${pairs.join("")}</div>`;
}

function extractCities(jobs: readonly JobItem[]): string[] {
  const seen = new Set<string>();
  for (const job of jobs) {
    const raw = job.city.trim();
    if (!raw) continue;
    const parts = raw
      .split(/[\/、,，|]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) seen.add(part);
  }
  return [...seen];
}

function matchesJobType(jobType: string, filterKey: string): boolean {
  if (filterKey === "all") return true;
  if (filterKey === "实习") return jobType.includes("实习");
  if (filterKey === "校招") return jobType.includes("校招");
  if (filterKey === "社招") return jobType.includes("社招");
  return jobType.includes(filterKey);
}

function matchesCity(jobCity: string, selectedCity: string): boolean {
  if (selectedCity === "all") return true;
  const parts = jobCity
    .split(/[\/、,，|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.includes(selectedCity) || jobCity.includes(selectedCity);
}

async function copyTextToClipboard(content: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(content);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = content;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function parseFrequencyPercent(freq: string, count: number, sampleSize: number): number {
  const m = freq.match(/(\d+(?:\.\d+)?)\s*%/);
  if (m) return Math.max(0, Math.min(100, Number(m[1])));
  if (sampleSize > 0) return Math.max(0, Math.min(100, (count / sampleSize) * 100));
  return 0;
}

export function mountCareerIntelPage(root: HTMLElement): () => void {
  const bannerBox = root.querySelector<HTMLElement>("[data-career-banner]");
  const stopPaint = bannerBox ? mountHarborPainting(bannerBox) : () => {};

  const dataScript = root.querySelector<HTMLScriptElement>("[data-career-issues]");
  let issues: CareerIntelIssue[] = [];
  if (dataScript?.textContent) {
    try {
      issues = JSON.parse(dataScript.textContent) as CareerIntelIssue[];
    } catch {
      issues = [];
    }
  }

  if (issues.length === 0) {
    return () => stopPaint();
  }

  let activeIssueIdx = 0;
  let selectedDirection = "all";
  let selectedJobType = "all";
  let selectedCity = "all";
  const copyTimers = new WeakMap<HTMLElement, number>();

  const getIssue = () => issues[activeIssueIdx] ?? issues[0];

  const getFilteredIndustry = (issue: CareerIntelIssue) =>
    selectedDirection === "all"
      ? issue.industry
      : issue.industry.filter((item) => item.direction === selectedDirection);

  const getFilteredJobs = (issue: CareerIntelIssue) =>
    issue.jobs.filter((job) => {
      if (selectedDirection !== "all" && job.direction !== selectedDirection) return false;
      if (!matchesJobType(job.type, selectedJobType)) return false;
      if (!matchesCity(job.city, selectedCity)) return false;
      return true;
    });

  const renderIssueSelector = () => {
    const host = root.querySelector<HTMLElement>("[data-ci-issue-switcher]");
    if (!host) return;
    const en = isEn();
    const labelPrefix = en ? "Issue" : "期次";
    const items = issues.map((issue, idx) => {
      const pressed = idx === activeIssueIdx;
      return `<button type="button" class="v4-ci-ctrl" data-ci-issue="${idx}" aria-pressed="${pressed}">${escapeHtml(issue.meta.retrievedDate || issue.slug)}</button>`;
    });
    host.innerHTML = `<span class="v4-ci-filter-name">${labelPrefix}</span>${items.join('<span class="v4-ci-sep" aria-hidden="true">·</span>')}`;
  };

  const renderDirectionFilter = () => {
    const host = root.querySelector<HTMLElement>("[data-ci-dir-filter]");
    if (!host) return;
    const issue = getIssue();
    const en = isEn();
    const dirs = issue.meta.directions.length ? issue.meta.directions : [...DEFAULT_DIRECTIONS];
    const allBtn = `<button type="button" class="v4-ci-ctrl" data-ci-dir="all" aria-pressed="${selectedDirection === "all"}">${en ? "All Tracks" : "全部方向"}</button>`;
    const dirBtns = dirs.map(
      (dir) =>
        `<button type="button" class="v4-ci-ctrl" data-ci-dir="${escapeHtml(dir)}" aria-pressed="${selectedDirection === dir}">${escapeHtml(dir)}</button>`,
    );
    host.innerHTML = `<span class="v4-ci-filter-name">${en ? "Track (T1 & T2)" : "方向（表1 · 表2）"}</span>${[allBtn, ...dirBtns].join('<span class="v4-ci-sep" aria-hidden="true">·</span>')}`;
  };

  const renderJobSubFilters = () => {
    const typeHost = root.querySelector<HTMLElement>("[data-ci-job-type-filter]");
    const cityHost = root.querySelector<HTMLElement>("[data-ci-job-city-filter]");
    const issue = getIssue();
    const en = isEn();

    if (typeHost) {
      const btns = JOB_TYPE_GROUPS.map(
        (g) =>
          `<button type="button" class="v4-ci-ctrl" data-ci-job-type="${g.key}" aria-pressed="${selectedJobType === g.key}">${en ? g.en : g.zh}</button>`,
      );
      typeHost.innerHTML = `<span class="v4-ci-filter-name">${en ? "Role Type" : "岗位类别"}</span>${btns.join('<span class="v4-ci-sep" aria-hidden="true">·</span>')}`;
    }

    if (cityHost) {
      const cities = extractCities(issue.jobs);
      const allBtn = `<button type="button" class="v4-ci-ctrl" data-ci-job-city="all" aria-pressed="${selectedCity === "all"}">${en ? "All Cities" : "全部城市"}</button>`;
      const cityBtns = cities.map(
        (city) =>
          `<button type="button" class="v4-ci-ctrl" data-ci-job-city="${escapeHtml(city)}" aria-pressed="${selectedCity === city}">${escapeHtml(city)}</button>`,
      );
      cityHost.innerHTML = `<span class="v4-ci-filter-name">${en ? "City" : "城市"}</span>${[allBtn, ...cityBtns].join('<span class="v4-ci-sep" aria-hidden="true">·</span>')}`;
    }
  };

  const renderSummary = () => {
    const issue = getIssue();
    const en = isEn();
    const jobMap = buildJobLookup(issue.jobs);

    const changesEl = root.querySelector<HTMLElement>("[data-ci-summary-changes]");
    if (changesEl) {
      if (issue.summary.changes.length === 0) {
        changesEl.innerHTML = `<li class="v4-ci-muted"><span>—</span><span>${en ? "No summary items yet" : "暂无条目"}</span></li>`;
      } else {
        changesEl.innerHTML = issue.summary.changes
          .map((item, idx) => {
            const link = isValidHttpUrl(item.url)
              ? `<span class="v4-ci-summary-refs"><a class="v4-ci-ext-link" href="${escapeHtml(item.url.trim())}" target="_blank" rel="noopener">${en ? "Source ↗" : "原文 ↗"}</a></span>`
              : "";
            return `<li><span class="v4-ci-num">${String(idx + 1).padStart(2, "0")}</span><div>${escapeHtml(item.text)}${link}</div></li>`;
          })
          .join("");
      }
    }

    const applyEl = root.querySelector<HTMLElement>("[data-ci-summary-apply]");
    if (applyEl) {
      if (issue.summary.applyTo.length === 0) {
        applyEl.innerHTML = `<li class="v4-ci-muted"><span>—</span><span>${en ? "No recommended roles yet" : "暂无条目"}</span></li>`;
      } else {
        applyEl.innerHTML = issue.summary.applyTo
          .map((item, idx) => {
            const job = item.jobId ? jobMap.get(item.jobId) : undefined;
            const refs: string[] = [];
            if (item.jobId) {
              refs.push(
                `<a class="v4-ci-jump-link" href="#job-${escapeHtml(item.jobId)}" data-ci-jump="${escapeHtml(item.jobId)}">${escapeHtml(item.jobId)}</a>`,
              );
            }
            if (job && isValidHttpUrl(job.url)) {
              refs.push(
                `<a class="v4-ci-ext-link" href="${escapeHtml(job.url.trim())}" target="_blank" rel="noopener">${en ? "Source ↗" : "原文 ↗"}</a>`,
              );
            }
            const refSpan = refs.length ? `<span class="v4-ci-summary-refs">${refs.join("")}</span>` : "";
            return `<li><span class="v4-ci-num">${String(idx + 1).padStart(2, "0")}</span><div>${escapeHtml(item.text)}${refSpan}</div></li>`;
          })
          .join("");
      }
    }

    const skillsEl = root.querySelector<HTMLElement>("[data-ci-summary-skills]");
    if (skillsEl) {
      if (issue.summary.skills.length === 0) {
        skillsEl.innerHTML = `<li class="v4-ci-muted"><span>—</span><span>${en ? "No skills listed yet" : "暂无条目"}</span></li>`;
      } else {
        skillsEl.innerHTML = issue.summary.skills
          .map(
            (item, idx) =>
              `<li><span class="v4-ci-num">${String(idx + 1).padStart(2, "0")}</span><div>${escapeHtml(item.text)}</div></li>`,
          )
          .join("");
      }
    }

    const projEl = root.querySelector<HTMLElement>("[data-ci-summary-project]");
    if (projEl) {
      const { title, text } = issue.summary.project;
      if (!title && !text) {
        projEl.innerHTML = `<p class="v4-ci-muted">—</p>`;
      } else {
        projEl.innerHTML = `${title ? `<p class="v4-ci-project-title">${escapeHtml(title)}</p>` : ""}${text ? `<p class="v4-ci-project-body">${escapeHtml(text)}</p>` : ""}`;
      }
    }
  };

  const renderTables = () => {
    const issue = getIssue();
    const en = isEn();
    const jobMap = buildJobLookup(issue.jobs);

    // Table 1: Industry
    const indBody = root.querySelector<HTMLElement>("[data-ci-tbody='industry']");
    const indFiltered = getFilteredIndustry(issue);
    const indCount = root.querySelector<HTMLElement>("[data-ci-count='industry']");
    const indEmpty = root.querySelector<HTMLElement>("[data-ci-empty='industry']");
    const cols1 = TABLE_COLUMNS.industry;
    if (indCount) {
      indCount.textContent = en
        ? `${indFiltered.length} / ${issue.industry.length} items`
        : selectedDirection === "all"
          ? `共 ${issue.industry.length} 条`
          : `显示 ${indFiltered.length} / ${issue.industry.length} 条`;
    }
    if (indBody) {
      indBody.innerHTML = indFiltered
        .map((item) => {
          const eventLine =
            item.eventDate && item.eventDate !== item.publishDate
              ? `<span class="v4-ci-subline">${en ? "Event" : "事件"} ${escapeHtml(item.eventDate)}</span>`
              : "";
          const olderBadge = item.older
            ? `<span class="v4-ci-older">${en ? "Older info" : "较早信息"}</span>`
            : "";
          return `<tr>
            <td class="v4-ci-cell-mono" data-label="${cols1[0].zh}"><div class="v4-ci-val">${dashHtml(item.publishDate)}${eventLine}${olderBadge}</div></td>
            <td class="v4-ci-cell-compact" data-label="${cols1[1].zh}">${dashHtml(item.direction)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols1[2].zh}">${dashHtml(item.company)}</td>
            <td class="v4-ci-cell-compact" data-label="${cols1[3].zh}">${dashHtml(item.region)}</td>
            <td class="v4-ci-cell-title" data-label="${cols1[4].zh}">${dashHtml(item.title)}</td>
            <td class="v4-ci-cell-long" data-label="${cols1[5].zh}">${clampCellHtml(item.summary, en)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols1[6].zh}">${dashHtml(item.keyData)}</td>
            <td class="v4-ci-cell-compact" data-label="${cols1[7].zh}"><div class="v4-ci-val">${extLinkHtml(item.url, en, item.sourceType)}</div></td>
          </tr>`;
        })
        .join("");
    }
    if (indEmpty) indEmpty.hidden = indFiltered.length > 0;

    // Table 2: Jobs
    const jobsBody = root.querySelector<HTMLElement>("[data-ci-tbody='jobs']");
    const jobsFiltered = getFilteredJobs(issue);
    const jobsCount = root.querySelector<HTMLElement>("[data-ci-count='jobs']");
    const jobsEmpty = root.querySelector<HTMLElement>("[data-ci-empty='jobs']");
    const cols2 = TABLE_COLUMNS.jobs;
    if (jobsCount) {
      const filtered = selectedDirection !== "all" || selectedJobType !== "all" || selectedCity !== "all";
      jobsCount.textContent = en
        ? `${jobsFiltered.length} / ${issue.jobs.length} roles`
        : filtered
          ? `显示 ${jobsFiltered.length} / ${issue.jobs.length} 岗`
          : `共 ${issue.jobs.length} 岗`;
    }
    if (jobsBody) {
      jobsBody.innerHTML = jobsFiltered
        .map((job) => {
          const isUnknown = job.status.includes("状态未知");
          const isVerified = job.status.includes("开放中");
          const statusEl = isUnknown
            ? `<span class="v4-ci-status-unknown">${en ? "Status unknown" : "状态未知"}</span>`
            : isVerified
              ? `<span class="v4-ci-status-verified">${escapeHtml(job.status)}</span>`
              : job.status
                ? `<span class="v4-ci-subline">${escapeHtml(job.status)}</span>`
                : "";
          const zhLine =
            job.titleZh && job.titleZh !== job.title
              ? `<span class="v4-ci-subline">${escapeHtml(job.titleZh)}</span>`
              : "";
          const dirLine = job.direction
            ? `<span class="v4-ci-subline">${escapeHtml(job.direction)}</span>`
            : "";
          return `<tr id="job-${escapeHtml(job.id)}" class="${isUnknown ? "v4-ci-row--unknown" : ""}">
            <td class="v4-ci-cell-mono" data-label="${cols2[0].zh}">${dashHtml(job.publishDate)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols2[1].zh}"><div class="v4-ci-val">${dashHtml(job.company)}${dirLine}</div></td>
            <td class="v4-ci-cell-title" data-label="${cols2[2].zh}"><div class="v4-ci-val"><span class="v4-ci-job-id">${escapeHtml(job.id)}</span>${dashHtml(job.title)}${zhLine}${statusEl}</div></td>
            <td class="v4-ci-cell-compact" data-label="${cols2[3].zh}">${dashHtml(job.city)}</td>
            <td class="v4-ci-cell-compact" data-label="${cols2[4].zh}">${dashHtml(job.type)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols2[5].zh}">${dashHtml(job.degree)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols2[6].zh}">${dashHtml(job.major)}</td>
            <td class="v4-ci-cell-mono" data-label="${cols2[7].zh}">${dashHtml(job.gradYear)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols2[8].zh}">${dashHtml(job.experience)}</td>
            <td class="v4-ci-cell-mono" data-label="${cols2[9].zh}">${dashHtml(job.salary)}</td>
            <td class="v4-ci-cell-long" data-label="${cols2[10].zh}">${clampCellHtml(job.duties, en)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols2[11].zh}">${clampCellHtml(job.tech, en)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols2[12].zh}">${dashHtml(job.language)}</td>
            <td class="v4-ci-cell-mono" data-label="${cols2[13].zh}">${dashHtml(job.deadline)}</td>
            <td class="v4-ci-cell-compact" data-label="${cols2[14].zh}">${extLinkHtml(job.url, en)}</td>
          </tr>`;
        })
        .join("");
    }
    if (jobsEmpty) jobsEmpty.hidden = jobsFiltered.length > 0;

    // Table 3: Competitors
    const compBody = root.querySelector<HTMLElement>("[data-ci-tbody='competitors']");
    const compCount = root.querySelector<HTMLElement>("[data-ci-count='competitors']");
    const compEmpty = root.querySelector<HTMLElement>("[data-ci-empty='competitors']");
    const cols3 = TABLE_COLUMNS.competitors;
    if (compCount) {
      compCount.textContent = en ? `${issue.competitors.length} items` : `共 ${issue.competitors.length} 项`;
    }
    if (compBody) {
      compBody.innerHTML = issue.competitors
        .map(
          (item) => `<tr>
          <td class="v4-ci-cell-mono" data-label="${cols3[0].zh}">${dashHtml(item.publishDate)}</td>
          <td class="v4-ci-cell-mid" data-label="${cols3[1].zh}">${dashHtml(item.company)}</td>
          <td class="v4-ci-cell-title" data-label="${cols3[2].zh}">${dashHtml(item.product)}</td>
          <td class="v4-ci-cell-mid" data-label="${cols3[3].zh}">${dashHtml(item.market)}</td>
          <td class="v4-ci-cell-mid" data-label="${cols3[4].zh}">${dashHtml(item.customers)}</td>
          <td class="v4-ci-cell-long" data-label="${cols3[5].zh}">${clampCellHtml(item.newFeatures, en)}</td>
          <td class="v4-ci-cell-mid" data-label="${cols3[6].zh}">${dashHtml(item.pricing)}</td>
          <td class="v4-ci-cell-mid" data-label="${cols3[7].zh}">${dashHtml(item.keyData)}</td>
          <td class="v4-ci-cell-compact" data-label="${cols3[8].zh}">${extLinkHtml(item.url, en)}</td>
        </tr>`,
        )
        .join("");
    }
    if (compEmpty) compEmpty.hidden = issue.competitors.length > 0;

    // Table 4: Skills
    const skillsBody = root.querySelector<HTMLElement>("[data-ci-tbody='skills']");
    const skillsCount = root.querySelector<HTMLElement>("[data-ci-count='skills']");
    const skillsEmpty = root.querySelector<HTMLElement>("[data-ci-empty='skills']");
    const cols4 = TABLE_COLUMNS.skills;
    if (skillsCount) {
      skillsCount.textContent = en ? `${issue.skills.length} skills` : `共 ${issue.skills.length} 项`;
    }
    if (skillsBody) {
      skillsBody.innerHTML = issue.skills
        .map((item) => {
          const pct = parseFrequencyPercent(item.frequency, item.count, item.sampleSize);
          return `<tr>
            <td class="v4-ci-cell-title" data-label="${cols4[0].zh}">${dashHtml(item.skill)}</td>
            <td class="v4-ci-cell-long" data-label="${cols4[1].zh}">${dashHtml(item.roles)}</td>
            <td class="v4-ci-cell-num" data-label="${cols4[2].zh}">${item.count}</td>
            <td class="v4-ci-cell-num" data-label="${cols4[3].zh}">${item.sampleSize}</td>
            <td class="v4-ci-cell-num" data-label="${cols4[4].zh}"><div class="v4-ci-val"><span>${dashHtml(item.frequency)}</span><span class="v4-ci-freq-bar" aria-hidden="true"><i style="width:${pct.toFixed(0)}%"></i></span></div></td>
            <td class="v4-ci-cell-mid" data-label="${cols4[5].zh}">${jobRefsHtml(item.jobIds, jobMap, en)}</td>
          </tr>`;
        })
        .join("");
    }
    if (skillsEmpty) skillsEmpty.hidden = issue.skills.length > 0;

    // Table 5: Advice
    const advBody = root.querySelector<HTMLElement>("[data-ci-tbody='advice']");
    const advCount = root.querySelector<HTMLElement>("[data-ci-count='advice']");
    const advEmpty = root.querySelector<HTMLElement>("[data-ci-empty='advice']");
    const cols5 = TABLE_COLUMNS.advice;
    if (advCount) {
      advCount.textContent = en ? `${issue.advice.length} items` : `共 ${issue.advice.length} 条`;
    }
    if (advBody) {
      advBody.innerHTML = issue.advice
        .map((item) => {
          const prio = item.priority.trim();
          const prioCls =
            prio === "高"
              ? "v4-ci-priority--high"
              : prio === "中"
                ? "v4-ci-priority--mid"
                : "v4-ci-priority--low";
          const dabCls =
            prio === "高"
              ? "v4-ci-dab"
              : prio === "中"
                ? "v4-ci-dab v4-ci-dab--prussian"
                : "v4-ci-dab v4-ci-dab--ochre";
          const prioHtml = prio
            ? `<span class="v4-ci-priority ${prioCls}"><span class="${dabCls}" aria-hidden="true"></span>${escapeHtml(prio)}</span>`
            : `<span class="v4-ci-muted">—</span>`;
          return `<tr>
            <td class="v4-ci-cell-title" data-label="${cols5[0].zh}">${dashHtml(item.title)}</td>
            <td class="v4-ci-cell-mid" data-label="${cols5[1].zh}">${dashHtml(item.company)}</td>
            <td class="v4-ci-cell-long" data-label="${cols5[2].zh}">${clampCellHtml(item.have, en)}</td>
            <td class="v4-ci-cell-long" data-label="${cols5[3].zh}">${clampCellHtml(item.gap, en)}</td>
            <td class="v4-ci-cell-long" data-label="${cols5[4].zh}">${clampCellHtml(item.learn, en)}</td>
            <td class="v4-ci-cell-compact" data-label="${cols5[5].zh}">${prioHtml}</td>
            <td class="v4-ci-cell-mid" data-label="${cols5[6].zh}">${jobRefsHtml(item.jobIds, jobMap, en)}</td>
          </tr>`;
        })
        .join("");
    }
    if (advEmpty) advEmpty.hidden = issue.advice.length > 0;
  };

  const renderMetaAndFooter = () => {
    const issue = getIssue();
    const en = isEn();
    const dateEl = root.querySelector<HTMLElement>("[data-ci-footer-date]");
    const windowEl = root.querySelector<HTMLElement>("[data-ci-footer-window]");
    const notesWrap = root.querySelector<HTMLElement>("[data-ci-footer-notes-wrap]");
    const notesEl = root.querySelector<HTMLElement>("[data-ci-footer-notes]");
    if (dateEl) dateEl.textContent = issue.meta.retrievedDate || "—";
    if (windowEl) windowEl.textContent = issue.meta.window || "—";
    if (notesEl && notesWrap) {
      notesEl.textContent = issue.meta.notes;
      notesWrap.hidden = !issue.meta.notes;
    }

    // Update page header subtitle with active issue's retrieved date
    const headSummary = document.querySelector<HTMLElement>(".v4-reading-head > p");
    if (headSummary) {
      const dirs = issue.meta.directions.join(" · ");
      const zhText = `检索日期 ${issue.meta.retrievedDate} · 监控方向：${dirs}`;
      const enText = `Retrieved ${issue.meta.retrievedDate} · ${issue.meta.directions.length} monitored career tracks`;
      headSummary.setAttribute("data-v4-zh", zhText);
      headSummary.setAttribute("data-v4-en", enText);
      headSummary.textContent = en ? enText : zhText;
    }
  };

  const renderAll = () => {
    renderIssueSelector();
    renderDirectionFilter();
    renderJobSubFilters();
    renderSummary();
    renderTables();
    renderMetaAndFooter();
  };

  const flashCopied = (btn: HTMLElement) => {
    const prevTimer = copyTimers.get(btn);
    if (prevTimer) window.clearTimeout(prevTimer);

    const origZh = btn.getAttribute("data-v4-zh") ?? btn.textContent ?? "";
    const origEn = btn.getAttribute("data-v4-en") ?? origZh;
    btn.setAttribute("data-copied", "true");
    btn.textContent = isEn() ? "Copied" : "已复制";

    const timer = window.setTimeout(() => {
      btn.removeAttribute("data-copied");
      btn.textContent = isEn() ? origEn : origZh;
    }, 2200);
    copyTimers.set(btn, timer);
  };

  const jumpToJob = (jobId: string) => {
    const issue = getIssue();
    let target = document.getElementById(`job-${jobId}`);
    if (!target) {
      const existsInIssue = issue.jobs.some((j) => j.id === jobId);
      if (!existsInIssue) return;
      // Clear filters so the referenced job row becomes visible
      selectedDirection = "all";
      selectedJobType = "all";
      selectedCity = "all";
      renderDirectionFilter();
      renderJobSubFilters();
      renderTables();
      target = document.getElementById(`job-${jobId}`);
    }
    if (!target) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    target.classList.remove("v4-ci-row--flash");
    void target.offsetWidth;
    target.classList.add("v4-ci-row--flash");
  };

  const onClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    // 1. Issue switcher
    const issueBtn = target.closest<HTMLButtonElement>("[data-ci-issue]");
    if (issueBtn) {
      const idx = Number(issueBtn.dataset.ciIssue);
      if (Number.isInteger(idx) && idx >= 0 && idx < issues.length && idx !== activeIssueIdx) {
        activeIssueIdx = idx;
        selectedDirection = "all";
        selectedJobType = "all";
        selectedCity = "all";
        renderAll();
      }
      return;
    }

    // 2. Direction filter (Table 1 & Table 2)
    const dirBtn = target.closest<HTMLButtonElement>("[data-ci-dir]");
    if (dirBtn) {
      selectedDirection = dirBtn.dataset.ciDir ?? "all";
      renderDirectionFilter();
      renderTables();
      return;
    }

    // 3. Table 2 job type filter
    const typeBtn = target.closest<HTMLButtonElement>("[data-ci-job-type]");
    if (typeBtn) {
      selectedJobType = typeBtn.dataset.ciJobType ?? "all";
      renderJobSubFilters();
      renderTables();
      return;
    }

    // 4. Table 2 city filter
    const cityBtn = target.closest<HTMLButtonElement>("[data-ci-job-city]");
    if (cityBtn) {
      selectedCity = cityBtn.dataset.ciJobCity ?? "all";
      renderJobSubFilters();
      renderTables();
      return;
    }

    // 5. Expand/collapse clamped long text
    const clampBox = target.closest<HTMLElement>("[data-ci-clamp]");
    if (clampBox) {
      const expanded = clampBox.getAttribute("data-expanded") === "true";
      const next = !expanded;
      clampBox.setAttribute("data-expanded", String(next));
      const toggle = clampBox.querySelector<HTMLButtonElement>("[data-ci-clamp-btn]");
      if (toggle) {
        toggle.setAttribute("aria-expanded", String(next));
        toggle.textContent = next ? (isEn() ? "Collapse" : "收起") : isEn() ? "Expand" : "展开";
      }
      return;
    }

    // 6. Jump anchor to Table 2 job row
    const jumpLink = target.closest<HTMLAnchorElement>("[data-ci-jump]");
    if (jumpLink) {
      const jobId = jumpLink.dataset.ciJump;
      if (jobId) {
        event.preventDefault();
        jumpToJob(jobId);
      }
      return;
    }

    // 7. Copy TSV buttons
    const copyBtn = target.closest<HTMLButtonElement>("[data-ci-copy]");
    if (copyBtn) {
      const kind = copyBtn.dataset.ciCopy;
      const issue = getIssue();
      const jobMap = buildJobLookup(issue.jobs);
      let tsv = "";
      if (kind === "industry") tsv = industryToTsv(getFilteredIndustry(issue));
      else if (kind === "jobs") tsv = jobsToTsv(getFilteredJobs(issue));
      else if (kind === "competitors") tsv = competitorsToTsv(issue.competitors);
      else if (kind === "skills") tsv = skillsToTsv(issue.skills, jobMap);
      else if (kind === "advice") tsv = adviceToTsv(issue.advice, jobMap);
      else if (kind === "summary") tsv = summaryToTsv(issue, jobMap);
      else if (kind === "all") tsv = allTablesToTsv(issue);

      if (tsv) {
        void copyTextToClipboard(tsv).then((ok) => {
          if (ok) flashCopied(copyBtn);
        });
      }
    }
  };

  root.addEventListener("click", onClick);
  renderAll();

  const langObserver = new MutationObserver(() => {
    renderAll();
  });
  langObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

  return () => {
    root.removeEventListener("click", onClick);
    langObserver.disconnect();
    stopPaint();
  };
}
