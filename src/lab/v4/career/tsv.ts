import {
  TABLE_COLUMNS,
  isValidHttpUrl,
  type AdviceItem,
  type CareerIntelIssue,
  type CompetitorItem,
  type IndustryItem,
  type JobItem,
  type SkillStatItem,
} from "./types";

/** Replaces CR/LF and Tab characters with single spaces so Excel columns/rows never break. */
export function sanitizeTsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/\r\n|\r|\n|\t/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function buildTsv(headers: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  const lines: string[] = [headers.map(sanitizeTsvCell).join("\t")];
  for (const row of rows) {
    lines.push(row.map(sanitizeTsvCell).join("\t"));
  }
  return lines.join("\n");
}

function resolveJobUrls(jobIds: readonly string[], jobMap: Map<string, JobItem>): string {
  const refs: string[] = [];
  for (const id of jobIds) {
    const job = jobMap.get(id);
    if (job && isValidHttpUrl(job.url)) {
      refs.push(job.url.trim());
    } else if (id.trim()) {
      refs.push(id.trim());
    }
  }
  return refs.join(" ; ");
}

function formatJobTitleForTsv(job: JobItem): string {
  const orig = job.title.trim();
  const zh = job.titleZh.trim();
  if (orig && zh && zh !== orig) return `${orig}（${zh}）`;
  return orig || zh;
}

export function buildJobLookup(jobs: readonly JobItem[]): Map<string, JobItem> {
  const map = new Map<string, JobItem>();
  for (const job of jobs) {
    if (job.id) map.set(job.id, job);
  }
  return map;
}

export function industryToTsv(items: readonly IndustryItem[]): string {
  const headers = TABLE_COLUMNS.industry.map((c) => c.zh);
  const rows = items.map((item) => [
    item.publishDate,
    item.direction,
    item.company,
    item.region,
    item.title,
    item.summary,
    item.keyData,
    isValidHttpUrl(item.url) ? item.url.trim() : "",
  ]);
  return buildTsv(headers, rows);
}

export function jobsToTsv(items: readonly JobItem[]): string {
  const headers = TABLE_COLUMNS.jobs.map((c) => c.zh);
  const rows = items.map((job) => [
    job.publishDate,
    job.company,
    formatJobTitleForTsv(job),
    job.city,
    job.type,
    job.degree,
    job.major,
    job.gradYear,
    job.experience,
    job.salary,
    job.duties,
    job.tech,
    job.language,
    job.deadline,
    isValidHttpUrl(job.url) ? job.url.trim() : "",
  ]);
  return buildTsv(headers, rows);
}

export function competitorsToTsv(items: readonly CompetitorItem[]): string {
  const headers = TABLE_COLUMNS.competitors.map((c) => c.zh);
  const rows = items.map((item) => [
    item.publishDate,
    item.company,
    item.product,
    item.market,
    item.customers,
    item.newFeatures,
    item.pricing,
    item.keyData,
    isValidHttpUrl(item.url) ? item.url.trim() : "",
  ]);
  return buildTsv(headers, rows);
}

export function skillsToTsv(items: readonly SkillStatItem[], jobMap: Map<string, JobItem>): string {
  const headers = TABLE_COLUMNS.skills.map((c) => c.zh);
  const rows = items.map((item) => [
    item.skill,
    item.roles,
    item.count,
    item.sampleSize,
    item.frequency,
    resolveJobUrls(item.jobIds, jobMap),
  ]);
  return buildTsv(headers, rows);
}

export function adviceToTsv(items: readonly AdviceItem[], jobMap: Map<string, JobItem>): string {
  const headers = TABLE_COLUMNS.advice.map((c) => c.zh);
  const rows = items.map((item) => [
    item.title,
    item.company,
    item.have,
    item.gap,
    item.learn,
    item.priority,
    resolveJobUrls(item.jobIds, jobMap),
  ]);
  return buildTsv(headers, rows);
}

export function summaryToTsv(issue: CareerIntelIssue, jobMap: Map<string, JobItem>): string {
  const headers = ["板块", "序号", "内容", "参考链接"];
  const rows: (string | number)[][] = [];

  issue.summary.changes.forEach((item, idx) => {
    rows.push(["行业变化", idx + 1, item.text, isValidHttpUrl(item.url) ? item.url.trim() : ""]);
  });

  issue.summary.applyTo.forEach((item, idx) => {
    const job = item.jobId ? jobMap.get(item.jobId) : undefined;
    const ref = job && isValidHttpUrl(job.url) ? job.url.trim() : item.jobId;
    rows.push(["值得投递的岗位", idx + 1, item.text, ref]);
  });

  issue.summary.skills.forEach((item, idx) => {
    rows.push(["最值得学的技能", idx + 1, item.text, ""]);
  });

  if (issue.summary.project.title || issue.summary.project.text) {
    const combined = issue.summary.project.title
      ? `${issue.summary.project.title}：${issue.summary.project.text}`
      : issue.summary.project.text;
    rows.push(["可独立完成的简历项目", 1, combined, ""]);
  }

  return buildTsv(headers, rows);
}

export function allTablesToTsv(issue: CareerIntelIssue): string {
  const jobMap = buildJobLookup(issue.jobs);
  const sections = [
    `【表1 行业动态】（客观事实 · 检索日期 ${sanitizeTsvCell(issue.meta.retrievedDate)}）\n${industryToTsv(issue.industry)}`,
    `【表2 企业招聘JD】（客观事实）\n${jobsToTsv(issue.jobs)}`,
    `【表3 竞品分析】（客观事实）\n${competitorsToTsv(issue.competitors)}`,
    `【表4 岗位技能统计】（基于表2样本统计）\n${skillsToTsv(issue.skills, jobMap)}`,
    `【表5 个人求职建议】（AI 分析建议 · 非客观事实）\n${adviceToTsv(issue.advice, jobMap)}`,
    `【本期总结】（AI 分析建议 · 非客观事实）\n${summaryToTsv(issue, jobMap)}`,
  ];
  return sections.join("\n\n");
}
