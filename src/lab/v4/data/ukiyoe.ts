// 四季调色参考：芝加哥艺术博物馆（AIC）公有领域浮世绘，2026-12-09 经 API 核验 is_public_domain=true。
// 仅供笔触引擎离屏取色与氛围参考，原图不在页面上显示。
export type Season = "spring" | "summer" | "autumn" | "winter";

export interface UkiyoeRef {
  season: Season; src: string; title: string; artist: string; sourceUrl: string; license: "CC0";
}

const ref = (season: Season, file: string, title: string, artist: string, id: number): UkiyoeRef => ({
  season, src: `/lab/v4/ukiyoe/${file}.webp`, title, artist, sourceUrl: `https://www.artic.edu/artworks/${id}`, license: "CC0",
});

export const ukiyoe: UkiyoeRef[] = [
  ref("spring", "spring-fuji-shower", "Shower Below the Summit (Thirty-Six Views of Mount Fuji)", "Katsushika Hokusai", 87008),
  ref("spring", "spring-plum-kameido", "Plum Garden at Kameido (One Hundred Famous Views of Edo)", "Utagawa Hiroshige", 26577),
  ref("summer", "summer-mishima-mist", "Mishima: Morning Mist (Fifty-three Stations of the Tokaido)", "Utagawa Hiroshige", 10926),
  ref("autumn", "autumn-maple-harunobu", "Burning Autumn Maple Leaves", "Suzuki Harunobu", 20827),
  ref("winter", "winter-cranes-snow", "Cranes on Snow-covered Pine", "Katsushika Hokusai", 21720),
];

export const paletteFor = (season: Season) => ukiyoe.filter((u) => u.season === season).map((u) => u.src);
