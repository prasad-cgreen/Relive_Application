"use client";

import { useTranslation } from "react-i18next";
import { LANGUAGES, type Language } from "../lib/i18n";
import { useLanguage } from "./i18n-provider";

// Each language is written in its own script ("हिंदी", never "Hindi"), so a reader of either can find theirs.
const LABEL: Record<Language, string> = { en: "EN", hi: "हिंदी" };

const TONES = {
  // Over the homepage's dark header bar.
  dark: {
    group: "border-white/20 bg-white/5",
    on: "bg-[#34d399] text-[#06281b]",
    off: "text-[#cfe0d4] hover:text-white",
  },
  // On white: the login dialog, dashboard and legal pages.
  light: {
    group: "border-[#d8e2dc] bg-[#f3f6f4] dark:border-[#1e3829] dark:bg-[#0c1a12]",
    on: "bg-[#216b49] text-white dark:bg-emerald-500 dark:text-[#07130c]",
    off: "text-[#5a7063] hover:text-[#0c1a13] dark:text-[#8ba295] dark:hover:text-white",
  },
};

/** One-tap English / Hindi switch. The whole site changes at once, and the choice is remembered. */
export function LanguageToggle({ tone = "light", className = "" }: { tone?: keyof typeof TONES; className?: string }) {
  const { language, setLanguage, switching } = useLanguage();
  const { t } = useTranslation("common");
  const styles = TONES[tone];

  return (
    <div role="group" aria-label={t("language.label")} className={`inline-flex shrink-0 items-center rounded-full border p-0.5 ${styles.group} ${className}`}>
      {LANGUAGES.map((option) => (
        <button
          key={option}
          type="button"
          lang={option}
          aria-pressed={language === option}
          title={option === "en" ? t("language.english") : t("language.hindi")}
          disabled={switching}
          // A failed download (weak signal) leaves the page as it was; tapping again retries.
          onClick={() => void setLanguage(option).catch(() => undefined)}
          className={`h-8 min-w-11 rounded-full px-3 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 disabled:cursor-wait ${
            language === option ? styles.on : styles.off
          }`}
        >
          {LABEL[option]}
        </button>
      ))}
    </div>
  );
}
