import { useSyncExternalStore } from "react";

// Tiny i18n engine. Each app or package defines its own English messages and complete translations with
// defineMessages(); the locale is shared, detected from the browser and remembered once the user picks one.
// Copy of client/packages/ui/src/i18n.ts; keep both in sync.

export const LOCALES = [
  { code: "en-US", name: "English (US)" },
  { code: "zh-TW", name: "繁體中文" },
  { code: "zh-SG", name: "简体中文（新加坡）" },
  { code: "ja", name: "日本語" },
  { code: "ru", name: "Русский" },
  { code: "vi", name: "Tiếng Việt (Hoa Kỳ)" },
  { code: "fr", name: "Français (Canada)" },
  { code: "de", name: "Deutsch (Deutschland)" },
] as const;

export type Locale = (typeof LOCALES)[number]["code"];
/** Plural forms follow Intl.PluralRules categories; `other` is required. Selected by the `count` variable. */
export type PluralMessage = { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string };
export type Message = string | PluralMessage;
export type Vars = Record<string, string | number>;

const STORAGE_KEY = "hb.locale";

const isLocale = (value: unknown): value is Locale => LOCALES.some((locale) => locale.code === value);

// Traditional Chinese regions and scripts. Every other Chinese tag (zh, zh-SG, zh-CN, zh-Hans…) is Simplified.
const TRADITIONAL_CHINESE = /^zh-(hant|tw|hk|mo)\b/;

// Maps a browser language tag to a supported locale: Traditional Chinese to zh-TW, any other Chinese to zh-SG.
const match = (tag: string): Locale | null => {
  const lower = tag.toLowerCase();
  if (lower === "zh" || lower.startsWith("zh-")) return TRADITIONAL_CHINESE.test(lower) ? "zh-TW" : "zh-SG";
  if (lower.startsWith("en")) return "en-US";
  for (const { code } of LOCALES) if (lower === code.toLowerCase() || lower.split("-")[0] === code) return code;
  return null;
};

const detect = (): Locale => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (isLocale(stored)) return stored;
  } catch { /* storage unavailable */ }
  const tags = typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of tags) {
    const found = tag ? match(tag) : null;
    if (found) return found;
  }
  return "en-US";
};

let current: Locale = detect();
const listeners = new Set<() => void>();
const applyDocument = () => {
  if (typeof document !== "undefined") document.documentElement.lang = current;
};
applyDocument();

export const getLocale = (): Locale => current;
export const setLocale = (locale: Locale): void => {
  if (locale === current) return;
  current = locale;
  try { localStorage.setItem(STORAGE_KEY, locale); } catch { /* page-only */ }
  applyDocument();
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useLocale = (): Locale => useSyncExternalStore(subscribe, getLocale, getLocale);

// Other tabs of the same app follow a change.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY && isLocale(event.newValue) && event.newValue !== current) {
      current = event.newValue;
      applyDocument();
      for (const listener of listeners) listener();
    }
  });
}

const plurals = new Map<string, Intl.PluralRules>();
export const format = (locale: Locale, message: Message, vars?: Vars): string => {
  let text: string;
  if (typeof message === "string") text = message;
  else {
    let rules = plurals.get(locale);
    if (!rules) plurals.set(locale, (rules = new Intl.PluralRules(locale)));
    const count = Number(vars?.count ?? 0);
    text = message[rules.select(count) as keyof PluralMessage] ?? message.other;
  }
  return vars ? text.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? String(vars[name]) : all)) : text;
};

export type Translations<E extends Record<string, Message>> = Record<Exclude<Locale, "en-US">, { [K in keyof E]: Message }>;
export type TFunction<K extends string> = (key: K, vars?: Vars) => string;

/**
 * Defines one message catalog. English is the source; every other locale must translate every key (checked by tsc).
 * Returns `t` for code outside React (reads the current locale) and `useT` for components (re-renders on change).
 */
export const defineMessages = <E extends Record<string, Message>>(en: E, translations: Translations<E>) => {
  type Key = Extract<keyof E, string>;
  const catalogs: Record<Locale, Record<string, Message>> = { "en-US": en, ...translations };
  const translate = (locale: Locale, key: Key, vars?: Vars): string =>
    format(locale, catalogs[locale][key] ?? en[key] ?? key, vars);
  const t: TFunction<Key> = (key, vars) => translate(current, key, vars);
  const useT = (): TFunction<Key> => {
    const locale = useLocale();
    return (key, vars) => translate(locale, key, vars);
  };
  return { t, useT };
};
