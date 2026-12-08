import { readFileSync } from "node:fs";
import { createPool, type RowDataPacket } from "mysql2/promise";
import { env } from "../config/env.js";

// Rows of the two public views in CGreen's cgreeninternalworkdb (backend/sql/cgreen-public-views.sql). They hold no
// loan numbers or lenders, and of a borrower's name only its first two letters. The feed is the latest resolutions.
type FeedRow = { name_start: string | null; product: string; pos: string; resolved_at_ist: string };
// The *_pos columns are missing while the database still has the older totals view (amounts collected).
type TotalsRow = {
  today_pos?: string | null; today_accounts: number; month_pos?: string | null; month_accounts: number;
  year_pos?: string | null; year_accounts: number; all_pos?: string | null; all_accounts: number;
};
export type CollectionsSummary = ReturnType<typeof toSummary>;

/** "KA" -> "Ka••••". null when the name doesn't start with two letters (blank, digits, stray characters). */
export const maskName = (start: string | null) =>
  start && /^\p{L}{2}$/u.test(start) ? `${start[0].toUpperCase()}${start[1].toLowerCase()}••••` : null;

/** The views' rows as the landing page's "Resolution in action" data: the latest resolutions (POS resolved), and the POS
 * resolved today, this month, this financial year and till date. The views' times are IST wall-clock. */
export function toSummary(feed: FeedRow[], totals: TotalsRow | undefined) {
  // null (shown as "—", never a false ₹0) until the view has the POS columns; a NULL sum is nothing resolved yet.
  const period = (pos: string | null | undefined, accounts: number | undefined) =>
    pos === undefined ? null : { pos: Number(pos ?? 0), accounts: accounts ?? 0 };
  return {
    feed: feed.map((row) => ({
      maskedName: maskName(row.name_start), product: row.product, pos: Number(row.pos), resolvedAt: `${row.resolved_at_ist.replace(" ", "T")}+05:30`,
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
/** A view's own query, from backend/sql/cgreen-public-views.sql (not in the production image), pos_resolutions inlined. */
export const viewQuery = (view: string) => {
  const statements = readFileSync(new URL("../../sql/cgreen-public-views.sql", import.meta.url), "utf8")
    .replace(/^--.*$/gm, "")
    .split(";")
    .map((s) => s.trim());
  const body = (name: string) => {
    const head = `CREATE OR REPLACE VIEW cgreeninternalworkdb.${name} AS`;
    const statement = statements.find((s) => s.startsWith(head));
    if (!statement) throw new Error(`${name} not found in cgreen-public-views.sql`);
    return statement.slice(head.length);
  };
  return body(view).replaceAll("cgreeninternalworkdb.pos_resolutions", `(${body("pos_resolutions")})`);
};
/**
 * A view's rows, or, while CGreen's database still has an older version of it (`current` says no), the view's query
 * run here instead. ponytail: that needs SELECT on appcgreennewdb, which local logins have; anywhere else it fails and
 * `fallback` is used. Delete once the database has the views from cgreen-public-views.sql.
 */
const fromView = async <T>(view: string, current: (rows: T[]) => boolean, fallback: (rows: T[]) => T[]) => {
  const found = (await rows(`SELECT * FROM cgreeninternalworkdb.${view}`)) as T[];
  if (current(found)) return found;
  return rows(viewQuery(view)).then((direct) => direct as T[], () => fallback(found));
};

// Both views run the ~4 s resolution query: refreshed once a minute, and an older figure (up to an hour) is shown
// while that runs. With the page's 15 s refresh, a new resolution shows within ~75 s.
const latestResolutions = cached(60_000, 60 * 60_000, () =>
  fromView<FeedRow>("public_collection_feed", (r) => !r.length || "pos" in r[0]!, () => [])); // older view: payments, not shown
const posTotals = cached(60_000, 60 * 60_000, async () => {
  const [row] = await fromView<TotalsRow>("public_collection_totals", (r) => !r[0] || "all_pos" in r[0], (r) => r);
  return row;
});

/** Latest resolutions (newest first) and the POS resolved today / this month / this financial year / till date. null = CGREEN_DB_URL not set. */
export async function collectionsSummary() {
  if (!pool) return null;
  const [feed, totals] = await Promise.all([latestResolutions(), posTotals()]);
  return toSummary(feed, totals);
}
