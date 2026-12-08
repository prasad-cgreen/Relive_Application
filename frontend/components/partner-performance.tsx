"use client";

// One partner's numbers, as the merchant sees them on /merchant and staff in the admin page's drill-down: totals, each QR
// code, and their latest customers. Customers come masked from the server (first letter of the name, last 4 digits).

import { ExternalLink, Loader2, QrCode, Trash2 } from "lucide-react";
import { plural, ui } from "./agent-admin-dialogs";

export type PerformanceQr = {
  id: string; label: string; isDefault: boolean; createdAt: string; scans: number; uniqueScans: number; registrations: number; onboarded: number;
};
// From the customer's credit report: written off if any loan was; NPA if an open loan is 90+ days overdue (or classed
// sub-standard, doubtful or loss); otherwise other (backend: services/bureau.ts).
export type LoanCategory = "WRITE_OFF" | "NPA" | "OTHER";
export type Performance = {
  // mobileVerified: new customers only; returningCustomers were already registered with Relive (never credited).
  totals: {
    scans: number; uniqueScans: number; mobileVerified: number; returningCustomers: number; registrations: number; onboarded: number;
    onboardedBy: { writeOff: number; npa: number; other: number; unclassified: number }; // unclassified: reports not yet backfilled
  };
  qrCodes: PerformanceQr[];
  recent: {
    registeredAt: string; initial: string; mobileLast4: string; qrLabel: string | null; source: string; status: "REGISTERED" | "COMPLETED";
    category?: LoanCategory | null; // staff only
  }[];
  // Staff only: scans per ~100 m area (top 10), from customers who allowed location; located = scans that had one.
  areas?: { located: number; top: { lat: number; lng: number; scans: number }[] };
};

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const BOX = "rounded-xl border border-[#e1e9e4] dark:border-[#1a3526]";
const CATEGORY: Record<LoanCategory, { label: string; dot: string; tag: string }> = {
  WRITE_OFF: { label: "Write-off", dot: "bg-red-500", tag: "bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-300" },
  NPA: { label: "NPA", dot: "bg-amber-500", tag: "bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-300" },
  OTHER: { label: "Other", dot: "bg-slate-400", tag: "bg-slate-100 text-slate-700 dark:bg-slate-800/60 dark:text-slate-300" },
};

export function PerformanceView({ data, onQr, busyQr, onDelete }: {
  data: Performance; onQr?: (qr: PerformanceQr) => void; busyQr?: string; onDelete?: (qr: PerformanceQr) => void; // onDelete: not the main QR code
}) {
  const { totals, qrCodes, recent } = data;
  const by = totals.onboardedBy;
  const viaQr = qrCodes.reduce((sum, qr) => sum + qr.registrations, 0);
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Figure label="QR scans" value={totals.scans} hint={plural(totals.uniqueScans, "unique visitor")} />
        <Figure
          label="New sign-ins" value={totals.mobileVerified}
          hint={totals.returningCustomers ? `+ ${plural(totals.returningCustomers, "existing customer")}` : "new to Relive"}
        />
        <Figure label="Registered" value={totals.registrations} hint={`${pct(viaQr, totals.uniqueScans)} of unique scans`} />
        <Figure label="Onboarded" value={totals.onboarded} hint={`${pct(totals.onboarded, totals.registrations)} of registered`} />
      </dl>

      <section aria-label="Onboarded customers by loan status">
        <h3 className="text-sm font-semibold">Onboarded customers by loan status</h3>
        <p className={`mt-0.5 text-xs ${ui.muted}`}>
          From each customer&apos;s credit report: write-off if any loan was written off, NPA if an open loan is 90+ days overdue, otherwise other.
        </p>
        <dl className="mt-2 grid grid-cols-3 gap-2">
          <Figure label="Write-off" dot={CATEGORY.WRITE_OFF.dot} value={by.writeOff} hint={`${pct(by.writeOff, totals.onboarded)} of onboarded`} />
          <Figure label="NPA" dot={CATEGORY.NPA.dot} value={by.npa} hint={`${pct(by.npa, totals.onboarded)} of onboarded`} />
          <Figure label="Other" dot={CATEGORY.OTHER.dot} value={by.other} hint={`${pct(by.other, totals.onboarded)} of onboarded`} />
        </dl>
        {by.unclassified > 0 && <p className={`mt-1.5 text-xs ${ui.muted}`}>{plural(by.unclassified, "customer")} onboarded before this was added, not classified yet.</p>}
      </section>

      <section aria-label="QR codes">
        <h3 className="text-sm font-semibold">QR codes</h3>
        <div className={`${BOX} mt-2 overflow-x-auto`}>
          <table className="w-full text-left text-sm">
            <thead className={`text-xs ${ui.muted}`}>
              <tr className="border-b border-[#eef3f0] dark:border-[#16291e]">
                <th className="px-3 py-2 font-medium">Label</th>
                <th className="px-3 py-2 text-right font-medium">Scans</th>
                <th className="px-3 py-2 text-right font-medium">Registered</th>
                <th className="px-3 py-2 text-right font-medium">Onboarded</th>
                {onQr && <th className="px-3 py-2"><span className="sr-only">QR code</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef3f0] dark:divide-[#16291e]">
              {qrCodes.map((qr) => (
                <tr key={qr.id}>
                  <td className="px-3 py-2">
                    <span className="font-medium">{qr.isDefault ? "Main QR code" : qr.label}</span>
                    <span className={`block text-xs ${ui.muted}`}>Added {day(qr.createdAt)}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{qr.scans.toLocaleString("en-IN")}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{qr.registrations.toLocaleString("en-IN")}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{qr.onboarded.toLocaleString("en-IN")}</td>
                  {onQr && (
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <button type="button" disabled={busyQr === qr.id} onClick={() => onQr(qr)} className={`${ui.secondary} h-8 px-2.5 text-xs`}>
                        {busyQr === qr.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <QrCode className="size-3.5" aria-hidden="true" />} QR
                      </button>
                      {onDelete && (
                        <button
                          type="button" onClick={() => onDelete(qr)} disabled={qr.isDefault} aria-label={`Delete ${qr.label}`}
                          title={qr.isDefault ? "Your main QR code can't be deleted" : "Delete"}
                          className={`${ui.secondary} ml-1.5 h-8 px-2 text-red-600 hover:text-red-700 disabled:invisible dark:text-red-400`}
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
        <p className={`mt-1.5 text-xs ${ui.muted}`}>Registered counts people who completed the PAN step through that QR code. Typed referral codes count in the totals only.</p>
      </section>

      {data.areas && (
        <section aria-label="Where scans happen">
          <h3 className="text-sm font-semibold">Where scans happen</h3>
          <p className={`mt-0.5 text-xs ${ui.muted}`}>
            {plural(data.areas.located, "scan")} of {totals.scans.toLocaleString("en-IN")} came with a location (customers can refuse). Each place is accurate to about 100 m.
          </p>
          {data.areas.top.length > 0 && (
            <ul className={`${BOX} mt-2 divide-y divide-[#eef3f0] dark:divide-[#16291e]`}>
              {data.areas.top.map(({ lat, lng, scans }) => (
                <li key={`${lat},${lng}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium tabular-nums text-emerald-700 hover:underline dark:text-emerald-400">
                    {lat.toFixed(3)}, {lng.toFixed(3)} <ExternalLink className="size-3.5" aria-hidden="true" /><span className="sr-only">(opens a map)</span>
                  </a>
                  <span className="tabular-nums">{plural(scans, "scan")}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-label="Latest customers">
        <h3 className="text-sm font-semibold">Latest customers</h3>
        {recent.length === 0 ? (
          <p className={`mt-2 text-sm ${ui.muted}`}>No one has registered yet.</p>
        ) : (
          <ul className={`${BOX} mt-2 divide-y divide-[#eef3f0] dark:divide-[#16291e]`}>
            {recent.map((customer, index) => (
              <li key={`${customer.registeredAt}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium tabular-nums">{customer.initial || "?"} · ••••{customer.mobileLast4}</p>
                  <p className={`truncate text-xs ${ui.muted}`}>
                    {day(customer.registeredAt)} · {customer.source === "QR" ? `via ${customer.qrLabel && customer.qrLabel !== "Default" ? customer.qrLabel : "main QR code"}` : "typed the referral code"}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-1.5">
                  {customer.category && (
                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${CATEGORY[customer.category].tag}`}>{CATEGORY[customer.category].label}</span>
                  )}
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                    customer.status === "COMPLETED" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300" : "bg-[#eef3f0] text-[#5d7367] dark:bg-[#16291e] dark:text-[#8ba295]"
                  }`}>
                    {customer.status === "COMPLETED" ? "Onboarded" : "Registered"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Figure({ label, value, hint, dot }: { label: string; value: number; hint: string; dot?: string }) {
  return (
    <div className={`${BOX} min-w-0 p-3`}>
      <dt className={`flex items-center gap-1.5 text-xs ${ui.muted}`}>{dot && <span className={`size-2 rounded-full ${dot}`} aria-hidden="true" />}{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{value.toLocaleString("en-IN")}</dd>
      <p className="truncate text-[11px] text-[#8aa094] dark:text-[#688274]">{hint}</p>
    </div>
  );
}
