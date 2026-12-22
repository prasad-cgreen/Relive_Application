// Builds a PDF of a stored credit report from its data (credit_reports.report_json), for when the bureau's own PDF was
// never copied (see services/report-pdf.ts) and its temporary link has expired. Used by `npm run report-pdf`.
// Rendered by Edge or Chrome on this computer through playwright-core (root devDependency): a local staff tool only.
import { createRequire } from "node:module";
import type { NormalizedReport } from "../services/bureau.js";
import { scoreBandLabel } from "../services/credit-score.js";

type Customer = { name: string; dateOfBirth: Date | null; mobileLast4: string };
type Report = { id: string; bureau: string; score: number; retrievedAt: Date; reportJson: unknown };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const rupees = (value: number | null | undefined) => (value == null ? "-" : `₹${Math.round(value).toLocaleString("en-IN")}`);
const ist = (date: Date) => date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const monthLabel = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  return year && m ? new Date(Date.UTC(year, m - 1, 1)).toLocaleString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }) : month;
};
const BUREAU: Record<string, string> = { CRIF: "CRIF High Mark", EXPERIAN: "Experian" };

/** The report as an HTML page. Every value from the report goes through esc(). */
export function reportHtml(customer: Customer, report: Report) {
  const data = report.reportJson as NormalizedReport;
  const s = data.summary;
  const bureau = BUREAU[report.bureau] ?? report.bureau;
  const band = scoreBandLabel(report.bureau, report.score);
  const facts: [string, string][] = [
    ["Open accounts", String(s?.openAccounts ?? 0)],
    ["Closed accounts", String(s?.closedAccounts ?? 0)],
    ["Total outstanding", rupees(s?.totalBalance)],
    ["Overdue amount", rupees((data.accounts ?? []).reduce((sum, a) => sum + (a.pastDue ?? 0), 0))],
    ["On-time payments", `${s?.onTimePayments ?? 0}%`],
    ["Credit card use", s?.creditUtilization == null ? "No cards" : `${s.creditUtilization}%`],
    ["Average age of open accounts", s?.creditAgeMonths == null ? "-" : `${Math.floor(s.creditAgeMonths / 12)} y ${s.creditAgeMonths % 12} m`],
    ["Enquiries, last 6 months", s?.enquiriesLast6Months == null ? "-" : String(s.enquiriesLast6Months)],
    ["Highest credit", rupees(s?.highestCredit)],
    ["Late months", s?.lateMonths ? `${s.lateMonths.upTo30} up to 30 days · ${s.lateMonths.upTo60} up to 60 · ${s.lateMonths.over60} over 60` : "-"],
  ];
  const accounts = [...(data.accounts ?? [])].sort((a, b) => (a.status === b.status ? b.balance - a.balance : a.status === "Active" ? -1 : 1));
  const history = (months: NormalizedReport["paymentHistory"]) =>
    (months ?? []).slice(0, 24).map((m) =>
      `<span class="m ${m.status}" title="${esc(m.month)}"><b>${esc(monthLabel(m.month))}</b>${m.daysPastDue > 0 ? esc(String(m.daysPastDue)) : "✓"}</span>`).join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Credit report</title><style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size: 11px; line-height: 1.45; color: #183b2f; }
  header { display: flex; justify-content: space-between; align-items: center; background: #163e2d; color: #fff; padding: 12px 16px; border-radius: 8px; }
  header strong { font-size: 20px; letter-spacing: -0.5px; } header span { font-size: 10px; font-weight: 700; letter-spacing: 1.5px; text-transform: uppercase; color: #b9d6a8; }
  .note { margin: 8px 0 14px; padding: 8px 12px; background: #fff7e0; border: 1px solid #f0d78c; border-radius: 6px; color: #6b5310; }
  h1 { margin: 0 0 2px; font-size: 18px; } h2 { margin: 18px 0 8px; font-size: 13px; text-transform: uppercase; letter-spacing: 1px; color: #4f6358; }
  .who { color: #4f6358; margin-bottom: 12px; }
  .score { display: flex; gap: 14px; align-items: center; padding: 12px 14px; background: #edf3e6; border: 1px solid #d5e3c8; border-radius: 8px; }
  .score .n { font-size: 34px; font-weight: 800; color: #216b49; line-height: 1; }
  table { width: 100%; border-collapse: collapse; }
  .facts td { padding: 5px 8px 5px 0; border-top: 1px solid #d5e3c8; } .facts td:first-child { color: #4f6358; width: 40%; } .facts td:last-child { font-weight: 600; }
  .acct { break-inside: avoid; border: 1px solid #d5e3c8; border-radius: 8px; padding: 10px 12px; margin-bottom: 8px; }
  .acct .top { display: flex; justify-content: space-between; gap: 8px; font-weight: 700; font-size: 12px; }
  .tag { font-size: 10px; font-weight: 700; padding: 1px 8px; border-radius: 10px; background: #edf3e6; color: #216b49; white-space: nowrap; }
  .tag.Closed { background: #eef0ef; color: #6b7a72; }
  .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 4px 12px; margin: 6px 0; }
  .grid div span { display: block; color: #6b7a72; font-size: 10px; } .grid div { font-weight: 600; }
  .hist { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 4px; }
  .m { width: 38px; text-align: center; border-radius: 4px; padding: 2px 0; font-size: 10px; font-weight: 700; }
  .m b { display: block; font-size: 8px; font-weight: 400; } .m.ontime { background: #e3f1d9; color: #216b49; } .m.late { background: #fbe1dc; color: #a0301b; }
  .bad { color: #a0301b; }
  ul { margin: 0; padding-left: 18px; }
  footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #d5e3c8; color: #7d8f84; font-size: 9.5px; }
</style></head><body>
<header><strong>re·live</strong><span>Credit report</span></header>
<div class="note">Built by Relive from the ${esc(bureau)} data stored on ${esc(ist(report.retrievedAt))} IST. This is not the bureau's own PDF, whose download link has expired.</div>
<h1>${esc(customer.name || "Name not given")}</h1>
<div class="who">Mobile ending ${esc(customer.mobileLast4)}${customer.dateOfBirth ? ` · Born ${esc(customer.dateOfBirth.toISOString().slice(0, 10))}` : ""} · Report ${esc(report.id)}</div>
<div class="score"><div class="n">${esc(String(report.score))}</div><div><strong>${esc(bureau)} score</strong><br>${esc(band ?? "")}</div></div>
<h2>Summary</h2>
<table class="facts">${facts.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>
${data.paymentHistory?.length ? `<h2>Payment history, all accounts (newest first, days past due)</h2><div class="hist">${history(data.paymentHistory)}</div>` : ""}
<h2>Accounts (${accounts.length})</h2>
${accounts.map((a) => `<div class="acct">
  <div class="top"><span>${esc(a.lender || "Lender not given")} · ${esc(a.type || "Account")}</span><span class="tag ${esc(a.status)}">${esc(a.status)}</span></div>
  <div class="grid">
    <div><span>Account</span>${esc(a.accountNumber || "-")}</div>
    <div><span>Opened</span>${esc(a.openDate || "-")}</div>
    <div><span>${a.creditLimit != null ? "Credit limit" : "Sanctioned"}</span>${esc(rupees(a.creditLimit ?? a.sanctionedAmount))}</div>
    <div><span>Outstanding</span>${esc(rupees(a.balance))}</div>
    <div${a.pastDue > 0 ? ' class="bad"' : ""}><span>Overdue</span>${esc(rupees(a.pastDue))}</div>
  </div>
  ${a.history?.length ? `<div class="hist">${history(a.history)}</div>` : ""}
</div>`).join("")}
${data.insights?.length ? `<h2>Notes</h2><ul>${data.insights.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}
<footer>Contains personal data: for the Relive team only. Generated ${esc(ist(new Date()))} IST.</footer>
</body></html>`;
}

/** Renders the page to a PDF with the Edge or Chrome installed on this computer. */
export async function buildReportPdf(customer: Customer, report: Report): Promise<Buffer> {
  const require = createRequire(import.meta.url);
  const { chromium } = require("playwright-core") as typeof import("playwright-core");
  let browser;
  for (const channel of ["msedge", "chrome"]) {
    try {
      browser = await chromium.launch({ channel });
      break;
    } catch {
      // try the next browser
    }
  }
  if (!browser) throw new Error("Building the PDF needs Microsoft Edge or Google Chrome installed on this computer.");
  try {
    const page = await browser.newPage();
    await page.setContent(reportHtml(customer, report), { waitUntil: "load" });
    return await page.pdf({ format: "A4", printBackground: true, margin: { top: "14mm", bottom: "14mm", left: "12mm", right: "12mm" } });
  } finally {
    await browser.close();
  }
}
