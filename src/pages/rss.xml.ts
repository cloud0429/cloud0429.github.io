import rss from "@astrojs/rss";
import { getCollection } from "astro:content";
import type { APIContext } from "astro";

export async function GET({ site }: APIContext) {
  const notes = await getCollection("notes", ({ data }) => data.status === "published");
  notes.sort((a, b) => (b.data.date ?? "").localeCompare(a.data.date ?? ""));
  return rss({
    title: "知行 · Chikō",
    description: "知行录",
    site: site!,
    items: notes.map(({ id, data }) => ({
      title: data.title.zh,
      description: data.summary.zh,
      pubDate: data.date ? new Date(data.date) : undefined,
      link: `/notes/${id}/`,
    })),
    customData: "<language>zh-CN</language>",
  });
}
