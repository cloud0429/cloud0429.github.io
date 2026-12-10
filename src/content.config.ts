import { defineCollection } from "astro:content";
import { file, glob } from "astro/loaders";
import { z } from "astro/zod";

const bilingual = z.object({ zh: z.string(), en: z.string() });
const portfolioEntry = z.object({
  order: z.number().int(),
  title: bilingual,
  summary: bilingual,
  status: z.enum(["published", "upcoming"]),
  eta: bilingual.optional(),
});

const ibProjects = defineCollection({
  loader: file("src/content/ib-projects.json"),
  schema: portfolioEntry.extend({
    tags: z.array(bilingual),
    vignette: z.enum(["maple-1", "maple-2", "maple-3", "maple-4"]),
  }),
});

const notes = defineCollection({
  loader: glob({ pattern: "*.md", base: "./src/content/notes" }),
  schema: portfolioEntry.extend({ date: z.iso.date().optional() }),
});

export const collections = { ibProjects, notes };
