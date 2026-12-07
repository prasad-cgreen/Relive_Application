"use client";

import { PAMPHLET_LIMIT, pamphletSchema } from "@relive/shared";
import { Loader2, LogOut, Phone, Plus } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Toaster, toast } from "sonner";
import { ContactDialog, formatMobile, Modal, plural, QrDialog, ui, type AgentQr } from "../../components/agent-admin-dialogs";
import { PerformanceView, type Performance, type PerformanceQr } from "../../components/partner-performance";
import { api, apiErrorCode, apiMessage } from "../../lib/api";

// A merchant's own dashboard: their scans, sign-ups and onboarded customers (masked by the server), and their QR
// pamphlets: one per place they put it ("Counter", "Flyer"), to see which brings people in. Everything here is scoped
// to the signed-in merchant by the server; nothing in the page decides whose data it is.

type Me = { name: string; mobileLast4: string; publicPhone: string | null }; // publicPhone: printed on their pamphlets
const CARD = "rounded-2xl border border-[#e1e9e4] bg-white p-4 shadow-xs sm:p-6 dark:border-[#162a1f] dark:bg-[#0c1a12]";
const toLogin = () => window.location.replace("/merchant/login");

export default function MerchantDashboard() {
  const [me, setMe] = useState<Me | null>(null);
  const [data, setData] = useState<Performance | null>(null);
  const [qr, setQr] = useState<AgentQr | null>(null);
  const [busyQr, setBusyQr] = useState("");
  const [label, setLabel] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [editingContact, setEditingContact] = useState(false);
  const [deleting, setDeleting] = useState<PerformanceQr | null>(null);

  /** Signed out (or deactivated) on any call: back to sign-in. Otherwise the message to show. */
  const fail = useCallback((requestError: unknown) => {
    if (apiErrorCode(requestError) === "MERCHANT_AUTH_REQUIRED") toLogin();
    return apiMessage(requestError);
  }, []);

  const load = useCallback(async () => {
    try { setData((await api.get<Performance>("/merchant/performance")).data); }
    catch (requestError) { toast.error(fail(requestError)); }
  }, [fail]);

  useEffect(() => {
    api.get<{ authenticated: boolean } & Partial<Me>>("/merchant/session")
      .then(({ data: session }) => {
        if (!session.authenticated) return toLogin();
        setMe({ name: session.name ?? "", mobileLast4: session.mobileLast4 ?? "", publicPhone: session.publicPhone ?? null });
        void load();
      })
      .catch(() => toast.error("Unable to reach Relive. Check your connection and refresh."));
  }, [load]);

  const showQr = async (pamphlet: { id: string }) => {
    if (!me) return;
    setBusyQr(pamphlet.id);
    try {
      const { data: code } = await api.get<{ label: string; link: string; image: string; contact: string | null }>(`/merchant/pamphlets/${pamphlet.id}/qr`);
      setQr({ agent: { name: me.name, kind: "MERCHANT", mobile: "", active: true }, ...code });
    } catch (requestError) { toast.error(fail(requestError)); }
    finally { setBusyQr(""); }
  };

  const addPamphlet = async (event: FormEvent) => {
    event.preventDefault();
    const checked = pamphletSchema.safeParse({ label });
    if (!checked.success) return setError(checked.error.issues[0]?.message ?? "Check the label");
    setAdding(true);
    setError("");
    try {
      const { data: created } = await api.post<{ id: string; label: string }>("/merchant/pamphlets", checked.data);
      setLabel("");
      toast.success(`QR code "${created.label}" is ready`);
      await Promise.all([load(), showQr(created)]);
    } catch (requestError) {
      setError(fail(requestError));
    } finally {
      setAdding(false);
    }
  };

  const deletePamphlet = async (pamphlet: PerformanceQr) => {
    try {
      await api.delete(`/merchant/pamphlets/${pamphlet.id}`);
      setDeleting(null);
      toast.success(`QR code "${pamphlet.label}" deleted`);
      await load();
    } catch (requestError) { toast.error(fail(requestError)); }
  };

  const saveContact = async (publicPhone: string | null) => {
    try {
      await api.put("/merchant/contact", { publicPhone });
      setMe((current) => current && { ...current, publicPhone });
      return null;
    } catch (requestError) { return fail(requestError); }
  };

  const logout = async () => {
    await api.post("/merchant/auth/logout").catch(() => undefined);
    toLogin();
  };

  if (!me || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f8f7] dark:bg-[#070e0a]" aria-busy="true" aria-label="Loading">
        <Toaster position="top-center" richColors />
        <Loader2 className="size-6 animate-spin text-emerald-600" />
      </div>
    );
  }

  const atLimit = data.qrCodes.length >= PAMPHLET_LIMIT;
  return (
    <div className="min-h-screen bg-[#f6f8f7] text-[#0c1a13] dark:bg-[#070e0a] dark:text-[#f0fdf4]">
      <Toaster position="top-center" richColors />
      <header className="sticky top-0 z-30 bg-[#07130c] text-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
            <img src="/relive-logo-light.svg" alt="Relive" width={98} height={28} className="h-6 w-auto sm:h-7" />
            <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">Merchant</span>
          </div>
          <button type="button" onClick={() => void logout()} className="inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm text-white/70 transition hover:bg-white/[0.07] hover:text-white">
            <LogOut className="size-4" aria-hidden="true" /> <span className="max-sm:sr-only">Sign out</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{me.name}</h1>
          <p className={`mt-1 text-sm ${ui.muted}`}>
            People who scan your QR codes and sign up. A scan becomes a sign-up when they complete the PAN step, and onboarded once their credit report is ready.
          </p>
        </div>

        <section className={CARD} aria-label="New QR code">
          <h2 className="font-semibold">Make a QR code for a new place</h2>
          <p className={`mt-1 text-sm ${ui.muted}`}>Give each pamphlet a label for where it goes, so you can see which one brings people in.</p>
          <form onSubmit={(event) => void addPamphlet(event)} className="mt-4 flex flex-col gap-2 sm:flex-row">
            <label htmlFor="label" className="sr-only">Label</label>
            <input
              id="label" value={label} maxLength={40} placeholder='e.g. "Counter", "Flyer", "Andheri branch"' disabled={atLimit}
              onChange={(event) => { setLabel(event.target.value); setError(""); }}
              aria-invalid={error ? true : undefined} aria-describedby={error ? "label-error" : undefined} className={`${ui.input} flex-1`}
            />
            <button type="submit" disabled={adding || atLimit} className={`${ui.primary} h-11`}>
              {adding ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />} Create QR code
            </button>
          </form>
          {error && <p id="label-error" role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{error}</p>}
          {atLimit && <p className={`mt-2 text-sm ${ui.muted}`}>You have the most QR codes allowed ({PAMPHLET_LIMIT}).</p>}
        </section>

        <section className={`${CARD} flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between`} aria-label="Contact number on your pamphlets">
          <div>
            <h2 className="font-semibold">Contact number on your pamphlets</h2>
            <p className={`mt-1 text-sm ${ui.muted}`}>
              {me.publicPhone
                ? <>Customers see <span className="font-medium tabular-nums text-[#0c1a13] dark:text-white">{formatMobile(me.publicPhone)}</span> on your pamphlets.</>
                : "None: your pamphlets don't show a number."}{" "}
              The number you sign in with is never shown.
            </p>
          </div>
          <button type="button" onClick={() => setEditingContact(true)} className={`${ui.secondary} shrink-0`}>
            <Phone className="size-4" aria-hidden="true" /> {me.publicPhone ? "Change" : "Add a number"}
          </button>
        </section>

        <section className={CARD} aria-label="Your numbers">
          <PerformanceView data={data} onQr={(pamphlet) => void showQr(pamphlet)} busyQr={busyQr} onDelete={setDeleting} />
        </section>

        <p className={`text-xs ${ui.muted}`}>Customers are shown by first initial and the last 4 digits of their number only.</p>
      </main>

      {qr && <QrDialog qr={qr} onClose={() => setQr(null)} />}
      {deleting && <DeletePamphletDialog pamphlet={deleting} onClose={() => setDeleting(null)} onConfirm={() => deletePamphlet(deleting)} />}
      {editingContact && <ContactDialog self name={me.name} current={me.publicPhone} onClose={() => setEditingContact(false)} save={saveContact} />}
    </div>
  );
}

function DeletePamphletDialog({ pamphlet, onClose, onConfirm }: { pamphlet: PerformanceQr; onClose: () => void; onConfirm: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open onOpenChange={(open) => !open && onClose()} title={`Delete "${pamphlet.label}"?`}
      description="It leaves your list and you can use its label again. Copies already printed keep working: their scans count on your Main QR code."
    >
      {pamphlet.scans > 0 && (
        <p className={`mb-4 text-sm ${ui.muted}`}>
          Its {plural(pamphlet.scans, "scan")} and {plural(pamphlet.registrations, "sign-up")} so far stay in your totals.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className={ui.secondary}>Keep it</button>
        <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }} className={ui.danger}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Delete QR code
        </button>
      </div>
    </Modal>
  );
}
