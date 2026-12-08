// Fills or refreshes credit_reports.loan_category (write-off / NPA / other) and dpd_days (each loan's days past due), see
// services/bureau.ts, for every report, from the bureau answer stored with it; the bureau isn't called again. Run it once
// after the columns are added, and again whenever the rule changes. "No credit history" reports: OTHER, no loans. New
// reports get both when they're saved.
//   npm run backfill-loan-category -w backend
import { production } from "./clients.js";
import { normalizeCrif, normalizeExperian, type LoanCategory, type LoanDpd } from "../services/bureau.js";

const reports = await production.creditReport.findMany({ select: { id: true, bureau: true, status: true, loanCategory: true, dpdDays: true, rawResponse: true } });
const changes = new Map<string, number>(); // "NPA -> WRITE_OFF": count
let dpdFilled = 0, unreadable = 0;
for (const { id, bureau, status, loanCategory: before, dpdDays: dpdBefore, rawResponse } of reports) {
  const raw = rawResponse as any;
  const parsed: { loanCategory: LoanCategory; dpdDays: LoanDpd[] } | null | undefined = status === "NO_RECORD" ? { loanCategory: "OTHER", dpdDays: [] }
    : bureau === "EXPERIAN" ? normalizeExperian(raw?.inprofileResponse) : bureau === "CRIF" ? normalizeCrif(raw?.bureauData?.credit_report) : null;
  if (!parsed) { unreadable += 1; continue; }
  const dpdChanged = JSON.stringify(dpdBefore) !== JSON.stringify(parsed.dpdDays);
  if (parsed.loanCategory === before && !dpdChanged) continue;
  await production.creditReport.update({ where: { id }, data: { loanCategory: parsed.loanCategory, dpdDays: parsed.dpdDays } });
  if (dpdChanged) dpdFilled += 1;
  if (parsed.loanCategory !== before) {
    const change = `${before ?? "empty"} -> ${parsed.loanCategory}`;
    changes.set(change, (changes.get(change) ?? 0) + 1);
  }
}
const changed = [...changes.values()].reduce((sum, n) => sum + n, 0);
console.log(`${reports.length} reports checked. Category: ${changed} changed${changed ? ` (${[...changes].map(([change, n]) => `${n} ${change}`).join(", ")})` : ""}.`
  + ` DPD days: ${dpdFilled} filled or updated.` + (unreadable ? ` ${unreadable} have no readable bureau answer and were left as they are.` : ""));
await production.$disconnect();
