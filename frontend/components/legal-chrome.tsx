"use client";

import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SUPPORT_PHONE } from "../lib/contact";
import { LEGAL } from "../lib/legal";
import { LanguageToggle } from "./language-toggle";

// The translated parts of the Privacy Policy and Terms pages. components/legal-page.tsx renders on the server; these
// render in the browser too, so they switch with the language toggle like the rest of the site. The legal text
// itself stays English (see locales/en/legal.ts).

export type LegalDocument = "privacy" | "terms";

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
    <>
      <a href="/" className="text-[#216b49] hover:underline dark:text-emerald-400">
        {tCommon("nav.home")}
      </a>
      <ChevronRight className="size-3.5 text-[#8aa395]" aria-hidden="true" />
      <span aria-current="page" className="text-[#183b2f] dark:text-white">
        {t(document)}
      </span>
    </>
  );
}

export function LegalTitle({ document }: { document: LegalDocument }) {
  const { t } = useTranslation("legal");
  const englishOnly = t("englishOnly", { phone: SUPPORT_PHONE });
  return (
    <div className="text-center">
      <h1 className="text-[32px] font-bold leading-tight tracking-[-0.02em] sm:text-5xl dark:text-white">{t(document)}</h1>
      <p className="mt-3 text-xs font-bold uppercase tracking-[1.5px] text-emerald-700 dark:text-emerald-400">
        {t("lastUpdated", { date: LEGAL.lastUpdated })}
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

export function LegalContentsLabel() {
  const { t } = useTranslation("legal");
  return <p className="text-xs font-semibold uppercase tracking-[1px] text-[#183b2f] dark:text-emerald-300">{t("contents")}</p>;
}
