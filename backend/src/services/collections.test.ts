import { describe, expect, it } from "vitest";
import { maskName, toSummary } from "./collections.js";

describe("toSummary (landing page collection figures)", () => {
  it("turns view rows into masked names, numbers and IST timestamps", () => {
    const summary = toSummary(
      [{ name_start: "KA", product: "Credit card", amount: "23184.00", collected_at_ist: "2026-11-30 15:53:46" }],
      { today_amount: "496779.00", today_accounts: 78, month_amount: "15026076.25", month_accounts: 1801, year_amount: "79903974.26", year_accounts: 8282 },
    );
    expect(summary.feed).toEqual([{ maskedName: "Ka••••", product: "Credit card", amount: 23184, collectedAt: "2026-11-30T15:53:46+05:30" }]);
    expect(new Date(summary.feed[0].collectedAt).toISOString()).toBe("2026-11-30T10:23:46.000Z");
    expect(summary.totals.month).toEqual({ amount: 15026076.25, accounts: 1801 });
  });

  it("reads a missing totals row (nothing collected yet this year) as zeros", () => {
    expect(toSummary([], undefined).totals.year).toEqual({ amount: 0, accounts: 0 });
  });

  it("masks only names that start with two letters", () => {
    expect([maskName("ni"), maskName("Ka"), maskName(null), maskName(""), maskName("9A"), maskName("A.")]).toEqual(["Ni••••", "Ka••••", null, null, null, null]);
  });
});
