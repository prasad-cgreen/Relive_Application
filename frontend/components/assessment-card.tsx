"use client";

import { ChevronRight, Info, Sparkles } from "lucide-react";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { intlLocale } from "../lib/i18n";
import type { AccountItem } from "./accounts-table";
import { formatDay } from "./score-hero";

type Summary = { creditUtilization?: number | null; enquiriesLast6Months?: number | null } | undefined;

const rupees = (value: number) => `₹${value.toLocaleString("en-IN")}`;
// children is filled in by <Trans> (the <b> tags in locales/<language>/dashboard.ts).
const B = ({ children }: { children?: ReactNode }) => <strong className="font-semibold text-[#183b2f] dark:text-white">{children}</strong>;

/** Plain-language reading of the report. Rule-based: every sentence comes straight from reported numbers. */
export function buildAssessment(accounts: AccountItem[], summary: Summary, t: TFunction<"dashboard">) {
  const overdue = accounts.filter((a) => (a.pastDue ?? 0) > 0);
  const pastDue = overdue.reduce((total, a) => total + (a.pastDue ?? 0), 0);
  const lateOnRecord = accounts.filter((a) => (a.history ?? []).some((m) => m.status === "late"));
  // history is newest first, so [0] is the latest reported month
  const delays = overdue.map((a) => a.history?.[0]?.daysPastDue ?? 0).filter((d) => d > 0);
  const utilisation = summary?.creditUtilization ?? null;
  const enquiries = summary?.enquiriesLast6Months ?? null;

  if (overdue.length > 0) {
    const min = Math.min(...delays);
    const max = Math.max(...delays);
    return {
      tone: "attention" as const,
      title: t("assessment.attention.title"),
      body: [
        <>
          <Trans t={t} i18nKey="assessment.attention.overdue" count={overdue.length} values={{ amount: rupees(pastDue) }} components={{ b: <B /> }} />
          {delays.length > 0 && (
            <>
              {" "}
              {/* One delay, or all the same length: "delay is N days"; otherwise "delays range from N to M days" */}
              {min === max ? (
                <Trans t={t} i18nKey="assessment.attention.delay" values={{ days: max }} components={{ b: <B /> }} />
              ) : (
                <Trans t={t} i18nKey="assessment.attention.delayRange" values={{ min, max }} components={{ b: <B /> }} />
              )}
            </>
          )}
        </>,
        <>{t("assessment.attention.plan")}</>,
      ],
      action: t("assessment.attention.action"),
    };
  }

  if (lateOnRecord.length > 0) {
    return {
      tone: "watch" as const,
      title: t("assessment.watch.title"),
      body: [
        <>
          <Trans t={t} i18nKey="assessment.watch.late" count={lateOnRecord.length} components={{ b: <B /> }} />
        </>,
        <>{t("assessment.watch.advice")}</>,
      ],
      action: t("assessment.watch.action"),
    };
  }

  const tips: ReactNode[] = [];
  if (utilisation != null && utilisation > 30) {
    tips.push(<Trans t={t} i18nKey="assessment.good.utilisation" values={{ percent: utilisation }} components={{ b: <B /> }} />);
  }
  if (enquiries != null && enquiries > 3) {
    tips.push(<Trans t={t} i18nKey="assessment.good.enquiries" count={enquiries} components={{ b: <B /> }} />);
  }
  return {
    tone: "good" as const,
    title: t("assessment.good.title"),
    body: [
      <Trans key="clean" t={t} i18nKey="assessment.good.clean" count={accounts.length} components={{ b: <B /> }} />,
      ...(tips.length ? tips : [<>{t("assessment.good.keepGoing")}</>]),
    ],
    action: null,
  };
}

/** One placeholder bar of the loading skeleton. */
const BONE = "rounded-md bg-[#183b2f]/10 dark:bg-white/10";

/** AI-written from the customer's answers (selected_concern, customer_text) and their report: GET /credit/insight. */
export type PersonalInsight = { title: string; insights: string[]; recommendations: string[] };

interface AssessmentCardProps {
  accounts: AccountItem[];
  summary: Summary;
  bureau: string;
  retrievedAt: string | null;
  insight?: PersonalInsight | null;
  personalizing?: boolean;
  /** First name from the verified profile; the greeting is hidden without it. */
  firstName?: string | null;
  onViewAccounts: () => void;
}

export function AssessmentCard({ accounts, summary, bureau, retrievedAt, insight, personalizing, firstName, onViewAccounts }: AssessmentCardProps) {
  const { t, i18n } = useTranslation("dashboard");
  // Tone and the accounts link stay rule-based (straight from the numbers); the words come from the AI when available.
  const rules = buildAssessment(accounts, summary, t);
  const { action, tone } = rules;
  const title = insight?.title ?? rules.title;
  const body: ReactNode[] = insight?.insights ?? rules.body;
  const steps = insight?.recommendations ?? [];
  // The AI summary takes a while: show a text skeleton until it arrives.
  const generating = !!personalizing && !insight;
  // Names arrive in capitals from PAN ("PRASAD"); greet as "Prasad".
  const name = firstName?.trim().split(/\s+/)[0]?.toLowerCase().replace(/^./, (c) => c.toUpperCase());

  return (
    <section className="flex h-full flex-col rounded-3xl border border-[#d5e3c8] bg-[#edf3e6] p-5 sm:p-7 dark:border-[#1a3827] dark:bg-[#0c1a12]">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2.5 text-[11px] font-bold uppercase tracking-[1.5px] text-[#183b2f] dark:text-emerald-300">
          <span className="grid size-8 place-items-center rounded-lg bg-white/70 text-[#216b49] dark:bg-emerald-950 dark:text-emerald-400">
            <Sparkles className="size-4" aria-hidden="true" />
          </span>
          {t("assessment.label")}
        </p>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
            tone === "attention"
              ? "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-200"
              : tone === "watch"
                ? "bg-[#f7f9ef] text-[#5a7550] dark:bg-white/5 dark:text-[#b0c8bb]"
                : "bg-white/70 text-[#216b49] dark:bg-emerald-500/15 dark:text-emerald-300"
          }`}
        >
          {insight ? t("assessment.personalised") : generating ? t("assessment.personalising") : t("assessment.initial")}
        </span>
      </div>

      {name && <p className="mt-5 text-base font-medium text-[#216b49] dark:text-emerald-300">{t("assessment.hi", { name })}</p>}

      {generating ? (
        // Text skeleton in the shape of the assessment: title, paragraph, next steps
        <div role="status" aria-label={t("assessment.generating")} className={`${name ? "mt-3" : "mt-5"} animate-pulse motion-reduce:animate-none`}>
          <div className="max-w-lg space-y-2.5">
            <div className={`h-7 w-full ${BONE}`} />
            <div className={`h-7 w-3/5 ${BONE}`} />
          </div>
          <div className="mt-6 max-w-xl space-y-2.5">
            {["w-full", "w-11/12", "w-full", "w-2/3"].map((width, i) => (
              <div key={i} className={`h-3.5 ${width} ${BONE}`} />
            ))}
          </div>
          <div className={`mt-7 h-3 w-28 ${BONE}`} />
          <div className="mt-3.5 max-w-xl space-y-3.5">
            {["w-10/12", "w-9/12", "w-11/12"].map((width, i) => (
              <div key={i} className="flex items-center gap-2.5">
                <div className={`size-5 shrink-0 rounded-full ${BONE}`} />
                <div className={`h-3.5 ${width} ${BONE}`} />
              </div>
            ))}
          </div>
        </div>
      ) : (
      <div key={insight ? "personal" : "rules"} className="animate-in fade-in duration-500">
        <h2 className={`${name ? "mt-1.5" : "mt-5"} max-w-lg text-2xl font-semibold leading-tight tracking-tight text-[#183b2f] sm:text-[28px] dark:text-white`}>{title}</h2>

        <div className="mt-4 max-w-xl space-y-3 text-sm leading-relaxed text-[#465a50] dark:text-[#a0b8ab]">
          {body.map((paragraph, i) => (
            <p key={i}>{paragraph}</p>
          ))}
        </div>

        {steps.length > 0 && (
          <div className="mt-5 max-w-xl">
            <p className="text-xs font-semibold uppercase tracking-[1px] text-[#183b2f] dark:text-emerald-300">{t("assessment.nextSteps")}</p>
            <ol className="mt-2 space-y-2 text-sm leading-relaxed text-[#465a50] dark:text-[#a0b8ab]">
              {steps.map((step, i) => (
                <li key={i} className="flex gap-2.5">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-white/70 text-[11px] font-semibold text-[#216b49] dark:bg-emerald-950 dark:text-emerald-400">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
      )}

      {action && !generating && (
        <button
          type="button"
          onClick={onViewAccounts}
          className="mt-5 inline-flex w-fit items-center gap-1 text-sm font-semibold text-[#216b49] hover:underline dark:text-emerald-400"
        >
          {action}
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      )}

      {/* Pinned to the bottom so the card matches the score card's height */}
      <div className="mt-auto pt-6">
        <p className="flex items-start gap-2 border-t border-[#d5e3c8] pt-4 text-xs text-[#63776b] dark:border-[#1a3827] dark:text-[#8ba295]">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {retrievedAt
            ? t(insight ? "assessment.footer.datedAi" : "assessment.footer.dated", { bureau, date: formatDay(retrievedAt, true, intlLocale(i18n.language)) })
            : t(insight ? "assessment.footer.ai" : "assessment.footer.base", { bureau })}
        </p>
      </div>
    </section>
  );
}
