// 真实的求职方向只存在 private/career-intel/*.json 的 meta.directions 里，不写进源码：源码会随公开快照发布。
export const DEFAULT_DIRECTIONS: readonly string[] = [];

export interface CareerIntelMeta {
  retrievedDate: string;
  window: string;
  languages: string[];
  directions: string[];
  notes: string;
}

export interface IndustryItem {
  publishDate: string;
  eventDate: string;
  older: boolean;
  direction: string;
  company: string;
  region: string;
  title: string;
  summary: string;
  keyData: string;
  url: string;
  sourceType: string;
}

export interface JobItem {
  id: string;
  publishDate: string;
  company: string;
  title: string;
  titleZh: string;
  city: string;
  type: string;
  degree: string;
  major: string;
  gradYear: string;
  experience: string;
  salary: string;
  duties: string;
  tech: string;
  language: string;
  deadline: string;
  status: string;
  direction: string;
  url: string;
}

export interface CompetitorItem {
  publishDate: string;
  company: string;
  product: string;
  market: string;
  customers: string;
  newFeatures: string;
  pricing: string;
  keyData: string;
  url: string;
}

export interface SkillStatItem {
  skill: string;
  roles: string;
  count: number;
  sampleSize: number;
  frequency: string;
  jobIds: string[];
}

export interface AdviceItem {
  title: string;
  company: string;
  have: string;
  gap: string;
  learn: string;
  priority: string;
  jobIds: string[];
}

export interface SummaryChangeItem {
  text: string;
  url: string;
}

export interface SummaryApplyItem {
  text: string;
  jobId: string;
}

export interface SummarySkillItem {
  text: string;
}

export interface SummaryProject {
  title: string;
  text: string;
}

export interface CareerIntelSummary {
  changes: SummaryChangeItem[];
  applyTo: SummaryApplyItem[];
  skills: SummarySkillItem[];
  project: SummaryProject;
}

export interface CareerIntelIssue {
  slug: string;
  meta: CareerIntelMeta;
  industry: IndustryItem[];
  jobs: JobItem[];
  competitors: CompetitorItem[];
  skills: SkillStatItem[];
  advice: AdviceItem[];
  summary: CareerIntelSummary;
}

export interface ColumnDef {
  readonly zh: string;
  readonly en: string;
}

/** Exact Chinese column headers and ordering from docs/career-intel-schema.md & spec. */
export const TABLE_COLUMNS = {
  industry: [
    { zh: "发布日期", en: "Published" },
    { zh: "行业方向", en: "Track" },
    { zh: "企业", en: "Company" },
    { zh: "国家或地区", en: "Region" },
    { zh: "事件标题", en: "Headline" },
    { zh: "核心内容", en: "Summary" },
    { zh: "关键数据", en: "Key Data" },
    { zh: "原文链接", en: "Source" },
  ],
  jobs: [
    { zh: "发布日期", en: "Published" },
    { zh: "企业", en: "Company" },
    { zh: "岗位名称", en: "Role" },
    { zh: "工作城市", en: "City" },
    { zh: "实习或校招或社招", en: "Track Type" },
    { zh: "学历要求", en: "Degree" },
    { zh: "专业要求", en: "Major" },
    { zh: "毕业时间", en: "Grad Year" },
    { zh: "工作经验", en: "Experience" },
    { zh: "薪资范围", en: "Salary" },
    { zh: "岗位职责", en: "Responsibilities" },
    { zh: "技术要求", en: "Tech Stack" },
    { zh: "语言要求", en: "Languages" },
    { zh: "截止日期", en: "Deadline" },
    { zh: "原文链接", en: "Source" },
  ],
  competitors: [
    { zh: "发布日期", en: "Published" },
    { zh: "企业", en: "Company" },
    { zh: "产品名称", en: "Product" },
    { zh: "目标市场", en: "Target Market" },
    { zh: "目标客户", en: "Customers" },
    { zh: "新增功能", en: "New Features" },
    { zh: "收费模式", en: "Pricing" },
    { zh: "核心数据", en: "Key Data" },
    { zh: "原文链接", en: "Source" },
  ],
  skills: [
    { zh: "技能名称", en: "Skill" },
    { zh: "涉及岗位", en: "Related Roles" },
    { zh: "出现次数", en: "Mentions" },
    { zh: "有效JD样本数", en: "Sample Size" },
    { zh: "出现频率", en: "Frequency" },
    { zh: "对应JD链接", en: "JD Links" },
  ],
  advice: [
    { zh: "岗位名称", en: "Role" },
    { zh: "企业", en: "Company" },
    { zh: "本人已有能力", en: "Current Strengths" },
    { zh: "能力缺口", en: "Skill Gaps" },
    { zh: "建议学习内容", en: "Recommended Study" },
    { zh: "推荐优先级", en: "Priority" },
    { zh: "对应JD链接", en: "JD Links" },
  ],
} as const satisfies Record<string, readonly ColumnDef[]>;

export function isValidHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  return /^https?:\/\/\S+/i.test(trimmed);
}
