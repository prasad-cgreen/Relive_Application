"use client";

import { PAMPHLET_LIMIT, pamphletSchema, refersCustomers, type PartnerKind } from "@relive/shared";
import { Loader2, LogOut, Plus, QrCode } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Toaster, toast } from "sonner";
import { ContactDialog, formatMobile, KIND_LABEL, Modal, plural, QrDialog, ui, type AgentQr } from "../../components/agent-admin-dialogs";
import { barButton, Content, Hero, initials, onDark, Shell } from "../../components/dashboard-ui";
import { DownloadReport } from "../../components/download-report";
import { Fact } from "../../components/partner-detail";
import { HelpButton } from "../../components/help-tickets";
import { PerformanceView, type Performance, type PerformanceQr } from "../../components/partner-performance";
import { api, apiErrorCode, apiMessage } from "../../lib/api";
import { partnerHome } from "../../lib/partner-home";

// A CSP's (kind MERCHANT) or agent's own dashboard: their scans, sign-ups and onboarded customers (masked by the server), their
// commission as the Super Admin's sheet has it, and their QR pamphlets: one per place they put it ("Counter", "Flyer"), to see which brings people in. Everything here is scoped
// to the signed-in merchant by the server; nothing in the page decides whose data it is.

type Me = { name: string; kind: PartnerKind; mobileLast4: string; publicPhone: string | null }; // publicPhone: printed on a CSP's pamphlets. An agent's have their own number, their referral code
const toLogin = () => window.location.replace("/merchant/login");

export default function MerchantDashboard() {
  const [me, setMe] = useState<Me | null>(null);
  const [data, setData] = useState<Performance | null>(null);
  const [qr, setQr] = useState<AgentQr | null>(null);
  const [busyQr, setBusyQr] = useState("");
  const [label, setLabel] = useState("");
  const [naming, setNaming] = useState(false); // a new QR code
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
    api.get<{ authenticated: boolean; kind?: PartnerKind } & Partial<Me>>("/merchant/session")
      .then(({ data: session }) => {
        if (!session.authenticated) return toLogin();
        if (!session.kind) return toLogin();
        if (!refersCustomers(session.kind)) return window.location.replace(partnerHome(session.kind));
        setMe({ name: session.name ?? "", kind: session.kind, mobileLast4: session.mobileLast4 ?? "", publicPhone: session.publicPhone ?? null });
        void load();
      })
      .catch(() => toast.error("Unable to reach Relive. Check your connection and refresh."));
  }, [load]);

  const showQr = async (pamphlet: { id: string }) => {
    if (!me) return;
    setBusyQr(pamphlet.id);
    try {
      const { data: code } = await api.get<{ label: string; link: string; image: string; contact: string | null; mobile?: string }>(`/merchant/pamphlets/${pamphlet.id}/qr`);
      setQr({ agent: { name: me.name, kind: me.kind, mobile: code.mobile ?? "", active: true }, ...code });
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
      setNaming(false);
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
      <div className="flex min-h-screen items-center justify-center bg-[#f3f6f4]" aria-busy="true" aria-label="Loading">
        <Toaster position="top-center" richColors />
        <Loader2 className="size-6 animate-spin text-emerald-600" />
      </div>
    );
  }

  const main = data.qrCodes.find((code) => code.isDefault);
  const atLimit = data.qrCodes.length >= PAMPHLET_LIMIT;
  return (
    <Shell
      badge={KIND_LABEL[me.kind]}
      bar={(
        <>
          <HelpButton kind={me.kind} fail={fail} />
          <button type="button" onClick={() => void logout()} className={barButton}>
            <LogOut className="size-4" aria-hidden="true" /> <span className="max-sm:sr-only">Sign out</span>
          </button>
        </>
      )}
    >
      <Toaster position="top-center" richColors />
      <Hero
        avatar={<span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-emerald-400 text-lg font-semibold text-[#04140b] sm:size-16 sm:text-xl" aria-hidden="true">{initials(me.name)}</span>}
        title={me.name}
        below={(
          <p className="mt-1.5 max-w-xl text-sm text-white/65">
            People who scan your QR codes and sign up. They count as registered once they complete the PAN step, and onboarded once their credit report is ready.
          </p>
        )}
        actions={(
          <>
            <DownloadReport csp path="/merchant/report" fail={fail} />
            {main && (
              <button type="button" disabled={busyQr === main.id} onClick={() => void showQr(main)} className={onDark.primary}>
                {busyQr === main.id ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <QrCode className="size-4" aria-hidden="true" />} Show my QR code
              </button>
            )}
          </>
        )}
      >
        <dl className="mt-6 flex flex-wrap gap-x-12 gap-y-4 border-t border-white/10 pt-5 text-sm">
          {me.kind === "MERCHANT" && <Fact label="Number on your pamphlets">
            {me.publicPhone ? formatMobile(me.publicPhone) : "None"}
            <button type="button" onClick={() => setEditingContact(true)} className="ml-2 rounded-md px-1.5 py-0.5 text-emerald-300 underline-offset-2 transition hover:bg-white/10 hover:underline">{me.publicPhone ? "Change" : "Add a number"}</button>
          </Fact>}
          <Fact label={me.kind === "MERCHANT" ? "Sign-in number (private)" : "Your number, also your referral code"}>•••••• {me.mobileLast4}</Fact>
        </dl>
      </Hero>

      <Content>
        <PerformanceView
          data={data} onQr={(pamphlet) => void showQr(pamphlet)} busyQr={busyQr} onDelete={setDeleting}
          commission={{ title: "Your commission", hint: (uploaded) => `Updated by Relive on ${uploaded}`, empty: "Relive adds your enquiries, settlements and payments here." }}
          qrAction={(
            <button type="button" disabled={atLimit} title={atLimit ? `You have the most QR codes allowed (${PAMPHLET_LIMIT})` : undefined} onClick={() => { setLabel(""); setError(""); setNaming(true); }} className={ui.primary}>
              <Plus className="size-4" aria-hidden="true" /> New QR code
            </button>
          )}
        />
      </Content>

      {naming && (
        <Modal open onOpenChange={(open) => !open && setNaming(false)} title="Make a QR code for a new place" description="Give each pamphlet a label for where it goes, so you can see which one brings people in.">
          <form onSubmit={(event) => void addPamphlet(event)}>
            <label htmlFor="label" className="text-sm font-medium">Label</label>
            <input
              id="label" value={label} maxLength={40} autoFocus autoComplete="off" placeholder='e.g. "Counter", "Flyer", "Andheri branch"'
              onChange={(event) => { setLabel(event.target.value); setError(""); }}
              aria-invalid={error ? true : undefined} aria-describedby={error ? "label-error" : undefined} className={`${ui.input} mt-1.5`}
            />
            {error && <p id="label-error" role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setNaming(false)} className={ui.secondary}>Cancel</button>
              <button type="submit" disabled={adding} className={ui.primary}>
                {adding ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />} Create QR code
              </button>
            </div>
          </form>
        </Modal>
      )}
      {qr && <QrDialog qr={qr} onClose={() => setQr(null)} />}
      {deleting && <DeletePamphletDialog pamphlet={deleting} onClose={() => setDeleting(null)} onConfirm={() => deletePamphlet(deleting)} />}
      {editingContact && <ContactDialog self name={me.name} current={me.publicPhone} onClose={() => setEditingContact(false)} save={saveContact} />}
    </Shell>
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
