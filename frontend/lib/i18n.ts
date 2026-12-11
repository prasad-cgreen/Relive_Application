// English / Hindi for the customer-facing site (the staff pages under /admin and /merchant stay English).
// The chosen language lives in a cookie, so the server renders every page in it from the first paint, and the toggle
// (components/language-toggle.tsx) switches it in place, without a reload. Text lives in locales/<language>/<area>.ts;
// each Hindi file must have exactly the English file's keys, which TypeScript checks (see Translation below).
import type en from "../locales/en";

export const LANGUAGES = ["en", "hi"] as const;
export type Language = (typeof LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = "en";
export const LANGUAGE_COOKIE = "relive-lang";

export const isLanguage = (value: unknown): value is Language => value === "en" || value === "hi";

/** All of one language's text, by area (namespace): common, login, landing, onboarding, dashboard, report, ... */
export type Messages = typeof en;

/** The shape a translation must have: the same keys as the English text, every value a string. */
export type Translation<T> = { [K in keyof T]: T[K] extends string ? string : Translation<T[K]> };

/** One language's text. A page downloads only the language it shows; the other loads when the user switches. */
export const loadMessages = (language: Language): Promise<Messages> =>
  language === "hi" ? import("../locales/hi").then((m) => m.default) : import("../locales/en").then((m) => m.default);

/** Locale for dates and numbers. Hindi keeps the digits 0-9, as on bank statements and SMS. */
export const intlLocale = (language: string) => (language === "hi" ? "hi-IN" : "en-IN");

/** Month in day-month dates: Hindi spells it out ("8 दिसंबर"), as its short forms ("दिस॰") read oddly. */
export const intlMonth = (language: string): "long" | "short" => (language === "hi" ? "long" : "short");
