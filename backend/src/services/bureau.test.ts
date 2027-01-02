import { describe, expect, it } from "vitest";
import { enquiriesOf, normalizeCrif, normalizeExperian, parseStored, reportedLoans } from "./bureau.js";

// Synthetic fixtures shaped like the IndiConnect samples (no real personal data).
const NOW = new Date("2026-11-15T00:00:00Z");

const experian = {
  SCORE: { BureauScore: "745" },
  TotalCAPS_Summary: { TotalCAPSLast180Days: "4" },
  CAIS_Account: { CAIS_Account_DETAILS: [
    { Account_Type: "10", Subscriber_Name: "Demo Bank", Account_Number: "1234567890123456", Current_Balance: "4000",
      Credit_Limit_Amount: "10000", Highest_Credit_or_Original_Loan_Amount: "", Amount_Past_Due: "0", Open_Date: "20240915", Date_Closed: "",
      CAIS_Account_History: [{ Year: "2026", Month: "10", Days_Past_Due: "0" }, { Year: "2026", Month: "09", Days_Past_Due: "45" }] },
    { Account_Type: "06", Subscriber_Name: "Demo Finance", Account_Number: "999", Current_Balance: "0",
      Credit_Limit_Amount: "", Highest_Credit_or_Original_Loan_Amount: "25000", Amount_Past_Due: "0", Open_Date: "20250630", Date_Closed: "20260102",
      CAIS_Account_History: [{ Year: "2026", Month: "09", Days_Past_Due: "0" }, { Year: "2025", Month: "12", Days_Past_Due: "" }] },
  ]},
};

const crif = {
  HEADER: { STATUS: "SUCCESS" },
  SCORES: { SCORE: { "SCORE-VALUE": "702" } },
  "ACCOUNTS-SUMMARY": { "DERIVED-ATTRIBUTES": { "INQURIES-IN-LAST-SIX-MONTHS": "1" } },
  RESPONSES: { RESPONSE: [
    { "LOAN-DETAILS": { "ACCT-TYPE": "Credit Card", "CREDIT-GUARANTOR": "Demo Bank", "ACCT-NUMBER": "4321000011112222",
      "ACCOUNT-STATUS": "Active", "CURRENT-BAL": "3,864", "CREDIT-LIMIT": "41,000", "OVERDUE-AMT": "0", "DISBURSED-AMT": "",
      "DISBURSED-DT": "08-09-2026", "CLOSED-DATE": null, "COMBINED-PAYMENT-HISTORY": "Oct:2026,000/XXX|Sep:2026,XXX/STD|" } },
    { "LOAN-DETAILS": { "ACCT-TYPE": "Education Loan", "CREDIT-GUARANTOR": "Demo Finance", "ACCT-NUMBER": "55",
      "ACCOUNT-STATUS": "Closed", "CURRENT-BAL": "0", "CREDIT-LIMIT": "0", "OVERDUE-AMT": "0", "DISBURSED-AMT": "2,50,000",
      "DISBURSED-DT": "22-09-2021", "CLOSED-DATE": "13-09-2024", "COMBINED-PAYMENT-HISTORY": "Sep:2024,095/SUB|Aug:2024,XXX/XXX|" } },
  ]},
};

describe("bureau normalization", () => {
  it("maps an Experian report, including month-by-month history and derived metrics", () => {
    const report = normalizeExperian(experian, NOW)!;
    expect(report.score).toBe(745);
    expect(report.summary).toEqual({
      openAccounts: 1, closedAccounts: 1, totalBalance: 4000, onTimePayments: 67,
      creditUtilization: 40, creditAgeMonths: 26, enquiriesLast6Months: 4, highestCredit: 25000,
      lateMonths: { upTo30: 0, upTo60: 1, over60: 0 },
    });
    // Sep 2026: one account on time, one 45 days late -> the month is late (worst wins). Blank DPD months are skipped.
    expect(report.paymentHistory).toEqual([
      { month: "2026-10", status: "ontime", daysPastDue: 0 },
      { month: "2026-09", status: "late", daysPastDue: 45 },
    ]);
    expect(report.accounts[0]).toMatchObject({ type: "Credit Card", status: "Active", accountNumber: "•••• 3456", creditLimit: 10000, openDate: "2024-09-15", pastDue: 0 });
    expect(report.accounts[1]).toMatchObject({ type: "Consumer Loan", status: "Closed", sanctionedAmount: 25000 });
    // Each account keeps its own months (the summary merges them).
    expect(report.accounts[0]!.history.map((month) => month.status)).toEqual(["ontime", "late"]);
    expect(report.accounts[1]!.history).toEqual([{ month: "2026-09", status: "ontime", daysPastDue: 0 }]);
    expect(report.insights).toEqual(expect.arrayContaining([expect.stringContaining("utilization is 40%"), expect.stringContaining("4 times")]));
  });

  it("maps a CRIF report", () => {
    const report = normalizeCrif(crif, NOW)!;
    expect(report.score).toBe(702);
    expect(report.summary).toMatchObject({
      openAccounts: 1, closedAccounts: 1, totalBalance: 3864, enquiriesLast6Months: 1, highestCredit: 250000,
      creditUtilization: 9, creditAgeMonths: 2, lateMonths: { upTo30: 0, upTo60: 0, over60: 1 },
    });
    expect(report.paymentHistory.map((month) => `${month.month}:${month.status}`)).toEqual(["2026-10:ontime", "2026-09:ontime", "2024-09:late"]);
    expect(report.accounts[0]).toMatchObject({ balance: 3864, creditLimit: 41000, openDate: "2026-09-08" });
  });

  it("lists who looked at the report, newest first, and leaves out what the bureau didn't say", () => {
    const asked = (Subscriber_Name: string, Date_of_Request: string, Enquiry_Reason: string, Amount_Financed: string) =>
      ({ Subscriber_Name, Date_of_Request, Enquiry_Reason, Amount_Financed, CAPS_Applicant_Details: { IncomeTaxPan: "ABCDE1234F" } });
    const inprofile = { ...experian, CAPS: { CAPS_Application_Details: [asked("Demo Bank", "20250301", "7", "0"), asked("Demo Finance", "20261020", "13", "50000"), asked("Demo Capital", "20260105", "2", "1")] } };
    const fromExperian = [
      { lender: "Demo Finance", date: "2026-10-20", purpose: "Personal Loan", amount: 50_000 },
      { lender: "Demo Capital", date: "2026-01-05", purpose: null, amount: null }, // a code we can't name, and no real amount
      { lender: "Demo Bank", date: "2025-03-01", purpose: "Credit Card", amount: null },
    ];
    expect(normalizeExperian(inprofile, NOW)!.enquiries).toEqual(fromExperian); // and nothing of the applicant's details
    const creditReport = { ...crif, "INQUIRY-HISTORY": { HISTORY: [
      { "MEMBER-NAME": "Demo Bank", "INQUIRY-DATE": "08-09-2025", PURPOSE: "OTHER", AMOUNT: "0", REMARK: "" },
      { "MEMBER-NAME": "", "INQUIRY-DATE": "01-10-2026", PURPOSE: "Credit Card", AMOUNT: "9,99,000", REMARK: "" },
    ] } };
    const fromCrif = [{ lender: "Unknown lender", date: "2026-10-01", purpose: "Credit Card", amount: 999_000 }, { lender: "Demo Bank", date: "2025-09-08", purpose: "Other", amount: null }];
    expect(normalizeCrif(creditReport, NOW)!.enquiries).toEqual(fromCrif);

    // One enquiry comes without a list around it, none as nothing at all. No such part in the answer: not known.
    expect(normalizeExperian({ ...experian, CAPS: { CAPS_Application_Details: asked("Demo Bank", "20250301", "7", "0") } }, NOW)!.enquiries).toHaveLength(1);
    expect(normalizeExperian({ ...experian, CAPS: { CAPS_Summary: {} } }, NOW)!.enquiries).toEqual([]);
    expect(normalizeCrif({ ...crif, "INQUIRY-HISTORY": { HISTORY: [] } }, NOW)!.enquiries).toEqual([]);
    expect([normalizeExperian(experian, NOW)!.enquiries, normalizeCrif(crif, NOW)!.enquiries]).toEqual([null, null]);

    // A report saved before the list was: read from the bureau's answer beside it.
    expect(enquiriesOf({ bureau: "EXPERIAN", reportJson: { score: 745 }, rawResponse: { inprofileResponse: inprofile } })).toEqual(fromExperian);
    expect(enquiriesOf({ bureau: "CRIF", reportJson: { score: 702 }, rawResponse: { bureauData: { credit_report: creditReport } } })).toEqual(fromCrif);
    expect(enquiriesOf({ bureau: "CRIF", reportJson: { score: 702, enquiries: [] }, rawResponse: { bureauData: { credit_report: creditReport } } })).toEqual([]);
    expect(enquiriesOf({ bureau: "EXPERIAN", reportJson: { score: 745 }, rawResponse: null })).toBeNull();
  });

  it("gives every loan in full for the Super Admin's loan report, with the bureau's own totals", () => {
    const primary = Object.fromEntries(Object.entries({
      "NUMBER-OF-ACCOUNTS": "3", "ACTIVE-NUMBER-OF-ACCOUNTS": "2", "OVERDUE-NUMBER-OF-ACCOUNTS": "1", "SECURED-NUMBER-OF-ACCOUNTS": "1", "UNSECURED-NUMBER-OF-ACCOUNTS": "2", "UNTAGGED-NUMBER-OF-ACCOUNTS": "0",
      "CURRENT-BALANCE": "1,03,864", "SANCTIONED-AMOUNT": "3,50,000", "DISBURSED-AMOUNT": "3,00,000", "OVERDUE-AMOUNT": "",
    }).map(([name, value]) => [`PRIMARY-${name}`, value]));
    const [card, education] = crif.RESPONSES.RESPONSE.map((one) => one["LOAN-DETAILS"]);
    const creditReport = {
      HEADER: { STATUS: "SUCCESS", "DATE-OF-ISSUE": "30-12-2026" }, "ACCOUNTS-SUMMARY": { "PRIMARY-ACCOUNTS-SUMMARY": primary },
      RESPONSES: { RESPONSE: [
        { "LOAN-DETAILS": { ...card, "ACCT-NUMBER": "0004321", "SECURITY-STATUS": "", "OWNERSHIP-IND": "Individual", "LAST-PAYMENT-DATE": "", "LAST-PAID-AMOUNT": null, "OVERDUE-AMT": "1,200" } },
        { "LOAN-DETAILS": { ...education, "SECURITY-STATUS": "Un-Secured", "OWNERSHIP-IND": "Guarantor", "LAST-PAYMENT-DATE": "01-09-2024", "LAST-PAID-AMOUNT": "2,500", "WRITE-OFF-AMT": "40,000", "PRINCIPAL-WRITE-OFF-AMT": "35,000", "SETTLEMENT-AMT": null } },
        { "LOAN-DETAILS": { "ACCT-TYPE": "Gold Loan", "CURRENT-BAL": "1,00,000", "SECURITY-STATUS": "Secured", "ACCOUNT-STATUS": "Active" } },
      ] },
    };
    const report = reportedLoans("CRIF", { bureauData: { credit_report: creditReport } })!;
    expect(report.madeOn).toBe("2026-12-30");
    expect(report.totals).toEqual({
      loans: 3, active: 2, overdueLoans: 1, secured: 1, unsecured: 2, untagged: 0, balance: 103_864, balanceSecured: 100_000, balanceUnsecured: 3864, sanctioned: 350_000, disbursed: 300_000, overdue: 0,
    });
    expect(report.loans[0]).toEqual({ // the account number in full, with its zeros; nothing where CRIF left it empty
      type: "Credit Card", lender: "Demo Bank", accountNumber: "0004321", status: "ACTIVE", ownership: "Individual", openedOn: "2026-09-08", amount: 0, closedOn: null, balance: 3864,
      lastPaidOn: null, lastPaid: 0, overdue: 1200, settled: 0, writtenOff: 0, writtenOffPrincipal: 0,
    });
    expect(report.loans[1]).toMatchObject({ status: "CLOSED", ownership: "Guarantor", amount: 250_000, closedOn: "2024-09-13", lastPaidOn: "2024-09-01", lastPaid: 2500, writtenOff: 40_000, writtenOffPrincipal: 35_000 });

    const [first, second] = experian.CAIS_Account.CAIS_Account_DETAILS;
    const inprofile = { CreditProfileHeader: { ReportDate: "20261231" }, CAIS_Account: {
      CAIS_Summary: { Credit_Account: { CreditAccountTotal: "3", CreditAccountActive: "1" }, Total_Outstanding_Balance: { Outstanding_Balance_Secured: "0", Outstanding_Balance_UnSecured: "4000", Outstanding_Balance_All: "4000" } },
      CAIS_Account_DETAILS: [
        { ...first, AccountHoldertypeCode: "1", Date_of_Last_Payment: "20261101", Amount_Past_Due: "700", Highest_Credit_or_Original_Loan_Amount: "9000" },
        { ...second, AccountHoldertypeCode: "2", Date_of_Last_Payment: "", Written_Off_Amt_Total: "5000", Written_Off_Amt_Principal: "4500", Settlement_Amount: "1000" }, { ...second, Account_Type: "07", AccountHoldertypeCode: "" },
      ],
    } };
    const other = reportedLoans("EXPERIAN", { inprofileResponse: inprofile })!;
    expect(other.madeOn).toBe("2026-12-31");
    expect(other.totals).toEqual({
      loans: 3, active: 1, overdueLoans: 1, secured: 1, unsecured: 2, untagged: 0, balance: 4000, balanceSecured: 0, balanceUnsecured: 4000, sanctioned: 59_000, disbursed: 59_000, overdue: 700,
    });
    expect(other.loans[0]).toMatchObject({ accountNumber: "1234567890123456", status: "ACTIVE", ownership: "Individual", lastPaidOn: "2026-11-01", lastPaid: null, overdue: 700 }); // Experian never gives the last amount
    expect(other.loans[1]).toMatchObject({ type: "Consumer Loan", status: "CLOSED", ownership: "Joint", closedOn: "2026-01-02", writtenOff: 5000, writtenOffPrincipal: 4500, settled: 1000 });
    expect(other.loans[2]).toMatchObject({ type: "Gold Loan", ownership: "" });
    expect([reportedLoans("CRIF", null), reportedLoans("EXPERIAN", { mock: true }), reportedLoans("NONE", {})]).toEqual([null, null, null]);
  });

  it("reports missing data as null, never as a placeholder", () => {
    const report = normalizeExperian({ SCORE: { BureauScore: "700" } }, NOW)!;
    expect(report.summary).toMatchObject({ creditUtilization: null, creditAgeMonths: null, enquiriesLast6Months: null, highestCredit: null });
    expect(report.paymentHistory).toEqual([]);
  });

  it("treats a missing or out-of-range score as no record, so CRIF fallback kicks in", () => {
    expect(normalizeExperian({ SCORE: { BureauScore: "" } })).toBeNull();
    expect(normalizeExperian({ SCORE: { BureauScore: "-1" } })).toBeNull();
    expect(normalizeCrif({ HEADER: { STATUS: "FAILED" }, SCORES: { SCORE: { "SCORE-VALUE": "700" } } })).toBeNull();
    expect(normalizeCrif({ SCORES: { SCORE: { "SCORE-VALUE": "0" } } })).toBeNull();
  });

  it("lists each loan's days past due: in its latest month and the highest ever, null when the bureau gave no number", () => {
    expect(normalizeExperian(experian, NOW)!.dpdDays).toEqual([
      { loan: "Credit Card", open: true, dpd_now: 0, dpd_highest: 45, month: "2026-10" },
      { loan: "Consumer Loan", open: false, dpd_now: 0, dpd_highest: 0, month: "2026-09" }, // the blank month is skipped
    ]);
    const card = experian.CAIS_Account.CAIS_Account_DETAILS[0]!;
    const blankNow = { ...card, CAIS_Account_History: [{ Year: "2026", Month: "10", Days_Past_Due: "", Asset_Classification: "D" }, { Year: "2026", Month: "08", Days_Past_Due: "30" }] };
    expect(normalizeExperian({ ...experian, CAIS_Account: { CAIS_Account_DETAILS: [blankNow] } }, NOW)!.dpdDays)
      .toEqual([{ loan: "Credit Card", open: true, dpd_now: null, dpd_highest: 30, month: "2026-10" }]);
    expect(normalizeCrif(crif, NOW)!.dpdDays).toEqual([
      { loan: "Credit Card", open: true, dpd_now: 0, dpd_highest: 0, month: "2026-10" },
      { loan: "Education Loan", open: false, dpd_now: 95, dpd_highest: 95, month: "2024-09" },
    ]);
  });

  it("groups the customer by their worst loan: written off, else NPA (open, 90+ days or sub-standard/doubtful/loss), else other", () => {
    const card = experian.CAIS_Account.CAIS_Account_DETAILS[0]!;
    const closedLoan = experian.CAIS_Account.CAIS_Account_DETAILS[1]!;
    const withLoans = (...loans: Record<string, unknown>[]) => normalizeExperian({ ...experian, CAIS_Account: { CAIS_Account_DETAILS: loans } }, NOW)!.loanCategory;
    const latest = (month: Record<string, string>) => ({ ...card, CAIS_Account_History: [month, { Year: "2026", Month: "08", Days_Past_Due: "0" }] });

    expect(normalizeExperian(experian, NOW)!.loanCategory).toBe("OTHER"); // 45 days late once, then on time
    expect(withLoans(latest({ Year: "2026", Month: "10", Days_Past_Due: "120" }))).toBe("NPA");
    expect(withLoans(latest({ Year: "2026", Month: "10", Days_Past_Due: "", Asset_Classification: "D" }))).toBe("NPA");
    expect(withLoans(latest({ Year: "2026", Month: "10", Days_Past_Due: "60", Asset_Classification: "M" }))).toBe("OTHER"); // special mention
    expect(withLoans({ ...closedLoan, CAIS_Account_History: [{ Year: "2026", Month: "09", Days_Past_Due: "180" }] })).toBe("OTHER"); // closed
    // Written off wins over NPA, by status code or by a written-off amount; "status cleared" (99) is neither.
    expect(withLoans(latest({ Year: "2026", Month: "10", Days_Past_Due: "120" }), { ...closedLoan, Written_off_Settled_Status: "02" })).toBe("WRITE_OFF");
    expect(withLoans({ ...closedLoan, Written_Off_Amt_Total: "48,000" })).toBe("WRITE_OFF");
    expect(withLoans({ ...card, Written_off_Settled_Status: "99" })).toBe("OTHER");
    // Settled (03, closed and on time since): never OTHER. Ever 90+ days late: written off; otherwise NPA, whatever the
    // written-off (waived) amount.
    const settled = (worstDays: string, extra: Record<string, unknown> = {}) => ({
      ...closedLoan, Written_off_Settled_Status: "03", ...extra,
      CAIS_Account_History: [{ Year: "2026", Month: "09", Days_Past_Due: "0" }, { Year: "2025", Month: "03", Days_Past_Due: worstDays }],
    });
    expect(withLoans(settled("148"))).toBe("WRITE_OFF");
    expect(withLoans(settled("90"))).toBe("WRITE_OFF");
    expect(withLoans(settled("89", { Written_Off_Amt_Total: "11,774" }))).toBe("NPA");
    expect(withLoans(settled("0"))).toBe("NPA");

    const crifCard = crif.RESPONSES.RESPONSE[0]!;
    const crifClosed = crif.RESPONSES.RESPONSE[1]!;
    const crifWith = (...loans: Record<string, unknown>[]) =>
      normalizeCrif({ ...crif, RESPONSES: { RESPONSE: loans.map((loan) => ({ "LOAN-DETAILS": loan })) } }, NOW)!.loanCategory;
    expect(normalizeCrif(crif, NOW)!.loanCategory).toBe("OTHER"); // the sub-standard month is on a closed loan
    expect(crifWith({ ...crifCard["LOAN-DETAILS"], "COMBINED-PAYMENT-HISTORY": "Oct:2026,XXX/DBT|Sep:2026,000/STD|" })).toBe("NPA");
    expect(crifWith({ ...crifCard["LOAN-DETAILS"], "COMBINED-PAYMENT-HISTORY": "Sep:2026,000/STD|Oct:2026,091/XXX|" })).toBe("NPA"); // newest month, in any order
    expect(crifWith({ ...crifClosed["LOAN-DETAILS"], "WRITTEN-OFF-SETTLED-STATUS": "Post Write Off Settled" })).toBe("WRITE_OFF");
    expect(crifWith({ ...crifClosed["LOAN-DETAILS"], "WRITE-OFF-AMT": "12,000" })).toBe("WRITE_OFF");
    // Settled: by its worst month (the closed loan was 95 days late once), not by the waived amount.
    expect(crifWith({ ...crifClosed["LOAN-DETAILS"], "WRITTEN-OFF-SETTLED-STATUS": "Settled" })).toBe("WRITE_OFF");
    expect(crifWith({ ...crifClosed["LOAN-DETAILS"], "ACCOUNT-STATUS": "Settled", "WRITE-OFF-AMT": "5,000", "COMBINED-PAYMENT-HISTORY": "Sep:2024,030/SMA|" })).toBe("NPA");
  });

  it("marks which loan is written off or an NPA, one mark per account in the same order, also when read again from the stored answer", () => {
    const [card, closed] = [0, 1].map((index): Record<string, unknown> => crif.RESPONSES.RESPONSE[index]!["LOAN-DETAILS"]);
    const answer = { ...crif, RESPONSES: { RESPONSE: [
      card, { ...closed, "WRITE-OFF-AMT": "12,000" }, { ...closed, "WRITTEN-OFF-SETTLED-STATUS": "Settled" }, { ...card, "COMBINED-PAYMENT-HISTORY": "Oct:2026,091/XXX|" },
    ].map((loan) => ({ "LOAN-DETAILS": loan })) } };
    const report = parseStored("CRIF", { bureauData: { credit_report: answer } })!;
    expect(report.loanMarks).toEqual([
      { category: "OTHER", settled: false }, { category: "WRITE_OFF", settled: false }, { category: "WRITE_OFF", settled: true }, { category: "NPA", settled: false },
    ]);
    expect(report.loanMarks).toHaveLength(report.accounts.length);
    expect(parseStored("EXPERIAN", { inprofileResponse: experian })!.loanMarks).toEqual([{ category: "OTHER", settled: false }, { category: "OTHER", settled: false }]);
    expect(parseStored("CRIF", null)).toBeNull();
    expect(parseStored("NONE", {})).toBeNull();
  });
});
