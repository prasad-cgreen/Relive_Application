"use client";

import { ArrowRight, ChevronRight, FileSearch, Fingerprint, LockKeyhole, ShieldCheck, Sparkles, X } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { FinalCta, HowItWorks, LandingFooter, LandingHero, Security } from "../components/landing";
import { OnboardingFlow, type Workflow } from "../components/onboarding-flow";
import { money, useCollections } from "../components/resolution-impact";
import { preloadTurnstile, Turnstile, TURNSTILE_SITE_KEY, type CaptchaState } from "../components/turnstile";
import { api, apiErrorCode, apiMessage, apiRetryAfter } from "../lib/api";
import { captureScanLocation, linkQrVisit, markQrOtpRequested, recordQrScan, rememberQrReferral } from "../lib/referral";
import { getSession, hasSignedInHint, setSignedInHint, type Session } from "../lib/session";

type LoginStep = "mobile" | "otp" | "onboarding";

// Bump when the consent text below changes: the backend stores which version each user agreed to.
const CONSENT_VERSION = "relive-consent-v3"; // v3: links to the full Terms and Privacy Policy, adds the AI summary

// The landing page's typefaces (app/landing.css). Loaded here, not in the layout, so the portal keeps its system font.
const LANDING_FONTS = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap";

export default function Home() {
  const summary = useCollections();
  const [loginOpen, setLoginOpen] = useState(false);
  const [step, setStep] = useState<LoginStep>("mobile");
  const [mobile, setMobile] = useState("");
  const [consent, setConsent] = useState(false);
  const [consentExpanded, setConsentExpanded] = useState(false);
  const [mobileError, setMobileError] = useState("");
  const [consentError, setConsentError] = useState("");
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState("");
  const [seconds, setSeconds] = useState(10);
  const [transactionId, setTransactionId] = useState("");
  const [devOtp, setDevOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState<CaptchaState>({ token: "", failed: false });
  const [captchaRound, setCaptchaRound] = useState(0); // re-keys <Turnstile> for a fresh single-use token
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  // ponytail: landing-form answers stay client-side; send them with the OTP/workflow call once the backend has a field for them.
  const [concern, setConcern] = useState("");
  const [concernDetails, setConcernDetails] = useState("");
  const [sessionNotice, setSessionNotice] = useState("");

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
      if (params.has("expired")) setSessionNotice("Your session has expired. Please log in again to continue.");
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
    setSessionNotice("");
    if (window.location.search) window.history.replaceState(null, "", "/");
    window.setTimeout(() => {
      setStep("mobile");
      setOtp("");
      setOtpError("");
    }, 200);
  };

  // Why an OTP can't be sent yet ("" = ready): the Cloudflare bot check has no token.
  const captchaBlocker = () =>
    !TURNSTILE_SITE_KEY || captcha.token
      ? ""
      : captcha.failed
        ? "The security check could not load. Check your connection and refresh the page."
        : "Finishing a quick security check. If you see a \"Verify you are human\" box, tick it, then try again.";

  const requestOtp = async (number: string) => {
    try {
      const response = await api.post("/auth/request-otp", { mobile: number, consent: true, consentVersion: CONSENT_VERSION, turnstileToken: captcha.token || undefined });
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
  const handleOtpError = (error: unknown, showError: (message: string) => void) => {
    const code = apiErrorCode(error);
    if (code === "OTP_ATTEMPTS_EXCEEDED") {
      setStep("mobile");
      setOtp("");
      setMobileError(apiMessage(error));
      return;
    }
    if (code === "RESEND_TOO_SOON") setSeconds(apiRetryAfter(error) ?? 10);
    if (code === "OTP_EXPIRED" || code === "OTP_ALREADY_USED" || code === "OTP_TRANSACTION_NOT_FOUND") setSeconds(0);
    showError(apiMessage(error));
  };

  const submitMobile = async (event: FormEvent) => {
    event.preventDefault();
    const normalized = mobile.replace(/\D/g, "");
    setMobileError("");
    setConsentError("");
    if (!normalized) return setMobileError("Mobile number is required");
    if (!/^[6-9]\d{9}$/.test(normalized)) return setMobileError("Enter a valid 10-digit mobile number");
    if (!consent) return setConsentError("Consent is required to proceed");
    if (captchaBlocker()) return setMobileError(captchaBlocker());
    setMobile(normalized);
    setBusy(true);
    try {
      await requestOtp(normalized);
    } catch (error) {
      handleOtpError(error, setMobileError);
    } finally {
      setBusy(false);
    }
  };

  const submitOtp = async (event: FormEvent) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(otp)) return setOtpError("Enter the 6-digit OTP");
    setOtpError("");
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
    if (seconds > 0 || busy) return;
    if (captchaBlocker()) return setOtpError(captchaBlocker());
    setBusy(true);
    setOtp("");
    setOtpError("");
    try {
      await requestOtp(mobile);
    } catch (error) {
      handleOtpError(error, setOtpError);
    } finally {
      setBusy(false);
    }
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
            <a href="#top" className="hlogo" aria-label="Relive home">
              {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, nothing for next/image to optimise */}
              <img src="/relive-logo-light.svg" alt="Relive" width={98} height={28} />
            </a>
            <nav className="nav" aria-label="Main navigation">
              <a className="navl" href="#how-it-works">
                How it works
              </a>
              <a className="navl" href="#security">
                Security
              </a>
            </nav>
            <div className="hbtns">
              <button type="button" className="btn btnW hideS" onClick={openLogin}>
                Log in
              </button>
              <button type="button" className="btn btnE" onClick={openLogin}>
                Get started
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
              <strong>{money(summary.totals.today.pos)}</strong> resolved today
            </span>
          ) : (
            <span>No impact on your credit score</span>
          )}
          <button type="button" className="btn btnE" onClick={openLogin}>
            Start My Journey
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
            {/* Close button sits in the corner, so every step uses the full dialog width */}
            <button
              type="button"
              onClick={closeLogin}
              className="absolute right-4 top-4 grid size-8 place-items-center rounded-lg text-[#687e71] hover:bg-black/5 sm:right-6 sm:top-6 dark:text-[#8ba295] dark:hover:bg-white/5"
              aria-label="Close dialog"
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
                <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Step 1 of 3</p>
                <h2 id="login-title" className="mt-1 text-xl font-bold tracking-tight text-[#0c1a13] dark:text-white">
                  {step === "mobile" ? "Welcome to Relive" : "Verify It’s You"}
                </h2>
                <p className="mt-1 text-xs text-[#5c7366] dark:text-[#8ba295]">
                  {step === "mobile"
                    ? "Enter the mobile number linked to your PAN. New here? We'll set you up."
                    : `Enter the 6-digit OTP sent to +91 ••••••${mobile.slice(-4)}`}
                </p>
                {sessionNotice && step === "mobile" && (
                  <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
                    {sessionNotice}
                  </p>
                )}
              </div>
            )}

            {/* Mobile Input Form */}
            {step === "mobile" && (
              <form onSubmit={submitMobile} className="mt-6" noValidate>
                <label htmlFor="mobile" className="text-xs font-bold text-[#35483d] dark:text-[#a0b8ab]">
                  Mobile number (as linked to your PAN)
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
                    maxLength={10}
                    value={mobile}
                    onChange={(e) => {
                      setMobile(e.target.value.replace(/\D/g, ""));
                      setMobileError("");
                    }}
                    className="h-full min-w-0 flex-1 bg-transparent px-3 text-xs font-semibold outline-none placeholder:text-[#a3b8ad] dark:text-white"
                    placeholder="10-digit mobile number"
                    aria-invalid={Boolean(mobileError)}
                  />
                </div>
                {mobileError && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{mobileError}</p>}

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
                        setConsentError("");
                      }}
                      aria-describedby="consent-details"
                      className="mt-0.5 size-4 shrink-0 cursor-pointer rounded accent-emerald-600"
                    />
                    <span className="text-xs leading-5 text-[#3f5447] dark:text-[#a0b8ab]">
                      I agree to the{" "}
                      <a href="/terms-conditions" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400">
                        Terms of Use
                      </a>{" "}
                      and{" "}
                      <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400">
                        Privacy Policy
                      </a>
                      , and consent to Relive fetching my credit report and contacting me.
                    </span>
                  </label>

                  {consentExpanded && (
                    <ul id="consent-details" className="mx-3.5 grid gap-2.5 border-t border-[#e5ede8] py-3 text-[11px] leading-4 text-[#55695d] dark:border-[#162a1f] dark:text-[#8ba295]">
                      {(
                        [
                          [Fingerprint, "Verification", "Verify my mobile number with a one-time password (OTP)."],
                          [FileSearch, "Credit report", "Fetch my credit report from Experian and CRIF High Mark using my PAN, name and mobile number, and store it securely to show my score and insights."],
                          [ShieldCheck, "AI summary", "Use an AI service to summarise my report and what I tell Relive. My name, PAN, mobile number and account numbers are not shared with it."],
                          [Sparkles, "Communication", "Contact me by SMS, WhatsApp, email and phone about my credit health and relevant offers."],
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
                    {consentExpanded ? "Hide details" : "View details"}
                    <ChevronRight className={`size-3.5 transition-transform ${consentExpanded ? "-rotate-90" : "rotate-90"}`} aria-hidden="true" />
                  </button>
                </div>
                {consentError && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{consentError}</p>}

                <div className="mt-5">
                  {/* Cloudflare bot check sits above the button; only visible if Cloudflare asks for a click */}
                  <Turnstile key={captchaRound} onChange={setCaptcha} />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#216b49] text-sm font-semibold text-white transition hover:bg-[#155438] disabled:opacity-60 dark:bg-emerald-500 dark:text-[#07130c] dark:hover:bg-emerald-400"
                  >
                    {busy ? "Sending OTP..." : "Continue"}
                    {!busy && <ArrowRight className="size-4" />}
                  </button>
                </div>
              </form>
            )}

            {/* OTP Form */}
            {step === "otp" && (
              <form onSubmit={submitOtp} className="mt-6" noValidate>
                <label htmlFor="otp" className="text-xs font-bold text-[#35483d] dark:text-[#a0b8ab]">
                  Enter 6-Digit OTP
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
                    setOtpError("");
                  }}
                  className={`mt-1.5 h-13 w-full rounded-xl border bg-white px-4 text-center text-xl font-bold tracking-[0.4em] outline-none transition dark:bg-[#07120b] dark:text-white ${
                    otpError
                      ? "border-red-400 focus:ring-3 focus:ring-red-100 dark:border-red-600"
                      : "border-[#d8e2dc] focus:border-emerald-500 focus:ring-3 focus:ring-emerald-100 dark:border-[#1e3829] dark:focus:ring-emerald-950"
                  }`}
                  placeholder="••••••"
                  aria-invalid={Boolean(otpError)}
                />
                {otpError && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{otpError}</p>}

                <div className="mt-3 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setStep("mobile")}
                    className="font-semibold text-[#5a7063] hover:text-emerald-600 dark:text-[#8ba295] dark:hover:text-emerald-400"
                  >
                    Change number
                  </button>
                  {seconds > 0 ? (
                    <span className="text-[#71867a] dark:text-[#8ba295]" aria-live="polite">
                      Resend in 00:{String(seconds).padStart(2, "0")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void resendOtp()}
                      className="font-bold text-emerald-700 hover:underline disabled:opacity-60 dark:text-emerald-300"
                    >
                      Resend OTP
                    </button>
                  )}
                </div>

                <div className="mt-5">
                  {/* Fresh bot check for "Resend OTP", above the button like the mobile step */}
                  <Turnstile key={captchaRound} onChange={setCaptcha} />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#216b49] text-sm font-semibold text-white transition hover:bg-[#155438] disabled:opacity-60 dark:bg-emerald-500 dark:text-[#07130c] dark:hover:bg-emerald-400"
                  >
                    {busy ? "Verifying..." : "Verify & Access Report"}
                    {!busy && <ArrowRight className="size-4" />}
                  </button>
                </div>

                {devOtp && (
                  <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] text-emerald-900 dark:border-emerald-800/40 dark:bg-emerald-950/40 dark:text-emerald-300">
                    Test Mode OTP: <strong className="font-mono text-emerald-950 dark:text-white">{devOtp}</strong>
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
