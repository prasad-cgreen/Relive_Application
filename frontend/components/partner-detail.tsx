"use client";

// One agent's or merchant's own page in the admin (app/admin/agents, ?partner=<id>). It holds everything the merchant
// sees on /merchant, plus what only staff may see: each customer's loan status, where scans happen, activity by day and
// their last sign-in. Customers come masked from the server (first letter of the name, last 4 digits), here too.

import { AlertCircle, Archive, ArrowLeft, BadgeCheck, ExternalLink, FileCheck2, Loader2, MapPin, Pencil, QrCode, RotateCw, ScanLine, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../lib/api";
import { formatMobile, KIND_LABEL, plural, ui, type Agent, type Fail } from "./agent-admin-dialogs";
import { CATEGORY, day, pct, type Activity, type NoReportReason, type Performance, type PerformanceQr } from "./partner-performance";

export const CARD = "rounded-2xl border border-[#e1e9e4] bg-white shadow-xs dark:border-[#162a1f] dark:bg-[#0c1a12]";
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("");

const SCANS = "#2a78d6"; // with REGISTERED: told apart by colour-blind readers too
const REGISTERED = "#059669";
const LINE = "border-[#eef3f0]";
const num = (value: number) => value.toLocaleString("en-IN");
const share = (part: number, whole: number) => (whole ? Math.min(100, (part / whole) * 100) : 0); // a bar's width
const dayTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
/** "2026-12-23" (a day in India) as "23 Dec", whatever this computer's timezone. */
const shortDay = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export function PartnerDetail({ agent, actions, busyQr, onBack, onQr, onContact, fail }: {
  agent: Agent; actions: React.ReactNode; busyQr: string; onBack: () => void; onQr: (qr: PerformanceQr) => void; onContact: () => void; fail: Fail;
}) {
  const [data, setData] = useState<Performance | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    api.get<Performance>(`/admin/agents/${agent.id}/performance`)
      .then((response) => setData(response.data))
      .catch((requestError) => setError(fail(requestError)));
  }, [agent.id, attempt, fail]);

  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className={`inline-flex items-center gap-1.5 rounded-lg text-sm font-medium ${ui.muted} transition hover:text-[#0c1a13]`}>
        <ArrowLeft className="size-4" aria-hidden="true" /> All agents and merchants
      </button>
      <Profile agent={agent} activity={data?.activity} actions={actions} onContact={onContact} />
      {data ? (
        <>
          <Journey agent={agent} totals={data.totals} />
          <div className="grid gap-5 lg:grid-cols-3">
            {data.activity && <ActivityChart days={data.activity.days} />}
            <LoanStatus totals={data.totals} />
          </div>
          <QrCodes data={data} busyQr={busyQr} onQr={agent.status === "ARCHIVED" ? undefined : onQr} />
          <div className="grid items-start gap-5 lg:grid-cols-3">
            <Customers data={data} />
            {data.areas && <Areas agentId={agent.id} areas={data.areas} scans={data.totals.scans} />}
          </div>
        </>
      ) : error ? (
        <div className={`${CARD} flex flex-col items-center px-6 py-14 text-center`} role="alert">
          <p className="font-medium">Couldn&apos;t load {agent.name}&apos;s numbers</p>
          <p className={`mt-1 max-w-sm text-sm ${ui.muted}`}>{error}</p>
          <button type="button" onClick={() => { setError(""); setAttempt(attempt + 1); }} className={`${ui.secondary} mt-4`}><RotateCw className="size-4" aria-hidden="true" /> Try again</button>
        </div>
      ) : (
        <div className="space-y-5" aria-busy="true" aria-label="Loading">
          <div className="h-40 animate-pulse rounded-2xl bg-[#e9f0ec]" />
          <div className="grid gap-5 lg:grid-cols-3"><div className="h-72 animate-pulse rounded-2xl bg-[#e9f0ec] lg:col-span-2" /><div className="h-72 animate-pulse rounded-2xl bg-[#e9f0ec]" /></div>
        </div>
      )}
    </div>
  );
}

function Section({ title, hint, aside, className = "", children }: { title: string; hint?: string; aside?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={`${CARD} relative flex min-w-0 flex-col p-4 sm:p-6 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="font-semibold tracking-tight">{title}</h2>
          {hint && <p className={`mt-0.5 text-xs ${ui.muted}`}>{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

// ─── Who they are ────────────────────────────────────────────────────────────

function Profile({ agent, activity, actions, onContact }: { agent: Agent; activity?: Activity; actions: React.ReactNode; onContact: () => void }) {
  const merchant = agent.kind === "MERCHANT";
  const when = (iso: string | null | undefined) => (activity ? (iso ? dayTime(iso) : "Never") : "…");
  return (
    <section aria-label="Profile" className={`${CARD} overflow-hidden`}>
      <div className="flex flex-col gap-5 bg-gradient-to-br from-emerald-50 via-white to-white p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex min-w-0 items-center gap-4">
          <span className={`grid size-14 shrink-0 place-items-center rounded-2xl text-lg font-semibold sm:size-16 sm:text-xl ${agent.active ? "bg-emerald-700 text-white" : "bg-[#dfe8e3] text-[#5d7367]"}`} aria-hidden="true">
            {initials(agent.name)}
          </span>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight break-words sm:text-2xl">{agent.name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[#eef3f0] px-2.5 py-1 text-xs font-medium text-[#3d5247]">{KIND_LABEL[agent.kind]}</span>
              <Status status={agent.status} />
            </div>
          </div>
        </div>
        <div className="shrink-0">{actions}</div>
      </div>
      <dl className={`grid grid-cols-2 gap-x-4 gap-y-4 border-t ${LINE} p-5 text-sm sm:px-6 ${merchant ? "lg:grid-cols-5" : "lg:grid-cols-3"}`}>
        <Fact label={merchant ? "Sign-in number (private)" : "Mobile (referral code)"}>{formatMobile(agent.mobile)}</Fact>
        {merchant && (
          <Fact label="Number on pamphlets">
            {agent.publicPhone ? formatMobile(agent.publicPhone) : <span className={ui.muted}>None</span>}
            {agent.status !== "ARCHIVED" && (
              <button type="button" onClick={onContact} aria-label="Change the number on pamphlets" className="ml-1.5 inline-grid size-6 place-items-center rounded-md align-middle text-emerald-700 transition hover:bg-emerald-50">
                <Pencil className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </Fact>
        )}
        {merchant && <Fact label="Last signed in">{when(activity?.lastSignInAt)}</Fact>}
        <Fact label="Last QR scan">{when(activity?.lastScanAt)}</Fact>
        <Fact label={agent.archivedAt ? "Archived" : "Added"}>{day(agent.archivedAt ?? agent.createdAt)}</Fact>
      </dl>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className={`text-xs ${ui.muted}`}>{label}</dt>
      <dd className="mt-1 font-medium tabular-nums">{children}</dd>
    </div>
  );
}

export function Status({ status }: { status: Agent["status"] }) {
  if (status === "ARCHIVED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-[#b9c8bf] px-2.5 py-1 text-xs font-medium text-[#5d7367] dark:border-[#2a4a38] dark:text-[#8ba295]">
        <Archive className="size-3" aria-hidden="true" /> Archived
      </span>
    );
  }
  return status === "ACTIVE" ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
      <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" /> Active
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef3f0] px-2.5 py-1 text-xs font-medium text-[#5d7367] dark:bg-[#16291e] dark:text-[#8ba295]">
      <span className="size-1.5 rounded-full bg-[#9aaea3]" aria-hidden="true" /> Inactive
    </span>
  );
}

// ─── From scan to onboarded ──────────────────────────────────────────────────

function Journey({ agent, totals }: { agent: Agent; totals: Performance["totals"] }) {
  const typed = totals.registrations - agent.viaQr;
  const steps = [
    { icon: ScanLine, label: "QR scans", value: totals.scans, part: totals.uniqueScans, whole: totals.scans, of: "unique", hint: plural(totals.uniqueScans, "unique visitor") },
    {
      icon: UserPlus, label: "New sign-ins", value: totals.mobileVerified, part: totals.mobileVerified, whole: totals.uniqueScans, of: "of visitors",
      hint: totals.returningCustomers ? `+ ${plural(totals.returningCustomers, "existing customer")}` : "New to Relive",
    },
    {
      icon: FileCheck2, label: "Registered", value: totals.registrations, part: agent.viaQr, whole: totals.uniqueScans, of: "of visitors",
      hint: typed > 0 ? `${num(agent.viaQr)} via QR, ${num(typed)} typed the code` : "Completed the PAN step",
    },
    { icon: BadgeCheck, label: "Onboarded", value: totals.onboarded, part: totals.onboarded, whole: totals.registrations, of: "of registered", hint: "Credit report ready" },
  ];
  return (
    <section aria-label="From scan to onboarded, all time" className={`${CARD} overflow-hidden`}>
      <ol className="grid grid-cols-2 lg:grid-cols-4">
        {steps.map(({ icon: Icon, label, value, part, whole, of, hint }, index) => (
          <li key={label} className={`min-w-0 p-4 sm:p-6 ${LINE} ${index % 2 ? "border-l" : index ? "lg:border-l" : ""} ${index > 1 ? "border-t lg:border-t-0" : ""}`}>
            <p className={`flex items-center gap-2 text-sm font-medium ${ui.muted}`}>
              <Icon className="size-4 shrink-0 text-emerald-700" aria-hidden="true" /> {label}
            </p>
            <p className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{num(value)}</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-emerald-100" aria-hidden="true">
              <div className="h-full rounded-full bg-emerald-600" style={{ width: `${share(part, whole)}%` }} />
            </div>
            <p className="mt-2 text-xs font-medium">{whole ? `${pct(part, whole)} ${of}` : "—"}</p>
            <p className={`mt-0.5 text-xs ${ui.muted}`}>{hint}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ─── Last 30 days ────────────────────────────────────────────────────────────

function ActivityChart({ days }: { days: Activity["days"] }) {
  const sum = (key: "scans" | "registrations") => days.reduce((total, item) => total + item[key], 0);
  const scans = sum("scans");
  const registrations = sum("registrations");
  const tick = { fontSize: 11, fill: "#5d7367" };
  return (
    <Section
      title="Last 30 days" hint="Per day, Indian time" className="lg:col-span-2"
      aside={(
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <Key color={SCANS} label="Scans" value={scans} />
          <Key color={REGISTERED} label="Registered" value={registrations} />
        </ul>
      )}
    >
      {scans + registrations === 0 ? (
        <p className={`grid min-h-56 flex-1 place-items-center text-center text-sm ${ui.muted}`}>No scans or registrations in the last 30 days.</p>
      ) : (
        <>
          <div className="relative mt-4 min-h-56 flex-1" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%" className="absolute inset-0">
              <BarChart data={days} barGap={2} barCategoryGap="15%" margin={{ top: 4, right: 4, bottom: 0, left: 0 }} accessibilityLayer={false}>
                <CartesianGrid vertical={false} stroke="#eef3f0" />
                <XAxis dataKey="day" tickFormatter={shortDay} tick={tick} tickLine={false} axisLine={{ stroke: "#d8e3dc" }} minTickGap={24} />
                <YAxis allowDecimals={false} width={28} tick={tick} tickLine={false} axisLine={false} />
                <Tooltip content={<DayTooltip />} cursor={{ fill: "#0c1a13", fillOpacity: 0.05 }} isAnimationActive={false} />
                <Bar dataKey="scans" fill={SCANS} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
                <Bar dataKey="registrations" fill={REGISTERED} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {/* The same numbers for screen readers. */}
          <table className="sr-only">
            <caption>Scans and registrations per day, days with any</caption>
            <thead><tr><th>Day</th><th>Scans</th><th>Registered</th></tr></thead>
            <tbody>
              {days.filter((item) => item.scans || item.registrations).map((item) => <tr key={item.day}><td>{shortDay(item.day)}</td><td>{item.scans}</td><td>{item.registrations}</td></tr>)}
            </tbody>
          </table>
        </>
      )}
    </Section>
  );
}

function Key({ color, label, value }: { color: string; label: string; value: number }) {
  return (
    <li className="flex items-center gap-1.5">
      <span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden="true" />
      <span className={ui.muted}>{label}</span> <span className="font-semibold tabular-nums">{num(value)}</span>
    </li>
  );
}

function DayTooltip({ active, payload }: { active?: boolean; payload?: readonly { payload?: Activity["days"][number] }[] }) {
  const item = active ? payload?.[0]?.payload : undefined;
  if (!item) return null;
  return (
    <div className="rounded-xl border border-[#e1e9e4] bg-white px-3 py-2 text-xs shadow-lg">
      <p className={`mb-1 ${ui.muted}`}>{shortDay(item.day)}</p>
      <ul className="space-y-0.5"><Key color={SCANS} label="Scans" value={item.scans} /><Key color={REGISTERED} label="Registered" value={item.registrations} /></ul>
    </div>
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
        {totals.onboarded === 0 && <span className="flex-1 bg-[#eef3f0]" />}
        {parts.filter((part) => part.value > 0).map((part) => <span key={part.label} className={part.dot} style={{ flexGrow: part.value }} />)}
      </div>
      <dl className="mt-4 divide-y divide-[#eef3f0]">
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

const TH = "px-3 py-2.5 font-medium";
const TD = "px-3 py-3";

function QrCodes({ data, busyQr, onQr }: { data: Performance; busyQr: string; onQr?: (qr: PerformanceQr) => void }) {
  const { qrCodes, totals } = data;
  const most = Math.max(1, ...qrCodes.map((qr) => qr.scans));
  const deletedScans = totals.scans - qrCodes.reduce((sum, qr) => sum + qr.scans, 0); // deleted pamphlets keep counting in the totals
  return (
    <Section title={`QR codes (${qrCodes.length})`} hint="Which one brings people in. Typed referral codes count in the totals only.">
      <div className="-mx-3 mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className={`text-xs ${ui.muted}`}>
            <tr className={`border-b ${LINE}`}>
              <th className={TH}>Label</th>
              <th className={`${TH} sm:w-1/3`}>Scans</th>
              <th className={`${TH} text-right max-sm:hidden`}>Unique</th>
              <th className={`${TH} text-right`}>Registered</th>
              <th className={`${TH} text-right max-sm:hidden`}>Onboarded</th>
              <th className={`${TH} text-right max-md:hidden`} title="Registered, per unique scan">Conversion</th>
              {onQr && <th className={TH}><span className="sr-only">QR code</span></th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#eef3f0]">
            {qrCodes.map((qr) => (
              <tr key={qr.id}>
                <td className={TD}>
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
                <td className={`${TD} text-right tabular-nums max-sm:hidden`}>{num(qr.uniqueScans)}</td>
                <td className={`${TD} text-right font-semibold tabular-nums`}>{num(qr.registrations)}</td>
                <td className={`${TD} text-right tabular-nums max-sm:hidden`}>{num(qr.onboarded)}</td>
                <td className={`${TD} text-right tabular-nums max-md:hidden ${ui.muted}`}>{pct(qr.registrations, qr.uniqueScans)}</td>
                {onQr && (
                  <td className={`${TD} text-right`}>
                    <button type="button" disabled={busyQr === qr.id} onClick={() => onQr(qr)} aria-label={`Show ${qr.isDefault ? "the main QR code" : `the QR code ${qr.label}`}`} className={`${ui.secondary} h-8 px-2.5 text-xs`}>
                      {busyQr === qr.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <QrCode className="size-3.5" aria-hidden="true" />} QR
                    </button>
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

const NO_REPORT: Record<NoReportReason, { label: string; detail: string }> = {
  NO_CREDIT_RECORD: { label: "No credit record found", detail: "Experian and CRIF have nothing for this name and mobile number. They can try the number their bank has." },
  REPORT_PAN_MISMATCH: { label: "PAN didn't match", detail: "The report we got is for a different PAN. They should check their name and PAN." },
  REPORT_MOBILE_NOT_LISTED: { label: "Mobile number didn't match", detail: "The report we got doesn't list their number. They can try the number their bank has." },
  REPORT_IDENTITY_MISMATCH: { label: "Details didn't match", detail: "The report we got has a different PAN or date of birth. They should check their details." },
  TECHNICAL_ERROR: { label: "Technical error", detail: "The credit bureaus didn't respond properly. They can try again." },
  NOT_REQUESTED: { label: "Report not requested", detail: "No credit bureau has been asked since the PAN step." },
  UNKNOWN: { label: "Reason not recorded", detail: "A report came back but wasn't saved." },
};

function Customers({ data }: { data: Performance }) {
  const [filter, setFilter] = useState<CustomerFilter>("ALL");
  const { recent, totals } = data;
  const matching = (value: CustomerFilter) => recent.filter((customer) => value === "ALL" || customer.status === value);
  const shown = matching(filter);
  return (
    <Section
      title="Customers" className="lg:col-span-2"
      hint={totals.registrations > recent.length ? `Latest ${recent.length} of ${num(totals.registrations)}. Names and numbers are masked.` : "Names and numbers are masked."}
      aside={recent.length > 0 && (
        <div role="radiogroup" aria-label="Show customers" className="flex rounded-xl bg-[#eef3f0] p-1">
          {CUSTOMER_FILTERS.map(({ value, label }) => (
            <button
              key={value} type="button" role="radio" aria-checked={filter === value} onClick={() => setFilter(value)}
              className={`whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${filter === value ? "bg-white text-[#0c1a13] shadow-sm" : "text-[#5d7367] hover:text-[#0c1a13]"}`}
            >
              {label} <span className="tabular-nums opacity-60">{matching(value).length}</span>
            </button>
          ))}
        </div>
      )}
    >
      {shown.length === 0 ? (
        <p className={`py-10 text-center text-sm ${ui.muted}`}>{recent.length ? "No customers here." : "No one has registered yet."}</p>
      ) : (
        // relative: keeps the rows' screen-reader text inside the scroll box, or it stretches the page
        <ul className="relative mt-3 max-h-[34rem] divide-y divide-[#eef3f0] overflow-y-auto">
          {shown.map((customer, index) => (
            <li key={`${customer.registeredAt}-${index}`} className="flex items-center gap-3 py-3 pr-1 text-sm">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-800" aria-hidden="true">{customer.initial || "?"}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium tabular-nums"><span className="sr-only">{customer.initial} </span>•••• {customer.mobileLast4}</p>
                <p className={`truncate text-xs ${ui.muted}`}>
                  {dayTime(customer.registeredAt)} · {customer.source === "QR" ? `via ${customer.qrLabel && customer.qrLabel !== "Default" ? customer.qrLabel : "main QR code"}` : "typed the referral code"}
                </p>
                {customer.noReport && (
                  <p className="mt-1.5 flex items-start gap-1.5 text-xs">
                    <AlertCircle className="mt-px size-3.5 shrink-0 text-[#5d7367]" aria-hidden="true" />
                    <span>
                      <span className="font-semibold">{NO_REPORT[customer.noReport.reason].label}.</span>{" "}
                      <span className={ui.muted}>
                        {NO_REPORT[customer.noReport.reason].detail}{customer.noReport.lastTriedAt && ` Last tried ${dayTime(customer.noReport.lastTriedAt)}.`}
                      </span>
                    </span>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 max-sm:flex-col max-sm:items-end">
                {customer.category && <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${CATEGORY[customer.category].tag}`}>{CATEGORY[customer.category].label}</span>}
                <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${customer.status === "COMPLETED" ? "bg-emerald-50 text-emerald-800" : "bg-[#eef3f0] text-[#5d7367]"}`}>
                  {customer.status === "COMPLETED" ? "Onboarded" : "Registered"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ─── Where scans happen ──────────────────────────────────────────────────────

function Areas({ agentId, areas, scans }: { agentId: string; areas: NonNullable<Performance["areas"]>; scans: number }) {
  // City and state, by coordinates. They come a few seconds later the first time; until then, or if that fails, the
  // coordinates stand alone.
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const any = areas.top.length > 0;
  useEffect(() => {
    if (!any) return;
    api.get<{ places: { lat: number; lng: number; name: string | null }[] }>(`/admin/agents/${agentId}/places`)
      .then(({ data }) => setNames(new Map(data.places.flatMap(({ lat, lng, name }) => (name ? [[`${lat},${lng}`, name]] : [])))))
      .catch(() => undefined);
  }, [agentId, any]);
  const most = areas.top[0]?.scans ?? 1;
  return (
    <Section title="Where scans happen" hint={`${num(areas.located)} of ${plural(scans, "scan")} shared a location, accurate to about 100\u00a0m.`}>
      {areas.top.length === 0 ? (
        <p className={`py-10 text-center text-sm ${ui.muted}`}>No locations yet. Customers can refuse to share theirs.</p>
      ) : (
        <ul className="mt-4 space-y-4">
          {areas.top.map(({ lat, lng, scans: count }) => {
            const name = names.get(`${lat},${lng}`);
            const spot = `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
            return (
              <li key={`${lat},${lng}`} className="text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium tabular-nums text-emerald-700 hover:underline">
                      <MapPin className="size-3.5 shrink-0" aria-hidden="true" /> {name ?? spot} <ExternalLink className="size-3 shrink-0" aria-hidden="true" /><span className="sr-only">(opens a map)</span>
                    </a>
                    {name && <span className={`block pl-5 text-xs tabular-nums ${ui.muted}`}>{spot}</span>}
                  </div>
                  <span className="font-semibold tabular-nums">{num(count)}</span>
                </div>
                <span className="mt-1.5 block h-2 rounded-r-[4px]" style={{ width: `${share(count, most)}%`, background: SCANS }} aria-hidden="true" />
              </li>
            );
          })}
        </ul>
      )}
      {names.size > 0 && (
        <p className={`mt-4 text-[11px] ${ui.muted}`}>
          Place names © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2">OpenStreetMap contributors</a>
        </p>
      )}
    </Section>
  );
}
