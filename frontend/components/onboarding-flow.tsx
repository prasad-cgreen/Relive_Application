"use client";

import { ArrowRight, CircleAlert, LoaderCircle, Lock, RefreshCw, ShieldCheck, Smartphone, UserRound } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { mobileDigits } from "@relive/shared";
import { api, apiErrorCode, apiErrorFrom } from "../lib/api";
import { forgetQrReferral, isAgentId, isReferralMobile, qrReferral, qrReferralBody } from "../lib/referral";
import { useErrorMessage } from "../lib/use-error-message";

export type Workflow = {
  stage: "PROFILE" | "REPORT" | "DASHBOARD";
  mobileLast4?: string | null;
  profile?: { firstName: string; lastName: string; email: string; dateOfBirth: string | null; source: string; verified: boolean } | null;
  reportStatus?: string | null;
  // Last 4 of the PAN the bureaus get: left blank in the form, it is kept.
  panLast4?: string | null;
  // Why the last fetch (within a day) ended without a report, in the API's error shape: its options show again.
  lastReportError?: { code: string; details?: Record<string, unknown> } | null;
};

// Experian, then CRIF on failure: each can take up to a minute.
const postReport = () => api.post("/credit/report", { idempotencyKey: crypto.randomUUID() }, { timeout: 150_000 });
// Logs out and reopens the login dialog at the mobile step.
const restartLogin = () => void api.post("/auth/logout").finally(() => window.location.assign("/?login=1"));

/**
 * What the user can do after each error. Anything not listed (outages, timeouts, network) is retryable.
 * details = the name + PAN form again, altMobile = OTP-verify another number, noHistory = confirm new to credit,
 * relogin = start again, [] = nothing now (daily limit).
 */
export type Action = "details" | "retry" | "relogin" | "altMobile" | "noHistory";
const ACTIONS: Record<string, Action[]> = {
  PAN_ALREADY_LINKED: ["retry", "relogin"], // retry = maybe a typo in the PAN
  NO_CREDIT_RECORD: ["altMobile", "details", "noHistory"],
  // The report names a different PAN than the one typed: most likely a typo, so re-enter the name and PAN.
  REPORT_PAN_MISMATCH: ["details"],
  // Report's PAN/DOB isn't this user's: fix the DOB, or use the number registered with the bank. Never a plain
  // retry: that repeats a billed pull that would return the same report.
  REPORT_IDENTITY_MISMATCH: ["details", "altMobile"],
  // The report doesn't list this mobile number: same way out, another number or the name and PAN.
  REPORT_MOBILE_NOT_LISTED: ["details", "altMobile"],
  REPORT_ATTEMPT_LIMIT: [],
  CONSENT_REQUIRED: ["relogin"],
  MOBILE_REVERIFY_REQUIRED: ["relogin"],
  SESSION_EXPIRED: ["relogin"],
  AUTH_REQUIRED: ["relogin"],
};
const SESSION_CODES = new Set(["SESSION_EXPIRED", "AUTH_REQUIRED"]);

/** True for report errors with a way out besides trying again (another number, edit the name and PAN). */
export const hasReportOptions = (code: string | undefined) => Boolean(code && ACTIONS[code]?.some((action) => action === "altMobile" || action === "details"));

type View = "main" | "details" | "altMobile";
// What went wrong: a key in locales/<language>/onboarding.ts for our own checks, or the failed request (cause). The
// message is worked out when shown, so it follows the language toggle.
type Problem = { code: string; actions: Action[]; key?: "referral.invalid" | "altMobile.invalid" | "pan.englishLetters"; cause?: unknown };
// Bureaus match names in English letters only: a name typed in Devanagari (a Hindi keyboard) would never be found.
const ENGLISH_NAME = /^[A-Za-z][A-Za-z .'-]*$/;
type Phase = "pan" | "details" | "altMobile" | "report" | "noHistory";

const inputClass =
  "mt-1.5 h-11 w-full rounded-xl border border-[#d8e2dc] bg-white px-3 text-xs outline-none focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100 dark:focus:ring-emerald-950 dark:border-[#1e3829] dark:bg-[#07120b] dark:text-white";
const primaryButton =
  "inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#216b49] text-sm font-semibold text-white transition hover:bg-[#155438] disabled:opacity-60 dark:bg-emerald-500 dark:text-[#07130c] dark:hover:bg-emerald-400";
const secondaryButton =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#d8e3dc] text-xs font-bold text-[#0c1a13] transition hover:bg-[#f6f9f7] dark:border-[#1a3526] dark:text-white dark:hover:bg-[#12241a]";
const linkButton = "text-xs font-semibold text-[#5a7063] hover:text-emerald-600 dark:text-[#8ba295] dark:hover:text-emerald-400";
const labelClass = "text-xs font-bold text-[#35483d] dark:text-[#a0b8ab]";

// Keys in locales/<language>/onboarding.ts.
const PHASE_TITLES = {
  pan: "phase.pan",
  details: "phase.details",
  altMobile: "phase.altMobile",
  report: "phase.report",
  noHistory: "phase.noHistory",
} as const satisfies Record<Phase, string>;

/**
 * After OTP for users without a report: first name, last name and PAN -> credit report (Experian, CRIF fallback).
 * embedded: on the dashboard ("no credit history", or a refresh that failed): just the options, no step header or
 * referral, and no "no credit history" choice. It starts from initialError (a failed request) with its options, or
 * initialActions with no message; otherwise from the last fetch's outcome the workflow carries.
 */
export function OnboardingFlow({ initial, onComplete, embedded = false, initialError, initialActions }: {
  initial: Workflow;
  onComplete: () => void;
  embedded?: boolean;
  initialError?: unknown;
  initialActions?: Action[];
}) {
  const { t } = useTranslation("onboarding");
  const errorText = useErrorMessage();
  const [workflow, setWorkflow] = useState(initial);
  const [view, setView] = useState<View>("main");
  const [phase, setPhase] = useState<Phase | null>(null);
  const allowed = (actions: Action[]) => (embedded ? actions.filter((action) => action !== "noHistory") : actions);
  const [error, setError] = useState<Problem | null>(() => {
    const cause = initialError ?? (!initialActions && initial.lastReportError ? apiErrorFrom(initial.lastReportError) : undefined);
    const code = apiErrorCode(cause) ?? "";
    const actions = initialActions ?? (cause ? (ACTIONS[code] ?? ["retry"]) : null);
    return actions && { code, cause, actions: allowed(actions) };
  });
  // Alternate-mobile sub-flow
  const [alt, setAlt] = useState<{ mobile: string; transactionId?: string; devOtp?: string }>({ mobile: "" });
  const [altBusy, setAltBusy] = useState(false);
  // Optional referral code (the referrer's mobile number), shared by the PAN and name-as-on-PAN forms.
  // From an agent's QR code it is filled in and locked; otherwise the user may type one.
  const [referral, setReferral] = useState(qrReferral);
  const [referralLocked, setReferralLocked] = useState(() => referral !== "");
  // The number shown in the locked field: the QR link carries the agent's id, so their number is fetched here.
  const [qrMobile, setQrMobile] = useState(() => (isReferralMobile(referral) ? referral : ""));
  // The referrer's (agent's or merchant's) name, fetched alongside their number for the "Referred by …" line.
  const [referrerName, setReferrerName] = useState("");
  // Signed in on a QR scan whose partner won't be credited (e.g. no longer active): no referral field at all, since the
  // server credits nobody else (first touch).
  const [referralHidden, setReferralHidden] = useState(false);
  // What was last typed in the PAN / details forms: they are replaced by a spinner while saving, so after an error
  // (e.g. a referral number not found) they come back with the user's input instead of empty.
  const [draft, setDraft] = useState<Record<string, string>>({});

  const busy = phase !== null;
  const showError = (requestError: unknown) => {
    const code = apiErrorCode(requestError) ?? "";
    // A rejected QR number (e.g. a deactivated agent) must not block signup: let the user change or clear it.
    if (code.startsWith("REFERRAL_") && referralLocked) {
      forgetQrReferral();
      setReferralLocked(false);
      setReferral("");
      setQrMobile("");
    }
    setError({ code, cause: requestError, actions: allowed(ACTIONS[code] ?? ["retry"]) });
  };
  useEffect(() => {
    if (embedded) return; // no referral on the dashboard: it was settled at signup
    let current = true;
    const showQrPartner = () => {
      if (!current || !referralLocked || !isAgentId(referral)) return;
      api.get<{ mobile?: string; name: string }>(`/referral/agents/${referral}`) // a merchant: no mobile (it's private)
        .then(({ data }) => {
          if (!current) return;
          setQrMobile(data.mobile ?? "");
          setReferrerName(data.name);
        })
        .catch((requestError) => current && apiErrorCode(requestError) === "REFERRAL_QR_INACTIVE" && showError(requestError));
    };
    // First touch: once the customer has signed in on a QR scan, that scan's partner is the one credited, whichever
    // QR code this tab opened with. Otherwise this tab's QR code's partner, as before.
    api.get<{ touched: boolean; partner: { mobile?: string; name: string } | null }>("/referral/first-touch")
      .then(({ data }) => {
        if (!current) return;
        if (!data.touched) return showQrPartner();
        if (!data.partner) return setReferralHidden(true);
        setReferralLocked(true);
        setQrMobile(data.partner.mobile ?? "");
        setReferrerName(data.partner.name);
      })
      .catch(showQrPartner); // unknown: the server still applies first touch when the form is sent
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, after sign-in
  }, []);
  /** The referral for a PAN / details request, or null (with the error shown) when the typed number isn't valid. */
  const referralBody = () => {
    if (embedded || referralHidden || !referral) return {};
    if (referralLocked) return { referral: qrReferralBody(referral) };
    if (!isReferralMobile(referral)) {
      setError({ code: "REFERRAL_INVALID", key: "referral.invalid", actions: ["retry"] });
      return null;
    }
    return { referral: { mobile: referral, source: "MANUAL" } };
  };
  const switchView = (next: View) => {
    setView(next);
    setError(null);
  };

  /**
   * Runs an optional save step, then fetches the report (consent was given at signup).
   * If the save step fails the user stays on the same form; if the report fails, the report options show.
   */
  const run = async (step: Phase, save?: () => Promise<unknown>, fetchReport = true) => {
    setError(null);
    let failedOnSave = false;
    let failed = false;
    try {
      if (save) {
        setPhase(step);
        failedOnSave = true;
        await save();
        failedOnSave = false;
      }
      if (fetchReport) {
        setPhase("report");
        await postReport();
      }
    } catch (requestError) {
      failed = true;
      showError(requestError);
    }
    try {
      const { data } = await api.get<Workflow>("/workflow");
      setWorkflow(data);
      // Done: a report, or "no credit history" confirmed. A failed fetch on the dashboard (stage DASHBOARD already,
      // from an earlier report) stays here with its options, unless the report was saved after all (e.g. a timeout).
      if (data.stage === "DASHBOARD" && (!failed || data.reportStatus === "CURRENT")) return onComplete(); // keep the spinner while navigating
      if (!failedOnSave) setView("main");
    } catch {
      // Saved, but the workflow couldn't be read: the report step comes next either way, so show its options
      // rather than the name form again without its button.
      if (save && !failedOnSave) {
        setWorkflow((current) => (current.stage === "PROFILE" ? { ...current, stage: "REPORT" } : current));
        setView("main");
      }
    }
    setPhase(null);
  };

  // Name + PAN, as typed (no NSDL lookup): saved, then straight to the bureaus.
  const submitPan = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const details = Object.fromEntries([...new FormData(event.currentTarget).entries()].map(([key, value]) => [key, String(value).trim()]));
    setDraft((current) => ({ ...current, ...details }));
    if (!ENGLISH_NAME.test(details.firstName ?? "") || (details.lastName && !ENGLISH_NAME.test(details.lastName))) {
      return setError({ code: "NAME_NOT_ENGLISH", key: "pan.englishLetters", actions: ["retry"] });
    }
    const extra = referralBody();
    if (extra) void run(view === "details" ? "details" : "pan", () => api.post("/profile/pan", { ...details, ...extra }));
  };

  // A merchant's number is private: the locked field shows their name instead.
  const showName = referralLocked && !qrMobile && referrerName !== "";
  const referralField = referralHidden || embedded ? null : (
    <div>
      <label htmlFor="referral" className={labelClass}>
        {t("referral.label")} <span className="font-normal text-[#71867a]">{t("optional")}</span>
      </label>
      <div
        className={`mt-1.5 flex h-11 items-center rounded-xl border border-[#d8e2dc] dark:border-[#1e3829] ${
          referralLocked ? "bg-[#f3f6f4] dark:bg-[#0c1a12]" : "bg-white focus-within:border-emerald-500 dark:bg-[#07120b]"
        }`}
      >
        {!showName && <span className="border-r border-[#e5ece7] px-3 text-xs font-bold text-[#556b5e] dark:border-[#1e3829] dark:text-[#8ba295]">+91</span>}
        {/* No name attribute: sent as { referral: {...} }, not as a form field. Locked (from a QR code): shows the
            agent's number (a merchant's name), but sends what the QR code carried. */}
        <input
          id="referral"
          inputMode="numeric"
          autoComplete="off"
          value={showName ? referrerName : referralLocked ? qrMobile : referral}
          readOnly={referralLocked}
          onChange={(e) => setReferral(mobileDigits(e.target.value).slice(0, 10))}
          placeholder={t("referral.placeholder")}
          aria-describedby="referral-help"
          className="h-full min-w-0 flex-1 bg-transparent px-3 text-xs font-semibold outline-none placeholder:font-normal dark:text-white"
        />
        {referralLocked && <Lock className="mr-3 size-4 shrink-0 text-[#71867a]" aria-label={t("referral.locked")} />}
      </div>
      {referralLocked && referrerName && !showName && (
        <p className="mt-1.5 text-xs text-[#07130c] dark:text-[#e1e9e4]">
          {t("referral.referredBy")} <span className="font-bold text-[#216b49] dark:text-emerald-400">{referrerName}</span>
        </p>
      )}
      <p id="referral-help" className="mt-1 text-[11px] text-[#71867a] dark:text-[#8ba295]">
        {referralLocked ? t("referral.fromQr") : t("referral.help")}
      </p>
    </div>
  );

  const sendAltOtp = async (mobile: string) => {
    setError(null);
    setAltBusy(true);
    try {
      const { data } = await api.post("/credit/bureau-mobile/request-otp", { mobile });
      setAlt({ mobile, transactionId: data.transactionId, devOtp: data.devOtp });
    } catch (requestError) {
      showError(requestError);
    } finally {
      setAltBusy(false);
    }
  };

  const submitAltMobile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const mobile = mobileDigits(String(new FormData(event.currentTarget).get("altMobile") ?? ""));
    if (!/^[6-9]\d{9}$/.test(mobile)) return setError({ code: "", key: "altMobile.invalid", actions: [] });
    void sendAltOtp(mobile);
  };

  const submitAltOtp = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const otp = String(new FormData(event.currentTarget).get("altOtp") ?? "");
    void run("altMobile", async () => {
      try {
        await api.post("/credit/bureau-mobile/verify", { transactionId: alt.transactionId, otp });
        setAlt({ mobile: "" }); // used: "another number" starts from the number step next time
      } catch (requestError) {
        // Lockout or a dead OTP: start the number step again.
        const code = apiErrorCode(requestError);
        if (code === "OTP_ATTEMPTS_EXCEEDED" || code === "OTP_EXPIRED" || code === "OTP_ALREADY_USED") setAlt({ mobile: alt.mobile });
        throw requestError;
      }
    });
  };

  const confirmNoHistory = () => void run("noHistory", () => api.post("/credit/no-history"), false);

  const showPan = workflow.stage === "PROFILE" && view === "main";
  // Also on the dashboard (embedded), where the stage is DASHBOARD already.
  const showReportActions = workflow.stage !== "PROFILE" && view === "main";
  const header = busy
    ? { icon: LoaderCircle, title: t(PHASE_TITLES[phase]), text: phase === "report" ? t("reportWait") : "" }
    : view === "details"
      ? { icon: UserRound, title: t("details.title"), text: t("details.text") }
      : view === "altMobile"
        ? { icon: Smartphone, title: t("altMobile.title"), text: t("altMobile.text") }
        : showPan
          ? { icon: ShieldCheck, title: t("pan.title"), text: t("pan.text") }
          : { icon: RefreshCw, title: error ? t("report.failedTitle") : t("report.title"), text: "" };

  return (
    <div>
      {!embedded && (<>
      <span className="mb-4 grid size-11 place-items-center rounded-xl bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
        <header.icon className={`size-5 ${busy ? "animate-spin" : ""}`} />
      </span>
      <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
        {t("step", { step: workflow.stage === "PROFILE" && phase !== "report" ? 2 : 3 })}
      </p>
      <h2 id="login-title" className="mt-1 text-xl font-bold tracking-tight text-[#0c1a13] dark:text-white">
        {header.title}
      </h2>
      {header.text && <p className="mt-1 text-xs text-[#5c7366] dark:text-[#8ba295]" aria-live="polite">{header.text}</p>}
      {workflow.mobileLast4 && !busy && (
        <p className="mt-3 text-[11px] text-[#71867a] dark:text-[#8ba295]">
          <Trans
            t={t}
            i18nKey="signedInAs"
            values={{ last4: workflow.mobileLast4 }}
            components={{
              change: <button type="button" onClick={restartLogin} className="font-bold text-emerald-700 hover:underline dark:text-emerald-400" />,
            }}
          />
        </p>
      )}
      </>)}

      {error && (error.key || error.cause != null) && !busy && (
        <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span>{error.key ? t(error.key) : errorText(error.cause)}</span>
        </div>
      )}

      {busy && (
        <div className="mt-6 flex items-center gap-3 text-xs text-[#5d7367] dark:text-[#8ba295]">
          <LoaderCircle className="size-5 animate-spin text-emerald-600" />
          <span>{embedded && header.text ? header.text : t("pleaseWait")}</span>
        </div>
      )}

      {/* Step 2: first name + last name, PAN, referral. The same form reopens after a failed report ("details"). */}
      {(showPan || view === "details") && !busy && (
        <form onSubmit={submitPan} className="mt-6">
          <div className="grid grid-cols-2 gap-3">
            <label className={labelClass}>
              {t("pan.firstName")}
              <input required autoFocus name="firstName" maxLength={80} autoComplete="given-name" defaultValue={draft.firstName ?? workflow.profile?.firstName ?? ""} className={inputClass} />
            </label>
            {/* Optional: a PAN can carry a single name. */}
            <label className={labelClass}>
              {t("pan.lastName")} <span className="font-normal text-[#71867a]">{t("optional")}</span>
              <input name="lastName" maxLength={120} autoComplete="family-name" aria-describedby="last-name-help" defaultValue={draft.lastName ?? workflow.profile?.lastName ?? ""} className={inputClass} />
            </label>
          </div>
          <p id="last-name-help" className="mt-1 text-[11px] text-[#71867a] dark:text-[#8ba295]">{t("pan.lastNameHint")}</p>
          <label htmlFor="pan" className={`mt-4 block ${labelClass}`}>
            {t("pan.label")} <span className="font-normal text-[#71867a]">{t("optional")}</span>
          </label>
          {/* A PAN on file is kept when this is left blank (e.g. only the name is corrected): GET /workflow panLast4. */}
          <input
            id="pan"
            name="pan"
            pattern="[A-Za-z]{5}[0-9]{4}[A-Za-z]"
            title={t("pan.format")}
            maxLength={10}
            autoComplete="off"
            defaultValue={draft.pan ?? ""}
            onInput={(e) => (e.currentTarget.value = e.currentTarget.value.toUpperCase())}
            placeholder={workflow.panLast4 ? `••••••${workflow.panLast4}` : "ABCDE1234F"}
            aria-describedby={workflow.panLast4 ? "pan-kept" : undefined}
            className={`${inputClass} px-4 font-mono text-sm uppercase tracking-wider`}
          />
          {workflow.panLast4 && (
            <>
              <p id="pan-kept" className="mt-1 text-[11px] text-[#71867a] dark:text-[#8ba295]">{t("pan.kept", { last4: workflow.panLast4 })}</p>
              <label className="mt-2 flex items-center gap-2 text-[11px] text-[#35483d] dark:text-[#a0b8ab]">
                <input type="checkbox" name="removePan" value="true" className="size-3.5 accent-emerald-600" />
                {t("pan.remove")}
              </label>
            </>
          )}
          {referralField && <div className="mt-4">{referralField}</div>}
          {view === "details" ? (
            <>
              <button type="submit" className={`mt-5 ${primaryButton}`}>
                {t("details.submit")} <ArrowRight className="size-4" />
              </button>
              <button type="button" onClick={() => switchView("main")} className={`mt-4 w-full text-center ${linkButton}`}>
                {t("back")}
              </button>
            </>
          ) : (
            (!error || error.actions.includes("retry")) && (
              <button type="submit" className={`mt-5 ${primaryButton}`}>
                {error ? t("tryAgain") : t("pan.continue")} <ArrowRight className="size-4" />
              </button>
            )
          )}
          {error?.actions.includes("relogin") && (
            <button type="button" onClick={restartLogin} className={`mt-3 ${secondaryButton}`}>
              {SESSION_CODES.has(error.code) ? t("report.relogin") : t("pan.reloginOther")}
            </button>
          )}
        </form>
      )}

      {/* Alternate mobile: number -> OTP -> report */}
      {view === "altMobile" && !busy && (
        alt.transactionId ? (
          <form onSubmit={submitAltOtp} className="mt-6 grid gap-3">
            <label className={labelClass}>
              {t("altMobile.otpSentTo", { last4: alt.mobile.slice(-4) })}
              <input
                required
                autoFocus
                name="altOtp"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                placeholder="••••••"
                className={`${inputClass} text-center text-lg font-bold tracking-[0.4em]`}
              />
            </label>
            {alt.devOtp && (
              <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] text-emerald-900 dark:border-emerald-800/40 dark:bg-emerald-950/40 dark:text-emerald-300">
                {t("altMobile.testMode")} <strong className="font-mono">{alt.devOtp}</strong>
              </p>
            )}
            <button type="submit" className={`mt-2 ${primaryButton}`}>
              {t("altMobile.verify")} <ArrowRight className="size-4" />
            </button>
            <div className="flex justify-between">
              <button type="button" onClick={() => { setAlt({ mobile: alt.mobile }); setError(null); }} className={linkButton}>
                {t("altMobile.changeNumber")}
              </button>
              <button type="button" disabled={altBusy} onClick={() => void sendAltOtp(alt.mobile)} className={linkButton}>
                {t("altMobile.resend")}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={submitAltMobile} className="mt-6 grid gap-3">
            <label className={labelClass}>
              {t("altMobile.label")}
              <div className="mt-1.5 flex h-11 items-center rounded-xl border border-[#d8e2dc] bg-white focus-within:border-emerald-500 dark:border-[#1e3829] dark:bg-[#07120b]">
                <span className="border-r border-[#e5ece7] px-3 text-xs font-bold text-[#556b5e] dark:border-[#1e3829] dark:text-[#8ba295]">+91</span>
                <input
                  required
                  autoFocus
                  name="altMobile"
                  inputMode="numeric"
                  autoComplete="tel"
                  defaultValue={alt.mobile}
                  placeholder={t("altMobile.placeholder")}
                  className="h-full min-w-0 flex-1 bg-transparent px-3 text-xs font-semibold outline-none dark:text-white"
                />
              </div>
            </label>
            <button type="submit" disabled={altBusy} className={`mt-2 ${primaryButton}`}>
              {altBusy ? <LoaderCircle className="size-4 animate-spin" /> : null} {t("altMobile.sendOtp")}
            </button>
            <button type="button" onClick={() => switchView("main")} className={linkButton}>
              {t("back")}
            </button>
          </form>
        )
      )}

      {/* Step 2: report options, depending on why the last attempt failed */}
      {showReportActions && !busy && (
        <div className="mt-6 grid gap-3">
          {(!error || error.actions.includes("retry")) && (
            <button type="button" onClick={() => void run("report")} className={primaryButton}>
              <RefreshCw className="size-4" /> {error ? t("tryAgain") : t("report.fetch")}
            </button>
          )}
          {error?.actions.includes("altMobile") && (
            <button type="button" onClick={() => switchView("altMobile")} className={primaryButton}>
              <Smartphone className="size-4" /> {t("altMobile.title")}
            </button>
          )}
          {/* Not after a verified PAN: the name and date of birth are NSDL's then, and the API refuses to replace them. */}
          {error?.actions.includes("details") && workflow.profile?.source !== "NSDL" && (
            <button type="button" onClick={() => switchView("details")} className={secondaryButton}>
              {t("report.editName")}
            </button>
          )}
          {error?.actions.includes("noHistory") && (
            <button type="button" onClick={confirmNoHistory} className={linkButton}>
              {t("report.noHistory")}
            </button>
          )}
          {error?.actions.includes("relogin") && (
            <button type="button" onClick={restartLogin} className={secondaryButton}>
              {t("report.relogin")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
