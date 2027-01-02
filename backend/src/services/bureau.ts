// Normalizes IndiConnect bureau responses (Experian inprofileResponse, CRIF credit_report)
// into the report shape the dashboard renders. Raw responses are stored separately.
// Every number here comes from the bureau data; anything a bureau doesn't report is null, never a placeholder.

export type NormalizedAccount = {
  type: string;
  lender: string;
  balance: number;
  status: "Active" | "Closed";
  accountNumber: string;
  creditLimit?: number;
  sanctionedAmount?: number;
  pastDue: number;
  openDate?: string;
  history: HistoryMonth[]; // this account's months, newest first
};

/**
 * Staff's grouping of a customer by their worst loan: WRITE_OFF if any loan was written off; else NPA if an open loan is
 * 90+ days past due, or classed sub-standard, doubtful or loss, in its latest reported month; else OTHER. A settled loan
 * is never OTHER: WRITE_OFF if it was ever 90+ days past due, else NPA (its write-off amount doesn't decide).
 */
export type LoanCategory = "WRITE_OFF" | "NPA" | "OTHER";
/** As the dashboards call them: for the downloaded reports and the email to the team. */
export const LOAN_LABEL: Record<LoanCategory, string> = { WRITE_OFF: "Write-off", NPA: "NPA", OTHER: "Other" };
type LoanFlags = { writtenOff: boolean; npa: boolean; settled?: boolean };
/** What one loan alone would make the customer's category, so staff see which loan caused it. settled: it was settled since. */
export type LoanMark = { category: LoanCategory; settled: boolean };
/**
 * One loan's days past due, as saved in credit_reports.dpd_days: in its latest reported month, and the highest it ever
 * reported (null: the bureau reported no number). The category is worked out from these, among other things.
 */
export type LoanDpd = { loan: string; open: boolean; dpd_now: number | null; dpd_highest: number | null; month: string | null };

/** One month across all accounts: "late" if any account reported days past due that month. */
export type HistoryMonth = { month: string; status: "ontime" | "late"; daysPastDue: number };

/**
 * A lender that looked at the customer's credit report, usually because they asked it for a loan or card. purpose: the
 * kind of loan, as in an account's type. date, purpose and amount are null when the bureau didn't give them.
 */
export type Enquiry = { lender: string; date: string | null; purpose: string | null; amount: number | null };

export type NormalizedReport = {
  score: number;
  summary: {
    openAccounts: number;
    closedAccounts: number;
    totalBalance: number;
    onTimePayments: number;
    creditUtilization: number | null; // % of credit card limits used (open cards), null if no cards
    creditAgeMonths: number | null; // average age of open accounts
    enquiriesLast6Months: number | null;
    highestCredit: number | null; // largest sanctioned amount / credit limit
    lateMonths: { upTo30: number; upTo60: number; over60: number };
  };
  accounts: NormalizedAccount[];
  paymentHistory: HistoryMonth[]; // newest first
  insights: string[];
  // Newest first, also those older than 6 months; null: the bureau's answer has no such list. Missing in reports saved
  // before 2 January 2027, so read it with enquiriesOf.
  enquiries?: Enquiry[] | null;
};
/**
 * A parsed report plus the customer's loan category and each loan's days past due, which are saved in their own columns
 * (credit_reports.loan_category, dpd_days). loanMarks: one per account, in the same order; not saved, read again from the
 * stored answer (parseStored) when staff look. None of the three belongs in report_json, which the customer's browser gets.
 */
export type ParsedReport = NormalizedReport & { loanCategory: LoanCategory; dpdDays: LoanDpd[]; loanMarks: LoanMark[] };

type MonthEntry = { month: string; daysPastDue: number };

const toHistory = (entries: MonthEntry[]): HistoryMonth[] =>
  [...entries].sort((a, b) => b.month.localeCompare(a.month))
    .map(({ month, daysPastDue }) => ({ month, daysPastDue, status: daysPastDue > 0 ? "late" : "ontime" }));

const asList = <T>(value: T | T[] | null | undefined): T[] => (value == null ? [] : Array.isArray(value) ? value : [value]);
const amount = (value: unknown) => {
  const parsed = Number(String(value ?? "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
};
const count = (value: unknown) => (/^\d+$/.test(String(value ?? "").trim()) ? Number(value) : null);
const mask = (value: unknown) => {
  const digits = String(value ?? "").replace(/\s/g, "");
  return digits ? `•••• ${digits.slice(-4)}` : "";
};
/** Bureau scores are 300-900; anything else (0, -1, blank) means no score was generated. */
export function validScore(value: unknown) {
  const score = Number(String(value ?? "").trim());
  return Number.isInteger(score) && score >= 300 && score <= 900 ? score : null;
}
/** YYYYMMDD or DD-MM-YYYY -> YYYY-MM-DD */
function isoDate(value: unknown) {
  const text = String(value ?? "");
  const compact = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  const dmy = text.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  return compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : undefined;
}
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
// Experian Written_off_Settled_Status: 02 written off, 04 settled after write-off, 06 written off and sold, 08 bought
// and written off; 03 settled and 09 bought and settled (by lateness, below); 99 "status cleared" is neither.
const EXPERIAN_WRITTEN_OFF = new Set(["02", "04", "06", "08"]);
const EXPERIAN_SETTLED = new Set(["03", "09"]);
/** A settled loan: written off if it was ever 90+ days past due (after settling it reports 0), otherwise an NPA. */
const settledLoan = (worstDays: number): LoanFlags => ({ writtenOff: worstDays >= 90, npa: worstDays < 90, settled: true });
const loanDpd = (loan: string, closed: boolean, months: MonthEntry[], latest: { key: string; reported: number | null } | null): LoanDpd => ({
  loan, open: !closed, dpd_now: latest?.reported ?? null,
  dpd_highest: months.length ? Math.max(...months.map((month) => month.daysPastDue)) : null, month: latest?.key ?? null,
});
// Asset classification that makes a loan an NPA: sub-standard, doubtful, loss (Experian B/D/L, CRIF SUB/DBT/LSS).
const NPA_CLASSES = new Set(["B", "D", "L", "SUB", "DBT", "LSS"]);
const WRITTEN_OFF_TEXT = /writ(?:e|ten)[\s-]*off/i; // CRIF: "Written Off", "Post Write Off Settled"
const worst = (loans: LoanFlags[]): LoanCategory =>
  loans.some((loan) => loan.writtenOff) ? "WRITE_OFF" : loans.some((loan) => loan.npa) ? "NPA" : "OTHER";

// Experian account type codes (most common ones; the rest fall back to a generic label).
const EXPERIAN_ACCOUNT_TYPES: Record<string, string> = {
  "01": "Auto Loan", "02": "Housing Loan", "03": "Property Loan", "04": "Loan Against Shares", "05": "Personal Loan",
  "06": "Consumer Loan", "07": "Gold Loan", "08": "Education Loan", "09": "Loan to Professional", "10": "Credit Card",
  "11": "Leasing", "12": "Overdraft", "13": "Two-Wheeler Loan", "17": "Commercial Vehicle Loan", "32": "Used Car Loan",
  "31": "Secured Credit Card", "37": "Loan on Credit Card", "41": "Microfinance - Personal Loan",
  "51": "Business Loan", "61": "Business Loan (Unsecured)", "69": "Short-Term Personal Loan",
};
// Backed by something the lender can take. Checked against Experian's own secured and unsecured totals (2 January 2027).
const EXPERIAN_SECURED = new Set(["01", "02", "03", "04", "07", "11", "13", "15", "17", "31", "32", "33", "34"]);

function monthsSince(isoDay: string, now = new Date()) {
  const [year, month] = isoDay.split("-").map(Number);
  return (now.getFullYear() - year!) * 12 + (now.getMonth() + 1 - month!);
}

function finish(
  score: number, accounts: NormalizedAccount[], history: MonthEntry[], enquiries: number | null, loans: LoanFlags[], dpdDays: LoanDpd[],
  now = new Date(),
): ParsedReport {
  const open = accounts.filter((account) => account.status === "Active");

  // Worst status per calendar month across all accounts.
  const byMonth = new Map<string, number>();
  for (const entry of history) byMonth.set(entry.month, Math.max(byMonth.get(entry.month) ?? 0, entry.daysPastDue));
  const paymentHistory = toHistory([...byMonth.entries()].map(([month, daysPastDue]) => ({ month, daysPastDue })));

  const onTime = history.length ? Math.round((history.filter((entry) => entry.daysPastDue === 0).length / history.length) * 100) : 100;
  const late = history.filter((entry) => entry.daysPastDue > 0);
  const lateMonths = {
    upTo30: late.filter((entry) => entry.daysPastDue <= 30).length,
    upTo60: late.filter((entry) => entry.daysPastDue > 30 && entry.daysPastDue <= 60).length,
    over60: late.filter((entry) => entry.daysPastDue > 60).length,
  };

  const cards = open.filter((account) => /credit card/i.test(account.type) && account.creditLimit);
  const limit = cards.reduce((sum, card) => sum + (card.creditLimit ?? 0), 0);
  const utilization = limit ? Math.round((cards.reduce((sum, card) => sum + card.balance, 0) / limit) * 100) : null;

  const ages = (open.length ? open : accounts).flatMap((account) => (account.openDate ? [monthsSince(account.openDate, now)] : []));
  const creditAgeMonths = ages.length ? Math.round(ages.reduce((sum, age) => sum + age, 0) / ages.length) : null;
  const credits = accounts.map((account) => Math.max(account.sanctionedAmount ?? 0, account.creditLimit ?? 0)).filter(Boolean);
  const overdue = accounts.reduce((sum, account) => sum + account.pastDue, 0);

  const insights = [
    overdue > 0 ? "You have overdue amounts reported. Clearing them is the fastest way to protect your score." : "No overdue amounts are reported on your accounts.",
    onTime === 100 ? "Every reported payment was made on time." : `${onTime}% of your reported payments were on time.`,
    ...(utilization === null ? [] : [utilization > 30
      ? `Your credit card utilization is ${utilization}%. Keeping it under 30% can help your score.`
      : `Your credit card utilization is ${utilization}%, which is within a healthy range.`]),
    ...(enquiries && enquiries >= 3 ? [`Lenders checked your credit ${enquiries} times in the last 6 months. Many applications in a short time can lower your score.`] : []),
  ];
  return {
    score,
    summary: {
      openAccounts: open.length,
      closedAccounts: accounts.length - open.length,
      totalBalance: open.reduce((sum, account) => sum + account.balance, 0),
      onTimePayments: onTime,
      creditUtilization: utilization,
      creditAgeMonths,
      enquiriesLast6Months: enquiries,
      highestCredit: credits.length ? Math.max(...credits) : null,
      lateMonths,
    },
    accounts,
    paymentHistory,
    insights,
    loanCategory: worst(loans),
    dpdDays,
    loanMarks: loans.map((loan) => ({ category: worst([loan]), settled: Boolean(loan.settled) })),
  };
}

// Experian sends what the customer asked for as a number, and we have no list of them. These four were worked out from the
// accounts the same lenders then opened (2 January 2027); any other is left out rather than guessed.
const EXPERIAN_ENQUIRY_REASONS: Record<string, string> = { "6": "Consumer Loan", "7": "Credit Card", "13": "Personal Loan", "18": "Consumer Loan" };
const ownCase = (text: string) => (/[a-z]/.test(text) ? text : text.charAt(0) + text.slice(1).toLowerCase()); // CRIF: "OTHER" and "Other"

function enquiryList(entries: unknown, read: (entry: any) => { lender: unknown; date: unknown; purpose: string | undefined; asked: unknown }): Enquiry[] {
  return asList<any>(entries).filter((entry) => entry && typeof entry === "object").map((entry) => {
    const { lender, date, purpose, asked } = read(entry);
    return {
      lender: String(lender ?? "").trim() || "Unknown lender", date: isoDate(date) ?? null, purpose: purpose || null,
      amount: amount(asked) >= 100 ? amount(asked) : null, // some lenders send 0 or 1 instead of an amount
    };
  }).sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}
const experianEnquiries = (inprofile: any) => (inprofile?.CAPS ? enquiryList(inprofile.CAPS.CAPS_Application_Details, (entry) => ({
  lender: entry.Subscriber_Name, date: entry.Date_of_Request, purpose: EXPERIAN_ENQUIRY_REASONS[String(entry.Enquiry_Reason ?? "").trim()], asked: entry.Amount_Financed,
})) : null);
const crifEnquiries = (creditReport: any) => (creditReport?.["INQUIRY-HISTORY"] ? enquiryList(creditReport["INQUIRY-HISTORY"].HISTORY, (entry) => ({
  lender: entry["MEMBER-NAME"], date: entry["INQUIRY-DATE"], purpose: ownCase(String(entry.PURPOSE ?? "").trim()), asked: entry.AMOUNT,
})) : null);

/** The enquiries of a saved report: as saved with it, or for an older one from the bureau's answer stored beside it. */
export function enquiriesOf({ bureau, reportJson, rawResponse }: { bureau: string; reportJson: unknown; rawResponse: unknown }): Enquiry[] | null {
  const saved = (reportJson as NormalizedReport | null)?.enquiries;
  if (saved !== undefined) return saved;
  const raw = rawResponse as any;
  return bureau === "EXPERIAN" ? experianEnquiries(raw?.inprofileResponse) : bureau === "CRIF" ? crifEnquiries(raw?.bureauData?.credit_report) : null;
}

export function normalizeExperian(inprofile: any, now = new Date()): ParsedReport | null {
  const score = validScore(inprofile?.SCORE?.BureauScore);
  if (score === null) return null;
  const history: MonthEntry[] = [];
  const loans: LoanFlags[] = [];
  const dpdDays: LoanDpd[] = [];
  const accounts = asList<any>(inprofile?.CAIS_Account?.CAIS_Account_DETAILS).map((account): NormalizedAccount => {
    const own: MonthEntry[] = [];
    let latest: any = null; // the newest reported month, for the NPA check
    let worstDays = 0; // for a settled loan
    for (const month of asList<any>(account.CAIS_Account_History)) {
      const days = count(month?.Days_Past_Due);
      if (/^\d{4}$/.test(String(month?.Year)) && /^\d{1,2}$/.test(String(month?.Month))) {
        const key = `${month.Year}-${String(month.Month).padStart(2, "0")}`;
        if (days !== null) own.push({ month: key, daysPastDue: days });
        worstDays = Math.max(worstDays, days ?? 0);
        if (!latest || key > latest.key) latest = { key, days: days ?? 0, reported: days, assetClass: String(month.Asset_Classification ?? "").trim() };
      }
    }
    history.push(...own);
    const closed = Boolean(String(account.Date_Closed ?? "").trim());
    const type = EXPERIAN_ACCOUNT_TYPES[String(account.Account_Type)] ?? "Credit Account";
    dpdDays.push(loanDpd(type, closed, own, latest));
    const settleStatus = String(account.Written_off_Settled_Status ?? "").trim();
    loans.push(EXPERIAN_SETTLED.has(settleStatus) ? settledLoan(worstDays) : {
      writtenOff: EXPERIAN_WRITTEN_OFF.has(settleStatus) || amount(account.Written_Off_Amt_Total) > 0,
      npa: !closed && Boolean(latest) && (latest.days >= 90 || NPA_CLASSES.has(latest.assetClass)),
    });
    return {
      type,
      lender: String(account.Subscriber_Name ?? "").trim() || "Unknown lender",
      balance: amount(account.Current_Balance),
      status: closed ? "Closed" : "Active",
      accountNumber: mask(account.Account_Number),
      creditLimit: amount(account.Credit_Limit_Amount) || undefined,
      sanctionedAmount: amount(account.Highest_Credit_or_Original_Loan_Amount) || undefined,
      pastDue: amount(account.Amount_Past_Due),
      openDate: isoDate(account.Open_Date),
      history: toHistory(own),
    };
  });
  return { ...finish(score, accounts, history, count(inprofile?.TotalCAPS_Summary?.TotalCAPSLast180Days), loans, dpdDays, now), enquiries: experianEnquiries(inprofile) };
}

export function normalizeCrif(creditReport: any, now = new Date()): ParsedReport | null {
  if (creditReport?.HEADER?.STATUS && creditReport.HEADER.STATUS !== "SUCCESS") return null;
  const score = validScore(asList<any>(creditReport?.SCORES?.SCORE)[0]?.["SCORE-VALUE"]);
  if (score === null) return null;
  const history: MonthEntry[] = [];
  const loans: LoanFlags[] = [];
  const dpdDays: LoanDpd[] = [];
  const accounts = asList<any>(creditReport?.RESPONSES?.RESPONSE).map((entry): NormalizedAccount => {
    const loan = entry?.["LOAN-DETAILS"] ?? {};
    const own: MonthEntry[] = [];
    let latest: { key: string; days: number; reported: number | null; assetClass: string } | null = null; // the newest reported month
    let worstDays = 0; // for a settled loan
    // "Oct:2026,000/XXX|Sep:2026,XXX/STD|" -> days past due per month; "XXX/STD" = reported standard (on time)
    for (const part of String(loan["COMBINED-PAYMENT-HISTORY"] ?? "").split("|")) {
      const match = part.match(/^([A-Za-z]{3}):(\d{4}),([^/]+)\/(\w+)/);
      if (!match) continue;
      const monthIndex = MONTHS.indexOf(match[1]!.toUpperCase());
      const days = /^\d+$/.test(match[3]!) ? Number(match[3]) : match[4] === "STD" ? 0 : null;
      if (monthIndex < 0) continue;
      const key = `${match[2]}-${String(monthIndex + 1).padStart(2, "0")}`;
      if (days !== null) own.push({ month: key, daysPastDue: days });
      worstDays = Math.max(worstDays, days ?? 0);
      if (!latest || key > latest.key) latest = { key, days: days ?? 0, reported: days, assetClass: match[4]!.toUpperCase() };
    }
    history.push(...own);
    const closed = Boolean(loan["CLOSED-DATE"] || /closed/i.test(String(loan["ACCOUNT-STATUS"] ?? "")));
    const type = String(loan["ACCT-TYPE"] ?? "").trim() || "Credit Account";
    dpdDays.push(loanDpd(type, closed, own, latest));
    const statusText = `${loan["WRITTEN-OFF-SETTLED-STATUS"] ?? ""} ${loan["ACCOUNT-STATUS"] ?? ""}`;
    // "Settled" (but not "Post Write Off Settled", which was written off first) goes by lateness.
    loans.push(!WRITTEN_OFF_TEXT.test(statusText) && /settled/i.test(statusText) ? settledLoan(worstDays) : {
      writtenOff: WRITTEN_OFF_TEXT.test(statusText) || amount(loan["WRITE-OFF-AMT"]) > 0 || amount(loan["PRINCIPAL-WRITE-OFF-AMT"]) > 0,
      npa: !closed && latest !== null && (latest.days >= 90 || NPA_CLASSES.has(latest.assetClass)),
    });
    return {
      type,
      lender: String(loan["CREDIT-GUARANTOR"] ?? "").trim() || "Unknown lender",
      balance: amount(loan["CURRENT-BAL"]),
      status: closed ? "Closed" : "Active",
      accountNumber: mask(loan["ACCT-NUMBER"]),
      creditLimit: amount(loan["CREDIT-LIMIT"]) || undefined,
      sanctionedAmount: amount(loan["DISBURSED-AMT"]) || undefined,
      pastDue: amount(loan["OVERDUE-AMT"]),
      openDate: isoDate(loan["DISBURSED-DT"]),
      history: toHistory(own),
    };
  });
  const enquiries = count(creditReport?.["ACCOUNTS-SUMMARY"]?.["DERIVED-ATTRIBUTES"]?.["INQURIES-IN-LAST-SIX-MONTHS"]);
  return { ...finish(score, accounts, history, enquiries, loans, dpdDays, now), enquiries: crifEnquiries(creditReport) };
}

/** A report from the bureau answer stored with it (credit_reports.raw_response). Null: none, or not readable. */
export function parseStored(bureau: string, raw: any): ParsedReport | null {
  return bureau === "EXPERIAN" ? normalizeExperian(raw?.inprofileResponse) : bureau === "CRIF" ? normalizeCrif(raw?.bureauData?.credit_report) : null;
}

/**
 * One loan as the bureau gave it, in full, for the Super Admin's loan report (loan-report.ts). Left empty by the bureau: ""
 * for text, null for a date, 0 for an amount. lastPaid null: this bureau never gives it.
 */
export type ReportedLoan = {
  type: string; lender: string; accountNumber: string; status: string; ownership: string; openedOn: string | null; amount: number; closedOn: string | null; balance: number;
  lastPaidOn: string | null; lastPaid: number | null; overdue: number; settled: number; writtenOff: number; writtenOffPrincipal: number;
};
/** The bureau's own totals of those loans. */
export type ReportedTotals = {
  loans: number; active: number; overdueLoans: number; secured: number; unsecured: number; untagged: number;
  balance: number; balanceSecured: number; balanceUnsecured: number; sanctioned: number; disbursed: number; overdue: number;
};
export type ReportedLoans = { madeOn: string | null; loans: ReportedLoan[]; totals: ReportedTotals };
const EXPERIAN_OWNERSHIP: Record<string, string> = { "1": "Individual", "2": "Joint", "3": "Authorised User", "7": "Guarantor" };
const words = (value: unknown) => String(value ?? "").trim();
const totalOf = <T>(list: T[], value: (one: T) => number) => list.reduce((sum, one) => sum + value(one), 0);

/** The loans of a saved report, from the bureau's answer stored with it. Null: none there. */
export function reportedLoans(bureau: string, raw: any): ReportedLoans | null {
  return bureau === "EXPERIAN" ? experianLoans(raw?.inprofileResponse) : bureau === "CRIF" ? crifLoans(raw?.bureauData?.credit_report) : null;
}

/** The same figures as in CRIF's own PDF. Only the two balances by kind aren't in there: added up from the loans. */
function crifLoans(creditReport: any): ReportedLoans | null {
  if (!creditReport?.["ACCOUNTS-SUMMARY"]) return null;
  const entries = asList<any>(creditReport.RESPONSES?.RESPONSE).map((entry) => entry?.["LOAN-DETAILS"] ?? {});
  const total = (name: string) => amount(creditReport["ACCOUNTS-SUMMARY"]["PRIMARY-ACCOUNTS-SUMMARY"]?.[`PRIMARY-${name}`]);
  const balanceOf = (fits: (security: string) => boolean) => totalOf(entries.filter((loan) => fits(words(loan["SECURITY-STATUS"]))), (loan) => amount(loan["CURRENT-BAL"]));
  return {
    madeOn: isoDate(creditReport.HEADER?.["DATE-OF-ISSUE"]) ?? null,
    loans: entries.map((loan) => ({
      type: words(loan["ACCT-TYPE"]), lender: words(loan["CREDIT-GUARANTOR"]), accountNumber: words(loan["ACCT-NUMBER"]), status: words(loan["ACCOUNT-STATUS"]).toUpperCase(),
      ownership: words(loan["OWNERSHIP-IND"]), openedOn: isoDate(loan["DISBURSED-DT"]) ?? null, amount: amount(loan["DISBURSED-AMT"]), closedOn: isoDate(loan["CLOSED-DATE"]) ?? null,
      balance: amount(loan["CURRENT-BAL"]), lastPaidOn: isoDate(loan["LAST-PAYMENT-DATE"]) ?? null, lastPaid: amount(loan["LAST-PAID-AMOUNT"]), overdue: amount(loan["OVERDUE-AMT"]),
      settled: amount(loan["SETTLEMENT-AMT"]), writtenOff: amount(loan["WRITE-OFF-AMT"]), writtenOffPrincipal: amount(loan["PRINCIPAL-WRITE-OFF-AMT"]),
    })),
    totals: {
      loans: total("NUMBER-OF-ACCOUNTS"), active: total("ACTIVE-NUMBER-OF-ACCOUNTS"), overdueLoans: total("OVERDUE-NUMBER-OF-ACCOUNTS"),
      secured: total("SECURED-NUMBER-OF-ACCOUNTS"), unsecured: total("UNSECURED-NUMBER-OF-ACCOUNTS"), untagged: total("UNTAGGED-NUMBER-OF-ACCOUNTS"),
      balance: total("CURRENT-BALANCE"), balanceSecured: balanceOf((security) => security === "Secured"), balanceUnsecured: balanceOf((security) => security !== "Secured" && security !== "Un-Tagged"),
      sanctioned: total("SANCTIONED-AMOUNT"), disbursed: total("DISBURSED-AMOUNT"), overdue: total("OVERDUE-AMOUNT"),
    },
  };
}

/** Experian gives one amount for a loan, which its PDF calls the sanctioned amount, and no last payment amount. */
function experianLoans(inprofile: any): ReportedLoans | null {
  const cais = inprofile?.CAIS_Account;
  if (!cais) return null;
  const entries = asList<any>(cais.CAIS_Account_DETAILS);
  const loans = entries.map((loan): ReportedLoan => ({
    type: EXPERIAN_ACCOUNT_TYPES[String(loan.Account_Type)] ?? "Credit Account", lender: words(loan.Subscriber_Name), accountNumber: words(loan.Account_Number),
    status: words(loan.Date_Closed) ? "CLOSED" : "ACTIVE", ownership: EXPERIAN_OWNERSHIP[words(loan.AccountHoldertypeCode)] ?? "",
    openedOn: isoDate(loan.Open_Date) ?? null, amount: amount(loan.Highest_Credit_or_Original_Loan_Amount), closedOn: isoDate(loan.Date_Closed) ?? null,
    balance: amount(loan.Current_Balance), lastPaidOn: isoDate(loan.Date_of_Last_Payment) ?? null, lastPaid: null, overdue: amount(loan.Amount_Past_Due),
    settled: amount(loan.Settlement_Amount), writtenOff: amount(loan.Written_Off_Amt_Total), writtenOffPrincipal: amount(loan.Written_Off_Amt_Principal),
  }));
  const secured = entries.filter((loan) => EXPERIAN_SECURED.has(String(loan.Account_Type))).length;
  const { Credit_Account: counted, Total_Outstanding_Balance: owed } = cais.CAIS_Summary ?? {};
  const lent = totalOf(loans, (loan) => loan.amount);
  return {
    madeOn: isoDate(inprofile.CreditProfileHeader?.ReportDate) ?? null, loans,
    totals: {
      loans: amount(counted?.CreditAccountTotal), active: amount(counted?.CreditAccountActive), overdueLoans: loans.filter((loan) => loan.overdue > 0).length,
      secured, unsecured: loans.length - secured, untagged: 0,
      balance: amount(owed?.Outstanding_Balance_All), balanceSecured: amount(owed?.Outstanding_Balance_Secured), balanceUnsecured: amount(owed?.Outstanding_Balance_UnSecured),
      sanctioned: lent, disbursed: lent, overdue: totalOf(loans, (loan) => loan.overdue),
    },
  };
}

/** Demo report for mock mode and seeding: a synthetic Experian response run through the real parser (no personal data). */
export function demoReport(score: number, now = new Date()): ParsedReport {
  const months = (count: number, late: Record<number, string> = {}) => Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 1 - index, 1);
    return { Year: String(date.getFullYear()), Month: String(date.getMonth() + 1).padStart(2, "0"), Days_Past_Due: late[index] ?? "0" };
  });
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
  const report = normalizeExperian({
    SCORE: { BureauScore: String(score) },
    TotalCAPS_Summary: { TotalCAPSLast180Days: "1" },
    CAPS: { CAPS_Application_Details: [
      { Subscriber_Name: "Demo Bank", Date_of_Request: daysAgo(400), Enquiry_Reason: "7", Amount_Financed: "0" },
      { Subscriber_Name: "Demo Finance", Date_of_Request: daysAgo(40), Enquiry_Reason: "13", Amount_Financed: "200000" },
    ] },
    CAIS_Account: { CAIS_Account_DETAILS: [
      { Account_Type: "02", Subscriber_Name: "Demo Bank", Account_Number: "HL000004821", Current_Balance: "162000", Highest_Credit_or_Original_Loan_Amount: "2500000",
        Amount_Past_Due: "0", Open_Date: "20210412", Date_Closed: "", CAIS_Account_History: months(24) },
      { Account_Type: "10", Subscriber_Name: "Demo Finance", Account_Number: "4000000000001190", Current_Balance: "22500", Credit_Limit_Amount: "150000",
        Amount_Past_Due: "0", Open_Date: "20190801", Date_Closed: "", CAIS_Account_History: months(24, { 14: "20" }) },
      { Account_Type: "05", Subscriber_Name: "Demo Capital", Account_Number: "PL000007702", Current_Balance: "0", Highest_Credit_or_Original_Loan_Amount: "300000",
        Amount_Past_Due: "0", Open_Date: "20170220", Date_Closed: "20220315", CAIS_Account_History: [] },
    ]},
  }, now);
  return report!;
}
