"use client";

import { ArrowRight, Eye, EyeOff, Loader2, LogOut, ShieldCheck, Store } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Toaster, toast } from "sonner";
import { ui, type Agent } from "../../../components/agent-admin-dialogs";
import { barButton, Shell } from "../../../components/dashboard-ui";
import { CustomerBoard } from "../../../components/customer-board";
import { TicketsButton } from "../../../components/help-tickets";
import { PartnerBoard } from "../../../components/partner-board";
import { api, apiErrorCode, apiMessage } from "../../../lib/api";

// The Super Admin: signs in with the alias and password they have in CGreen's own app (and changes them there). They manage
// every super distributor, distributor and CSP (partner-board.tsx), and see every customer (customer-board.tsx, ?view=customers).

const VIEWS = { partners: "Partners", customers: "Customers" } as const;
type View = keyof typeof VIEWS;

export default function SuperAdminPage() {
  const [phase, setPhase] = useState<"loading" | "login" | "ready" | "off">("loading");
  const [agents, setAgents] = useState<Agent[]>([]);
  const [view, setView] = useState<View>("partners");

  // The view named in the URL (refresh, shared link), and Back/Forward.
  useEffect(() => {
    const sync = () => setView(new URLSearchParams(window.location.search).get("view") === "customers" ? "customers" : "partners");
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const show = (next: View) => {
    if (next === view) return;
    window.history.pushState(null, "", next === "customers" ? "?view=customers" : window.location.pathname);
    setView(next);
  };

  /** Handles an expired admin sign-in (back to the sign-in screen) and returns the message to show. */
  const fail = useCallback((error: unknown) => {
    if (apiErrorCode(error) !== "ADMIN_AUTH_REQUIRED") return apiMessage(error);
    setPhase("login");
    return "Your admin sign-in has ended. Please sign in again.";
  }, []);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ agents: Agent[] }>("/admin/agents");
      setAgents(data.agents);
      setPhase("ready");
      return data.agents;
    } catch (error) {
      const code = apiErrorCode(error);
      if (code === "ADMIN_DISABLED") setPhase("off");
      else if (code === "ADMIN_AUTH_REQUIRED") setPhase("login");
      else { toast.error(apiMessage(error)); setPhase((current) => (current === "loading" ? "login" : current)); }
      return [];
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const logout = async () => {
    await api.post("/admin/logout").catch(() => undefined);
    setAgents([]);
    setPhase("login");
  };

  if (phase !== "ready") {
    return (
      <>
        <Toaster position="top-center" richColors />
        <SignIn phase={phase} onSignedIn={load} />
      </>
    );
  }

  const switcher = (
    <nav aria-label="Show" className="mb-6 inline-flex rounded-xl border border-white/10 bg-white/[0.06] p-1">
      {(Object.keys(VIEWS) as View[]).map((value) => (
        <button
          key={value} type="button" onClick={() => show(value)} aria-current={view === value ? "page" : undefined}
          className={`rounded-lg px-4 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-400/30 ${view === value ? "bg-emerald-400 text-[#04140b]" : "text-white/70 hover:text-white"}`}
        >
          {VIEWS[value]}
        </button>
      ))}
    </nav>
  );

  return (
    <Shell
      badge="Super Admin"
      bar={(
        <>
          <TicketsButton fail={fail} />
          <button type="button" onClick={() => void logout()} className={barButton}>
            <LogOut className="size-4" aria-hidden="true" /> <span className="max-sm:sr-only">Sign out</span>
          </button>
        </>
      )}
    >
      <Toaster position="top-center" richColors />
      {view === "customers" ? <CustomerBoard switcher={switcher} fail={fail} /> : (
        <PartnerBoard
          viewer="ADMIN" base="/admin/agents" agents={agents} load={load} fail={fail} title="Partners" switcher={switcher}
          intro="Everyone who brings customers to Relive. Each level looks after the next one."
        />
      )}
    </Shell>
  );
}

function SignIn({ phase, onSignedIn }: { phase: "loading" | "login" | "off"; onSignedIn: () => Promise<unknown> }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (form: HTMLFormElement) => {
    setBusy(true);
    setError("");
    try {
      const values = new FormData(form);
      await api.post("/admin/login", { alias: values.get("alias"), password: values.get("password") });
      await onSignedIn();
      // Still here (a page that opened has replaced this form): the browser dropped the cookie, or the list didn't load.
      setError("Your alias and password are right, but the page didn't open. Check that your browser allows cookies, then try again.");
      setBusy(false);
    } catch (requestError) {
      setError(apiErrorCode(requestError) === "ADMIN_LOGIN_WRONG" ? "That alias or password isn't right. Check both and try again." : apiMessage(requestError));
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#07130c] px-4 py-10">
      <div className="pointer-events-none absolute -top-40 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl" aria-hidden="true" />
      <div className="relative w-full max-w-sm">
        {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
        <img src="/relive-logo-light.svg" alt="Relive" width={98} height={28} className="mx-auto h-8 w-auto" />
        <div className="mt-8 rounded-2xl bg-white p-6 text-[#0c1a13] shadow-2xl sm:p-7 dark:bg-[#0c1a12] dark:text-white">
          {phase === "loading" ? (
            <div className="flex h-48 items-center justify-center" aria-busy="true" aria-label="Loading">
              <Loader2 className="size-6 animate-spin text-emerald-600" />
            </div>
          ) : phase === "off" ? (
            <div className="py-2 text-center">
              <h1 className="text-lg font-semibold">Sign-in isn&apos;t set up yet</h1>
              <p className={`mt-1.5 text-sm ${ui.muted}`}>
                This server isn&apos;t connected to CGreen&apos;s staff list. Ask a developer to set <code className="rounded bg-[#eef3f0] px-1 py-0.5 text-xs dark:bg-[#16291e]">CGREEN_DB_URL</code>
              </p>
            </div>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
              <span className="grid size-11 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                <ShieldCheck className="size-5" aria-hidden="true" />
              </span>
              <h1 className="mt-4 text-xl font-semibold tracking-tight">Super Admin</h1>
              <p className={`mt-1 text-sm ${ui.muted}`}>Manage super distributors, distributors and CSPs, and see who they bring to Relive.</p>
              <label htmlFor="alias" className="mt-6 block text-sm font-medium">Alias</label>
              <input
                id="alias" name="alias" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={255} required autoFocus
                aria-invalid={error ? true : undefined} aria-describedby={error ? "login-hint login-error" : "login-hint"}
                onChange={() => error && setError("")} className={`${ui.input} mt-1.5`}
              />
              <label htmlFor="password" className="mt-4 block text-sm font-medium">Password</label>
              <div className="relative mt-1.5">
                <input
                  id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" maxLength={200} required
                  aria-invalid={error ? true : undefined} aria-describedby={error ? "login-hint login-error" : "login-hint"}
                  onChange={() => error && setError("")} className={`${ui.input} pr-11`}
                />
                <button type="button" onClick={() => setShow((value) => !value)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-[#5d7367] hover:bg-[#f2f6f4] dark:hover:bg-[#12241a]">
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
              <p id="login-hint" className={`mt-2 text-xs ${ui.muted}`}>The same alias and password you use in the CGreen app.</p>
              {error && <p id="login-error" role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{error}</p>}
              <button type="submit" disabled={busy} className={`${ui.primary} mt-5 h-11 w-full`}>
                {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {busy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          )}
        </div>
        {/* admin.relive.co.in is also the partners' address: a distributor or shop owner who lands here goes on to their own sign-in. */}
        <a
          href="/merchant/login"
          className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/15 text-sm font-semibold text-white transition hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-400/30"
        >
          <Store className="size-4" aria-hidden="true" /> Distributor or CSP? Sign in here <ArrowRight className="size-4" aria-hidden="true" />
        </a>
        <p className="mt-6 text-center text-xs text-white/40">For Relive staff only. Sign-ins are recorded.</p>
      </div>
    </div>
  );
}
