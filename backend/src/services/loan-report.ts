// The Super Admin's Excel file with every loan of every onboarded customer, from their latest CRIF or Experian report. The
// layout is the one of CGreen's own "CRIF PDF to Excel" tool, for everyone at once and without uploading anything: the same
// two tabs, with the same columns in the same order (also its spelling), and its rules: a 0 where the bureau left something
// empty, active loans on yellow, overdue amounts in red. Added at the end: the mobile number, as two customers can have the
// same name, and which bureau it is. Names, numbers and account numbers are in full, so it is for the Super Admin only.
import { Prisma } from "../generated/relive/client.js";
import { among, rowsOf } from "../database/sql.js";
import type { Cell, Table } from "../lib/spreadsheet.js";
import { reportedLoans } from "./bureau.js";
import { allCustomers } from "./customer.js";

const AT_ONCE = 50; // customers: a bureau's answer can be 0.5 MB
const BUREAU: Record<string, string> = { CRIF: "CRIF", EXPERIAN: "Experian" };

const text = (value: string | null): Cell => value || { value: 0, look: "missing" };
const day = (iso: string | null): Cell => (iso ? new Date(`${iso}T00:00:00+05:30`) : { value: 0, look: "missing" });
const money = (value: number | null): Cell => (value === null ? null : { value, look: "amount" }); // empty: this bureau never gives it
const overdue = (value: number): Cell => ({ value, look: value > 0 ? "alarm" : "amount" });

/** What their latest report says, by customer. Of the bureau's answer only the parts with the loans are read. */
async function latestReports(userIds: string[]) {
  const rows = await rowsOf<{ user_id: string; bureau: string; score: number; retrieved_at: Date; crif: object | null; experian: object | null }>(Prisma.sql`
    SELECT c.user_id, c.bureau, c.score, c.retrieved_at,
           CASE WHEN c.bureau = 'CRIF' THEN JSON_OBJECT('HEADER', JSON_EXTRACT(c.raw_response, '$.bureauData.credit_report.HEADER'),
             'ACCOUNTS-SUMMARY', JSON_EXTRACT(c.raw_response, '$.bureauData.credit_report."ACCOUNTS-SUMMARY"'), 'RESPONSES', JSON_EXTRACT(c.raw_response, '$.bureauData.credit_report.RESPONSES')) END AS crif,
           CASE WHEN c.bureau = 'EXPERIAN' THEN JSON_OBJECT('CreditProfileHeader', JSON_EXTRACT(c.raw_response, '$.inprofileResponse.CreditProfileHeader'),
             'CAIS_Account', JSON_EXTRACT(c.raw_response, '$.inprofileResponse.CAIS_Account')) END AS experian
    FROM users u
    JOIN LATERAL (SELECT cr.id FROM credit_reports cr WHERE cr.user_id = u.id ORDER BY cr.retrieved_at DESC LIMIT 1) latest ON true
    JOIN credit_reports c ON c.id = latest.id
    WHERE u.id ${among(userIds)}`);
  return new Map(rows.map((row) => [row.user_id, {
    bureau: row.bureau, score: row.score, retrievedAt: row.retrieved_at, reported: reportedLoans(row.bureau, { bureauData: { credit_report: row.crif }, inprofileResponse: row.experian }),
  }]));
}

export async function loanReport() {
  const customers = (await allCustomers()).filter(({ status }) => status === "COMPLETED");
  const loans: Table = {
    name: "Loan accounts", filter: true, keepFirst: true,
    columns: [
      { title: "Borrower Name", width: 26 }, { title: "Account Type", width: 30 }, { title: "Credit Grantor", width: 44 }, { title: "Account #", width: 28 }, { title: "Loan Status", width: 14 },
      { title: "Ownership", width: 18 }, { title: "Disbursment Date", width: 19 }, { title: "Disbursement Amount", width: 23 }, { title: "Closed Date", width: 14 }, { title: "Current Balance", width: 18 },
      { title: "Last Payment Date", width: 20 }, { title: "Last Payment Amount", width: 23 }, { title: "Overdue Amount", width: 18 }, { title: "Settelment Amount", width: 21 },
      { title: "Total W Off Amount", width: 21 }, { title: "Principle W Off Amount", width: 25 }, { title: "Mobile", width: 13 }, { title: "Bureau", width: 18 },
    ],
    rows: [],
  };
  const summary: Table = {
    name: "Primary Account Summary", filter: true, keepFirst: true,
    columns: [
      { title: "Borrower Name", width: 26 }, { title: "Report Date", width: 14 }, { title: "Credit Score", width: 14 }, { title: "Number of Accounts", width: 21 }, { title: "Active", width: 10 },
      { title: "Overdue", width: 11 }, { title: "Secured", width: 11 }, { title: "Unsecured", width: 13 }, { title: "Untagged", width: 12 }, { title: "Total Current Balance", width: 23 },
      { title: "Current Balance Secured", width: 26 }, { title: "Current Balance Unsecured", width: 28 }, { title: "Total Sanctioned Amount", width: 26 }, { title: "Total Disbursed Amount", width: 25 },
      { title: "Total Amount Overdue", width: 23 }, { title: "Mobile", width: 13 }, { title: "Bureau", width: 18 },
    ],
    rows: [],
  };
  for (let from = 0; from < customers.length; from += AT_ONCE) {
    const some = customers.slice(from, from + AT_ONCE);
    const reports = await latestReports(some.map(({ id }) => id));
    for (const customer of some) {
      const report = reports.get(customer.id);
      if (!report) continue; // deleted in the meantime
      const { reported } = report;
      const name = customer.name ?? "No name saved";
      const mobile = customer.mobile ? `${customer.mobile.slice(0, 5)} ${customer.mobile.slice(5)}` : `###### ${customer.mobileLast4}`; // with a space it stays text
      const who: Cell[] = [mobile, BUREAU[report.bureau] ?? "No credit history"]; // neither bureau knows them
      for (const loan of reported?.loans ?? []) {
        loans.rows.push([
          name, text(loan.type), text(loan.lender), text(loan.accountNumber), loan.status === "ACTIVE" ? { value: loan.status, look: "active" } : text(loan.status), text(loan.ownership),
          day(loan.openedOn), money(loan.amount), day(loan.closedOn), money(loan.balance), day(loan.lastPaidOn), money(loan.lastPaid), overdue(loan.overdue), money(loan.settled),
          money(loan.writtenOff), money(loan.writtenOffPrincipal), ...who,
        ]);
      }
      const totals = reported?.totals;
      summary.rows.push([
        name, reported?.madeOn ? day(reported.madeOn) : report.retrievedAt, report.score, totals?.loans ?? 0, totals?.active ?? 0, totals?.overdueLoans ?? 0, totals?.secured ?? 0, totals?.unsecured ?? 0,
        totals?.untagged ?? 0, money(totals?.balance ?? 0), money(totals?.balanceSecured ?? 0), money(totals?.balanceUnsecured ?? 0), money(totals?.sanctioned ?? 0), money(totals?.disbursed ?? 0),
        overdue(totals?.overdue ?? 0), ...who,
      ]);
    }
  }
  return { tables: [loans, summary], customers: summary.rows.length };
}
