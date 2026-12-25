import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_DIRECTIONS,
  type AdviceItem,
  type CareerIntelIssue,
  type CompetitorItem,
  type IndustryItem,
  type JobItem,
  type SkillStatItem,
} from "./types";

const issueModules = import.meta.glob<unknown>("/private/career-intel/*.json", {
  eager: true,
  import: "default",
});

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function bool(value: unknown): boolean {
  return value === true;
}

function strArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((s) => s.trim());
}

function normalizeIssue(raw: unknown, slug: string): CareerIntelIssue | null {
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const rawMeta = (doc.meta && typeof doc.meta === "object" ? doc.meta : {}) as Record<string, unknown>;
  const directions = strArray(rawMeta.directions);

  const industry: IndustryItem[] = Array.isArray(doc.industry)
    ? doc.industry
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          publishDate: str(item.publishDate),
          eventDate: str(item.eventDate),
          older: bool(item.older),
          direction: str(item.direction),
          company: str(item.company),
          region: str(item.region),
          title: str(item.title),
          summary: str(item.summary),
          keyData: str(item.keyData),
          url: str(item.url),
          sourceType: str(item.sourceType),
        }))
    : [];

  const jobs: JobItem[] = Array.isArray(doc.jobs)
    ? doc.jobs
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item, idx) => ({
          id: str(item.id) || `J${String(idx + 1).padStart(2, "0")}`,
          publishDate: str(item.publishDate),
          company: str(item.company),
          title: str(item.title),
          titleZh: str(item.titleZh),
          city: str(item.city),
          type: str(item.type),
          degree: str(item.degree),
          major: str(item.major),
          gradYear: str(item.gradYear),
          experience: str(item.experience),
          salary: str(item.salary),
          duties: str(item.duties),
          tech: str(item.tech),
          language: str(item.language),
          deadline: str(item.deadline),
          status: str(item.status),
          direction: str(item.direction),
          url: str(item.url),
        }))
    : [];

  const competitors: CompetitorItem[] = Array.isArray(doc.competitors)
    ? doc.competitors
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          publishDate: str(item.publishDate),
          company: str(item.company),
          product: str(item.product),
          market: str(item.market),
          customers: str(item.customers),
          newFeatures: str(item.newFeatures),
          pricing: str(item.pricing),
          keyData: str(item.keyData),
          url: str(item.url),
        }))
    : [];

  const skills: SkillStatItem[] = Array.isArray(doc.skills)
    ? doc.skills
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          skill: str(item.skill),
          roles: str(item.roles),
          count: num(item.count),
          sampleSize: num(item.sampleSize),
          frequency: str(item.frequency),
          jobIds: strArray(item.jobIds),
        }))
    : [];

  const advice: AdviceItem[] = Array.isArray(doc.advice)
    ? doc.advice
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          title: str(item.title),
          company: str(item.company),
          have: str(item.have),
          gap: str(item.gap),
          learn: str(item.learn),
          priority: str(item.priority),
          jobIds: strArray(item.jobIds),
        }))
    : [];

  const rawSummary = (doc.summary && typeof doc.summary === "object" ? doc.summary : {}) as Record<string, unknown>;
  const rawProject = (
    rawSummary.project && typeof rawSummary.project === "object" ? rawSummary.project : {}
  ) as Record<string, unknown>;

  const changes = Array.isArray(rawSummary.changes)
    ? rawSummary.changes
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({ text: str(item.text), url: str(item.url) }))
        .filter((item) => item.text.length > 0)
    : [];

  const applyTo = Array.isArray(rawSummary.applyTo)
    ? rawSummary.applyTo
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({ text: str(item.text), jobId: str(item.jobId) }))
        .filter((item) => item.text.length > 0)
    : [];

  const summarySkills = Array.isArray(rawSummary.skills)
    ? rawSummary.skills
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({ text: str(item.text) }))
        .filter((item) => item.text.length > 0)
    : [];

  const retrievedDate = str(rawMeta.retrievedDate) || slug;

  return {
    slug,
    meta: {
      retrievedDate,
      window: str(rawMeta.window),
      languages: strArray(rawMeta.languages),
      directions: directions.length > 0 ? directions : [...DEFAULT_DIRECTIONS],
      notes: str(rawMeta.notes),
    },
    industry,
    jobs,
    competitors,
    skills,
    advice,
    summary: {
      changes,
      applyTo,
      skills: summarySkills,
      project: {
        title: str(rawProject.title),
        text: str(rawProject.text),
      },
    },
  };
}

/**
 * Loads career-intel issues at build time via `import.meta.glob`.
 * Safe when `private/career-intel/` does not exist or is empty.
 * For local visual self-testing only, setting `CAREER_INTEL_SAMPLE_FILE` (e.g. `docs/career-intel-sample.json`)
 * loads that external sample JSON without polluting `private/career-intel/`.
 */
export function loadCareerIntelIssues(): CareerIntelIssue[] {
  const issues: CareerIntelIssue[] = [];

  for (const [filePath, raw] of Object.entries(issueModules)) {
    const slug = filePath.split("/").pop()?.replace(/\.json$/i, "") ?? "";
    const parsed = normalizeIssue(raw, slug);
    if (parsed) issues.push(parsed);
  }

  const samplePath = process.env.CAREER_INTEL_SAMPLE_FILE?.trim();
  if (samplePath) {
    const resolved = path.isAbsolute(samplePath) ? samplePath : path.resolve(process.cwd(), samplePath);
    if (fs.existsSync(resolved)) {
      try {
        const rawSample = JSON.parse(fs.readFileSync(resolved, "utf8")) as unknown;
        const slug = path.basename(resolved, ".json");
        const parsed = normalizeIssue(rawSample, slug);
        if (parsed) issues.push(parsed);
      } catch {
        // Ignore malformed sample file during dev
      }
    }
  }

  issues.sort((a, b) => {
    const dateDiff = b.meta.retrievedDate.localeCompare(a.meta.retrievedDate);
    if (dateDiff !== 0) return dateDiff;
    return b.slug.localeCompare(a.slug);
  });

  return issues;
}
