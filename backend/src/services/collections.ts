import { createPool, type RowDataPacket } from "mysql2/promise";
import { env } from "../config/env.js";

// Rows of the two views in CGreen's cgreeninternalworkdb. They hold no loan numbers or lenders, and of a borrower's
// name only its first two letters.
type FeedRow = { name_start: string | null; product: string; amount: string; collected_at_ist: string };
type TotalsRow = { today_amount: string; today_accounts: number; month_amount: string; month_accounts: number; year_amount: string; year_accounts: number };
export type CollectionsSummary = ReturnType<typeof toSummary>;

/** "KA" -> "Ka••••". null when the name doesn't start with two letters (blank, digits, stray characters). */
export const maskName = (start: string | null) =>
  start && /^\p{L}{2}$/u.test(start) ? `${start[0].toUpperCase()}${start[1].toLowerCase()}••••` : null;

/** The views' rows as the landing page's "Resolution in action" data. The views' times are IST wall-clock. */
export function toSummary(feed: FeedRow[], totals: TotalsRow | undefined) {
  // No totals row = nothing collected yet this financial year.
  const period = (amount: string | undefined, accounts: number | undefined) => ({ amount: Number(amount ?? 0), accounts: accounts ?? 0 });
  return {
    feed: feed.map((row) => ({
      maskedName: maskName(row.name_start), product: row.product, amount: Number(row.amount), collectedAt: `${row.collected_at_ist.replace(" ", "T")}+05:30`,
    })),
    totals: {
      today: period(totals?.today_amount, totals?.today_accounts),
      month: period(totals?.month_amount, totals?.month_accounts),
      year: period(totals?.year_amount, totals?.year_accounts),
    },
  };
}

// dateStrings: DATETIMEs come back as written ("2026-11-30 15:54:31"), not shifted by this machine's timezone.
const pool = env.CGREEN_DB_URL ? createPool({ uri: env.CGREEN_DB_URL, connectionLimit: 2, connectTimeout: 5_000, dateStrings: true }) : null;

// ponytail: per-process cache, fine for one API instance; each instance queries on its own if the API is scaled out
const CACHE_MS = 15_000; // with the page's 15 s refresh, a new payment shows within ~30 s; at most 2 queries per 15 s
let cache: { at: number; summary: Promise<CollectionsSummary> } | undefined;

/** Latest payments (newest row first) and today / month / financial-year totals, at most 15 s old. null = CGREEN_DB_URL not set. */
export function collectionsSummary() {
  if (!pool) return null;
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    const summary = Promise.all([
      pool.query<RowDataPacket[]>("SELECT name_start, product, amount, collected_at_ist FROM cgreeninternalworkdb.public_collection_feed"),
      pool.query<RowDataPacket[]>("SELECT * FROM cgreeninternalworkdb.public_collection_totals"),
    ]).then(([[feed], [totals]]) => toSummary(feed as FeedRow[], totals[0] as TotalsRow | undefined));
    cache = { at: Date.now(), summary };
    summary.catch(() => { if (cache?.summary === summary) cache = undefined; }); // a failure is retried on the next request
  }
  return cache.summary;
}
