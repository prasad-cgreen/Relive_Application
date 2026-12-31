"use client";

// The look every partner dashboard shares (Super Admin, distributors, CSPs, and one partner's page): the dark header, key
// figures over its edge, cards, the commission card and the small charts. Light only, like the rest of the site.

import { COMMISSION_COLUMNS, type CommissionColumn } from "@relive/shared";
import { Search } from "lucide-react";
import { lazy, Suspense } from "react";
import { plural, rupees, ui, type Kind } from "./agent-admin-dialogs";

// ─── Words and numbers ───────────────────────────────────────────────────────

export const num = (value: number) => value.toLocaleString("en-IN");
export const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
/** A bar's width, in percent. */
export const share = (part: number, whole: number) => (whole ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0);
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("");
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
export const dayTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
/** "2026-12-23" (a day in India) as "23 Dec", whatever this computer's timezone. */
export const shortDay = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

// ─── Colours: each means one thing on every dashboard. Told apart by colour-blind readers too, and always labelled ───

export const SCANS = "#2a78d6";
export const REGISTERED = "#059669";
const PAID = "#059669";
const PENDING = "#f2a600";
/** Levels, darkest at the top. */
export const LEVEL_LOOK: Record<Kind, { avatar: string; badge: string }> = {
  SUPER_DISTRIBUTOR: { avatar: "bg-[#0b3b2a] text-white", badge: "bg-[#0b3b2a] text-white" },
  DISTRIBUTOR: { avatar: "bg-emerald-600 text-white", badge: "bg-emerald-100 text-emerald-900" },
  MERCHANT: { avatar: "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200", badge: "bg-[#eef3f0] text-[#3d5247]" },
  AGENT: { avatar: "bg-[#eef3f0] text-[#3d5247]", badge: "bg-[#eef3f0] text-[#3d5247]" },
};

// ─── Page ────────────────────────────────────────────────────────────────────

const PAGE = "mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8";
export const CARD = "rounded-2xl border border-[#e1e9e4] bg-white shadow-[0_1px_2px_rgba(7,19,12,0.05),0_12px_28px_-18px_rgba(7,19,12,0.22)]";
export const LINE = "border-[#eef3f0]";
export const barButton = "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm text-white/70 transition hover:bg-white/[0.07] hover:text-white";
/** Buttons on the dark header. */
export const onDark = {
  primary: "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-400 px-4 text-sm font-semibold text-[#04140b] transition hover:bg-emerald-300 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300/40 disabled:pointer-events-none disabled:opacity-60",
  secondary: "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/20 bg-white/[0.06] px-4 text-sm font-medium text-white transition hover:bg-white/[0.12] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white/20 disabled:pointer-events-none disabled:opacity-60",
};

export function Shell({ badge, bar, children }: { badge: string; bar: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#f3f6f4] text-[#0c1a13]">
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#07130c] text-white">
        <div className={`${PAGE} flex h-16 items-center justify-between gap-3`}>
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- static SVG */}
            <img src="/relive-logo-light.svg" alt="Relive" width={98} height={28} className="h-6 w-auto sm:h-7" />
            <span className="whitespace-nowrap rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">{badge}</span>
          </div>
          <div className="flex items-center gap-1">{bar}</div>
        </div>
      </header>
      {children}
    </div>
  );
}

/** The dark band on top of a page. Its cards (Content) start over its lower edge. */
export function Hero({ back, avatar, title, below, actions, children }: {
  back?: React.ReactNode; avatar?: React.ReactNode; title: string; below?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode;
}) {
  return (
    <div className="relative overflow-hidden bg-[#07130c] text-white">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(56rem_26rem_at_12%_-30%,rgba(16,185,129,0.34),transparent),radial-gradient(38rem_20rem_at_92%_-10%,rgba(242,166,0,0.13),transparent)]"
      />
      <div className={`${PAGE} relative pb-24 pt-7 sm:pt-9`}>
        {back}
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-4 sm:items-center">
            {avatar}
            <div className="min-w-0">
              <h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">{title}</h1>
              {below}
            </div>
          </div>
          {actions && <div className="flex shrink-0 flex-wrap gap-2 max-sm:[&>*]:flex-1">{actions}</div>}
        </div>
        {children}
      </div>
    </div>
  );
}

export const Content = ({ children }: { children: React.ReactNode }) => <main className={`${PAGE} relative -mt-16 space-y-5 pb-10`}>{children}</main>;

/** Three columns on a computer, one on a phone. `top`: cards keep their own height. */
export const Row = ({ top, children }: { top?: boolean; children: React.ReactNode }) => <div className={`grid gap-5 lg:grid-cols-3 ${top ? "items-start" : ""}`}>{children}</div>;

export function Section({ title, hint, aside, className = "", children }: { title: string; hint?: string; aside?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={`${CARD} relative flex min-w-0 flex-col p-4 sm:p-6 ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h2 className="font-semibold tracking-tight">{title}</h2>
          {hint && <p className={`mt-0.5 text-xs ${ui.muted}`}>{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

// ─── Lists of customers: the newest ones, and a search for the rest ──────────

type Findable = { name: string | null; mobile?: string | null; mobileLast4: string };
/** By any part of the name, or of the number. Whoever only sees the last 4 digits can also type the whole number. */
export function matchesSearch(query: string, { name, mobile, mobileLast4 }: Findable) {
  const words = query.trim().toLowerCase();
  const digits = query.replace(/\D/g, "").slice(-10); // "+91 98765 43210" too
  if (!words || name?.toLowerCase().includes(words)) return true;
  if (!digits) return false;
  return mobile ? mobile.includes(digits) : digits.length > 4 ? digits.slice(-4) === mobileLast4 : mobileLast4.includes(digits);
}

const NEWEST = 10;
const FOUND = 50; // more than this is not a search yet
/** `all`: also what doesn't fit in the first ten, for a list that was picked on purpose (written off, asked for help). */
export const firstOf = <T,>(list: T[], query: string, all: boolean) => (query.trim() ? list.slice(0, FOUND) : all ? list : list.slice(0, NEWEST));
export function ListEnd({ shown, total, query, onAll, className = "" }: { shown: number; total: number; query: string; onAll?: () => void; className?: string }) {
  if (shown >= total) return null;
  return (
    <p className={`text-center text-sm ${ui.muted} ${className}`}>
      {query.trim() ? `The newest ${num(shown)} of ${num(total)} found. Type more of the name or number.` : `The newest ${num(shown)} of ${num(total)}. Search to find the others.`}
      {onAll && !query.trim() && <button type="button" onClick={onAll} className="ml-2 font-medium text-emerald-700 underline-offset-2 hover:underline">Show all {num(total)}</button>}
    </p>
  );
}
export function SearchBox({ value, onChange, placeholder, label, className = "" }: { value: string; onChange: (value: string) => void; placeholder: string; label: string; className?: string }) {
  return (
    <div className={`relative ${className}`}>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-[#5d7367]" aria-hidden="true" />
      <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={label} className={`${ui.input} h-10 pl-10`} />
    </div>
  );
}

/** A button group where one is picked. */
export function Choice<T extends string>({ label, value, options, onChange, className = "" }: {
  label: string; value: T; options: { value: T; label: string; count?: number }[]; onChange: (value: T) => void; className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`flex max-w-full overflow-x-auto rounded-xl bg-[#eef3f0] p-1 ${className}`}>
      {options.map((option) => (
        <button
          key={option.value} type="button" role="radio" aria-checked={value === option.value} onClick={() => onChange(option.value)}
          className={`flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition sm:flex-none sm:text-[13px] ${
            value === option.value ? "bg-white text-[#0c1a13] shadow-sm" : "text-[#5d7367] hover:text-[#0c1a13]"
          }`}
        >
          {option.label}{option.count !== undefined && <span className="ml-1 tabular-nums opacity-60">{num(option.count)}</span>}
        </button>
      ))}
    </div>
  );
}

// ─── Key figures ─────────────────────────────────────────────────────────────

export const Kpis = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <dl aria-label={label} className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">{children}</dl>
);

/** `trend`: per day, drawn small beside the figure. `of`: how much of the step before, as a bar with its words. */
export function Kpi({ icon: Icon, label, value, hint, trend, of }: {
  icon: React.ComponentType<{ className?: string }>; label: string; value: number; hint?: string; trend?: number[]; of?: { part: number; whole: number; words: string };
}) {
  return (
    <div className={`${CARD} flex min-w-0 flex-col p-4 sm:p-5`}>
      <dt className={`flex items-center gap-2.5 text-[13px] font-medium ${ui.muted}`}>
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700"><Icon className="size-4" /></span> {label}
      </dt>
      <dd className="mt-3 flex items-end justify-between gap-3">
        <span className="text-3xl font-semibold tracking-tight sm:text-4xl">{num(value)}</span>
        {trend && <Sparkline values={trend} />}
      </dd>
      <dd className="mt-3">
        {of && (
          <>
            <span className="block h-1.5 overflow-hidden rounded-full bg-emerald-100" aria-hidden="true">
              <span className="block h-full rounded-full bg-emerald-600" style={{ width: `${share(of.part, of.whole)}%` }} />
            </span>
            <span className="mt-2 block text-xs font-medium">{of.whole ? `${pct(of.part, of.whole)} ${of.words}` : "—"}</span>
          </>
        )}
        {hint && <span className={`block text-xs ${of ? "mt-0.5" : ""} ${ui.muted}`}>{hint}</span>}
      </dd>
    </div>
  );
}

/** The last 30 days as 10 points of 3 days. The full chart has the numbers. */
function Sparkline({ values }: { values: number[] }) {
  const points = Array.from({ length: 10 }, (_, index) => values.slice(index * 3, index * 3 + 3).reduce((sum, value) => sum + value, 0));
  const most = Math.max(...points);
  if (!most) return null;
  const line = points.map((value, index) => `${((index / 9) * 100).toFixed(1)},${(30 - (value / most) * 26).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" className="mb-1 h-8 w-16 shrink-0 text-emerald-600 sm:w-24" aria-hidden="true">
      <polygon points={`0,32 ${line} 100,32`} fill="currentColor" opacity="0.1" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

// ─── Commission: the figures of the uploaded sheet, copied. Only added up here, never worked out ───

/** The latest figures of one partner. null: blank in the sheet. */
export type CommissionFigures = { uploadedAt: string } & Record<CommissionColumn, number | null>;

/** Several partners' figures added up; null if nobody has any. The rate per enquiry isn't a sum, so it is left out. */
export function addCommissions(all: (CommissionFigures | null)[]): CommissionFigures | null {
  const given = all.filter((one) => one !== null);
  if (!given.length) return null;
  const sum = (column: CommissionColumn) => {
    const values = given.map((one) => one[column]).filter((value) => value !== null);
    return values.length && column !== "perEnquiry" ? Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100 : null;
  };
  return {
    uploadedAt: given.reduce((latest, one) => (one.uploadedAt > latest ? one.uploadedAt : latest), ""),
    ...(Object.fromEntries(COMMISSION_COLUMNS.map((column) => [column, sum(column)])) as Record<CommissionColumn, number | null>),
  };
}

const money = (value: number | null) => (value === null ? "—" : rupees(value));

/** Paid beside pending. The words next to it give the amounts. */
export function PaidBar({ commission: { paid, pending }, className }: { commission: CommissionFigures; className: string }) {
  const parts = [{ value: paid ?? 0, color: PAID }, { value: pending ?? 0, color: PENDING }].filter(({ value }) => value > 0);
  return (
    <span className={`flex gap-0.5 overflow-hidden rounded-full ${className}`} aria-hidden="true">
      {parts.length ? parts.map(({ value, color }) => <span key={color} className="min-w-1" style={{ flex: `${value} 1 0`, background: color }} />) : <span className="flex-1 bg-[#e6eeea]" />}
    </span>
  );
}

export function CommissionCard({ title, hint, commission, empty, action, className = "" }: {
  title: string; hint: (uploaded: string) => string; commission: CommissionFigures | null | undefined; empty: string; action?: React.ReactNode; className?: string; // commission: undefined while loading
}) {
  if (commission === undefined) {
    return <Section title={title} className={className}><div className="mt-4 min-h-48 flex-1 animate-pulse rounded-xl bg-[#f3f6f4]" aria-busy="true" aria-label="Loading" /></Section>;
  }
  if (!commission) {
    return (
      <Section title={title} className={className}>
        <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-emerald-50 text-xl font-semibold text-emerald-700" aria-hidden="true">₹</span>
          <p className="mt-3 text-sm font-medium">No commission figures yet</p>
          <p className={`mt-1 max-w-60 text-xs ${ui.muted}`}>{empty}</p>
          {action && <div className="mt-4">{action}</div>}
        </div>
      </Section>
    );
  }
  const { enquiries, perEnquiry, enquiryCommission, amountSettled, settledCommission, total, paid, pending } = commission;
  const both = Math.max(0, paid ?? 0) + Math.max(0, pending ?? 0);
  return (
    <Section title={title} hint={hint(day(commission.uploadedAt))} className={className}>
      <p className="mt-4 text-4xl font-semibold tracking-tight">{money(total)}</p>
      <p className={`mt-0.5 text-xs ${ui.muted}`}>Total commission</p>
      <PaidBar commission={commission} className="mt-4 h-2.5" />
      <dl className="mt-3 space-y-2 text-sm">
        {[{ label: "Paid", value: paid, color: PAID }, { label: "Pending", value: pending, color: PENDING }].map(({ label, value, color }) => (
          <div key={label} className="flex items-center justify-between gap-3">
            <dt className="flex items-center gap-2"><span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden="true" />{label}</dt>
            <dd className="tabular-nums">
              {value !== null && value > 0 && both > 0 && <span className={`mr-2 text-xs ${ui.muted}`}>{pct(value, both)}</span>}
              <span className="font-semibold">{money(value)}</span>
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto pt-4">
        <dl className={`grid grid-cols-2 gap-x-4 gap-y-3 border-t ${LINE} pt-4 text-sm`}>
          <Small label="Enquiries" value={enquiries === null ? "—" : num(enquiries)} note={perEnquiry ? `${rupees(perEnquiry)} each` : undefined} />
          <Small label="From enquiries" value={money(enquiryCommission)} />
          <Small label="Amount settled" value={money(amountSettled)} />
          <Small label="From settlements" value={money(settledCommission)} />
        </dl>
      </div>
    </Section>
  );
}

function Small({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <dt className={`text-xs ${ui.muted}`}>{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">{value}{note && <span className={`ml-1.5 text-xs font-normal ${ui.muted}`}>{note}</span>}</dd>
    </div>
  );
}

// ─── Last 30 days ────────────────────────────────────────────────────────────

/** One day in India. */
export type Day = { day: string; scans: number; registrations: number };
const Chart = lazy(() => import("./activity-chart"));

export function Key({ color, label, value }: { color: string; label: string; value: number }) {
  return (
    <li className="flex items-center gap-1.5">
      <span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden="true" />
      <span className={ui.muted}>{label}</span> <span className="font-semibold tabular-nums">{num(value)}</span>
    </li>
  );
}

/** Scans and registrations per day. days: undefined while they load. */
export function ActivityCard({ days, className = "" }: { days: Day[] | undefined; className?: string }) {
  const sum = (key: "scans" | "registrations") => (days ?? []).reduce((total, item) => total + item[key], 0);
  const [scans, registrations] = [sum("scans"), sum("registrations")];
  const waiting = <div className="absolute inset-0 animate-pulse rounded-xl bg-[#f3f6f4]" />;
  return (
    <Section
      title="Last 30 days" hint="Scans and registrations per day" className={className}
      aside={<ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs"><Key color={SCANS} label="Scans" value={scans} /><Key color={REGISTERED} label="Registered" value={registrations} /></ul>}
    >
      {days && scans + registrations === 0 ? (
        <p className={`grid min-h-64 flex-1 place-items-center text-center text-sm ${ui.muted}`}>No scans or registrations in the last 30 days.</p>
      ) : (
        <>
          <div className="relative mt-4 min-h-64 flex-1" aria-hidden="true">{days ? <Suspense fallback={waiting}><Chart days={days} /></Suspense> : waiting}</div>
          {/* The same numbers for screen readers. */}
          <table className="sr-only">
            <caption>Scans and registrations per day, days with any</caption>
            <thead><tr><th>Day</th><th>Scans</th><th>Registered</th></tr></thead>
            <tbody>
              {(days ?? []).filter((item) => item.scans || item.registrations).map((item) => <tr key={item.day}><td>{shortDay(item.day)}</td><td>{item.scans}</td><td>{item.registrations}</td></tr>)}
            </tbody>
          </table>
        </>
      )}
    </Section>
  );
}

/** While a page's numbers load. */
export const Waiting = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Loading">
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((item) => <div key={item} className={`${CARD} h-36 animate-pulse`} />)}</div>
    <Row><div className={`${CARD} h-80 animate-pulse lg:col-span-2`} /><div className={`${CARD} h-80 animate-pulse`} /></Row>
  </div>
);

export const visitorsHint = (unique: number) => plural(unique, "unique visitor");
