import type { Commission, PartnerKind } from "./index.js";
import type { CommissionColumn } from "./partner-sheet.js";

/**
 * The published commission (the "December Dhamaka" posters and the CSP FAQ), in rupees and percent of the settlement:
 * `each`: once per customer who registered and has an NPA or written-off loan. `offer`: when that customer registered during
 * the offer, even if their loan is settled later. Super distributors have no rate yet.
 */
export const COMMISSION_POLICY: Partial<Record<PartnerKind, { each: number; percent: number; offer: number }>> = {
  MERCHANT: { each: 40, percent: 2, offer: 4 },
  DISTRIBUTOR: { each: 10, percent: 0.5, offer: 1 },
};
/** 1 to 31 December 2026, Indian time. */
export const COMMISSION_OFFER = { from: "2026-12-01T00:00:00+05:30", until: "2027-01-01T00:00:00+05:30" };

/** A partner's customers with an NPA or written-off loan, by whether they registered during the offer. */
export type EligibleCustomers = { offer: number; other: number };
/** A figure of the sheet that isn't what the policy gives. `policy`: null when it can only be said within limits (`why`). */
export type CommissionMismatch = { column: CommissionColumn; sheet: number; policy: number | null; why: string };

const money = (amount: number) => `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const paise = (amount: number) => Math.round(amount * 100) / 100;

/**
 * The figures in a partner's row that don't follow the policy, in the sheet's order. The amount settled and paid are taken
 * from the sheet, as Relive doesn't know them; how many customers count comes from Relive. Each figure is worked out from
 * the right ones before it, so one wrong count doesn't make the total look right. Less than a rupee is rounding.
 */
export function commissionMismatches(kind: PartnerKind, sheet: Commission, eligible: EligibleCustomers): CommissionMismatch[] {
  const rate = COMMISSION_POLICY[kind];
  if (!rate || !Object.values(sheet).some(Boolean)) return []; // no rate, or a row with only names
  const wrong: CommissionMismatch[] = [];
  const check = (column: CommissionColumn, policy: number, why: string) => {
    const given = sheet[column];
    if (given !== undefined && Math.abs(given - policy) >= 1) wrong.push({ column, sheet: given, policy, why });
    return policy;
  };
  const count = check("enquiries", eligible.offer + eligible.other, "customers with an NPA or write-off loan");
  check("perEnquiry", rate.each, "for each of them");
  const registrations = check("enquiryCommission", count * rate.each, `${count} × ${money(rate.each)}`);

  const amount = sheet.amountSettled ?? 0;
  const [low, high] = [rate.percent, rate.offer].map((percent) => paise((amount * percent) / 100)) as [number, number];
  const given = sheet.settledCommission;
  let settlements: number | undefined;
  if (Boolean(eligible.offer) === Boolean(eligible.other)) {
    // Both kinds of customer, or none that Relive knows: whose loan was settled isn't in the sheet, so either rate can be right, or some of each.
    if (given !== undefined && (given <= low - 1 || given >= high + 1)) wrong.push({ column: "settledCommission", sheet: given, policy: null, why: `between ${money(low)} (${rate.percent}%) and ${money(high)} (${rate.offer}% for customers who registered in December)` });
    else settlements = given ?? (amount ? undefined : 0);
  } else {
    const offer = eligible.other === 0;
    settlements = check("settledCommission", offer ? high : low, `${offer ? rate.offer : rate.percent}% of ${money(amount)}${offer ? ", registered in December" : ""}`);
  }
  if (settlements === undefined) return wrong;
  const total = check("total", paise(registrations + settlements), `${money(registrations)} + ${money(settlements)}`);
  if (sheet.paid !== undefined) check("pending", paise(total - sheet.paid), `${money(total)} − ${money(sheet.paid)} paid`);
  return wrong;
}
