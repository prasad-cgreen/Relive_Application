"use client";

import { mobileDigits, type PartnerKind } from "@relive/shared";
import { ArrowRight, Loader2, Store } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { ui } from "../../../components/agent-admin-dialogs";
import { preloadTurnstile, Turnstile, TURNSTILE_SITE_KEY, type CaptchaState } from "../../../components/turnstile";
import { api, apiErrorCode, apiMessage, apiRetryAfter } from "../../../lib/api";
import { SUPPORT_EMAIL } from "../../../lib/contact";
import { partnerHome } from "../../../lib/partner-home";

// Partner sign-in, for CSPs, distributors and super distributors: the mobile number they were added with, then an OTP,
// then their own dashboard. There is no sign-up here: partners are added by Relive or by the distributor above them. Someone who
// was just added goes to their form instead (../onboarding), without an OTP as long as nothing is filled in.
// Separate from the customer login, so a partner who is also a customer stays signed in to both.

const ONBOARDING = "/merchant/onboarding";

export default function MerchantLogin() {
  const [step, setStep] = useState<"mobile" | "otp">("mobile");
  const [mobile, setMobile] = useState("");
  const [otp, setOtp] = useState("");
  const [transactionId, setTransactionId] = useState("");
  const [devOtp, setDevOtp] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState<CaptchaState>({ token: "", failed: false });
  const [captchaRound, setCaptchaRound] = useState(0); // re-keys <Turnstile> for a fresh single-use token

  useEffect(preloadTurnstile, []);
  // Already signed in: straight to the dashboard.
  useEffect(() => {
    api.get<{ authenticated: boolean; kind?: PartnerKind }>("/merchant/session")
      .then(({ data }) => { if (data.authenticated && data.kind) window.location.replace(partnerHome(data.kind)); })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = window.setTimeout(() => setSeconds((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  const sendOtp = async () => {
    const number = mobile.replace(/\D/g, "");
    if (!/^[6-9]\d{9}$/.test(number)) return setError("Enter your 10-digit mobile number");
    if (TURNSTILE_SITE_KEY && !captcha.token) {
      return setError(captcha.failed ? "The security check could not load. Check your connection and refresh the page." : "Finishing a quick security check. Try again in a moment.");
    }
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/merchant/auth/request-otp", { mobile: number, turnstileToken: captcha.token || undefined });
      if (data.onboarding) return window.location.replace(ONBOARDING);
      setTransactionId(data.transactionId);
      setDevOtp(data.devOtp ?? "");
      setSeconds(data.resendAfterSeconds ?? 10);
      setOtp("");
      setStep("otp");
    } catch (requestError) {
      if (apiErrorCode(requestError) === "RESEND_TOO_SOON") setSeconds(apiRetryAfter(requestError) ?? 10);
      setError(apiMessage(requestError));
    } finally {
      setBusy(false);
      // Turnstile tokens are single-use: fetch a fresh one for the next send.
      if (TURNSTILE_SITE_KEY) {
        setCaptcha({ token: "", failed: false });
        setCaptchaRound((round) => round + 1);
      }
    }
  };

  const verifyOtp = async () => {
    if (!/^\d{6}$/.test(otp)) return setError("Enter the 6-digit OTP");
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post<{ kind: PartnerKind; onboarding?: undefined } | { onboarding: true }>("/merchant/auth/verify-otp", { transactionId, otp });
      window.location.replace(data.onboarding ? ONBOARDING : partnerHome(data.kind));
    } catch (requestError) {
      setOtp("");
      if (apiErrorCode(requestError) === "OTP_ATTEMPTS_EXCEEDED") setStep("mobile");
      setError(apiMessage(requestError));
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void (step === "mobile" ? sendOtp() : verifyOtp());
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#07130c] px-4 py-10">
      <div className="pointer-events-none absolute -top-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl" aria-hidden="true" />
      <div className="relative w-full max-w-sm">
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
        <img src="/relive-logo-light.svg" alt="Relive" width={98} height={28} className="mx-auto h-8 w-auto" />
        <form onSubmit={submit} className="mt-8 rounded-2xl bg-white p-6 text-[#0c1a13] shadow-2xl sm:p-7 dark:bg-[#0c1a12] dark:text-white">
          <span className="grid size-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
            <Store className="size-5" aria-hidden="true" />
          </span>
          <h1 className="mt-4 text-xl font-semibold tracking-tight">Partner sign-in</h1>
          {step === "mobile" ? (
            <>
              <p className={`mt-1 text-sm ${ui.muted}`}>For CSPs, distributors and super distributors. Use the mobile number you&apos;re registered with. New here? Use the number you were added with.</p>
              <label htmlFor="mobile" className="mt-6 block text-sm font-medium">Mobile number</label>
              <div className="mt-1.5 flex rounded-xl focus-within:ring-4 focus-within:ring-emerald-600/10">
                <span className="inline-flex items-center rounded-l-xl border border-r-0 border-[#d8e3dc] bg-[#f4f8f6] px-3 text-sm text-[#5d7367] dark:border-[#1a3526] dark:bg-[#12241a] dark:text-[#8ba295]">+91</span>
                <input
                  id="mobile" inputMode="numeric" autoComplete="tel-national" autoFocus value={mobile} placeholder="98765 00001"
                  onChange={(event) => { setMobile(mobileDigits(event.target.value).slice(0, 10)); setError(""); }}
                  aria-invalid={error ? true : undefined} aria-describedby={error ? "login-error" : undefined}
                  className={`${ui.input} rounded-l-none focus:ring-0`}
                />
              </div>
            </>
          ) : (
            <>
              <p className={`mt-1 text-sm ${ui.muted}`}>Enter the 6-digit OTP sent to +91 ••••••{mobile.slice(-4)}.</p>
              <label htmlFor="otp" className="mt-6 block text-sm font-medium">OTP</label>
              <input
                id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={otp} placeholder="••••••"
                onChange={(event) => { setOtp(event.target.value.replace(/\D/g, "")); setError(""); }}
                aria-invalid={error ? true : undefined} aria-describedby={error ? "login-error" : undefined}
                className={`${ui.input} mt-1.5 text-center text-lg font-bold tracking-[0.4em]`}
              />
              <div className="mt-3 flex items-center justify-between text-xs">
                <button type="button" onClick={() => { setStep("mobile"); setError(""); }} className={`font-semibold ${ui.muted} hover:text-emerald-700`}>Change number</button>
                {seconds > 0 ? (
                  <span className={ui.muted} aria-live="polite">Resend in 00:{String(seconds).padStart(2, "0")}</span>
                ) : (
                  <button type="button" disabled={busy} onClick={() => void sendOtp()} className="font-bold text-emerald-700 hover:underline disabled:opacity-60 dark:text-emerald-400">Resend OTP</button>
                )}
              </div>
            </>
          )}
          {error && <p id="login-error" role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">{error}</p>}
          <div className="mt-5">
            <Turnstile key={captchaRound} onChange={setCaptcha} />
            <button type="submit" disabled={busy} className={`${ui.primary} h-11 w-full`}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
              {step === "mobile" ? (busy ? "One moment…" : "Continue") : busy ? "Verifying…" : "Sign in"}
              {!busy && <ArrowRight className="size-4" aria-hidden="true" />}
            </button>
          </div>
          {devOtp && step === "otp" && (
            <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-[11px] text-emerald-900 dark:border-emerald-800/40 dark:bg-emerald-950/40 dark:text-emerald-300">
              Test Mode OTP: <strong className="font-mono">{devOtp}</strong>
            </p>
          )}
        </form>
        <p className="mt-6 text-center text-xs text-white/40">Not registered? Ask your distributor or your Relive contact.</p>
        <p className="mt-2 text-center text-xs text-white/40">
          Can&apos;t sign in? Email <a href={`mailto:${SUPPORT_EMAIL}`} className="whitespace-nowrap font-semibold text-white/70 underline-offset-2 hover:text-white hover:underline">{SUPPORT_EMAIL}</a>
        </p>
        {/* On admin.relive.co.in this goes to "/" (frontend/proxy.ts); locally the page is at /admin/agents. */}
        <p className="mt-2 text-center text-xs text-white/40">
          Relive staff? <a href="/admin/agents" className="font-semibold text-white/70 underline-offset-2 hover:text-white hover:underline">Super Admin sign-in</a>
        </p>
      </div>
    </div>
  );
}
