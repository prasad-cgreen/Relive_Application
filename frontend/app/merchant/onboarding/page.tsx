"use client";

import { LogOut } from "lucide-react";
import { useCallback } from "react";
import { Toaster } from "sonner";
import { ui } from "../../../components/agent-admin-dialogs";
import { barButton, CARD, Shell } from "../../../components/dashboard-ui";
import { OnboardingForm } from "../../../components/onboarding/form";
import { api, apiErrorCode, apiMessage } from "../../../lib/api";
import { SUPPORT_EMAIL } from "../../../lib/contact";

// Where a new partner fills in their details until Relive has approved them (components/onboarding/form.tsx). The sign-in page
// (../login) leads here instead of to a dashboard. Whose form it is comes from the sign-in on this phone, never from the address.

const FORM = "/merchant/onboarding/form";
const toLogin = () => window.location.replace("/merchant/login");

export default function OnboardingPage() {
  /** Signed out, or approved in the meantime: signing in again leads to the right page. Otherwise the message to show. */
  const fail = useCallback((error: unknown) => {
    if (apiErrorCode(error) === "ONBOARDING_AUTH_REQUIRED") toLogin();
    return apiMessage(error);
  }, []);
  const signOut = async () => {
    await api.post("/merchant/onboarding/logout").catch(() => undefined);
    toLogin();
  };
  return (
    <Shell badge="New partner" bar={<button type="button" onClick={() => void signOut()} className={barButton}><LogOut className="size-4" aria-hidden="true" /> <span className="max-sm:sr-only">Sign out</span></button>}>
      <Toaster position="top-center" richColors />
      <main className="mx-auto w-full max-w-lg px-4 py-6">
        <div className={`${CARD} overflow-hidden`}><OnboardingForm base={FORM} who="SELF" fail={fail} /></div>
        <p className={`mt-5 text-center text-xs ${ui.muted}`}>Need help? Write to <a href={`mailto:${SUPPORT_EMAIL}`} className="whitespace-nowrap font-semibold text-emerald-700 hover:underline">{SUPPORT_EMAIL}</a></p>
      </main>
    </Shell>
  );
}
