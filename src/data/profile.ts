export interface Bilingual {
  zh: string;
  en: string;
}

export const siteName: Bilingual = { zh: "知行", en: "Chikō" };
const portfolioName: Bilingual = { zh: "张韵杰", en: "Zhang Yunjie" };

export const portfolio = {
  name: portfolioName,
  role: { zh: "国际商务硕士研一在读", en: "First-year master’s student in international business" },
  tagline: { zh: "一个跨境数据分析学习者的三年成长记录", en: "Three years of learning cross-border data analysis" },
  motto: { zh: "格物致知，知行合一", en: "Inquire, understand, then act." },
  bio: {
    zh: `我是${portfolioName.zh}，本科读互联网金融，目前是三年制国际商务硕士研一学生。我从金融的基本逻辑出发，用数据理解跨境商业，主攻出海和跨境支付公司的数据分析与商业分析。我喜欢日本文化，也关注日本市场。日语已通过 N2，计划 2027 年 12 月考 N1，英语正在备考四级。接下来三年，我会把学习笔记和作品一点点放进「知行 · Chikō」。`,
    en: `I’m ${portfolioName.en}. I studied internet finance as an undergraduate and am now in the first year of a three-year master’s in international business. I build on my finance background and use data to understand cross-border business. My focus is data and business analysis for companies expanding internationally or working in cross-border payments. I enjoy Japanese culture and follow the Japanese market. I’ve passed JLPT N2, plan to take N1 in December 2027, and am preparing for China’s College English Test Band 4 (CET-4). Over these three years, I’ll use Chikō to record what I learn and share my projects.`,
  },
  interests: [
    { zh: "跨境支付", en: "Cross-border payments" },
    { zh: "数据分析（SQL / Python）", en: "Data analysis (SQL / Python)" },
    { zh: "日本市场", en: "Japanese market" },
    { zh: "商务日语", en: "Business Japanese" },
  ],
  contact: { github: "cloud0429", email: "martelljaniel427@gmail.com" },
};
