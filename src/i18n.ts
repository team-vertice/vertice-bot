// Lightweight i18n for the bot. Language is chosen at deploy time via the
// `VERTICE_LANG` (or `BOT_LANG`) env var: "pt" (default), "en" or "es".
// Strings are looked up by key; unknown keys fall back to the key itself so
// missing translations never crash the bot.
export type Lang = "pt" | "en" | "es";

export const lang: Lang = (() => {
  const raw = (process.env.VERTICE_LANG ?? process.env.BOT_LANG ?? "en")
    .toLowerCase()
    .trim();
  if (raw === "en" || raw === "es") return raw;
  return "pt";
})();

type Dict = Record<string, string>;

const dicts: Record<Lang, Dict> = {
  pt: {},
  en: {},
  es: {},
};

// Filled by locale modules at import time.
export const register = (l: Lang, d: Dict): void => {
  Object.assign(dicts[l], d);
};

export const t = (key: string, params?: Record<string, string | number>): string => {
  const template = dicts[lang][key] ?? dicts.pt[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_m, name) => {
    const v = params[name];
    return v === undefined ? `{${name}}` : String(v);
  });
};

export const isLang = (v: string): v is Lang =>
  v === "pt" || v === "en" || v === "es";