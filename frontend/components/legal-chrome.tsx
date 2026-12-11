"use client";

import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SUPPORT_PHONE } from "../lib/contact";
import { intlLocale } from "../lib/i18n";
import { LEGAL } from "../lib/legal";
import { LanguageToggle } from "./language-toggle";

// The translated parts of the Privacy Policy and Terms pages. components/legal-page.tsx renders on the server; these
// render in the browser too, so they switch with the language toggle like the rest of the site. The legal text
// itself stays English (see locales/en/legal.ts).

export type LegalDocument = "privacy" | "terms";

export function LegalHomeLink() {
  const { t } = useTranslation("common");
  return (
    <a href="/" aria-label={t("brand.home")}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
      <img src="/relive-logo.svg" alt={t("brand.logoAlt")} width={112} height={32} className="h-7 w-auto sm:h-8 dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/relive-logo-light.svg" alt={t("brand.logoAlt")} width={112} height={32} className="hidden h-7 w-auto sm:h-8 dark:block" />
    </a>
  );
}

export function LegalHeaderActions() {
  const { t } = useTranslation("common");
  return (
    <div className="flex items-center gap-3">
      <LanguageToggle />
      <a
        href="/"
        className="hidden rounded-full bg-[#216b49] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1b5a3d] sm:inline-flex dark:bg-emerald-500 dark:text-[#04130b] dark:hover:bg-emerald-400"
      >
        {t("nav.getStarted")}
      </a>
    </div>
  );
}

export function LegalBreadcrumb({ document }: { document: LegalDocument }) {
  const { t } = useTranslation("legal");
  const { t: tCommon } = useTranslation("common");
  return (
    <nav aria-label={t("breadcrumb")} className="mx-auto flex max-w-7xl items-center gap-2 px-4 py-4 text-sm font-semibold sm:px-8">
      <a href="/" className="text-[#216b49] hover:underline dark:text-emerald-400">
        {tCommon("nav.home")}
      </a>
      <ChevronRight className="size-3.5 text-[#8aa395]" aria-hidden="true" />
      <span aria-current="page" className="text-[#183b2f] dark:text-white">
        {t(document)}
      </span>
    </nav>
  );
}

export function LegalTitle({ document }: { document: LegalDocument }) {
  const { t, i18n } = useTranslation("legal");
  const englishOnly = t("englishOnly", { phone: SUPPORT_PHONE });
  const date = new Date(`${LEGAL.lastUpdated}T00:00:00`).toLocaleDateString(intlLocale(i18n.language), { dateStyle: "long" });
  return (
    <div className="text-center">
      <h1 className="text-[32px] font-bold leading-tight tracking-[-0.02em] sm:text-5xl dark:text-white">{t(document)}</h1>
      <p className="mt-3 text-xs font-bold uppercase tracking-[1.5px] text-emerald-700 dark:text-emerald-400">
        {t("lastUpdated", { date })}
      </p>
      {/* Hindi only: the document below is English */}
      {englishOnly && (
        <p role="note" className="mx-auto mt-6 max-w-2xl rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
          {englishOnly}
        </p>
      )}
    </div>
  );
}

/** The contents box around the list of sections (children). */
export function LegalContents({ children }: { children: ReactNode }) {
  const { t } = useTranslation("legal");
  return (
    <nav aria-label={t("contents")} className="mt-8 rounded-2xl border border-[#e5ede7] bg-[#f8faf6] p-5 sm:p-6 dark:border-[#14261c] dark:bg-[#0a160f]">
      <p className="text-xs font-semibold uppercase tracking-[1px] text-[#183b2f] dark:text-emerald-300">{t("contents")}</p>
      {children}
    </nav>
  );
}
