"use client";

// Dialogs for managing partners (partner-board.tsx): add partners (one, or many from a sheet), a QR card and a CSP's
// pamphlet contact number (both also used on the CSP's own page), move, and the deactivate and delete confirmations.
// Phones get bottom sheets, larger screens centred dialogs.

import {
  AGENT_IMPORT_BATCH, adminPasswordSchema, checkSheetRow, COMMISSION_LABELS, commissionMismatches, findAbove, LEVEL_NAME, PARENT_KIND, PARTNER_KINDS, refersCustomers,
  type CheckedRow, type Commission, type CommissionColumn, type CommissionMismatch, type EligibleCustomers, type LevelKind, type ManagerKind, type PartnerKind, type SheetRow,
} from "@relive/shared";
import { AlertCircle, Check, CheckCircle2, Copy, Download, Eye, EyeOff, FileSpreadsheet, Loader2, QrCode, UploadCloud, UserPlus, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState } from "react";
import { toast } from "sonner";
import { api, apiErrorCode } from "../lib/api";
import { readPartnerFile } from "../lib/partner-file";
import { PAMPHLET_DESIGNS, renderPamphlet, type PamphletDesign } from "../lib/pamphlet";
import type { CommissionFigures } from "./dashboard-ui";

export type Kind = PartnerKind;
/** Who is looking: the Super Admin (everyone), or a super distributor or distributor (their own network). */
export type Viewer = "ADMIN" | ManagerKind;
// parentId: who they work under; null = directly under the Super Admin. locked: switched off above the viewer's level.
// commission: their own latest figures (dashboard-ui.tsx).
export type Agent = {
  id: string; name: string; kind: Kind; parentId: string | null; locked: boolean; mobile: string; publicPhone: string | null; active: boolean; status: "ACTIVE" | "INACTIVE" | "ARCHIVED";
  scans: number; uniqueScans: number; referrals: number; viaQr: number; onboarded: number; createdAt: string; archivedAt: string | null;
  commission: CommissionFigures | null;
  eligible?: EligibleCustomers; // Super Admin only: their own customers who count for commission
  person: string | null; city: string | null; // from their onboarding form, when they filled one in
  onboardingId?: string | null; // Super Admin only: opens that form and the documents
};
/** A QR code to show: a partner's default one, or (label) a merchant's pamphlet. contact: printed on a merchant's pamphlets. */
export type AgentQr = { agent: Pick<Agent, "name" | "kind" | "mobile" | "active">; link: string; image: string; label?: string; contact?: string | null };
// A merchant is called a CSP everywhere on screen.
export const KIND_LABEL: Record<Kind, string> = { SUPER_DISTRIBUTOR: "Super distributor", DISTRIBUTOR: "Distributor", MERCHANT: "CSP", AGENT: "Agent" };
/** The same inside a sentence. */
export const kindNoun = (kind: Kind) => LEVEL_NAME[kind];
type ImportResult = { added: number; updated: number; errors: { row: number; message: string }[] };

export const ui = {
  input:
    "h-11 w-full rounded-xl border border-[#d8e3dc] bg-white px-3.5 text-sm text-[#0c1a13] outline-none transition placeholder:text-[#9aaea3] focus:border-emerald-600 focus:ring-4 focus:ring-emerald-600/10 aria-invalid:border-red-400 dark:border-[#1a3526] dark:bg-[#08150f] dark:text-white",
  primary:
    "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-semibold text-white shadow-sm shadow-emerald-900/10 transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-600/25 disabled:pointer-events-none disabled:opacity-60",
  secondary:
    "inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#d8e3dc] bg-white px-4 text-sm font-medium text-[#0c1a13] transition hover:bg-[#f4f8f6] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-600/15 disabled:pointer-events-none disabled:opacity-60 dark:border-[#1a3526] dark:bg-transparent dark:text-white dark:hover:bg-[#12241a]",
  danger:
    "inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 text-sm font-semibold text-white transition hover:bg-red-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-600/25 disabled:pointer-events-none disabled:opacity-60",
  muted: "text-[#5d7367] dark:text-[#8ba295]",
};

export const formatMobile = (mobile: string) => `+91 ${mobile.slice(0, 5)} ${mobile.slice(5)}`;
export const rupees = (amount: number) => `${amount < 0 ? "−" : ""}₹${Math.abs(amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
export const plural = (n: number, word: string) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;

// Templates to download. The Super Admin's has the columns of the company's own sheet ("Relive Import Format"), plus who they
// work under, with one example per level. The example numbers are not real numbers, so a row someone forgets to delete is
// refused instead of added.
const asCsv = (rows: string[][]) => `data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${rows.map((row) => row.join(",")).join("\r\n")}\r\n`)}`;
const TEMPLATE = asCsv([["Name", "Mobile"], ["Sharma Medical (example)", "98765xxxxx"]]);
const ONBOARDING_TEMPLATE = asCsv([
  [
    "Sr No", "User Type", "User Name", "User Mobile No", "User Whats App No", "Email ID", "No of Enquiry", "Commission of Per Enquiry", "Enquiry Commission Generated", "Amount Settled",
    "Settled Amount Commission", "Total Commission", "Commission Paid", "Commission Pending", "Works Under",
  ],
  ["1", "Super Distributor", "Mehta Enterprises (example)", "98765xxxxx"],
  ["2", "Distributor", "Joshi Agencies (example)", "98765xxxxx", "", "", "", "", "", "", "", "", "", "", "Mehta Enterprises"],
  ["3", "CSP", "Sharma Medical (example)", "98765xxxxx", "98765xxxxx", "shop@example.com", "5", "40", "200", "50000", "2000", "2200", "1000", "1200", "Joshi Agencies"],
]);

/** Each dialog reports failures through this: it handles an expired admin sign-in and returns the message to show. */
export type Fail = (error: unknown) => string;

export function Modal({ open, onOpenChange, title, description, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; children: React.ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[#04100a]/55 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-[#0c1a13] shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom-6 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[calc(100%-2rem)] sm:max-w-lg sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:p-6 sm:data-[state=open]:zoom-in-95 sm:data-[state=open]:slide-in-from-bottom-0 dark:bg-[#0c1a12] dark:text-white">
          <div className="mx-auto -mt-1 mb-4 h-1 w-10 rounded-full bg-[#dbe5df] sm:hidden" aria-hidden="true" />
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold tracking-tight">{title}</Dialog.Title>
              <Dialog.Description className={`mt-1 text-sm ${ui.muted}`}>{description}</Dialog.Description>
            </div>
            <Dialog.Close aria-label="Close" className="-mr-1.5 -mt-1 rounded-lg p-1.5 text-[#5d7367] transition hover:bg-[#f2f6f4] hover:text-[#0c1a13] dark:hover:bg-[#12241a] dark:hover:text-white">
              <X className="size-5" />
            </Dialog.Close>
          </div>
          <div className="mt-5">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 px-3 py-2.5 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-300">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {children}
    </p>
  );
}

// ─── Add agents ──────────────────────────────────────────────────────────────

/** A row of the sheet as it will be saved. cells: as typed, sent to the server, which checks it again. */
type PreviewRow = { cells: SheetRow; checked?: CheckedRow; known?: boolean; above?: string; note?: string; error?: string; mismatches?: CommissionMismatch[] };
type Sheet = { name: string; rows: SheetRow[]; kept: string[]; tab?: string };

/** The figures that matter most, in words. Nothing while they are all zero, as in the sheet's empty formulas. */
const commissionLine = (commission: Commission | undefined) => (commission && Object.values(commission).some(Boolean)
  ? [
    commission.enquiries !== undefined && `${commission.enquiries.toLocaleString("en-IN")} ${commission.enquiries === 1 ? "enquiry" : "enquiries"}`,
    commission.total !== undefined && `commission ${rupees(commission.total)}`, commission.paid !== undefined && `paid ${rupees(commission.paid)}`,
    commission.pending !== undefined && `pending ${rupees(commission.pending)}`,
  ].filter(Boolean).join(" · ")
  : "");

/**
 * The sheet's rows as they will be saved, from the top level down, as a row can name someone else in the sheet.
 * `kind` and `parentId`: picked on the page, for the rows that don't say.
 */
function previewRows(rows: SheetRow[], kind: Kind, parentId: string, agents: Agent[]): PreviewRow[] {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const byMobile = new Map(agents.map((agent) => [agent.mobile, agent]));
  const rowOf = new Map<string, number>(); // by number, to find one listed twice
  const people = agents.filter((agent) => agent.status !== "ARCHIVED").map(({ name, mobile, kind: level }) => ({ name, mobile, kind: level }));
  const read = rows.map((cells) => ({ cells, checked: checkSheetRow(cells, kind) }));
  const done = new Map<number, PreviewRow>();
  const managerOf = new Map(agents.map((agent) => [agent.mobile, byId.get(agent.parentId ?? "")?.mobile])); // by number, as it will be after saving
  for (const level of PARTNER_KINDS) {
    const above = PARENT_KIND[level];
    for (const { cells, checked } of read) {
      if ("error" in checked) { done.set(cells.row, { cells, error: checked.error }); continue; }
      if (checked.kind !== level) continue;
      const found = checked.under && above ? findAbove(checked.under, above, people.filter((one) => one.kind === above)) : undefined;
      if (typeof found === "string") { done.set(cells.row, { cells, error: found }); continue; }
      const first = rowOf.get(checked.mobile);
      if (first !== undefined) { done.set(cells.row, { cells, error: `Same mobile number as row ${first}. Keep only one of them` }); continue; }
      rowOf.set(checked.mobile, cells.row);
      const existing = byMobile.get(checked.mobile);
      const picked = level === kind ? byId.get(parentId) : undefined;
      const stays = existing?.kind === level && existing.parentId ? byId.get(existing.parentId) : undefined;
      const over = found?.name ?? picked?.name ?? stays?.name;
      managerOf.set(checked.mobile, (found ?? picked ?? stays)?.mobile);
      const already = people.findIndex((one) => one.mobile === checked.mobile);
      if (already >= 0) people[already] = { name: checked.name, mobile: checked.mobile, kind: level };
      else people.push({ name: checked.name, mobile: checked.mobile, kind: level });
      done.set(cells.row, {
        cells, checked, known: Boolean(existing), above: above && (over ? `under ${over}` : "not under anyone yet"),
        note: existing?.status === "ARCHIVED" ? "Deleted earlier: this brings them back" : existing?.status === "INACTIVE" ? "Switched off: stays off" : undefined,
      });
    }
  }
  // The commission against the policy. A distributor's customers are those of the CSPs under them.
  for (const row of done.values()) {
    const { checked } = row;
    if (!checked?.commission) continue;
    const mine = checked.kind === "DISTRIBUTOR" ? agents.filter((agent) => agent.kind === "MERCHANT" && managerOf.get(agent.mobile) === checked.mobile) : agents.filter((agent) => agent.mobile === checked.mobile);
    const count = (key: keyof EligibleCustomers) => mine.reduce((sum, agent) => sum + (agent.eligible?.[key] ?? 0), 0);
    row.mismatches = commissionMismatches(checked.kind!, checked.commission, { offer: count("offer"), other: count("other") });
  }
  return rows.map(({ row }) => done.get(row)!);
}

const sheetFigure = (column: CommissionColumn, value: number) => (column === "enquiries" ? value.toLocaleString("en-IN") : rupees(value));

/** A row's cells with the policy's amounts in place of the sheet's, where the policy gives one amount. */
const byPolicy = ({ cells, mismatches = [] }: PreviewRow): SheetRow => ({
  ...cells, commission: { ...cells.commission, ...Object.fromEntries(mismatches.flatMap(({ column, policy }) => (policy === null ? [] : [[column, String(policy)]]))) },
});

/** Rows in the order and size the server takes them: top level first, and small enough for one request. */
function batches(rows: PreviewRow[]) {
  const sorted = rows.filter((row) => row.checked).sort((a, b) => PARTNER_KINDS.indexOf(a.checked!.kind!) - PARTNER_KINDS.indexOf(b.checked!.kind!));
  const all: SheetRow[][] = [[]];
  let size = 0;
  for (const { cells, checked } of sorted) {
    const row = { ...cells, ...(checked!.details.length && { details: checked!.details }) }; // details without full Aadhaar numbers
    const bytes = new Blob([JSON.stringify(row)]).size;
    if (size + bytes > 24_000 || all.at(-1)!.length === AGENT_IMPORT_BATCH) { all.push([]); size = 0; }
    all.at(-1)!.push(row);
    size += bytes;
  }
  return all.filter((batch) => batch.length);
}

/** What each level does, in a few words. */
export const LEVEL_DOES: Record<LevelKind, string> = {
  SUPER_DISTRIBUTOR: "Looks after distributors", DISTRIBUTOR: "Looks after CSPs", MERCHANT: "A shop with a QR code that brings in customers",
};
const NAME_HINT: Record<LevelKind, string> = { SUPER_DISTRIBUTOR: "e.g. Mehta Enterprises, Mumbai", DISTRIBUTOR: "e.g. Joshi Agencies, Thane", MERCHANT: "e.g. Sharma Medical, Andheri" };

/**
 * One partner by hand, or many from a sheet (`tab`). `base`: the API these partners live at. `kinds`: the levels this viewer
 * may add. `start`: what the page was showing; with a parentId (a distributor's page) there is nothing left to choose. The
 * Super Admin's sheet can also give each partner's level, who they work under, their commission figures and any other
 * details, all kept as they are; a distributor's gives names and numbers.
 */
export function AddAgentsDialog({ tab, base, viewer, kinds, agents, start, onClose, onAdded, onImported, fail }: {
  tab: "one" | "csv"; base: string; viewer: Viewer; kinds: readonly LevelKind[]; agents: Agent[]; start: { kind: LevelKind; parentId?: string };
  onClose: () => void; onAdded: (agentId: string) => void; onImported: () => void; fail: Fail;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<Sheet | null>(null);
  const [usePolicy, setUsePolicy] = useState(false); // save the policy's commission where the sheet's is different
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [kind, setKind] = useState<LevelKind>(start.kind); // for one, or for every row of a CSV
  const [parentId, setParentId] = useState(start.parentId ?? "");
  const noun = kindNoun(kind);
  const parentKind = PARENT_KIND[kind];
  // Someone one level below the viewer works under the viewer: nothing to choose.
  const choosesParent = parentKind !== undefined && parentKind !== viewer;
  const parents = choosesParent ? parentsFor(kind, agents) : [];
  const parentMissing = choosesParent && viewer !== "ADMIN" && !parentId;
  const place = { kind, parentId: choosesParent && parentId ? parentId : undefined };

  const addOne = async (form: HTMLFormElement) => {
    const values = new FormData(form);
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post<{ id: string }>(base, {
        name: values.get("name"), mobile: values.get("mobile"), ...place, publicPhone: values.get("publicPhone") || undefined,
      });
      const name = String(values.get("name")).trim();
      toast.success(refersCustomers(kind) ? `${name} is ready. Here's their QR code.` : `${name} is ready. They can sign in at ${signInAddress()}`);
      onAdded(data.id);
    } catch (requestError) {
      setError(fail(requestError));
    } finally {
      setBusy(false);
    }
  };

  const full = viewer === "ADMIN";
  const readFile = async (picked: File | undefined) => {
    if (!picked) return;
    setError("");
    setResult(null);
    setFile(null);
    setUsePolicy(false);
    const read = await readPartnerFile(picked);
    if ("problem" in read) { setError(read.problem); return; }
    setFile({ name: picked.name, ...read, ...(!full && { rows: read.rows.map(({ row, name, mobile }) => ({ row, name, mobile })), kept: [] }) });
  };

  // The rows are checked in the browser first (same rules as the server), so problems show before anything is saved.
  const rows = file ? previewRows(file.rows, kind, place.parentId ?? "", agents) : [];
  const valid = rows.filter((row) => row.checked);
  const invalid = rows.filter((row) => row.error);
  const mismatched = rows.filter((row) => row.mismatches?.length);
  const correctable = mismatched.filter((row) => row.mismatches!.some(({ policy }) => policy !== null)).length;
  const saves = valid.every((row) => !row.known) ? "Add" : valid.every((row) => row.known) ? "Update" : "Save";
  // With a full sheet, the level and "works under" picked here are only for the rows that don't name a level themselves.
  const unnamed = file?.rows.filter((row) => !row.level).length ?? 0;
  const asksLevel = !start.parentId && !result && (tab === "one" || !full || unnamed > 0);
  const over = start.parentId && agents.find((agent) => agent.id === start.parentId)?.name;
  // "3 distributors" when the whole sheet is one level, else "3 partners".
  const sheetNoun = valid.every((row) => row.checked!.kind === valid[0]!.checked!.kind) ? kindNoun(valid[0]?.checked!.kind ?? kind) : "partner";

  const importRows = async () => {
    setBusy(true);
    setError("");
    try {
      const total: ImportResult = { added: 0, updated: 0, errors: [] };
      for (const batch of batches(usePolicy ? rows.map((row) => (row.mismatches?.length ? { ...row, cells: byPolicy(row) } : row)) : rows)) {
        const { data } = await api.post<ImportResult>(`${base}/import`, { ...place, rows: batch });
        total.added += data.added;
        total.updated += data.updated;
        total.errors.push(...data.errors);
      }
      total.errors.push(...invalid.map(({ cells, error }) => ({ row: cells.row, message: error! })));
      total.errors.sort((a, b) => a.row - b.row);
      setResult(total);
      onImported();
      if (total.added || total.updated) toast.success(total.added ? `${plural(total.added, sheetNoun)} added` : `${plural(total.updated, sheetNoun)} updated`);
    } catch (requestError) {
      setError(fail(requestError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open onOpenChange={(open) => !open && onClose()}
      title={tab === "csv" ? "Upload sheet" : kinds.length > 1 && !start.parentId ? "Add a partner" : `Add a ${noun}`}
      description={tab === "csv" ? "Add many partners at once. You check every row before anything is saved."
        : `${over ? `They will work under ${over}. ` : ""}They sign in at ${signInAddress()} with their mobile number.`}
    >
      {asksLevel && kinds.length > 1 && (
        <fieldset className="mb-4">
          <legend className="text-sm font-medium">
            {tab === "one" ? "Who are you adding?" : full ? `${plural(unnamed, "row")} ${unnamed === 1 ? "doesn't" : "don't"} say who they are. Add them as` : "Everyone in this sheet is a"}
          </legend>
          <div role="radiogroup" className="mt-2 grid gap-2 sm:auto-cols-fr sm:grid-flow-col">
            {kinds.map((value) => (
              <button
                key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => { setKind(value); setParentId(""); setError(""); }}
                className={`flex flex-col rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-600/15 ${
                  kind === value ? "border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600" : "border-[#d8e3dc] hover:border-emerald-400"
                }`}
              >
                <span className="block text-sm font-semibold">{KIND_LABEL[value]}</span>
                <span className={`mt-0.5 block text-xs ${ui.muted}`}>{LEVEL_DOES[value]}</span>
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {asksLevel && choosesParent && (
        <div className="mb-4">
          <ParentSelect
            id="agent-parent" value={parentId} onChange={setParentId} parents={parents} agents={agents}
            none={viewer === "ADMIN" ? "No one yet: directly under Relive" : `Choose a ${kindNoun(parentKind)}`}
          />
          {viewer !== "ADMIN" && parents.length === 0 && <p className={`mt-1.5 text-xs ${ui.muted}`}>You have no {kindNoun(parentKind)}s yet. Add one first.</p>}
        </div>
      )}
      {tab === "one" ? (
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void addOne(event.currentTarget); }}>
          <div>
            <label htmlFor="agent-name" className="text-sm font-medium">{kind === "MERCHANT" ? "Shop name" : "Name or business name"}</label>
            <input
              id="agent-name" name="name" required minLength={2} maxLength={80} autoComplete="off" autoFocus
              placeholder={NAME_HINT[kind]} className={`${ui.input} mt-1.5`}
            />
          </div>
          <div>
            <label htmlFor="agent-mobile" className="text-sm font-medium">Mobile number</label>
            <div className="mt-1.5 flex rounded-xl focus-within:ring-4 focus-within:ring-emerald-600/10">
              <span className="inline-flex items-center rounded-l-xl border border-r-0 border-[#d8e3dc] bg-[#f4f8f6] px-3 text-sm text-[#5d7367] dark:border-[#1a3526] dark:bg-[#12241a] dark:text-[#8ba295]">+91</span>
              <input
                id="agent-mobile" name="mobile" required inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} autoComplete="off"
                title="10-digit mobile number" placeholder="98765 00001" className={`${ui.input} rounded-l-none focus:ring-0`}
              />
            </div>
            <p className={`mt-1.5 text-xs ${ui.muted}`}>
              Private: customers never see it.{viewer === "ADMIN" && " If the number is already here, that partner is updated."}
            </p>
          </div>
          {kind === "MERCHANT" && <PhoneField id="agent-contact" name="publicPhone" label="Contact number on pamphlets (optional)" hint={CONTACT_HINT} />}
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} className={ui.secondary}>Cancel</button>
            <button type="submit" disabled={busy || parentMissing} className={ui.primary}>
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : refersCustomers(kind) ? <QrCode className="size-4" aria-hidden="true" /> : <UserPlus className="size-4" aria-hidden="true" />}
              {busy ? "Adding…" : refersCustomers(kind) ? "Add and create QR code" : `Add ${noun}`}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {result ? (
            <>
              <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden="true" />
                <div className="text-sm">
                  <p className="font-semibold text-emerald-900 dark:text-emerald-200">
                    {[result.added > 0 && `${plural(result.added, sheetNoun)} added`, result.updated > 0 && `${plural(result.updated, sheetNoun)} updated`].filter(Boolean).join(", ") || "Nothing added"}
                  </p>
                  <p className="mt-0.5 text-emerald-800/80 dark:text-emerald-300/80">Their profiles are in the list. They can sign in at {signInAddress()}</p>
                </div>
              </div>
              {result.errors.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm dark:border-amber-900/50 dark:bg-amber-950/30">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">{plural(result.errors.length, "row")} skipped. Fix them in the file and upload it again:</p>
                  <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-amber-900/90 dark:text-amber-200/90">
                    {result.errors.map((rowError) => <li key={rowError.row}>Row {rowError.row}: {rowError.message}</li>)}
                  </ul>
                </div>
              )}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => { setResult(null); setFile(null); }} className={ui.secondary}>Upload another file</button>
                <button type="button" onClick={onClose} className={ui.primary}>Done</button>
              </div>
            </>
          ) : file ? (
            <>
              <div className="flex items-center gap-3 rounded-xl border border-[#e1e9e4] p-3 dark:border-[#1a3526]">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                  <FileSpreadsheet className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{file.name}</p>
                  <p className={`text-xs ${ui.muted}`}>
                    <span className="font-medium text-emerald-700 dark:text-emerald-400">{plural(valid.length, sheetNoun)} ready</span>
                    {invalid.length > 0 && <span className="text-red-700 dark:text-red-400"> · {plural(invalid.length, "row")} to fix</span>}
                    {file.tab && <span> · only the tab “{file.tab}” is read</span>}
                  </p>
                </div>
                <button type="button" onClick={() => setFile(null)} className="rounded-lg px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40">Change</button>
              </div>

              <div className="max-h-64 overflow-y-auto rounded-xl border border-[#e1e9e4] dark:border-[#1a3526]">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 bg-[#f6f8f7] text-xs text-[#5d7367] dark:bg-[#08150f] dark:text-[#8ba295]">
                    <tr><th className="px-3 py-2 font-medium">Row</th><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Mobile</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef3f0] dark:divide-[#16291e]">
                    {rows.map(({ cells, checked, above, note, mismatches, error: problem }) => (
                      <tr key={cells.row} className={problem ? "bg-red-50/60 dark:bg-red-950/20" : ""}>
                        <td className={`px-3 py-2 align-top tabular-nums ${ui.muted}`}>{cells.row}</td>
                        <td className="px-3 py-2 align-top">
                          <span className="block break-words">{cells.name || <span className={ui.muted}>—</span>}</span>
                          {problem && <span className="mt-0.5 flex items-start gap-1 text-xs text-red-700 dark:text-red-400"><AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />{problem}</span>}
                          {full && checked && (
                            <span className={`mt-0.5 block text-xs ${ui.muted}`}>
                              {KIND_LABEL[checked.kind!]}{above && `, ${above}`}
                              {note && <span className="block font-medium text-amber-800 dark:text-amber-300">{note}</span>}
                              {commissionLine(checked.commission) && <span className="block tabular-nums">{commissionLine(checked.commission)}</span>}
                              {mismatches && mismatches.length > 0 && (
                                <span className="my-1.5 block rounded-lg bg-amber-50 px-2.5 py-2 text-amber-950">
                                  <span className="block font-semibold">Not what the commission policy gives</span>
                                  {mismatches.map(({ column, sheet, policy, why }) => (
                                    <span key={column} className="mt-1 block tabular-nums">
                                      {COMMISSION_LABELS[column]}: {policy === null ? <>{sheetFigure(column, sheet)}, should be {why}</> : (
                                        <><s className="opacity-70"><span className="sr-only">in the sheet </span>{sheetFigure(column, sheet)}</s> <span className="sr-only">by the policy </span><strong>{sheetFigure(column, policy)}</strong> <span className="opacity-80">({why})</span></>
                                      )}
                                    </span>
                                  ))}
                                </span>
                              )}
                              {checked.details.length > 0 && <span className="block break-words">{checked.details.map(({ label, value }) => `${label}: ${value}`).join(" · ")}</span>}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 align-top tabular-nums">
                          {!checked ? cells.mobile || <span className={ui.muted}>—</span> : (
                            <span className="inline-flex items-center gap-1.5">{formatMobile(checked.mobile)}<Check className="size-3.5 text-emerald-600" aria-label="OK" /></span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {file.kept.length > 0 && <p className={`text-xs ${ui.muted}`}>Also kept on their profiles, for the Super Admin only: {file.kept.join(", ")}.</p>}
              {mismatched.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-950">
                  <p><strong>{plural(mismatched.length, "row")}</strong> {mismatched.length === 1 ? "has" : "have"} a commission that isn&apos;t what the policy gives. See the yellow notes above.</p>
                  {correctable > 0 && (
                    <label className="mt-2 flex cursor-pointer items-start gap-2.5 font-medium">
                      <input type="checkbox" checked={usePolicy} onChange={(event) => setUsePolicy(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-emerald-700" />
                      Save the policy&apos;s amounts instead of the sheet&apos;s
                    </label>
                  )}
                </div>
              )}
              {invalid.length > 0 && valid.length > 0 && <p className={`text-xs ${ui.muted}`}>Rows marked in red are skipped. The rest are saved now.</p>}
              {error && <ErrorText>{error}</ErrorText>}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button type="button" onClick={onClose} className={ui.secondary}>Cancel</button>
                <button type="button" disabled={busy || valid.length === 0 || parentMissing} onClick={() => void importRows()} className={ui.primary}>
                  {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  {busy ? "Saving…" : valid.length ? `${saves} ${plural(valid.length, sheetNoun)}` : "No rows to add"}
                </button>
              </div>
            </>
          ) : (
            <>
              <label
                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => { event.preventDefault(); setDragging(false); void readFile(event.dataTransfer.files[0]); }}
                className={`flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed px-6 py-9 text-center transition focus-within:ring-4 focus-within:ring-emerald-600/15 ${
                  dragging ? "border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30" : "border-[#d0ddd5] hover:border-emerald-400 hover:bg-[#f6faf8] dark:border-[#1f3a2b] dark:hover:bg-[#0f2017]"
                }`}
              >
                <span className="grid size-12 place-items-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                  <UploadCloud className="size-6" aria-hidden="true" />
                </span>
                <span className="mt-3 text-sm font-semibold">Drop your Excel or CSV file here, or <span className="text-emerald-700 underline underline-offset-2 dark:text-emerald-400">choose one</span></span>
                <span className={`mt-1 text-xs ${ui.muted}`}>
                  {full ? "The sheet itself says who each person is: super distributor, distributor or CSP." : "Two columns: name and mobile number."}
                </span>
                <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={(event) => { void readFile(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} />
              </label>
              {error && <ErrorText>{error}</ErrorText>}
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[#f6f8f7] px-3.5 py-3 text-sm dark:bg-[#08150f]">
                <span className={ui.muted}>Don&apos;t have the sheet yet?</span>
                <a href={full ? ONBOARDING_TEMPLATE : TEMPLATE} download={full ? "relive-onboarding-template.csv" : `relive-${noun.replace(" ", "-")}s-template.csv`} className="inline-flex items-center gap-1.5 font-medium text-emerald-700 hover:underline dark:text-emerald-400">
                  <Download className="size-4" aria-hidden="true" /> Download an example
                </a>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

/** Where partners sign in, on the address this page is open at. */
const signInAddress = () => `${window.location.host}/merchant/login`;

// ─── Who they work under ─────────────────────────────────────────────────────

/** The partners someone of this level can work under. */
const parentsFor = (kind: Kind, agents: Agent[]) =>
  agents.filter((agent) => agent.kind === PARENT_KIND[kind] && agent.status !== "ARCHIVED").sort((a, b) => a.name.localeCompare(b.name));

function ParentSelect({ id, value, onChange, parents, agents, none }: {
  id: string; value: string; onChange: (id: string) => void; parents: Agent[]; agents: Agent[]; none: string; // none: what choosing nobody means
}) {
  const above = (parent: Agent) => agents.find((agent) => agent.id === parent.parentId)?.name;
  return (
    <>
      <label htmlFor={id} className="text-sm font-medium">Works under</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={`${ui.input} mt-1.5`}>
        <option value="">{none}</option>
        {parents.map((parent) => (
          <option key={parent.id} value={parent.id}>{parent.name}{above(parent) ? ` (under ${above(parent)})` : ""}{parent.active ? "" : " (switched off)"}</option>
        ))}
      </select>
    </>
  );
}

/** Super Admin only: puts a distributor or CSP under someone else. `save` returns the message to show if it fails. */
export function MoveDialog({ agent, agents, onClose, save }: { agent: Agent; agents: Agent[]; onClose: () => void; save: (parentId: string | null) => Promise<string | null> }) {
  const [parentId, setParentId] = useState(agent.parentId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parents = parentsFor(agent.kind, agents);
  const submit = async () => {
    setBusy(true);
    setError("");
    const failed = await save(parentId || null);
    setBusy(false);
    if (failed) setError(failed);
  };
  return (
    <Modal
      open onOpenChange={(open) => !open && onClose()} title={`Move ${agent.name}`}
      description={`Whoever they work under manages them and sees all their numbers, past ones too.${agent.kind === "DISTRIBUTOR" ? " Their CSPs move with them." : ""}`}
    >
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div>
          <ParentSelect id="move-parent" value={parentId} onChange={setParentId} parents={parents} agents={agents} none="No one: directly under Relive" />
          {parents.length === 0 && <p className={`mt-1.5 text-xs ${ui.muted}`}>There are no {kindNoun(PARENT_KIND[agent.kind]!)}s yet. Add one first.</p>}
        </div>
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className={ui.secondary}>Cancel</button>
          <button type="submit" disabled={busy || parentId === (agent.parentId ?? "")} className={ui.primary}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {busy ? "Moving…" : "Move"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── QR code and posters ─────────────────────────────────────────────────────

/** The preview's second line: an agent's referral code; for a merchant only the pamphlet's label (never their number). */
const cardLine = ({ agent, label }: AgentQr) =>
  agent.kind === "MERCHANT" ? (label && label !== "Default" ? label : "") : `Referral code  ${formatMobile(agent.mobile)}`;
const saveAs = (href: string, name: string) => Object.assign(document.createElement("a"), { href, download: name }).click();
const fileBase = ({ agent, label }: AgentQr) =>
  // English letters and digits only (a name in Hindi drops out of the file name).
  `${agent.name}-${agent.kind === "MERCHANT" ? label ?? "main" : agent.mobile.slice(-4)}`.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");

export function QrDialog({ qr, onClose }: { qr: AgentQr; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(""); // the design being drawn
  const { agent } = qr;
  const title = agent.kind === "MERCHANT" && qr.label && qr.label !== "Default" ? `${agent.name}: ${qr.label}` : `${agent.name}'s QR code`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(qr.link);
      setCopied(true);
      toast.success("Referral link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the link and copy it instead.");
    }
  };

  const contact = qr.contact ? formatMobile(qr.contact) : "";
  // The number on the posters: an agent's own (their referral code); a merchant's public contact number, if they set one.
  const phone = agent.kind === "AGENT" ? agent.mobile : qr.contact ?? "";
  const download = async (design: PamphletDesign) => {
    setSaving(design.id);
    const data = { qr: qr.image, name: agent.name, phone: phone && `${phone.slice(0, 5)} ${phone.slice(5)}` };
    try { saveAs(await renderPamphlet(design, data), `${fileBase(qr)}-${design.id}.jpg`); }
    catch { toast.error("Couldn't create it. Download the QR code instead."); }
    finally { setSaving(""); }
  };

  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={title} description={`Scanning it opens Relive's sign-up with ${agent.name} filled in and locked as the referrer.`}>
      <div className="rounded-2xl border border-[#e1e9e4] bg-gradient-to-b from-[#f3f8f5] to-white p-5 text-center dark:border-[#1a3526] dark:from-[#0f2017] dark:to-[#0c1a12]">
        {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
        <img src={qr.image} alt={`QR code for ${agent.name}`} className="mx-auto size-52 rounded-xl bg-white p-2 shadow-sm ring-1 ring-black/5 sm:size-56" />
        <p className="mt-4 font-semibold">{agent.name}</p>
        {cardLine(qr) && <p className={`text-sm tabular-nums ${ui.muted}`}>{cardLine(qr)}</p>}
        {contact && <p className="text-sm font-medium tabular-nums text-emerald-700 dark:text-emerald-400">Contact {contact}</p>}
        {!agent.active && (
          <p className="mx-auto mt-3 max-w-xs rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            This {kindNoun(agent.kind)} is switched off. Switch them on before sharing this code.
          </p>
        )}
      </div>

      <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#e1e9e4] p-1.5 pl-3 dark:border-[#1a3526]">
        <span className={`min-w-0 flex-1 truncate text-xs ${ui.muted}`} title={qr.link}>{qr.link}</span>
        <button type="button" onClick={() => void copy()} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#eef3f0] px-3 text-xs font-semibold text-[#0c1a13] transition hover:bg-[#e2ebe6] dark:bg-[#16291e] dark:text-white">
          {copied ? <Check className="size-3.5 text-emerald-600" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {PAMPHLET_DESIGNS.map((design) => (
          <button key={design.id} type="button" disabled={Boolean(saving)} onClick={() => void download(design)} className={ui.primary}>
            {saving === design.id ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
            {design.button}
          </button>
        ))}
        <button type="button" onClick={() => saveAs(qr.image, `${fileBase(qr)}-QR.png`)} className={`${ui.secondary} sm:col-span-2`}>
          <QrCode className="size-4" aria-hidden="true" /> QR code only
        </button>
      </div>
      <p className={`mt-2 text-center text-xs ${ui.muted}`}>
        {agent.kind === "AGENT"
          ? "The posters print the name and mobile number (their referral code): ready to print or share on WhatsApp."
          : contact
            ? "The posters print the shop name and contact number: ready to print or share on WhatsApp."
            : "The posters print the shop name only. No contact number is set, so none is printed, and the “call the number below” line is left out."}
      </p>
    </Modal>
  );
}

// ─── Pamphlet contact number ─────────────────────────────────────────────────

const CONTACT_HINT = "Printed on their QR pamphlets for customers to call. Leave it blank to print none.";

function PhoneField({ id, name, label, hint, defaultValue }: { id: string; name: string; label: string; hint: string; defaultValue?: string }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <div className="mt-1.5 flex rounded-xl focus-within:ring-4 focus-within:ring-emerald-600/10">
        <span className="inline-flex items-center rounded-l-xl border border-r-0 border-[#d8e3dc] bg-[#f4f8f6] px-3 text-sm text-[#5d7367] dark:border-[#1a3526] dark:bg-[#12241a] dark:text-[#8ba295]">+91</span>
        <input
          id={id} name={name} inputMode="numeric" pattern="[6-9][0-9]{9}" maxLength={10} autoComplete="off" defaultValue={defaultValue}
          title="10-digit mobile number" placeholder="98765 00001" aria-describedby={`${id}-hint`} className={`${ui.input} rounded-l-none focus:ring-0`}
        />
      </div>
      <p id={`${id}-hint`} className={`mt-1.5 text-xs ${ui.muted}`}>{hint}</p>
    </div>
  );
}

/**
 * Sets or removes the contact number printed on a merchant's pamphlets: by staff (admin page) or the merchant. `save`
 * sends it (null removes it) and returns the message to show if it fails.
 */
export function ContactDialog({ name, current, onClose, save, self = false }: {
  name: string; current: string | null; onClose: () => void; save: (publicPhone: string | null) => Promise<string | null>; self?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (publicPhone: string | null) => {
    setBusy(true);
    setError("");
    const failed = await save(publicPhone);
    setBusy(false);
    if (failed) return setError(failed);
    toast.success(publicPhone ? "Contact number saved. New pamphlets will show it." : "Contact number removed. New pamphlets won't show one.");
    onClose();
  };
  return (
    <Modal
      open onOpenChange={(open) => !open && onClose()} title="Contact number on pamphlets"
      description={`${self ? "Your" : `${name}'s`} QR pamphlets can show a number customers can call. ${self ? "Your sign-in number stays private" : "Their sign-in number stays private"}: it's never shown or printed.`}
    >
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(String(new FormData(event.currentTarget).get("publicPhone")) || null); }}>
        <PhoneField id="contact" name="publicPhone" label="Contact number" hint={CONTACT_HINT} defaultValue={current ?? ""} />
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className={ui.secondary}>Cancel</button>
          {current && <button type="button" disabled={busy} onClick={() => void submit(null)} className={ui.secondary}>Remove number</button>}
          <button type="submit" disabled={busy} className={ui.primary}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Change password ─────────────────────────────────────────────────────────

export function ChangePasswordDialog({ onClose, fail }: { onClose: () => void; fail: Fail }) {
  const [show, setShow] = useState({ current: false, next: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (form: HTMLFormElement) => {
    const values = new FormData(form);
    const next = String(values.get("next"));
    const checked = adminPasswordSchema.safeParse(next);
    if (!checked.success) return setError(`New password: ${checked.error.issues[0]?.message ?? "not allowed"}`);
    if (next !== values.get("confirm")) return setError("The new passwords don't match");
    setBusy(true);
    setError("");
    try {
      await api.post("/admin/password", { current: values.get("current"), next });
      toast.success("Password changed. Anyone else signed in will need the new one.");
      onClose();
    } catch (requestError) {
      setError(apiErrorCode(requestError) === "ADMIN_CURRENT_PASSWORD_WRONG" ? "Your current password isn't right" : fail(requestError));
    } finally {
      setBusy(false);
    }
  };

  // The eye shows current and new; the confirm field stays hidden and is only checked against new.
  const field = (id: "current" | "next" | "confirm", label: string, hint?: string) => {
    const revealable = id !== "confirm";
    const visible = revealable && show[id];
    return (
      <div>
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        <div className="relative mt-1.5">
          <input
            id={id} name={id} type={visible ? "text" : "password"} required maxLength={200} autoFocus={id === "current"}
            autoComplete={id === "current" ? "current-password" : "new-password"} minLength={id === "current" ? undefined : 8}
            onChange={() => error && setError("")} className={`${ui.input} ${revealable ? "pr-11" : ""}`}
          />
          {revealable && (
            <button
              type="button" onClick={() => setShow((value) => ({ ...value, [id]: !value[id] }))}
              aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible}
              className={`absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl ${ui.muted} hover:text-[#0c1a13] dark:hover:text-white`}
            >
              {visible ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          )}
        </div>
        {hint && <p className={`mt-1.5 text-xs ${ui.muted}`}>{hint}</p>}
      </div>
    );
  };

  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title="Change the admin password" description="Everyone uses this one password. After you change it, anyone else signed in has to sign in again with the new one.">
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
        {field("current", "Current password")}
        {field("next", "New password", "At least 8 characters. A short sentence is easy to remember and hard to guess.")}
        {field("confirm", "New password again")}
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className={ui.secondary}>Cancel</button>
          <button type="submit" disabled={busy} className={ui.primary}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {busy ? "Saving…" : "Change password"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Delete ──────────────────────────────────────────────────────────────────

/** `team`: the partners working under them, who have to go elsewhere first. */
export function DeleteDialog({ agent, team, onClose, onConfirm, onDeactivate }: {
  agent: Agent; team: number; onClose: () => void; onConfirm: () => Promise<void>; onDeactivate: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const history = agent.referrals > 0 || agent.scans > 0;
  const noun = kindNoun(agent.kind);
  if (team > 0) {
    return (
      <Modal
        open onOpenChange={(open) => !open && onClose()} title={`${agent.name} can't be deleted yet`}
        description={`${plural(team, "partner")} ${team === 1 ? "works" : "work"} under them. Move or delete ${team === 1 ? "that one" : "those"} first. To stop only this ${noun}, switch off them instead.`}
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {agent.active && <button type="button" onClick={onDeactivate} className={ui.secondary}>Switch off instead</button>}
          <button type="button" onClick={onClose} className={ui.primary}>Close</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal
      open onOpenChange={(open) => !open && onClose()} title={`Delete ${agent.name}?`}
      description={refersCustomers(agent.kind)
        ? `Their QR codes and referral code stop working${agent.kind === "MERCHANT" ? " and they can't sign in" : ""}. The customers they brought in keep their accounts.`
        : "They can't sign in any more."}
    >
      {history && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            {agent.name} has <strong>{plural(agent.scans, "scan")}</strong> and <strong>{plural(agent.referrals, "registered customer")}</strong>. These
            stay in the numbers, and you can still find them under Deleted. Adding their number again brings them back.
            {agent.active ? " To pause them for now, switch them off instead." : ""}
          </p>
        </div>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className={ui.secondary}>Cancel</button>
        {history && agent.active && (
          <button type="button" onClick={onDeactivate} className={ui.secondary}>Switch off instead</button>
        )}
        <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }} className={ui.danger}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} {history ? `Archive ${noun}` : `Delete ${noun}`}
        </button>
      </div>
    </Modal>
  );
}

// ─── Deactivate ──────────────────────────────────────────────────────────────

export function DeactivateDialog({ agent, onClose, onConfirm }: { agent: Agent; onClose: () => void; onConfirm: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open onOpenChange={(open) => !open && onClose()} title={`Switch off ${agent.name}?`}
      description={refersCustomers(agent.kind)
        ? `Their number and QR codes stop bringing in customers${agent.kind === "MERCHANT" ? ", and they're signed out" : ""}. Their past numbers stay, and you can switch them on again at any time.`
        : "They're signed out and can't manage anyone. The partners under them keep working. You can switch them on again at any time."}
    >
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className={ui.secondary}>Keep active</button>
        <button type="button" disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }} className={ui.danger}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden="true" />} Switch off
        </button>
      </div>
    </Modal>
  );
}
