"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { api } from "../lib/api";

type PeriodTotal = { amount: number; accounts: number };
/** GET /public/collections: CGreen's latest payments and totals. Masked names ("Ka••••"), no loan numbers or lenders. */
type CollectionsSummary = {
  feed: { maskedName: string | null; product: string; amount: number; collectedAt: string }[];
  totals: { today: PeriodTotal; month: PeriodTotal; year: PeriodTotal };
};

const REFRESH_MS = 15_000; // matches the API's 15 s cache: polling faster shows nothing new

/** "FY 2026-27": the Indian financial year (from 1 April, IST) that `now` falls in. */
function financialYear(now: Date) {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now).split("-").map(Number);
  const fy = month >= 4 ? year : year - 1;
  return `FY ${fy}-${String(fy + 1).slice(-2)}`;
}

const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const shortMoney = (n: number) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : money(n));

function timeAgo(at: string, now: Date) {
  const minutes = Math.floor((now.getTime() - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

/** "Resolution in action" on the landing page: the latest payments collected and the totals for today, this month and this financial year. */
export function ResolutionImpact() {
  const [summary, setSummary] = useState<CollectionsSummary | null>(null);

  useEffect(() => {
    // A failed refresh keeps the last figures on screen: the feed's "x min ago" still tells how fresh they are.
    const load = () => api.get<{ summary: CollectionsSummary | null }>("/public/collections").then(({ data }) => data.summary && setSummary(data.summary)).catch(() => undefined);
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  // Until figures arrive (loading, not configured, or CGreen's database unreachable) the section shows placeholders,
  // never stale or made-up numbers.
  const now = new Date();
  const cards = [
    ["Today", summary?.totals.today],
    ["This month / MTD", summary?.totals.month],
    [`${financialYear(now)} / YTD`, summary?.totals.year],
  ] as const;

  return (
    <section id="resolutions" className="scroll-mt-20 border-t border-[#e5ece7] bg-white py-14 sm:py-20 dark:border-[#14261c] dark:bg-[#09150f]">
      <div className="mx-auto max-w-7xl px-4 sm:px-8">
        <div className="reveal">
          <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[1.5px] text-emerald-700 dark:text-emerald-400">
            <Check className="size-4" aria-hidden="true" />
            Resolution in action
          </p>
          <h2 className="mt-3 text-[28px] font-bold leading-tight tracking-[-0.02em] text-[#183b2f] sm:text-4xl dark:text-white">Progress, as it is confirmed.</h2>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div className="reveal">
            <ul className="divide-y divide-[#e5ece7] rounded-2xl border border-[#e1e9e4] bg-white px-5 dark:divide-[#162a1f] dark:border-[#162a1f] dark:bg-[#0c1a12]">
              {!summary?.feed.length && <li className="py-5 text-sm text-[#5c7366] dark:text-[#8ba295]">Live payments will appear here shortly.</li>}
              {summary?.feed.map((row, index) => (
                <li key={`${index}-${row.collectedAt}`} className="flex items-center gap-3.5 py-5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#e9f1e2] text-sm font-semibold text-[#216b49]" aria-hidden="true">
                    {row.maskedName?.[0] ?? <Check className="size-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-[#5c7366] dark:text-[#8ba295]">
                      {row.maskedName && <><span className="font-semibold text-[#183b2f] dark:text-white">{row.maskedName}</span> · </>}
                      {row.maskedName ? row.product : <span className="font-semibold text-[#183b2f] dark:text-white">{row.product}</span>}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#5c7366] dark:text-[#8ba295]">Payment collected</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-base font-bold text-[#183b2f] dark:text-white">{money(row.amount)}</p>
                    <p className="mt-0.5 text-[11px] text-[#5c7366] dark:text-[#8ba295]">{timeAgo(row.collectedAt, now)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] text-[#6e8577] dark:text-[#8ba295]">Latest payments collected by CGreen. Names are masked; loan numbers and lenders are never shown.</p>
          </div>

          <div className="reveal">
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {cards.map(([label, total]) => (
                <li key={label} className="rounded-2xl border border-[#e1e9e4] bg-[#f5f8f2] p-4 dark:border-[#162a1f] dark:bg-[#0c1a12]">
                  <p className="text-[10px] font-bold uppercase tracking-[1.2px] text-[#5c7366] dark:text-[#8ba295]">{label}</p>
                  <p className="mt-3 text-2xl font-bold tracking-tight text-[#183b2f] dark:text-white">{total ? shortMoney(total.amount) : "—"}</p>
                  <p className="mt-1 text-xs text-[#5c7366] dark:text-[#8ba295]">collected</p>
                  <p className="mt-3 text-[11px] text-[#5c7366] dark:text-[#8ba295]">
                    <strong className="font-semibold text-[#183b2f] dark:text-white">{total ? total.accounts.toLocaleString("en-IN") : "—"}</strong>{" "}
                    {total?.accounts === 1 ? "account" : "accounts"}
                  </p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] text-[#6e8577] dark:text-[#8ba295]">Live from CGreen&apos;s collections · IST · financial year from 1 April.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
