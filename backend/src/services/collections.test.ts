import { describe, expect, it, vi } from "vitest";
import { cached, maskName, toSummary, viewQuery } from "./collections.js";

describe("toSummary (landing page collection figures)", () => {
  it("turns view rows into masked names, numbers and IST timestamps", () => {
    const summary = toSummary(
      [{ name_start: "KA", product: "Credit card", pos: "48210", resolved_at_ist: "2026-11-30 15:53:46" }],
      {
        today_pos: "263545", today_accounts: 10, month_pos: "1232087", month_accounts: 55, year_pos: "182933789", year_accounts: 6935,
        all_pos: "205277336", all_accounts: 8296,
      },
    );
    expect(summary.totals.all).toEqual({ pos: 205277336, accounts: 8296 });
    expect(summary.totals.month).toEqual({ pos: 1232087, accounts: 55 });
    // The feed is the latest resolutions: the POS resolved, not the payment.
    expect(summary.feed).toEqual([{ maskedName: "Ka••••", product: "Credit card", pos: 48210, resolvedAt: "2026-11-30T15:53:46+05:30" }]);
    expect(new Date(summary.feed[0]!.resolvedAt).toISOString()).toBe("2026-11-30T10:23:46.000Z");
  });

  it("reads a NULL sum as nothing resolved, and the older amounts view (no POS columns) as unknown, never ₹0", () => {
    const nothingYet = { today_pos: null, today_accounts: 0, month_pos: "5", month_accounts: 1, year_pos: "5", year_accounts: 1, all_pos: "5", all_accounts: 1 };
    expect(toSummary([], nothingYet).totals.today).toEqual({ pos: 0, accounts: 0 });
    const olderView = { today_amount: "496779", today_accounts: 78, month_accounts: 1801, year_accounts: 8282, all_accounts: 8299 };
    expect(toSummary([], olderView).totals).toEqual({ today: null, month: null, year: null, all: null });
    expect(toSummary([], undefined).totals.year).toBeNull();
  });

  it("runs a view's own query with the shared resolutions inlined, as an aliased subquery", () => {
    for (const view of ["public_collection_feed", "public_collection_totals"]) {
      const sql = viewQuery(view);
      expect(sql).not.toContain("cgreeninternalworkdb.pos_resolutions");
      expect(sql).toMatch(/FROM \(\s*WITH\s+cut AS \([\s\S]*WHERE nth = 1\) (pr|c)\b/);
    }
  });

  it("masks only names that start with two letters", () => {
    expect([maskName("ni"), maskName("Ka"), maskName(null), maskName(""), maskName("9A"), maskName("A.")]).toEqual(["Ni••••", "Ka••••", null, null, null, null]);
  });
});

describe("cached (slow view queries)", () => {
  it("answers with the previous result while a reload runs, waits once it is too old, and retries a failure", async () => {
    vi.useFakeTimers();
    let n = 0;
    let fail = false;
    const load = vi.fn(async () => {
      if (fail) throw new Error("database unreachable");
      return ++n;
    });
    const get = cached(60_000, 3_600_000, load);

    expect(await get()).toBe(1); // first call waits for the load
    expect(await get()).toBe(1); // fresh: no reload
    expect(load).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(61_000);
    expect(await get()).toBe(1); // stale: previous result now, reload in the background
    expect(await get()).toBe(2); // the reload's result
    expect(load).toHaveBeenCalledTimes(2);

    fail = true;
    vi.advanceTimersByTime(61_000);
    expect(await get()).toBe(2); // the failed reload doesn't reach the caller (or crash the process)
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    fail = false;
    expect(await get()).toBe(2); // still stale: retried in the background
    expect(await get()).toBe(3);

    vi.advanceTimersByTime(3_700_000);
    await expect(get()).resolves.toBe(4); // over an hour old: waits for fresh figures
    vi.useRealTimers();
  });
});
