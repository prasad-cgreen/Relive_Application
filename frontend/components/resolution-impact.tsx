"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { api } from "../lib/api";

/** POS resolved in a period, and the accounts it came from. */
type PeriodTotal = { pos: number; accounts: number };
/** One account's POS resolved by a payment (the rule: backend/sql/cgreen-public-views.sql). */
type Resolution = { maskedName: string | null; product: string; pos: number; resolvedAt: string };
/** GET /public/collections: CGreen's latest resolutions and resolved POS. Masked names ("Ka••••"), no loan numbers or lenders. */
export type CollectionsSummary = {
  feed: Resolution[];
  /** null = not known yet (shown as "—"). */
  totals: { today: PeriodTotal | null; month: PeriodTotal | null; year: PeriodTotal | null; all: PeriodTotal | null };
};
/** undefined = still loading; null = unavailable (not configured, or CGreen's database unreachable). */
export type LiveSummary = CollectionsSummary | null | undefined;

const REFRESH_MS = 15_000; // the API refreshes its figures once a minute; this shows a new one within ~75 s

/** "FY 2026-27": the Indian financial year (from 1 April, IST) that `now` falls in. */
function financialYear(now: Date) {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now).split("-").map(Number);
  const fy = month >= 4 ? year : year - 1;
  return `FY ${fy}-${String(fy + 1).slice(-2)}`;
}

export const money = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const shortMoney = (n: number) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : money(n));

function timeAgo(at: string, now: Date) {
  const minutes = Math.floor((now.getTime() - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}

/** The live figures, refreshed every 15 s. A failed refresh keeps the last figures on screen. */
export function useCollections() {
  const [summary, setSummary] = useState<LiveSummary>();
  useEffect(() => {
    const load = () =>
      api
        .get<{ summary: CollectionsSummary | null }>("/public/collections")
        .then(({ data }) => setSummary((last) => data.summary ?? last ?? null))
        .catch(() => setSummary((last) => last ?? null));
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  return summary;
}

/** `target`, counted up to (easing out) from the last value shown whenever it changes; reduced motion jumps straight there. */
function useCountUp(target: number | undefined) {
  const [shown, setShown] = useState<number>();
  const from = useRef(0);
  useEffect(() => {
    if (target === undefined) return;
    const start = from.current;
    from.current = target;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1200;
    const t0 = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = duration ? Math.min(1, (now - t0) / duration) : 1;
      setShown(start + (target - start) * (1 - (1 - progress) ** 3));
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}

/** Counts rises of `amount` (newly resolved POS) and the latest amount added. Counted while rendering: the first figure is not a rise. */
function useRises(amount: number | undefined) {
  const [seen, setSeen] = useState({ amount, rises: 0, added: 0 });
  if (amount !== seen.amount) {
    // A drop is the day rolling over, not a resolution.
    const added = seen.amount !== undefined && amount !== undefined && amount > seen.amount ? amount - seen.amount : 0;
    setSeen({ amount, rises: seen.rises + (added ? 1 : 0), added: added || seen.added });
  }
  return seen;
}

const resolutionKey = (r: Resolution) => `${r.resolvedAt}|${r.pos}|${r.maskedName}`;

/** One cell per character; a digit's cell slides its 0-9 column to the digit. Keyed from the right, like a real odometer. */
function Odometer({ text, ready }: { text: string; ready: boolean }) {
  return (
    <div className="odo" aria-hidden="true">
      {[...text].map((ch, i) => {
        const digit = ch >= "0" && ch <= "9";
        return (
          <span key={text.length - i} className={digit ? `oc n${ready ? ch : 0}` : "oc sep"}>
            <span className="ocol">
              <span>{digit ? 0 : ch}</span>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function TodayCard({ today }: { today: PeriodTotal | null | undefined }) {
  const rise = useRises(today?.pos);
  // The counter shows the figure at zero first, then rolls up to it.
  const hasFigure = today != null;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!hasFigure) return;
    const timer = setTimeout(() => setReady(true), 400);
    return () => clearTimeout(timer);
  }, [hasFigure]);
  const text = today ? money(today.pos) : "—";
  return (
    <div className="fl fl2">
      <p className="plabel">
        <span className="ldot" aria-hidden="true" />
        POS resolved today
      </p>
      {/* Re-mounted (key) on each rise, so the "+₹" floats up every time. */}
      {rise.rises > 0 && (
        <span key={rise.rises} className="plus" aria-hidden="true">
          +{money(rise.added)}
        </span>
      )}
      <p className="vh">{text} POS resolved today</p>
      <Odometer text={text} ready={ready} />
      <p className="psub">
        <strong>{today ? today.accounts.toLocaleString("en-IN") : "—"}</strong> {today?.accounts === 1 ? "account" : "accounts"}
      </p>
    </div>
  );
}

const waiting = (summary: LiveSummary) => (summary === undefined ? "Loading live resolutions…" : "Live resolutions will appear here shortly.");

/**
 * The two cards floating on the hero's picture deck: the latest resolution and the POS resolved today. Always shown, like the strip:
 * "—" and a short note until figures arrive, never made-up numbers.
 */
export function LiveCards({ summary }: { summary: LiveSummary }) {
  const last = summary?.feed[0];
  return (
    <>
      <div className="fl fl1">
        <span className="av" aria-hidden="true">
          {last?.maskedName?.[0] ?? <Check size={16} strokeWidth={3} />}
        </span>
        {last ? (
          // Re-mounted (key) for each new resolution, so it pops in.
          <div key={resolutionKey(last)} className="sx" style={{ minWidth: 0 }}>
            <p className="fl1t">
              <strong>{last.maskedName ?? "A customer"}</strong> resolved <strong>{money(last.pos)}</strong> POS
            </p>
            <p className="fl1s">
              {last.product} · {timeAgo(last.resolvedAt, new Date())}
            </p>
          </div>
        ) : (
          <div style={{ minWidth: 0 }}>
            <p className="fl1t">
              <strong>Latest resolution</strong>
            </p>
            <p className="fl1s">{waiting(summary)}</p>
          </div>
        )}
        <span className="ldot fdot" aria-hidden="true" />
      </div>
      <TodayCard today={summary?.totals.today} />
    </>
  );
}

function Stat({ label, total }: { label: string; total: PeriodTotal | null | undefined }) {
  const shown = useCountUp(total?.pos);
  return (
    <div>
      <p className="slab">{label}</p>
      <p className="sval dsp">{total && shown !== undefined ? shortMoney(shown) : "—"}</p>
    </div>
  );
}

/**
 * "Resolution in action": the strip along the bottom of the hero, with the POS resolved today, this month, this
 * financial year and till date, and the latest resolutions scrolling past. Until figures arrive (loading, not configured,
 * or CGreen's database unreachable) it shows "—" placeholders, never made-up numbers.
 */
export function LiveStrip({ summary }: { summary: LiveSummary }) {
  const feed = summary?.feed ?? [];
  // The feed is short (a few rows): repeat it so one copy outruns the strip, then twice for a seamless loop.
  const copy = feed.length ? Array.from({ length: Math.ceil(8 / feed.length) }, () => feed).flat() : [];
  const stats = [
    ["Today", summary?.totals.today],
    ["This month", summary?.totals.month],
    [financialYear(new Date()), summary?.totals.year],
    ["Till date", summary?.totals.all],
  ] as const;

  return (
    <div className="strip">
      <div className="wrap stripIn">
        <p className="live">
          <span className="ldot" aria-hidden="true" />
          Resolution in action · Live
        </p>
        <div className="sfix">
          {stats.map(([label, total]) => (
            <Stat key={label} label={label} total={total} />
          ))}
        </div>
        {copy.length ? (
          <div className="mq" aria-hidden="true">
            <div className="mqT">
              {[...copy, ...copy].map((row, i) => (
                <span key={i} className="tkt">
                  <span className="tav">{row.maskedName?.[0] ?? <Check size={13} strokeWidth={3} />}</span>
                  {row.maskedName ? (
                    <>
                      <strong>{row.maskedName}</strong> resolved
                    </>
                  ) : (
                    "Resolved"
                  )}{" "}
                  <span className="amt">{money(row.pos)}</span> POS · {row.product}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <p className="lnote">{waiting(summary)}</p>
        )}
      </div>
    </div>
  );
}
