import type { Bilingual } from "../../../data/profile";

export function text(zh: string, en: string) {
  return localized({ zh, en });
}

export function localized({ zh, en }: Bilingual) {
  return { "data-v4-en": en, "data-v4-zh": zh };
}

export function label(zh: string, en: string) {
  return { "aria-label": zh, "data-v4-label-en": en, "data-v4-label-zh": zh };
}

export function painted({ zh, en }: Bilingual) {
  return { "data-v4-painter-text": zh, "data-v4-paint-en": en, "data-v4-paint-zh": zh };
}
