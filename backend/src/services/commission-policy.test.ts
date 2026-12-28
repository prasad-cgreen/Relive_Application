import { commissionMismatches, type Commission } from "@relive/shared";
import { describe, expect, it } from "vitest";

const december = (offer: number) => ({ offer, other: 0 });
const later = (other: number) => ({ offer: 0, other });
/** Only which figure is wrong, and what it should be. */
const wrong = (...args: Parameters<typeof commissionMismatches>) => Object.fromEntries(commissionMismatches(...args).map(({ column, policy }) => [column, policy]));

describe("commission against the policy", () => {
  it("agrees with every example on the posters and in the FAQ", () => {
    // [settlement, CSP normal, CSP December, distributor normal, distributor December]
    for (const [settled, csp, cspOffer, distributor, distributorOffer] of [[50_000, 1_000, 2_000, 250, 500], [100_000, 2_000, 4_000, 500, 1_000], [200_000, 4_000, 8_000, 1_000, 2_000], [500_000, 10_000, 20_000, 2_500, 5_000], [1_000_000, 20_000, 40_000, 5_000, 10_000]] as const) {
      const row = (each: number, commission: number): Commission => ({ enquiries: 1, perEnquiry: each, enquiryCommission: each, amountSettled: settled, settledCommission: commission, total: each + commission, paid: each, pending: commission });
      expect(wrong("MERCHANT", row(40, cspOffer), december(1))).toEqual({});
      expect(wrong("MERCHANT", row(40, csp), later(1))).toEqual({});
      expect(wrong("DISTRIBUTOR", row(10, distributorOffer), december(1))).toEqual({});
      expect(wrong("DISTRIBUTOR", row(10, distributor), later(1))).toEqual({});
      // The normal rate for a December customer, and the other way round.
      expect(wrong("MERCHANT", row(40, csp), december(1))).toMatchObject({ settledCommission: cspOffer, total: 40 + cspOffer, pending: cspOffer });
      expect(wrong("DISTRIBUTOR", row(10, distributorOffer), later(1))).toMatchObject({ settledCommission: distributor });
    }
  });

  it("finds a wrong count, rate, sum and balance, each worked out from the right figures before it", () => {
    const sheet = { enquiries: 31, perEnquiry: 10, enquiryCommission: 310, amountSettled: 185_000, settledCommission: 925, total: 1_235, paid: 900, pending: 335 };
    expect(commissionMismatches("DISTRIBUTOR", sheet, december(10))).toEqual([
      { column: "enquiries", sheet: 31, policy: 10, why: "customers with an NPA or write-off loan" },
      { column: "enquiryCommission", sheet: 310, policy: 100, why: "10 × ₹10" },
      { column: "settledCommission", sheet: 925, policy: 1_850, why: "1% of ₹1,85,000, registered in December" },
      { column: "total", sheet: 1_235, policy: 1_950, why: "₹100 + ₹1,850" },
      { column: "pending", sheet: 335, policy: 1_050, why: "₹1,950 − ₹900 paid" },
    ]);
    expect(wrong("MERCHANT", { enquiries: 2, perEnquiry: 10, enquiryCommission: 20, total: 20 }, december(2))).toEqual({ perEnquiry: 40, enquiryCommission: 80, total: 80 });
    expect(wrong("MERCHANT", { enquiries: 1, perEnquiry: 40, enquiryCommission: 40, total: 40, paid: 100, pending: 0 }, december(1))).toEqual({ pending: -60 }); // paid too much
  });

  it("accepts anything between the two rates when customers registered both in and outside the offer, or Relive knows none", () => {
    const row = (settledCommission: number): Commission => ({ enquiries: 2, amountSettled: 100_000, settledCommission, total: 80 + settledCommission });
    for (const right of [2_000, 3_000, 4_000]) expect(wrong("MERCHANT", row(right), { offer: 1, other: 1 })).toEqual({});
    for (const bad of [1_000, 5_000]) expect(commissionMismatches("MERCHANT", row(bad), { offer: 1, other: 1 })).toEqual([{ column: "settledCommission", sheet: bad, policy: null, why: "between ₹2,000 (2%) and ₹4,000 (4% for customers who registered in December)" }]);
    expect(wrong("MERCHANT", row(4_000), { offer: 0, other: 0 })).toEqual({ enquiries: 0, total: 4_000 });
  });

  it("leaves alone rounding, blank cells, rows with only names, and levels without a rate", () => {
    expect(wrong("MERCHANT", { enquiries: 1, amountSettled: 33_333, settledCommission: 1_333, total: 1_373 }, december(1))).toEqual({}); // 4% is 1,333.32
    expect(wrong("MERCHANT", { enquiries: 1 }, december(1))).toEqual({});
    expect(wrong("MERCHANT", { enquiries: 0, total: 0, pending: 0 }, december(3))).toEqual({});
    expect(wrong("SUPER_DISTRIBUTOR", { enquiries: 5, perEnquiry: 99, total: 7 }, december(1))).toEqual({});
  });
});
