import { readFileSync } from "node:fs";
import { createPool, type RowDataPacket } from "mysql2/promise";
import { env } from "../config/env.js";

// Rows of the two views in CGreen's cgreeninternalworkdb (backend/sql/cgreen-public-views.sql). They hold no loan
// numbers or lenders, and of a borrower's name only its first two letters.
type FeedRow = { name_start: string | null; product: string; amount: string; collected_at_ist: string };
// The *_pos columns are missing while the database still has the older totals view (amounts collected).
type TotalsRow = {
  today_pos?: string | null; today_accounts: number; month_pos?: string | null; month_accounts: number;
  year_pos?: string | null; year_accounts: number; all_pos?: string | null; all_accounts: number;
};
export type CollectionsSummary = ReturnType<typeof toSummary>;

/** "KA" -> "Ka••••". null when the name doesn't start with two letters (blank, digits, stray characters). */
export const maskName = (start: string | null) =>
  start && /^\p{L}{2}$/u.test(start) ? `${start[0].toUpperCase()}${start[1].toLowerCase()}••••` : null;

/** The views' rows as the landing page's "Resolution in action" data: the latest payments, and the POS resolved today,
 * this month, this financial year and till date. The views' times are IST wall-clock. */
export function toSummary(feed: FeedRow[], totals: TotalsRow | undefined) {
  // null (shown as "—", never a false ₹0) until the view has the POS columns; a NULL sum is nothing resolved yet.
  const period = (pos: string | null | undefined, accounts: number | undefined) =>
    pos === undefined ? null : { pos: Number(pos ?? 0), accounts: accounts ?? 0 };
  return {
    feed: feed.map((row) => ({
      maskedName: maskName(row.name_start), product: row.product, amount: Number(row.amount), collectedAt: `${row.collected_at_ist.replace(" ", "T")}+05:30`,
    })),
    totals: {
      today: period(totals?.today_pos, totals?.today_accounts),
      month: period(totals?.month_pos, totals?.month_accounts),
      year: period(totals?.year_pos, totals?.year_accounts),
      all: period(totals?.all_pos, totals?.all_accounts),
    },
  };
}

/**
 * `load()`'s latest result, loaded again once it is `ttl` ms old. While that runs, callers get the previous result if
 * it is under `stale` ms old, so no request waits on a slow query. A failed load is retried on the next call.
 */
export function cached<T>(ttl: number, stale: number, load: () => Promise<T>) {
  let last: { at: number; value: T } | undefined;
  let running: Promise<T> | undefined;
  return (): Promise<T> => {
    const age = last ? Date.now() - last.at : Infinity;
    if (age > ttl && !running) {
      const at = Date.now();
      const run = load().then((value) => (last = { at, value }).value);
      running = run;
      // Also handles a failure nobody awaits (a caller got the previous result), which would otherwise crash the API.
      run.then(() => (running = undefined), () => (running = undefined));
    }
    return last && age < stale ? Promise.resolve(last.value) : running!;
  };
}

// dateStrings: DATETIMEs come back as written ("2026-11-30 15:54:31"), not shifted by this machine's timezone.
const pool = env.CGREEN_DB_URL ? createPool({ uri: env.CGREEN_DB_URL, connectionLimit: 2, connectTimeout: 5_000, dateStrings: true }) : null;
const rows = (sql: string) => pool!.query<RowDataPacket[]>(sql).then(([result]) => result);

// ponytail: per-process caches, fine for one API instance; each instance queries on its own if the API is scaled out
// With the page's 15 s refresh, a new payment shows within ~30 s and its resolved POS within ~75 s.
const latestPayments = cached(15_000, 15_000, () =>
  rows("SELECT name_start, product, amount, collected_at_ist FROM cgreeninternalworkdb.public_collection_feed").then((r) => r as FeedRow[]));
/** The totals view's own query, from backend/sql/cgreen-public-views.sql (not in the production image). */
const totalsViewQuery = () => {
  const statement = readFileSync(new URL("../../sql/cgreen-public-views.sql", import.meta.url), "utf8")
    .replace(/^--.*$/gm, "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith("CREATE OR REPLACE VIEW cgreeninternalworkdb.public_collection_totals AS"));
  if (!statement) throw new Error("public_collection_totals not found in cgreen-public-views.sql");
  return statement.replace(/^CREATE OR REPLACE VIEW \S+ AS/, "");
};

// The POS view takes ~4 s: refreshed once a minute, and an older figure (up to an hour) is shown while it runs.
// ponytail: while the database still has the older view (amounts collected; the copy we read is read-only, so only its
// admin can replace it), the view's query runs here instead. That needs SELECT on appcgreennewdb, which local logins
// have; anywhere else it fails and the older view's row is kept ("—"). Delete once the view has the *_pos columns.
const posTotals = cached(60_000, 60 * 60_000, async () => {
  const [row] = (await rows("SELECT * FROM cgreeninternalworkdb.public_collection_totals")) as TotalsRow[];
  if (!row || "all_pos" in row) return row;
  return Promise.resolve()
    .then(() => rows(totalsViewQuery()))
    .then(([direct]) => direct as TotalsRow, () => row);
});

/** Latest payments (newest row first) and the POS resolved today / this month / this financial year / till date. null = CGREEN_DB_URL not set. */
export async function collectionsSummary() {
  if (!pool) return null;
  const [feed, totals] = await Promise.all([latestPayments(), posTotals()]);
  return toSummary(feed, totals);
}
