"use client";

import { mobileDigits } from "@relive/shared";
import { ArrowRight, ChevronRight, FileSearch, Fingerprint, LockKeyhole, ShieldCheck, Sparkles, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { LanguageToggle } from "../components/language-toggle";
import { FinalCta, HowItWorks, LandingFooter, LandingHero, Security } from "../components/landing";
import { OnboardingFlow, type Workflow } from "../components/onboarding-flow";
import { money, useCollections } from "../components/resolution-impact";
import { preloadTurnstile, Turnstile, TURNSTILE_SITE_KEY, type CaptchaState } from "../components/turnstile";
import { api, apiErrorCode, apiRetryAfter } from "../lib/api";
import { captureScanLocation, linkQrVisit, markQrOtpRequested, recordQrScan, rememberQrReferral } from "../lib/referral";
import { getSession, hasSignedInHint, setSignedInHint, type Session } from "../lib/session";
import { useErrorMessage } from "../lib/use-error-message";

type LoginStep = "mobile" | "otp" | "onboarding";
// An error under a field: a key in locales/<language>/login.ts for our own checks, or the failed request. Turned into
// text when shown, so it follows the language toggle.
type Problem = { key: "mobile.required" | "mobile.invalid" | "otp.invalid" | "captcha.failed" | "captcha.pending" } | { cause: unknown } | null;

// Bump when the consent text (locales/<language>/login.ts, consent) changes: the backend stores which version each user
// agreed to. Hindi adds "-hi", so the record also shows the consent was given on the Hindi wording.
const CONSENT_VERSION = "relive-consent-v4"; // v3: links to the full Terms and Privacy Policy, adds the AI summary; v4: the policy names the partner who referred you

// The landing page's typefaces (app/landing.css). Loaded here, not in the layout, so the portal keeps its system font.
const LANDING_FONTS = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap";

export default function Home() {
  const { t, i18n } = useTranslation("login");
  const { t: tCommon } = useTranslation("common");
  const errorText = useErrorMessage();
  const summary = useCollections();
  const [loginOpen, setLoginOpen] = useState(false);
  const [step, setStep] = useState<LoginStep>("mobile");
  const [mobile, setMobile] = useState("");
  const [consent, setConsent] = useState(false);
  const [consentExpanded, setConsentExpanded] = useState(false);
  const [mobileError, setMobileError] = useState<Problem>(null);
  const [consentError, setConsentError] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState<Problem>(null);
  const [seconds, setSeconds] = useState(10);
  const [transactionId, setTransactionId] = useState("");
  const [devOtp, setDevOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState<CaptchaState>({ token: "", failed: false });
  const [captchaRound, setCaptchaRound] = useState(0); // re-keys <Turnstile> for a fresh single-use token
  // Continue / Resend pressed before the check finished: the OTP goes out as soon as it does (sendOtp).
  const [waitingForCheck, setWaitingForCheck] = useState(false);
  const pendingSend = useRef<{ number: string; resend: boolean } | null>(null);
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  // ponytail: landing-form answers stay client-side; send them with the OTP/workflow call once the backend has a field for them.
  const [concern, setConcern] = useState("");
  const [concernDetails, setConcernDetails] = useState("");
  // A flag, not the message: the notice then follows the language if the user switches while it shows.
  const [sessionExpired, setSessionExpired] = useState(false);
  const problemText = (problem: NonNullable<Problem>) => ("key" in problem ? t(problem.key) : errorText(problem.cause));

  // The dialog closes only via its Close button or on success: no outside click / Escape, so a stray
  // click or key press can't throw away a half-entered OTP or PAN.
  useEffect(() => {
    if (!loginOpen) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [loginOpen]);

  useEffect(preloadTurnstile, []);

  // Unfinished onboarding is kept in the URL, so a refresh reopens the dialog at the saved step.
  useEffect(() => {
    if (loginOpen && step === "onboarding" && !window.location.search.includes("onboarding=1")) {
      window.history.replaceState(null, "", "/?onboarding=1");
    }
  }, [loginOpen, step]);

  useEffect(() => {
    if (!loginOpen || step !== "otp" || seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [loginOpen, seconds, step]);

  // replace, not assign: the landing page must not sit in history behind the dashboard, or Back returns to it.
  const goToPortal = () => {
    document.documentElement.setAttribute("data-auth-check", ""); // keep the landing page hidden while leaving
    window.location.replace("/portal");
  };

  // The "What brings you to Relive" answers (selected_concern, customer_text), saved once signed in.
  // Best effort: a failure only means the dashboard summary isn't personalised, so it never blocks login.
  const saveConcern = async () => {
    const customer_text = concernDetails.trim();
    if (!concern && !customer_text) return;
    try {
      await api.post("/concern", { selected_concern: concern ? [concern] : [], customer_text });
    } catch {
      /* ignore */
    }
  };

  // Signed-in users skip the mobile step: straight to the dashboard, or back into onboarding.
  const resumeSession = async () => {
    try {
      // Ask /auth/session first: probing /workflow while signed out writes a 401 into the audit log.
      if (!(await getSession()).authenticated) return false;
      await saveConcern();
      const { data } = await api.get<Workflow>("/workflow");
      if (data.stage === "DASHBOARD") return goToPortal();
      setWorkflow(data);
      setStep("onboarding");
      setLoginOpen(true);
      return true;
    } catch {
      return false; // not signed in
    }
  };

  const openLogin = () => {
    void resumeSession().then((resumed) => resumed || setLoginOpen(true));
  };

  /**
   * Route guard: members who reached the dashboard never see the landing page (including via Back or a
   * back/forward-cache restore); they go straight to /portal. Returns the session, or null if unknown.
   */
  const guardLanding = async () => {
    let session: Session | null = null;
    try {
      session = await getSession();
    } catch {
      /* API unreachable: show the landing page */
    }
    if (session?.authenticated && session.stage === "DASHBOARD") {
      goToPortal();
      return null;
    }
    if (session && !session.authenticated) setSignedInHint(false);
    // Signed out with ?login=1: the login dialog is about to open and shows the page itself, so it doesn't flash first.
    const openingLogin = session?.authenticated === false && new URLSearchParams(window.location.search).has("login");
    if (!openingLogin) document.documentElement.removeAttribute("data-auth-check");
    return session;
  };

  // Arriving to log in (?login=1) keeps the landing page hidden (app/layout.tsx) until the dialog is up; then it shows behind it.
  useEffect(() => {
    if (loginOpen) document.documentElement.removeAttribute("data-auth-check");
  }, [loginOpen]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    rememberQrReferral(params.get("ref")); // an agent's or merchant's QR code: they become the locked referrer
    recordQrScan(params); // counts the scan (in the background; signed in already = linked to this customer)
    if (params.has("ref")) captureScanLocation(params); // where this QR was scanned (GPS, optional; also on the scan) + its printed place
    // ?login=1 opens the dialog straight away rather than after the session check below, except in a browser that
    // reached the dashboard: that check sends it on to /portal instead.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL is browser-only: reading it while rendering would mismatch the server HTML
    if (params.has("login") && !hasSignedInHint()) setLoginOpen(true);
    void guardLanding().then((session) => {
      if (!session) return; // redirecting, or API unreachable
      if (params.has("expired")) setSessionExpired(true);
      // ?login=1: after logout, session expiry or "Use a different number". ?onboarding=1: /portal or a refresh mid-onboarding.
      if (params.has("login") || params.has("onboarding")) {
        if (session.authenticated) void resumeSession();
        else setLoginOpen(true);
      }
      if (params.has("login") || params.has("expired") || (params.has("onboarding") && !session.authenticated)) {
        window.history.replaceState(null, "", "/");
      }
    });
    const onPageShow = (event: PageTransitionEvent) => event.persisted && void guardLanding();
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per page load
  }, []);

  const closeLogin = () => {
    setLoginOpen(false);
    setSessionExpired(false);
    pendingSend.current = null;
    setWaitingForCheck(false);
    if (window.location.search) window.history.replaceState(null, "", "/");
    window.setTimeout(() => {
      setStep("mobile");
      setOtp("");
      setOtpError(null);
    }, 200);
  };

  const requestOtp = async (number: string, turnstileToken: string) => {
    try {
      const consentVersion = i18n.language === "hi" ? `${CONSENT_VERSION}-hi` : CONSENT_VERSION;
      const response = await api.post("/auth/request-otp", { mobile: number, consent: true, consentVersion, turnstileToken: turnstileToken || undefined });
      setTransactionId(response.data.transactionId);
      setDevOtp(response.data.devOtp ?? "");
      setSeconds(response.data.resendAfterSeconds ?? 10);
      setStep("otp");
      markQrOtpRequested();
    } finally {
      // Turnstile tokens are single-use: fetch a fresh one for the next send or resend.
      if (TURNSTILE_SITE_KEY) {
        setCaptcha({ token: "", failed: false });
        setCaptchaRound((round) => round + 1);
      }
    }
  };

  // Lockout sends the user back to the mobile step (per the login flow); other errors stay inline.
  const handleOtpError = (error: unknown, showError: (problem: Problem) => void) => {
    const code = apiErrorCode(error);
    if (code === "OTP_ATTEMPTS_EXCEEDED") {
      setStep("mobile");
      setOtp("");
      setMobileError({ cause: error });
      return;
    }
    if (code === "RESEND_TOO_SOON") setSeconds(apiRetryAfter(error) ?? 10);
    if (code === "OTP_EXPIRED" || code === "OTP_ALREADY_USED" || code === "OTP_TRANSACTION_NOT_FOUND") setSeconds(0);
    showError({ cause: error });
  };

  /**
   * Sends the OTP. Pressed before Cloudflare's check has finished: waits for it and sends then (handleCaptcha),
   * so the user never has to press again. An error shows only if the check fails or takes over 30 s.
   */
  const sendOtp = async (number: string, resend: boolean, check: CaptchaState = captcha) => {
    const showError = resend ? setOtpError : setMobileError;
    if (TURNSTILE_SITE_KEY && !check.token) {
      if (check.failed) return showError({ key: "captcha.failed" });
      const pending = { number, resend };
      pendingSend.current = pending;
      setWaitingForCheck(true);
      window.setTimeout(() => {
        if (pendingSend.current !== pending) return; // already sent, or the dialog was closed
        pendingSend.current = null;
        setWaitingForCheck(false);
        showError({ key: "captcha.pending" });
      }, 30_000);
      return;
    }
    setBusy(true);
    try {
      await requestOtp(number, check.token);
    } catch (error) {
      handleOtpError(error, showError);
    } finally {
      setBusy(false);
    }
  };
  const sendOtpRef = useRef(sendOtp);
  useEffect(() => {
    sendOtpRef.current = sendOtp;
  });
  // Cloudflare's answer. Stable (the widget re-renders when it changes); a waiting send goes out with the new token.
  const handleCaptcha = useCallback((state: CaptchaState) => {
    setCaptcha(state);
    const pending = pendingSend.current;
    if (!pending || (!state.token && !state.failed)) return;
    pendingSend.current = null;
    setWaitingForCheck(false);
    void sendOtpRef.current(pending.number, pending.resend, state);
  }, []);

  const submitMobile = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = mobile.replace(/\D/g, "");
    setMobileError(null);
    setConsentError(false);
    if (!normalized) return setMobileError({ key: "mobile.required" });
    if (!/^[6-9]\d{9}$/.test(normalized)) return setMobileError({ key: "mobile.invalid" });
    if (!consent) return setConsentError(true);
    setMobile(normalized);
    await sendOtp(normalized, false);
  };

  const submitOtp = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(otp)) return setOtpError({ key: "otp.invalid" });
    setOtpError(null);
    setBusy(true);
    try {
      const { data } = await api.post<Workflow>("/auth/verify-otp", { transactionId, otp });
      await linkQrVisit(); // before onboarding asks who referred them
      await saveConcern();
      if (data.stage === "DASHBOARD") return goToPortal(); // existing user with a current report
      setWorkflow(data);
      setStep("onboarding");
      setBusy(false);
    } catch (error) {
      setOtp("");
      handleOtpError(error, setOtpError);
      setBusy(false);
    }
  };

  const resendOtp = async () => {
    if (seconds > 0 || busy || waitingForCheck) return;
    setOtp("");
    setOtpError(null);
    await sendOtp(mobile, true);
  };

  return (
    // overflow-x-clip, not overflow-hidden: hidden would turn <main> into a scroll container and stop the sticky header
    // and dock sticking. Styles: app/landing.css (.lp); "fit" makes the hero, live strip included, fill one screen.
    <main id="top" className="landing-root lp fit min-h-screen overflow-x-clip">
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      <link rel="stylesheet" href={LANDING_FONTS} precedence="default" />

      {/* Header: a dark floating pill over the hero, with a scroll-progress line along its bottom */}
      <div className="hdrW">
        <div className="wrap">
          <header className="hdr">
            <a href="#top" className="hlogo" aria-label={tCommon("brand.home")}>
              {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, nothing for next/image to optimise */}
              <img src="/relive-logo-light.svg" alt={tCommon("brand.logoAlt")} width={98} height={28} />
            </a>
            <nav className="nav" aria-label={tCommon("nav.label")}>
              <a className="navl" href="#how-it-works">
                {tCommon("nav.howItWorks")}
              </a>
              <a className="navl" href="#security">
                {tCommon("nav.security")}
              </a>
            </nav>
            <div className="hbtns">
              {/* Stays visible on phones, where the links above and "Log in" are hidden */}
              <LanguageToggle tone="dark" />
              <button type="button" className="btn btnW hideS" onClick={openLogin}>
                {tCommon("nav.logIn")}
              </button>
              <button type="button" className="btn btnE" onClick={openLogin}>
                {tCommon("nav.getStarted")}
                <ArrowRight className="ico arw" size={16} aria-hidden="true" />
              </button>
            </div>
            <span className="prog" aria-hidden="true" />
          </header>
        </div>
      </div>

      <LandingHero
        concern={concern}
        onConcern={setConcern}
        details={concernDetails}
        onDetails={setConcernDetails}
        onStart={openLogin}
        summary={summary}
      />
      <HowItWorks />
      <Security />
      <FinalCta />
      <LandingFooter />

      {/* Dock: slides up once the hero has scrolled away (app/landing.css) */}
      <div className="dockW">
        <div className="dock">
          <span className="ldot" aria-hidden="true" />
          {summary?.totals.today ? (
            <span>
              <Trans t={tCommon} i18nKey="dock.resolvedToday" values={{ amount: money(summary.totals.today.pos) }} components={{ strong: <strong /> }} />
            </span>
          ) : (
            <span>{tCommon("dock.noImpact")}</span>
          )}
          <button type="button" className="btn btnE" onClick={openLogin}>
            {tCommon("nav.startJourney")}
            <ArrowRight className="ico arw" size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Auth / OTP Modal: clicking the backdrop does nothing; only the Close button (or success) closes it */}
      {loginOpen && (
        <div className="animate-in fade-in duration-200 fixed inset-0 z-50 grid place-items-end bg-black/60 p-0 backdrop-blur-xs sm:place-items-center sm:p-5">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="login-title"
            className="animate-in slide-in-from-bottom-10 duration-300 sm:fade-in sm:zoom-in-95 sm:slide-in-from-bottom-0 relative max-h-[100dvh] w-full max-w-[440px] overflow-y-auto overscroll-contain no-scrollbar rounded-t-[26px] bg-white p-6 shadow-2xl sm:rounded-[26px] sm:p-8 dark:bg-[#0c1a12] dark:border dark:border-[#162a1f]"
          >
            {/* Close button sits in the corner, so every step uses the full dialog width. The language switch sits beside it,
                level with the step icon: customers arriving from a QR code land here without ever seeing the header. */}
            <LanguageToggle className="absolute right-14 top-4 sm:right-16 sm:top-6" />
            <button
              type="button"
              onClick={closeLogin}
              className="absolute right-4 top-4 grid size-8 place-items-center rounded-lg text-[#687e71] hover:bg-black/5 sm:right-6 sm:top-6 dark:text-[#8ba295] dark:hover:bg-white/5"
              aria-label={tCommon("closeDialog")}
            >
              <X className="size-4" />
            </button>
            {step === "onboarding" && workflow ? (
              <OnboardingFlow initial={workflow} onComplete={goToPortal} />
            ) : (
              <div className="pr-10">
                <span className="mb-4 grid size-11 place-items-center rounded-xl bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  {step === "otp" ? (
                    <Fingerprint className="size-5" />
                  ) : (
                    <LockKeyhole className="size-5" />
                  )}
                </span>
                {/* Journey: 1 verify mobile (this screen + OTP), 2 PAN, 3 credit report (OnboardingFlow) */}
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">{t("step")}</p>
                <h2 id="login-title" className="mt-1 text-xl font-bold tracking-tight text-[#0c1a13] dark:text-white">
                  {step === "mobile" ? t("title.mobile") : t("title.otp")}
                </h2>
                <p className="mt-1 text-xs text-[#5c7366] dark:text-[#8ba295]">
                  {step === "mobile" ? t("intro.mobile") : t("intro.otp", { last4: mobile.slice(-4) })}
                </p>
                {sessionExpired && step === "mobile" && (
                  <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
                    {t("sessionExpired")}
                  </p>
                )}
              </div>
            )}

            {/* Mobile Input Form */}
            {step === "mobile" && (
              <form onSubmit={submitMobile} className="mt-6" noValidate>
                <label htmlFor="mobile" className="text-xs font-bold text-[#35483d] dark:text-[#a0b8ab]">
                  {t("mobile.label")}
                </label>
                <div
                  className={`mt-1.5 flex h-12 items-center rounded-xl border bg-white transition focus-within:ring-3 dark:bg-[#07120b] ${
                    mobileError
                      ? "border-red-400 focus-within:ring-red-100 dark:border-red-600"
                      : "border-[#d8e2dc] focus-within:border-emerald-500 focus-within:ring-emerald-100 dark:border-[#1e3829] dark:focus-within:ring-emerald-950"
                  }`}
                >
                  <span className="border-r border-[#e5ece7] px-3.5 text-xs font-bold text-[#556b5e] dark:border-[#1e3829] dark:text-[#8ba295]">
                    +91
                  </span>
                  <input
                    id="mobile"
                    autoFocus
                    inputMode="numeric"
                    autoComplete="tel"
                    value={mobile}
                    onChange={(e) => {
                      setMobile(mobileDigits(e.target.value).slice(0, 10)); // pasted "+91 98765 43210" works too
                      setMobileError(null);
                    }}
                    className="h-full min-w-0 flex-1 bg-transparent px-3 text-xs font-semibold outline-none placeholder:text-[#a3b8ad] dark:text-white"
                    placeholder={t("mobile.placeholder")}
                    aria-invalid={mobileError != null}
                  />
                </div>
                {mobileError && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{problemText(mobileError)}</p>}

                {/* Consent: one checkbox, short summary; full purposes behind "View details" */}
                <div
                  className={`mt-4 rounded-xl border bg-[#f8faf9] dark:bg-[#08150f] ${
                    consentError ? "border-red-300 dark:border-red-800" : "border-[#e5ede8] dark:border-[#162a1f]"
                  }`}
                >
                  <label className="flex cursor-pointer items-start gap-3 p-3.5">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => {
                        setConsent(e.target.checked);
                        setConsentError(false);
                      }}
                      aria-describedby="consent-details"
                      className="mt-0.5 size-4 shrink-0 cursor-pointer rounded accent-emerald-600"
                    />
                    <span className="text-xs leading-5 text-[#3f5447] dark:text-[#a0b8ab]">
                      <Trans
                        t={t}
                        i18nKey="consent.agree"
                        components={{
                          terms: <a href="/terms-conditions" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400" />,
                          privacy: <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400" />,
                        }}
                      />
                    </span>
                  </label>

                  {consentExpanded && (
                    <ul id="consent-details" className="mx-3.5 grid gap-2.5 border-t border-[#e5ede8] py-3 text-[11px] leading-4 text-[#55695d] dark:border-[#162a1f] dark:text-[#8ba295]">
                      {(
                        [
                          [Fingerprint, t("consent.verificationTitle"), t("consent.verificationText")],
                          [FileSearch, t("consent.reportTitle"), t("consent.reportText")],
                          [ShieldCheck, t("consent.aiTitle"), t("consent.aiText")],
                          [Sparkles, t("consent.contactTitle"), t("consent.contactText")],
                        ] as const
                      ).map(([Icon, title, text]) => (
                        <li key={title} className="flex gap-2.5">
                          <Icon className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                          <span>
                            <span className="font-semibold text-[#2d4236] dark:text-[#c3d6cb]">{title}.</span> {text}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <button
                    type="button"
                    aria-expanded={consentExpanded}
                    aria-controls="consent-details"
                    onClick={() => setConsentExpanded((value) => !value)}
                    className="flex w-full items-center gap-1 border-t border-[#e5ede8] px-3.5 py-2 text-[11px] font-semibold text-emerald-700 hover:bg-[#f1f6f3] focus-visible:outline-2 focus-visible:outline-emerald-500 dark:border-[#162a1f] dark:text-emerald-400 dark:hover:bg-[#0c1d14] rounded-b-xl"
                  >
                    {consentExpanded ? t("consent.hideDetails") : t("consent.showDetails")}
                    <ChevronRight className={`size-3.5 transition-transform ${consentExpanded ? "-rotate-90" : "rotate-90"}`} aria-hidden="true" />
                  </button>
                </div>
                {consentError && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{t("consent.required")}</p>}

                <div className="mt-5">
                  {/* Cloudflare bot check sits above the button; only visible if Cloudflare asks for a click */}
                  <Turnstile key={captchaRound} onChange={handleCaptcha} />
                  <button
                    type="submit"
                    disabled={busy || waitingForCheck}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#216b49] text-sm font-semibold text-white transition hover:bg-[#155438] disabled:opacity-60 dark:bg-emerald-500 dark:text-[#07130c] dark:hover:bg-emerald-400"
                  >
                    {waitingForCheck ? t("captcha.checking") : busy ? t("sendingOtp") : t("sendOtp")}
                    {!busy && !waitingForCheck && <ArrowRight className="size-4" />}
                  </button>
                </div>
              </form>
            )}

            {/* OTP Form */}
            {step === "otp" && (
              <form onSubmit={submitOtp} className="mt-6" noValidate>
                <label htmlFor="otp" className="text-xs font-bold text-[#35483d] dark:text-[#a0b8ab]">
                  {t("otp.label")}
                </label>
                <input
                  id="otp"
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otp}
                  onChange={(e) => {
                    setOtp(e.target.value.replace(/\D/g, ""));
                    setOtpError(null);
                  }}
                  className={`mt-1.5 h-13 w-full rounded-xl border bg-white px-4 text-center text-xl font-bold tracking-[0.4em] outline-none transition dark:bg-[#07120b] dark:text-white ${
                    otpError
                      ? "border-red-400 focus:ring-3 focus:ring-red-100 dark:border-red-600"
                      : "border-[#d8e2dc] focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100 dark:border-[#1e3829] dark:focus:ring-emerald-950"
                  }`}
                  placeholder="••••••"
                  aria-invalid={otpError != null}
                />
                {otpError && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{problemText(otpError)}</p>}

                <div className="mt-3 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setStep("mobile")}
                    className="font-semibold text-[#5a7063] hover:text-emerald-600 dark:text-[#8ba295] dark:hover:text-emerald-400"
                  >
                    {t("otp.changeNumber")}
                  </button>
                  {seconds > 0 ? (
                    <span className="text-[#71867a] dark:text-[#8ba295]" aria-live="polite">
                      {t("otp.resendIn", { seconds: String(seconds).padStart(2, "0") })}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || waitingForCheck}
                      onClick={() => void resendOtp()}
                      className="font-bold text-emerald-700 hover:underline disabled:opacity-60 dark:text-emerald-300"
                    >
                      {t("otp.resend")}
                    </button>
                  )}
                </div>

                <div className="mt-5">
                  {/* Fresh bot check for "Resend OTP", above the button like the mobile step */}
                  <Turnstile key={captchaRound} onChange={handleCaptcha} />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#216b49] text-sm font-semibold text-white transition hover:bg-[#155438] disabled:opacity-60 dark:bg-emerald-500 dark:text-[#07130c] dark:hover:bg-emerald-400"
                  >
                    {busy ? t("otp.verifying") : t("otp.verify")}
                    {!busy && <ArrowRight className="size-4" />}
                  </button>
                </div>

                {devOtp && (
                  <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] text-emerald-900 dark:border-emerald-800/40 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {t("otp.testMode")} <strong className="font-mono text-emerald-950 dark:text-white">{devOtp}</strong>
                  </div>
                )}
              </form>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
