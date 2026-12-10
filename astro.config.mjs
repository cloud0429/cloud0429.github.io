import mdx from "@astrojs/mdx";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://cloud0429.github.io/",
  integrations: [mdx()],
  markdown: { shikiConfig: { theme: "light-plus" } },
  output: "static",
});
