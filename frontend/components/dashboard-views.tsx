"use client";

import { AlertTriangle, Award, CalendarClock, CheckCircle2, Download, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { intlLocale } from "../lib/i18n";
import { useErrorMessage } from "../lib/use-error-message";
import { formatDay } from "./score-hero";

export { CreditAnalysisView } from "./credit-analysis";

interface ViewProps {
  workflow: any;
  overview: any;
  onRefreshReport?: () => void;
  refreshing?: boolean;
  onUpdated?: () => void;
}

export function MyReportsView({ overview, onRefreshReport, refreshing }: ViewProps) {
  const { t, i18n } = useTranslation("dashboard");
  const errorText = useErrorMessage();
  // A current report is reused by the backend until it expires: refreshing earlier changes nothing.
  const locked = overview?.status === "CURRENT" && !!overview?.expiresAt;
  const [pdfError, setPdfError] = useState<unknown>(null); // the failed request; its message is shown in the page's language
  const [pdfBusy, setPdfBusy] = useState(false);
  // The bureau's own PDF, from the copy the backend saved with the report.
  const openReportPdf = async () => {
    setPdfError(null);
    setPdfBusy(true);
    try {
      const { data } = await api.get<Blob>("/credit/report-pdf", { responseType: "blob" });
      const url = URL.createObjectURL(data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Relive-${bureau.replace(/\s+/g, "-")}-credit-report.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      // With a file request, the API's JSON error arrives as a Blob too: read it back in, so the error's message and
      // code (for the Hindi text) are where errorText looks for them.
      const response = (error as { response?: { data?: unknown } }).response;
      const body = response?.data;
      if (response && body instanceof Blob) {
        try {
          const parsed = JSON.parse(await body.text());
          if (parsed?.error?.message) response.data = parsed;
        } catch {
          /* not JSON: use the generic message */
        }
      }
      setPdfError(error);
    } finally {
      setPdfBusy(false);
    }
  };
  const score = overview?.score;
  const bureau = overview?.bureau === "CRIF" ? "CRIF High Mark" : "Experian";
  // No date on record: the report was just fetched, so today's date (never the word "Today" in "fetched on ...").
  const retrievedAt = new Date(overview?.retrievedAt ?? Date.now()).toLocaleDateString(intlLocale(i18n.language), { dateStyle: "long" });

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[#e1e9e4] bg-white p-4 shadow-xs sm:p-6 dark:border-[#162a1f] dark:bg-[#0c1a12]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#eef3f0] pb-4 dark:border-[#16291e]">
          <div>
            <h2 className="text-base font-semibold text-[#0c1a13] dark:text-white">
              {t("reports.title")}
            </h2>
            <p className="mt-0.5 text-xs text-[#63786d] dark:text-[#8ba295]">
              {t("reports.subtitle")}
            </p>
          </div>
          {/* While the report is current a refresh changes nothing, so say when it will instead of showing a dead button */}
          {locked ? (
            <p className="inline-flex items-center gap-2 rounded-lg bg-[#f1f5f2] px-3 py-2 text-xs text-[#4f6358] dark:bg-white/5 dark:text-[#a0b8ab]">
              <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
              {t("reports.nextUpdate", { date: formatDay(overview.expiresAt, true, i18n.language) })}
            </p>
          ) : (
            <button
              type="button"
              onClick={onRefreshReport}
              disabled={refreshing}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#d8e3dc] px-4 py-2.5 text-sm font-medium text-[#183b2f] transition hover:bg-[#f6f9f7] disabled:opacity-60 sm:w-auto dark:border-[#1a3526] dark:text-white dark:hover:bg-[#12241a]"
            >
              <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? t("reports.fetching") : t("reports.fetch")}
            </button>
          )}
        </div>

        {/* Certificate Card Preview */}
        <div className="mt-6 rounded-xl border border-[#e1e9e4] bg-[#f8faf9] p-5 text-center sm:p-8 dark:border-[#1c3627] dark:bg-[#09150f]">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800 shadow-sm dark:bg-emerald-950 dark:text-emerald-300">
            <Award className="size-7" />
          </div>

          <h3 className="mt-4 text-base font-semibold text-[#0c1a13] dark:text-white">
            {t("reports.heading", { bureau })}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-[#63786d] dark:text-[#8ba295]">
            <Trans
              t={t}
              i18nKey="reports.details"
              values={{ bureau, score: score ?? "—", date: retrievedAt }}
              components={{ strong: <strong className="text-emerald-600 dark:text-emerald-400" /> }}
            />
          </p>

          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => void openReportPdf()}
              disabled={pdfBusy}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#216b49] px-5 text-sm font-medium text-white shadow-sm transition hover:bg-[#155438] disabled:opacity-60 sm:w-auto dark:bg-emerald-500 dark:text-[#07130c] dark:hover:bg-emerald-400"
            >
              <Download className="size-4" />
              <span>{pdfBusy ? t("reports.preparingPdf") : t("reports.downloadPdf")}</span>
            </button>
            {pdfError != null && <p className="w-full text-xs text-red-600 dark:text-red-400">{errorText(pdfError)}</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Verify PAN from the profile: confirms identity and lets bureau pulls include PAN + DOB. */
function VerifyPanCard({ reverify, onVerified }: { reverify: boolean; onVerified?: () => void }) {
  const { t } = useTranslation("dashboard");
  const errorText = useErrorMessage();
  const [pan, setPan] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null); // the failed request; its message is shown in the page's language
  const valid = /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await api.post("/kyc/verify", { pan });
      onVerified?.();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 rounded-xl border border-amber-200 bg-amber-50/60 p-4 sm:mt-6 dark:border-amber-900/40 dark:bg-amber-950/20">
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-4 text-amber-700 dark:text-amber-300" />
        <h3 className="text-sm font-semibold text-amber-950 dark:text-amber-200">{reverify ? t("pan.reverifyTitle") : t("pan.verifyTitle")}</h3>
      </div>
      <p className="mt-1 text-sm text-amber-900/80 dark:text-amber-300/80">
        {reverify ? t("pan.reverifyText") : t("pan.verifyText")}
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor="profile-pan">PAN</label>
        <input
          id="profile-pan"
          value={pan}
          onChange={(e) => setPan(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10))}
          placeholder="ABCDE1234F"
          autoComplete="off"
          spellCheck={false}
          className="h-11 w-full rounded-xl border border-[#d8e2dc] bg-[#fff] px-3 font-mono text-sm tracking-wider text-[#0c1a13] outline-none focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100 sm:max-w-56 dark:focus:ring-emerald-950 dark:border-[#1e3829] dark:bg-[#07120b] dark:text-white"
        />
        <button
          type="submit"
          disabled={!valid || busy}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#216b49] px-5 text-sm font-medium text-white transition hover:bg-[#155438] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-emerald-500 dark:text-[#07130c] dark:hover:bg-emerald-400"
        >
          {busy ? t("pan.verifying") : t("pan.submit")}
        </button>
      </div>
      {error != null && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{errorText(error)}</p>}
    </form>
  );
}

export function ProfileSettingsView({ workflow, onUpdated }: ViewProps) {
  const { t, i18n } = useTranslation("dashboard");
  const profile = workflow?.profile;
  const verified = workflow?.kycStatus === "VERIFIED";
  const badge = verified
    ? { text: t("profile.badge.verified"), ok: true }
    : workflow?.kycStatus === "MANUAL_REVIEW"
      ? { text: t("profile.badge.review"), ok: false }
      : profile?.source === "MANUAL_UNVERIFIED"
        ? { text: t("profile.badge.manual"), ok: false }
        : { text: t("profile.badge.notVerified"), ok: false };
  // Verified before PANs were stored: one re-verify makes it usable for bureau pulls.
  const needsPan = !(verified && workflow?.panOnFile);
  const dob = profile?.dateOfBirth
    ? new Date(`${profile.dateOfBirth}T00:00:00`).toLocaleDateString(intlLocale(i18n.language), { dateStyle: "long" })
    : "—";
  const fields: { label: string; value: string; note?: string; mono?: boolean }[] = [
    {
      label: t("profile.fullName"),
      value: [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") || "—",
      note: profile?.verified && profile?.source ? t("profile.verifiedVia", { source: profile.source }) : undefined,
    },
    { label: t("profile.email"), value: profile?.email || t("profile.notProvided") },
    { label: t("profile.dateOfBirth"), value: dob },
    {
      label: t("profile.mobile"),
      value: workflow?.mobileLast4 ? `+91 •••••• ${workflow.mobileLast4}` : "—",
      note: workflow?.mobileLast4 ? t("profile.mobileNote") : undefined,
      mono: true,
    },
  ];

  return (
    <section className="rounded-2xl border border-[#e1e9e4] bg-white p-4 shadow-xs sm:p-6 dark:border-[#162a1f] dark:bg-[#0c1a12]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#eef3f0] pb-4 dark:border-[#16291e]">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-[#0c1a13] dark:text-white">{t("profile.title")}</h2>
          <p className="mt-0.5 text-sm text-[#63786d] dark:text-[#8ba295]">{t("profile.subtitle")}</p>
        </div>
        <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
              badge.ok
                ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300"
                : "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300"
            }`}
          >
            {badge.ok ? <CheckCircle2 className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
            {badge.text}
          </span>
      </div>

      <dl className="mt-4 grid grid-cols-1 gap-3 sm:mt-6 sm:grid-cols-2 sm:gap-4">
        {fields.map((field) => (
          <div key={field.label} className="min-w-0 rounded-xl border border-[#e5ede8] bg-[#f8faf9] p-4 dark:border-[#162a1f] dark:bg-[#09150f]">
            <dt className="text-xs text-[#6b7f74] dark:text-[#8ba295]">{field.label}</dt>
            <dd className={`mt-1 break-words text-sm font-semibold text-[#0c1a13] dark:text-white ${field.mono ? "font-mono" : ""}`}>{field.value}</dd>
            {field.note && <p className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400">{field.note}</p>}
          </div>
        ))}
      </dl>

      {needsPan && <VerifyPanCard reverify={verified} onVerified={onUpdated} />}

      <div className="mt-4 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-4 sm:mt-6 dark:border-emerald-900/40 dark:bg-emerald-950/20">
        <div className="flex items-center gap-2">
          <Lock className="size-4 text-emerald-700 dark:text-emerald-300" />
          <h3 className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">{t("profile.consentTitle")}</h3>
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-emerald-900/80 dark:text-emerald-300/80">
          <Trans
            t={t}
            i18nKey="profile.consentText"
            components={{ privacy: <a href="/privacy-policy" className="font-medium underline underline-offset-2" /> }}
          />
        </p>
      </div>
    </section>
  );
}
