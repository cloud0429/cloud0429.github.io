// V4 所用的 CC0 公有领域油画。2026-12-09 已通过博物馆开放接口核验均为公有领域
// （Met: isPublicDomain=true；AIC: is_public_domain=true）。
// 图片已本地化到 public/lab/v4/art/（同源，可供 Canvas getImageData 取色）。

export interface Artwork {
  id: string;
  src: string;
  width: number;
  height: number;
  title: string;
  titleZh: string;
  artist: string;
  date: string;
  museum: "The Met" | "Art Institute of Chicago";
  museumShort: "Met" | "AIC";
  sourceUrl: string;
  license: "CC0";
  /** CSS object-position 焦点，供裁切使用 */
  focus: string;
}

const art = (a: Omit<Artwork, "license" | "museumShort">): Artwork => ({
  ...a,
  license: "CC0",
  museumShort: a.museum === "The Met" ? "Met" : "AIC",
});

export const artworks = {
  heroWheatfield: art({
    id: "hero-wheatfield", src: "/lab/v4/art/hero-wheatfield.webp", width: 1400, height: 1114,
    title: "Wheat Field with Cypresses", titleZh: "有柏树的麦田", artist: "Vincent van Gogh", date: "1889",
    museum: "The Met", sourceUrl: "https://www.metmuseum.org/art/collection/search/436535", focus: "50% 40%",
  }),
  portraitPlaceholder: art({
    id: "portrait-placeholder", src: "/lab/v4/art/portrait-placeholder.webp", width: 960, height: 1194,
    title: "Self-Portrait with a Straw Hat", titleZh: "戴草帽的自画像", artist: "Vincent van Gogh", date: "1887",
    museum: "The Met", sourceUrl: "https://www.metmuseum.org/art/collection/search/436532", focus: "50% 35%",
  }),
  pubHaystacks: art({
    id: "pub-01-haystacks", src: "/lab/v4/art/pub-01-haystacks.webp", width: 1200, height: 781,
    title: "Stacks of Wheat (End of Day, Autumn)", titleZh: "干草堆：秋日暮色", artist: "Claude Monet", date: "1890–91",
    museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/14624", focus: "50% 55%",
  }),
  pubApples: art({
    id: "pub-02-apples", src: "/lab/v4/art/pub-02-apples.webp", width: 1200, height: 958,
    title: "The Basket of Apples", titleZh: "苹果篮子", artist: "Paul Cézanne", date: "c. 1893",
    museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/111436", focus: "45% 55%",
  }),
  pubVenice: art({
    id: "pub-03-venice", src: "/lab/v4/art/pub-03-venice.webp", width: 1200, height: 895,
    title: "Venice, from the Porch of Madonna della Salute", titleZh: "从安康圣母堂门廊望威尼斯", artist: "J. M. W. Turner", date: "c. 1835",
    museum: "The Met", sourceUrl: "https://www.metmuseum.org/art/collection/search/437853", focus: "50% 50%",
  }),
  projSunflowers: art({
    id: "proj-01-sunflowers", src: "/lab/v4/art/proj-01-sunflowers.webp", width: 1200, height: 848,
    title: "Sunflowers", titleZh: "向日葵", artist: "Vincent van Gogh", date: "1887",
    museum: "The Met", sourceUrl: "https://www.metmuseum.org/art/collection/search/436524", focus: "50% 50%",
  }),
  projStillLife: art({
    id: "proj-02-stilllife", src: "/lab/v4/art/proj-02-stilllife.webp", width: 1200, height: 994,
    title: "Grapes, Lemons, Pears, and Apples", titleZh: "葡萄、柠檬、梨和苹果", artist: "Vincent van Gogh", date: "1887",
    museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/64957", focus: "50% 50%",
  }),
  projRedDress: art({
    id: "proj-03-reddress", src: "/lab/v4/art/proj-03-reddress.webp", width: 1200, height: 1563,
    title: "Madame Cézanne in a Red Dress", titleZh: "穿红衣的塞尚夫人", artist: "Paul Cézanne", date: "1888–90",
    museum: "The Met", sourceUrl: "https://www.metmuseum.org/art/collection/search/435876", focus: "50% 30%",
  }),
  projHaystacksSummer: art({
    id: "proj-04-haystacks-summer", src: "/lab/v4/art/proj-04-haystacks-summer.webp", width: 1200, height: 709,
    title: "Stacks of Wheat (End of Summer)", titleZh: "干草堆：夏末", artist: "Claude Monet", date: "1890–91",
    museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/64818", focus: "50% 55%",
  }),
} satisfies Record<string, Artwork>;

/** 论文 id（content collection 文件名）→ 悬停浮图 */
export const publicationArtwork: Record<string, Artwork> = {
  "2025-scene-replay": artworks.pubHaystacks,
  "2024-action-repair": artworks.pubApples,
  "2023-view-point": artworks.pubVenice,
};

/** 项目 id → 展厅画作（四个项目全部展示） */
export const projectArtwork: Record<string, Artwork> = {
  "scene-replay": artworks.projSunflowers,
  "action-repair": artworks.projStillLife,
  "demo-align": artworks.projRedDress,
  "view-point": artworks.projHaystacksSummer,
};

/** 图注格式：FIG. 02 · Monet, 1890–91 · AIC · CC0 */
export const caption = (a: Artwork, fig: number) =>
  `FIG. ${String(fig).padStart(2, "0")} · ${a.artist.split(" ").pop()}, ${a.date} · ${a.museumShort} · CC0`;
