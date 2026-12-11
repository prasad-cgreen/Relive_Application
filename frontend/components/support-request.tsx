"use client";

import { ArrowRight, CheckCircle2, Phone } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { api } from "../lib/api";
import { SUPPORT_EMAIL, SUPPORT_PHONE, SUPPORT_TEL } from "../lib/contact";
import { useErrorMessage } from "../lib/use-error-message";
import { useLenderName } from "../lib/lender-name";
import type { AccountItem } from "./accounts-table";

// Same values the backend accepts (supportRequestSchema in @relive/shared). title and text are keys in
// locales/<language>/dashboard.ts; the values are sent as they are, in English.
const TOPICS = [
  { value: "OPTIONS", title: "support.topics.optionsTitle", text: "support.topics.optionsText" },
  { value: "LENDER_DISCUSSION", title: "support.topics.lenderTitle", text: "support.topics.lenderText" },
  { value: "NOTICE", title: "support.topics.noticeTitle", text: "support.topics.noticeText" },
] as const;
// The values are what the backend stores (and the team reads), so they stay English; only the labels are translated.
const TIMES = ["No preference", "Morning", "Afternoon", "Evening"] as const;
const LANGUAGES = ["English", "Hindi", "Marathi", "Other"] as const;
const TIME_LABELS = {
  "No preference": "support.times.none",
  Morning: "support.times.morning",
  Afternoon: "support.times.afternoon",
  Evening: "support.times.evening",
} as const satisfies Record<(typeof TIMES)[number], string>;
const LANGUAGE_LABELS = {
  English: "support.languages.english",
  Hindi: "support.languages.hindi",
  Marathi: "support.languages.marathi",
  Other: "support.languages.other",
} as const satisfies Record<(typeof LANGUAGES)[number], string>;

const last4 = (account: AccountItem) => (account.accountNumber ?? "").replace(/\D/g, "").slice(-4);
const label = (account: AccountItem) => `${account.lender} · ${account.accountNumber || "—"}`;
const suggestion = (account: AccountItem | undefined, t: TFunction<"dashboard">, lenderName: (name: string) => string) =>
  account
    ? last4(account)
      ? t("support.suggestionWithAccount", { lender: lenderName(account.lender), last4: last4(account) })
      : t("support.suggestion", { lender: lenderName(account.lender) })
    : "";

const FIELD =
  "mt-1.5 block w-full rounded-xl border border-[#d8e2dc] bg-white px-3.5 text-sm text-[#183b2f] outline-none transition focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100 dark:border-[#1e3829] dark:bg-[#07120b] dark:text-white dark:focus:ring-emerald-950";
const LABEL = "text-xs font-semibold text-[#183b2f] dark:text-white";

interface Props {
  accounts: AccountItem[];
  account: AccountItem | null; // pre-selected from "Get help with this account"
  mobileLast4?: string | null;
  onBack: () => void;
}

/** "Get help" questionnaire. Submitting stores a lead the Relive team calls back on. */
export function SupportRequestView({ accounts, account, mobileLast4, onBack }: Props) {
  const { t, i18n } = useTranslation("dashboard");
  const lenderName = useLenderName();
  const errorText = useErrorMessage();
  const [topic, setTopic] = useState<(typeof TOPICS)[number]["value"]>(account ? "LENDER_DISCUSSION" : "OPTIONS");
  const [accountIndex, setAccountIndex] = useState(account ? accounts.indexOf(account) : -1); // -1 = overall situation
  const [question, setQuestion] = useState<string | null>(null); // null = still the suggested text
  const [time, setTime] = useState<(typeof TIMES)[number]>("No preference");
  // Starts as the site's language: someone reading the Hindi site is called in Hindi unless they pick otherwise.
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]>(i18n.language === "hi" ? "Hindi" : "English");
  const [busy, setBusy] = useState(false);
  // "empty" (no question typed) or the failed request: the message is worked out when shown, in the page's language.
  const [error, setError] = useState<unknown>(null);
  const [sentId, setSentId] = useState("");

  const selected = accounts[accountIndex];
  const text = question ?? suggestion(selected, t, lenderName);
  const phone = mobileLast4 ? `+91 ••••••${mobileLast4}` : t("support.registeredMobile"); // non-breaking space keeps the number on one line

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return setError("empty");
    setBusy(true);
    setError(null);
    try {
      const { data } = await api.post<{ id: string }>("/support-requests", {
        topic,
        account: selected ? label(selected) : null,
        question: text.trim(),
        preferredTime: time,
        preferredLanguage: language,
      });
      setSentId(data.id);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setBusy(false);
    }
  };

  if (sentId) {
    return (
      <section className="mx-auto max-w-xl rounded-3xl border border-[#d5e3c8] bg-[#edf3e6] p-6 text-center sm:p-10 dark:border-[#1a3827] dark:bg-[#0c1a12]">
        <span className="mx-auto grid size-14 animate-in zoom-in-50 place-items-center rounded-full bg-white text-[#216b49] duration-300 dark:bg-emerald-950 dark:text-emerald-300">
          <CheckCircle2 className="size-7" aria-hidden="true" />
        </span>
        <h2 className="mt-5 text-2xl font-semibold tracking-tight text-[#183b2f] dark:text-white">{t("support.sent.title")}</h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#465a50] dark:text-[#a0b8ab]">
          <Trans
            t={t}
            i18nKey="support.sent.body"
            values={{
              phone,
              when: time !== "No preference" ? t("support.sent.when", { time: t(TIME_LABELS[time]).toLowerCase() }) : "",
              language: language === "Other" ? t("support.sent.anyLanguage") : t(LANGUAGE_LABELS[language]),
            }}
            components={{ strong: <strong className="font-semibold text-[#183b2f] dark:text-white" /> }}
          />
        </p>
        <p className="mt-3 text-xs text-[#63776b] dark:text-[#8ba295]">{t("support.sent.reference", { id: sentId.slice(0, 8).toUpperCase() })}</p>
        <p className="mt-2 text-xs text-[#63776b] dark:text-[#8ba295]">
          <Trans
            t={t}
            i18nKey="support.sent.sooner"
            values={{ phone: SUPPORT_PHONE }}
            components={{ call: <a href={`tel:${SUPPORT_TEL}`} className="whitespace-nowrap font-semibold text-[#216b49] hover:underline dark:text-emerald-400" /> }}
          />
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#216b49] px-5 text-sm font-semibold text-white transition hover:bg-[#155438] dark:bg-emerald-500 dark:text-[#07130c]"
        >
          {t("support.sent.back")}
        </button>
      </section>
    );
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <form onSubmit={submit} className="rounded-2xl border border-[#e1e9e4] bg-white p-5 shadow-xs sm:p-7 dark:border-[#162a1f] dark:bg-[#0c1a12]">
        <p className="text-[11px] font-bold uppercase tracking-[1.5px] text-emerald-700 dark:text-emerald-400">{t("support.eyebrow")}</p>
        <h2 className="mt-2 text-xl font-semibold tracking-tight text-[#183b2f] sm:text-2xl dark:text-white">{t("support.title")}</h2>

        <fieldset className="mt-5 grid min-w-0 grid-cols-1 gap-2.5">
          <legend className="sr-only">{t("support.topicLegend")}</legend>
          {TOPICS.map((option) => (
            <label
              key={option.value}
              className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#e0e7dc] p-3.5 transition hover:border-[#b8cdb0] hover:bg-[#f7faf3] has-[:checked]:border-[#709e60] has-[:checked]:bg-[#edf5e7] dark:border-[#1a3827] dark:hover:bg-[#0e2116] dark:has-[:checked]:border-emerald-500 dark:has-[:checked]:bg-emerald-950/40"
            >
              <input
                type="radio"
                name="topic"
                value={option.value}
                checked={topic === option.value}
                onChange={() => setTopic(option.value)}
                className="mt-0.5 size-4 shrink-0 accent-[#216b49]"
              />
              <span>
                <span className="block text-sm font-semibold text-[#183b2f] dark:text-white">{t(option.title)}</span>
                <span className="mt-0.5 block text-xs text-[#63776b] dark:text-[#8ba295]">{t(option.text)}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <label htmlFor="support-account" className={`mt-5 block ${LABEL}`}>{t("support.accountLabel")}</label>
        <select id="support-account" value={accountIndex} onChange={(e) => setAccountIndex(Number(e.target.value))} className={`${FIELD} h-11`}>
          <option value={-1}>{t("support.overall")}</option>
          {accounts.map((a, i) => (
            <option key={`${a.accountNumber}-${i}`} value={i}>
              {`${lenderName(a.lender)} · ${a.accountNumber || "—"}`}
            </option>
          ))}
        </select>

        <label htmlFor="support-question" className={`mt-4 block ${LABEL}`}>{t("support.questionLabel")}</label>
        <textarea
          id="support-question"
          rows={4}
          maxLength={1500}
          value={text}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t("support.questionPlaceholder")}
          className={`${FIELD} resize-y py-3 leading-relaxed`}
        />
        <p className="mt-1 text-[11px] text-[#7c8a80] dark:text-[#688274]">{t("support.privacyNote")}</p>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="support-time" className={LABEL}>{t("support.timeLabel")}</label>
            <select id="support-time" value={time} onChange={(e) => setTime(e.target.value as (typeof TIMES)[number])} className={`${FIELD} h-11`}>
              {TIMES.map((option) => <option key={option} value={option}>{t(TIME_LABELS[option])}</option>)}
            </select>
            <p className="mt-1 text-[11px] text-[#7c8a80] dark:text-[#688274]">{t("support.timeNote")}</p>
          </div>
          <div>
            <label htmlFor="support-language" className={LABEL}>{t("support.languageLabel")}</label>
            <select id="support-language" value={language} onChange={(e) => setLanguage(e.target.value as (typeof LANGUAGES)[number])} className={`${FIELD} h-11`}>
              {LANGUAGES.map((l) => <option key={l} value={l}>{t(LANGUAGE_LABELS[l])}</option>)}
            </select>
          </div>
        </div>

        {error != null && (
          <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-400">{error === "empty" ? t("support.emptyQuestion") : errorText(error)}</p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="group mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#216b49] text-sm font-semibold text-white transition hover:bg-[#155438] disabled:opacity-60 dark:bg-emerald-500 dark:text-[#07130c] dark:hover:bg-emerald-400"
        >
          {busy ? t("support.sending") : t("support.submit")}
          {!busy && <ArrowRight className="size-4 transition group-hover:translate-x-0.5" aria-hidden="true" />}
        </button>
      </form>

      <aside className="rounded-2xl border border-[#d5e3c8] bg-[#edf3e6] p-5 sm:p-6 dark:border-[#1a3827] dark:bg-[#0c1a12]">
        <h3 className="text-sm font-semibold text-[#183b2f] dark:text-white">{t("support.next.title")}</h3>
        <ol className="mt-4 space-y-4">
          {[t("support.next.review"), t("support.next.call", { phone }), t("support.next.plan")].map((step, i) => (
            <li key={step} className="flex gap-3 text-sm text-[#465a50] dark:text-[#a0b8ab]">
              <span className="grid size-6 shrink-0 place-items-center rounded-full border border-[#b9ccaa] bg-[#f7faef] text-[11px] text-[#5a7550] dark:border-[#1e3829] dark:bg-[#07120b] dark:text-[#8ba295]">
                {i + 1}
              </span>
              {step}
            </li>
          ))}
        </ol>
        <p className="mt-5 text-sm text-[#465a50] dark:text-[#a0b8ab]">
          <Trans
            t={t}
            i18nKey="support.callNow"
            values={{ phone: SUPPORT_PHONE }}
            components={{ call: <a href={`tel:${SUPPORT_TEL}`} className="whitespace-nowrap font-semibold text-[#216b49] hover:underline dark:text-emerald-400" /> }}
          />
        </p>
        <p className="mt-2 text-sm text-[#465a50] dark:text-[#a0b8ab]">
          <Trans
            t={t}
            i18nKey="support.emailUs"
            values={{ email: SUPPORT_EMAIL }}
            components={{ email: <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold text-[#216b49] hover:underline dark:text-emerald-400" /> }}
          />
        </p>
        <p className="mt-5 flex items-start gap-2 border-t border-[#d5e3c8] pt-4 text-xs leading-relaxed text-[#63776b] dark:border-[#1a3827] dark:text-[#8ba295]">
          <Phone className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {t("support.disclaimer")}
        </p>
      </aside>
    </div>
  );
}
