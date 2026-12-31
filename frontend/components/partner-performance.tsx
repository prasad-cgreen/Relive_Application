"use client";

// One partner's numbers: a CSP's own dashboard (/merchant) and a partner's page for whoever manages them
// (partner-detail.tsx). The server sends full customer names and numbers to the Super Admin only; everyone else gets the
// first name and the last 4 digits. The staff-only fields below are only sent to the Super Admin.

import { AlertCircle, BadgeCheck, FileCheck2, Loader2, QrCode, ScanLine, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { formatMobile, plural, ui } from "./agent-admin-dialogs";
import {
  ActivityCard, Choice, CommissionCard, day, dayTime, firstOf, Kpi, Kpis, LINE, ListEnd, matchesSearch, num, pct, Row, SCANS, SearchBox, Section, share, visitorsHint, type CommissionFigures, type Day,
} from "./dashboard-ui";

export type PerformanceQr = {
  id: string; label: string; isDefault: boolean; createdAt: string; scans: number; uniqueScans: number; registrations: number; onboarded: number;
};
// From the customer's credit report: written off if any loan was; NPA if an open loan is 90+ days overdue (or classed
// sub-standard, doubtful or loss); otherwise other (backend: services/bureau.ts).
export type LoanCategory = "WRITE_OFF" | "NPA" | "OTHER";
/** Why a registered customer has no credit report yet, from their latest fetch (backend: services/referral.ts). */
export type NoReportReason =
  | "NO_CREDIT_RECORD" | "REPORT_PAN_MISMATCH" | "REPORT_MOBILE_NOT_LISTED" | "REPORT_IDENTITY_MISMATCH" | "TECHNICAL_ERROR" | "NOT_REQUESTED" | "UNKNOWN";
/** days: the last 30 (Indian time), oldest first, a distributor's for their whole network; null = never scanned, or never signed in. */
export type Activity = { days: Day[]; lastScanAt: string | null; lastSignInAt: string | null };
export type Performance = {
  // mobileVerified: new customers only; returningCustomers were already registered with Relive (never credited).
  totals: {
    scans: number; uniqueScans: number; mobileVerified: number; returningCustomers: number; registrations: number; viaQr: number; onboarded: number;
    onboardedBy: { writeOff: number; npa: number; other: number; unclassified: number }; // unclassified: reports not yet backfilled
  };
  qrCodes: PerformanceQr[];
  recent: {
    registeredAt: string; initial: string; mobileLast4: string; qrLabel: string | null; source: string; status: "REGISTERED" | "COMPLETED";
    category: LoanCategory | null; // null until onboarded
    noReport: { reason: NoReportReason; lastTriedAt: string | null } | null; // null once onboarded
    name: string | null; // "Neha ####", or in full for the Super Admin
    mobile?: string | null; // staff only: the full number
    id?: string; // staff only: opens the customer's page
  }[];
  activity: Activity;
  commission: CommissionFigures | null;
  // Staff only: scans per ~100 m area (top 10), from customers who allowed location; located = scans that had one.
  areas?: { located: number };
  details?: { label: string; value: string }[]; // staff only: the other columns of the uploaded sheet
};

export const CATEGORY: Record<LoanCategory, { label: string; dot: string; tag: string }> = {
  WRITE_OFF: { label: "Write-off", dot: "bg-red-500", tag: "bg-red-50 text-red-800" },
  NPA: { label: "NPA", dot: "bg-amber-500", tag: "bg-amber-50 text-amber-900" },
  OTHER: { label: "Other", dot: "bg-slate-400", tag: "bg-slate-100 text-slate-700" },
};

/** `commission`: that card, worded for who is looking. `beside`: what stands next to the customers. `onCustomer`: opens a customer's page (Super Admin). */
export function PerformanceView({ data, commission, onQr, busyQr, onDelete, qrAction, beside, onCustomer }: {
  data: Performance; commission: { title: string; hint: (uploaded: string) => string; empty: string };
  onQr?: (qr: PerformanceQr) => void; busyQr?: string; onDelete?: (qr: PerformanceQr) => void; qrAction?: React.ReactNode; beside?: React.ReactNode;
  onCustomer?: (id: string) => void;
}) {
  return (
    <>
      <Journey totals={data.totals} days={data.activity.days} />
      <Row>
        <ActivityCard days={data.activity.days} className="lg:col-span-2" />
        <CommissionCard {...commission} commission={data.commission} />
      </Row>
      <Row>
        <QrCodes data={data} busyQr={busyQr} onQr={onQr} onDelete={onDelete} action={qrAction} />
        <LoanStatus totals={data.totals} />
      </Row>
      <Row top>
        <Customers data={data} wide={!beside} onOpen={onCustomer} />
        {beside}
      </Row>
    </>
  );
}

// ─── From scan to onboarded ──────────────────────────────────────────────────

function Journey({ totals, days }: { totals: Performance["totals"]; days: Day[] }) {
  const { scans, uniqueScans, mobileVerified, returningCustomers, registrations, viaQr, onboarded } = totals;
  const typed = registrations - viaQr;
  return (
    <Kpis label="From scan to onboarded, all time">
      <Kpi icon={ScanLine} label="QR scans" value={scans} of={{ part: uniqueScans, whole: scans, words: "new visitors" }} hint={visitorsHint(uniqueScans)} trend={days.map((item) => item.scans)} />
      <Kpi
        icon={UserPlus} label="New sign-ins" value={mobileVerified} of={{ part: mobileVerified, whole: uniqueScans, words: "of visitors" }}
        hint={returningCustomers ? `+ ${plural(returningCustomers, "existing customer")}` : "New to Relive"}
      />
      <Kpi
        icon={FileCheck2} label="Registered" value={registrations} of={{ part: viaQr, whole: uniqueScans, words: "of visitors" }}
        hint={typed > 0 ? `${num(viaQr)} via QR, ${num(typed)} typed the code` : "Completed the PAN step"}
      />
      <Kpi icon={BadgeCheck} label="Onboarded" value={onboarded} of={{ part: onboarded, whole: registrations, words: "of registered" }} hint="Credit report ready" />
    </Kpis>
  );
}

// ─── Onboarded customers by loan status ──────────────────────────────────────

function LoanStatus({ totals }: { totals: Performance["totals"] }) {
  const by = totals.onboardedBy;
  const parts = [
    { ...CATEGORY.WRITE_OFF, value: by.writeOff, hint: "Any loan written off" },
    { ...CATEGORY.NPA, value: by.npa, hint: "An open loan 90+ days overdue" },
    { ...CATEGORY.OTHER, value: by.other, hint: "Neither of these" },
    ...(by.unclassified ? [{ label: "Not classified yet", dot: "bg-[#d8e3dc]", value: by.unclassified, hint: "Onboarded before this was added" }] : []),
  ];
  return (
    <Section title="Loan status" hint="Onboarded customers, from their credit report">
      <div className="mt-5 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
        {totals.onboarded === 0 && <span className="flex-1 bg-[#e6eeea]" />}
        {parts.filter((part) => part.value > 0).map((part) => <span key={part.label} className={part.dot} style={{ flex: `${part.value} 1 0` }} />)}
      </div>
      <dl className="mt-3 divide-y divide-[#eef3f0]">
        {parts.map((part) => (
          <div key={part.label} className="flex items-center justify-between gap-3 py-3">
            <dt className="min-w-0 text-sm">
              <span className="flex items-center gap-2 font-medium"><span className={`size-2.5 shrink-0 rounded-[3px] ${part.dot}`} aria-hidden="true" />{part.label}</span>
              <span className={`block pl-[18px] text-xs ${ui.muted}`}>{part.hint}</span>
            </dt>
            <dd className="shrink-0 text-right">
              <span className="text-lg font-semibold tabular-nums">{num(part.value)}</span>
              <span className={`block text-xs tabular-nums ${ui.muted}`}>{pct(part.value, totals.onboarded)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

// ─── QR codes ────────────────────────────────────────────────────────────────

const TH = "px-2 py-2.5 font-medium sm:px-3";
const TD = "px-2 py-3 sm:px-3";

function QrCodes({ data, busyQr, onQr, onDelete, action }: {
  data: Performance; busyQr?: string; onQr?: (qr: PerformanceQr) => void; onDelete?: (qr: PerformanceQr) => void; action?: React.ReactNode; // onDelete: never the main one
}) {
  const { qrCodes, totals } = data;
  const most = Math.max(1, ...qrCodes.map((qr) => qr.scans));
  const deletedScans = totals.scans - qrCodes.reduce((sum, qr) => sum + qr.scans, 0); // deleted pamphlets keep counting in the totals
  return (
    <Section title={`QR codes (${qrCodes.length})`} hint="Which one brings people in. Typed referral codes count in the totals only." aside={action} className="lg:col-span-2">
      <div className="-mx-3 mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className={`text-xs ${ui.muted}`}>
            <tr className={`border-b ${LINE}`}>
              <th className={TH}>Label</th>
              <th className={`${TH} sm:w-1/4`}>Scans</th>
              <th className={`${TH} text-right`}>Registered</th>
              <th className={`${TH} text-right max-sm:hidden`}>Onboarded</th>
              <th className={`${TH} text-right max-md:hidden`} title="Registered, per unique visitor">Conversion</th>
              {onQr && <th className={TH}><span className="sr-only">QR code</span></th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#eef3f0]">
            {qrCodes.map((qr) => (
              <tr key={qr.id}>
                <td className={`${TD} min-w-28`}>
                  <span className="font-medium">{qr.isDefault ? "Main QR code" : qr.label}</span>
                  <span className={`block text-xs ${ui.muted}`}>Added {day(qr.createdAt)}</span>
                </td>
                <td className={TD}>
                  <span className="flex items-center gap-2">
                    <span className="hidden h-2 flex-1 sm:block" aria-hidden="true">
                      <span className="block h-full rounded-r-[4px]" style={{ width: `${share(qr.scans, most)}%`, background: SCANS }} />
                    </span>
                    <span className="tabular-nums sm:w-10 sm:text-right">{num(qr.scans)}</span>
                  </span>
                </td>
                <td className={`${TD} text-right font-semibold tabular-nums`}>{num(qr.registrations)}</td>
                <td className={`${TD} text-right tabular-nums max-sm:hidden`}>{num(qr.onboarded)}</td>
                <td className={`${TD} text-right tabular-nums max-md:hidden ${ui.muted}`}>{pct(qr.registrations, qr.uniqueScans)}</td>
                {onQr && (
                  <td className={`${TD} whitespace-nowrap text-right`}>
                    <button type="button" disabled={busyQr === qr.id} onClick={() => onQr(qr)} aria-label={`Show ${qr.isDefault ? "the main QR code" : `the QR code ${qr.label}`}`} className={`${ui.secondary} h-8 px-2.5 text-xs`}>
                      {busyQr === qr.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <QrCode className="size-3.5" aria-hidden="true" />} QR
                    </button>
                    {onDelete && qrCodes.length > 1 && (
                      <button
                        type="button" onClick={() => onDelete(qr)} disabled={qr.isDefault} aria-label={`Delete ${qr.label}`} title={qr.isDefault ? "Your main QR code can't be deleted" : "Delete"}
                        className={`${ui.secondary} ml-1.5 h-8 px-2 text-red-600 hover:text-red-700 disabled:invisible max-sm:disabled:hidden`}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {deletedScans > 0 && <p className={`mt-3 text-xs ${ui.muted}`}>{plural(deletedScans, "scan")} from deleted QR codes count in the totals only.</p>}
    </Section>
  );
}

// ─── Customers ───────────────────────────────────────────────────────────────

type CustomerFilter = "ALL" | "REGISTERED" | "COMPLETED";
const CUSTOMER_FILTERS: { value: CustomerFilter; label: string }[] = [{ value: "ALL", label: "All" }, { value: "REGISTERED", label: "Not onboarded" }, { value: "COMPLETED", label: "Onboarded" }];

// Partners get the reason and what the customer can do; the Super Admin also what happened. The report has the same
// labels (backend: services/report.ts).
export const NO_REPORT: Record<NoReportReason, { label: string; happened: string; todo: string }> = {
  NO_CREDIT_RECORD: { label: "No credit record found", happened: "Experian and CRIF have nothing for this name and mobile number.", todo: "They can try the number their bank has." },
  REPORT_PAN_MISMATCH: { label: "PAN didn't match", happened: "The report we got is for a different PAN.", todo: "They should check their name and PAN." },
  REPORT_MOBILE_NOT_LISTED: { label: "Mobile number didn't match", happened: "The report we got doesn't list their number.", todo: "They can try the number their bank has." },
  REPORT_IDENTITY_MISMATCH: { label: "Details didn't match", happened: "The report we got has a different PAN or date of birth.", todo: "They should check their details." },
  TECHNICAL_ERROR: { label: "Technical error", happened: "The credit bureaus didn't respond properly.", todo: "They can try again." },
  NOT_REQUESTED: { label: "Stopped after the PAN step", happened: "No credit bureau has been asked yet.", todo: "They can sign in again and finish." },
  UNKNOWN: { label: "Reason not recorded", happened: "A report came back but wasn't saved.", todo: "They can sign in and try again." },
};

// Column widths of the customer list.
const LOAN = "sm:w-24";
const STEP = "sm:w-24";

/** The newest ten; the search finds the rest. */
function Customers({ data, wide, onOpen }: { data: Performance; wide: boolean; onOpen?: (id: string) => void }) {
  const [filter, setFilter] = useState<CustomerFilter>("ALL");
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false); // of the picked list
  const { recent, totals } = data;
  const found = recent.filter((customer) => matchesSearch(query, customer));
  const matching = (value: CustomerFilter) => found.filter((customer) => value === "ALL" || customer.status === value);
  const shown = firstOf(matching(filter), query, all);
  const full = recent.some((customer) => customer.mobile !== undefined); // the Super Admin: nothing hidden
  return (
    <Section
      title="Customers" className={wide ? "lg:col-span-3" : "lg:col-span-2"}
      hint={`${totals.registrations > recent.length ? `Latest ${recent.length} of ${num(totals.registrations)}. ` : ""}${full ? "Click a name for their score, loans and visits. Only the Super Admin sees this" : "Only their first name and the last 4 digits of their number"}.`}
      aside={recent.length > 0 && <Choice label="Show customers" value={filter} onChange={(value) => { setFilter(value); setAll(false); }} options={CUSTOMER_FILTERS.map((option) => ({ ...option, count: matching(option.value).length }))} />}
    >
      {recent.length > 0 && <SearchBox value={query} onChange={setQuery} placeholder={full ? "Search by name or mobile number" : "Search by first name or mobile number"} label="Search these customers" className="mt-4" />}
      {shown.length === 0 ? (
        <p className={`grid flex-1 place-items-center py-10 text-center text-sm ${ui.muted}`}>{!recent.length ? "No one has registered yet." : query.trim() ? `No customers match “${query.trim()}”.` : "No customers here."}</p>
      ) : (
        // relative: keeps the rows' screen-reader text inside the scroll box, or it stretches the page
        <ul className={`relative mt-3 divide-y divide-[#eef3f0] ${shown.length > 10 ? "max-h-[36rem] overflow-y-auto" : ""}`}>
          <li className={`sticky top-0 z-10 flex gap-3 bg-white py-2 pr-1 text-xs font-medium max-sm:hidden ${ui.muted}`} aria-hidden="true">
            <span className="flex-1">Customer</span><span className={LOAN}>Loan status</span><span className={STEP}>Progress</span>
          </li>
          {shown.map((customer, index) => (
            <li key={`${customer.registeredAt}-${index}`} className="flex items-center gap-3 py-3 pr-1 text-sm">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-800" aria-hidden="true">{customer.initial || "?"}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium tabular-nums">
                  {onOpen && customer.id ? (
                    <button type="button" onClick={() => onOpen(customer.id!)} className="mr-2 text-left text-emerald-700 underline-offset-2 hover:underline max-sm:block">
                      {customer.name ?? "No name saved"}<span className="sr-only"> (open their page)</span>
                    </button>
                  ) : <span className="mr-2 max-sm:block">{customer.name ?? "No name saved"}</span>}
                  <span className={`font-normal whitespace-nowrap ${ui.muted}`}>{customer.mobile ? formatMobile(customer.mobile) : `###### ${customer.mobileLast4}`}</span>
                </p>
                <p className={`truncate text-xs ${ui.muted}`}>
                  {dayTime(customer.registeredAt)} · {customer.source === "QR" ? `via ${customer.qrLabel && customer.qrLabel !== "Default" ? customer.qrLabel : "main QR code"}` : "typed the referral code"}
                </p>
                {customer.noReport && (
                  <p className="mt-1.5 flex items-start gap-1.5 text-xs">
                    <AlertCircle className="mt-px size-3.5 shrink-0 text-[#5d7367]" aria-hidden="true" />
                    <span>
                      <span className="font-semibold">{NO_REPORT[customer.noReport.reason].label}.</span>{" "}
                      <span className={ui.muted}>
                        {full && `${NO_REPORT[customer.noReport.reason].happened} `}{NO_REPORT[customer.noReport.reason].todo}
                        {full && customer.noReport.lastTriedAt && ` Last tried ${dayTime(customer.noReport.lastTriedAt)}.`}
                      </span>
                    </span>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3 max-sm:flex-col max-sm:items-end max-sm:gap-1.5">
                <span className={LOAN}>
                  {customer.category ? (
                    <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${CATEGORY[customer.category].tag}`}><span className="sm:sr-only">Loan: </span>{CATEGORY[customer.category].label}</span>
                  ) : <span className={`max-sm:hidden ${ui.muted}`}><span aria-hidden="true">—</span><span className="sr-only">No loan status yet</span></span>}
                </span>
                <span className={STEP}>
                  <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-medium ${customer.status === "COMPLETED" ? "bg-emerald-50 text-emerald-800" : "bg-[#eef3f0] text-[#5d7367]"}`}>
                    {customer.status === "COMPLETED" ? "Onboarded" : "Registered"}
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ListEnd shown={shown.length} total={matching(filter).length} query={query} onAll={filter === "ALL" ? undefined : () => setAll(true)} className="border-t border-[#eef3f0] pt-4" />
    </Section>
  );
}
