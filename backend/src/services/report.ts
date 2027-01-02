// The report each level downloads from their dashboard: what their pages show, for everyone under them, as Excel or CSV.
// It adds nothing they can't already see. The partners come from listAgents (their own network only). The customers: every
// customer for the Super Admin, in full, also those who came without a partner (allCustomers); for everyone else the ones
// their network brought in, masked (customersOf).
import { LEVEL_KINDS, LEVEL_NAME, PARTNER_KINDS, refersCustomers } from "@relive/shared";
import { production } from "../database/clients.js";
import { indianDay, type Cell, type Table } from "../lib/spreadsheet.js";
import { LOAN_LABEL, type LoanCategory } from "./bureau.js";
import { allCustomers, allEnquiries, allHelpRequests } from "./customer.js";
import { allSheetDetails, commissionOf, type Manager } from "./hierarchy.js";
import { customersOf, everyNoReportReason, listAgents, networkDays, noReportReasons, partnerActivity, partnerPerformance, type NoReportReason } from "./referral.js";

export type Report = { tables: Table[]; partners?: Table; customers: Table };
type Partner = Awaited<ReturnType<typeof listAgents>>[number];
/** One line of the Customers tab. partnerId null: they came without a partner. */
type Customer = {
  id?: string; signedUpAt?: Date; registeredAt: Date | null; name: string | null; mobile: string; status: keyof typeof PROGRESS; category: LoanCategory | null;
  partnerId: string | null; cameFrom: string | null; notOnboarded: string | null; enquiriesLast6Months?: number | null;
};
type Figures = Awaited<ReturnType<typeof commissionOf>>;

const PROGRESS = { SIGNED_IN: "Only signed in", REGISTERED: "Registered", COMPLETED: "Onboarded" };
const STATUS = { ACTIVE: "Active", INACTIVE: "Switched off", ARCHIVED: "Deleted" };
// The same words as on the partner's page (frontend/components/partner-performance.tsx).
const NO_REPORT: Record<NoReportReason, string> = {
  NO_CREDIT_RECORD: "No credit record found", REPORT_PAN_MISMATCH: "PAN didn't match", REPORT_MOBILE_NOT_LISTED: "Mobile number didn't match",
  REPORT_IDENTITY_MISMATCH: "Details didn't match", TECHNICAL_ERROR: "Technical error", NOT_REQUESTED: "Stopped after the PAN step", UNKNOWN: "Reason not recorded",
};

const levelTitle = (kind: Partner["kind"]) => LEVEL_NAME[kind].charAt(0).toUpperCase() + LEVEL_NAME[kind].slice(1);
const mobile = (digits: string | null) => digits && `${digits.slice(0, 5)} ${digits.slice(5)}`; // with a space it stays text, not a number like 9E+09
const rupees = (value: number | null | undefined): Cell => (value == null ? null : { rupees: value });
const add = (values: (number | null)[]) => Math.round(values.reduce<number>((sum, value) => sum + (value ?? 0), 0) * 100) / 100;
const madeOn = () => new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const onboarded = (customer: Customer) => customer.status === "COMPLETED";
const loanStatus = (customer: Customer) => (onboarded(customer) ? (customer.category ? LOAN_LABEL[customer.category] : "Not classified yet") : null);
const cameFrom = (source: string, label: string | null) => (source === "QR" ? (label && label !== "Default" ? label : "Main QR code") : "Typed the referral code");
const why = (reason: NoReportReason | undefined) => (reason ? NO_REPORT[reason] : null);

/** The customers these partners brought in, newest first: "Neha ####" and "###### 6009". */
async function customersFrom(partnerIds: string[]): Promise<Customer[]> {
  const [customers, reasons] = await Promise.all([customersOf(partnerIds, "PARTNER"), noReportReasons(partnerIds)]);
  return customers.map((row) => ({
    registeredAt: row.pan_completed_at, name: row.name, mobile: `###### ${row.customer_mobile_last4}`, status: row.referral_status === "COMPLETED" ? "COMPLETED" : "REGISTERED", category: row.category,
    partnerId: row.partner_id, cameFrom: cameFrom(row.source, row.qr_label), notOnboarded: why(reasons.get(row.referral_id)?.reason),
  }));
}
/** Super Admin only: every customer, as on the Customers page, in full. */
async function everyCustomer(): Promise<Customer[]> {
  const [customers, reasons] = await Promise.all([allCustomers(), everyNoReportReason()]);
  return customers.map((one) => ({
    ...one, mobile: mobile(one.mobile) ?? `###### ${one.mobileLast4}`, cameFrom: one.partnerId && one.source ? cameFrom(one.source, one.qrLabel) : null,
    notOnboarded: one.status === "SIGNED_IN" ? "Stopped before giving their name" : why(reasons.get(one.id)?.reason),
  }));
}

const commissionRows = (title: string, figures: Pick<NonNullable<Figures>, "total" | "paid" | "pending"> | null): Cell[][] => (figures
  ? [[title, rupees(figures.total)], ["   Paid", rupees(figures.paid)], ["   Still to pay", rupees(figures.pending)]]
  : [[title, "No figures yet"]]);
const loanRows = (by: { writeOff: number; npa: number; other: number; unclassified: number }): Cell[][] => [
  ["   Write-off", by.writeOff], ["   NPA", by.npa], ["   Other", by.other], ...(by.unclassified ? [["   Not classified yet", by.unclassified]] : []),
];
const summary = (who: string, rows: Cell[][]): Table => ({ name: "Summary", columns: [{ title: "Report for", width: 40 }, { title: who, width: 40 }], rows: [["Made on", madeOn()], ...rows] });
/** Super Admin only: the customers who asked for help on their dashboard, one line per request, newest first. */
async function helpTable(customers: Customer[], partnerName: (id: string) => string | null): Promise<Table> {
  const byId = new Map(customers.map((customer) => [customer.id, customer]));
  return {
    name: "Asked for help", filter: true,
    columns: [
      { title: "Asked on", width: 14 }, { title: "Customer", width: 26 }, { title: "Mobile", width: 13 }, { title: "Loan status", width: 18 }, { title: "Brought in by", width: 30 }, { title: "Help with", width: 32 },
      { title: "About", width: 36 }, { title: "What they wrote", width: 70 }, { title: "Best time to call", width: 20 }, { title: "Language", width: 12 },
    ],
    rows: (await allHelpRequests()).map(({ userId, at, topic, account, question, time, language }) => {
      const customer = byId.get(userId);
      return [
        at, customer?.name ?? "No name saved", customer?.mobile ?? null, customer ? loanStatus(customer) : null, customer?.partnerId ? partnerName(customer.partnerId) : "Relive directly", topic,
        account ?? "Overall debt situation", question, time === "No preference" ? "Any time" : time, language,
      ];
    }),
  };
}
/** Super Admin only: who was looked up by which lender. One line per enquiry, the customer with the newest one first. */
async function enquiryTable(customers: Customer[], partnerName: (id: string) => string | null): Promise<Table> {
  const enquiries = await allEnquiries();
  const asked = customers.flatMap((customer) => { const list = enquiries.get(customer.id!) ?? []; return list.length ? [{ customer, list }] : []; })
    .sort((a, b) => (b.list[0]!.date ?? "").localeCompare(a.list[0]!.date ?? ""));
  return {
    name: "Credit enquiries", filter: true,
    columns: [
      { title: "Customer", width: 26 }, { title: "Mobile", width: 13 }, { title: "Loan status", width: 18 }, { title: "Brought in by", width: 30 }, { title: "Lender who checked", width: 42 },
      { title: "Loan type", width: 20 }, { title: "Amount asked for", width: 18 }, { title: "Date", width: 14 }, { title: "In the last 6 months", width: 21 },
    ],
    rows: asked.flatMap(({ customer, list }) => list.map(({ lender, purpose, amount, date, recent }) => [
      customer.name ?? "No name saved", customer.mobile, loanStatus(customer), customer.partnerId ? partnerName(customer.partnerId) : "Relive directly", lender,
      purpose ?? "Not given", rupees(amount), date ? new Date(`${date}T00:00:00+05:30`) : null, recent ? "Yes" : "No",
    ])),
  };
}
/** `everyone`: the Super Admin's, with everyone who signed up each day beside those the partners brought in. */
const daily = (days: { day: string; scans: number; registrations: number }[], everyone?: Customer[]): Table => ({
  name: "Last 30 days",
  columns: [{ title: "Day", width: 14 }, { title: "QR scans", width: 12 }, ...(everyone ? [{ title: "Registered through a partner", width: 28 }, { title: "Signed up (all customers)", width: 25 }] : [{ title: "Registered", width: 12 }])],
  rows: days.map(({ day, scans, registrations }) => [
    new Date(`${day}T00:00:00+05:30`), scans, registrations, ...(everyone ? [everyone.filter(({ signedUpAt }) => signedUpAt && indianDay(signedUpAt) === day).length] : []),
  ]),
});

/** For the Super Admin (manager null), a super distributor or a distributor: everyone under them. */
export async function networkReport(manager: Manager): Promise<Report> {
  const agents = await listAgents(manager);
  const [customers, details, days, me, own] = await Promise.all([
    manager ? customersFrom(agents.map(({ id }) => id)) : everyCustomer(), manager ? null : allSheetDetails(), networkDays(manager),
    manager && production.agent.findUniqueOrThrow({ where: { id: manager.id }, select: { name: true } }), manager && commissionOf(manager.id),
  ]);
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const above = (partner: Partner | undefined) => (partner?.parentId ? byId.get(partner.parentId) : undefined);

  // Everyone right under their manager, as in the page's list. A distributor's numbers are their network's added up.
  const under = (id: string) => agents.filter(({ parentId }) => parentId === id).sort((a, b) => a.name.localeCompare(b.name));
  const team = (partner: Partner): Partner[] => [partner, ...under(partner.id).flatMap(team)];
  const levels: readonly Partner["kind"][] = PARTNER_KINDS;
  const inOrder = agents.filter((partner) => !above(partner)).sort((a, b) => levels.indexOf(a.kind) - levels.indexOf(b.kind) || a.name.localeCompare(b.name)).flatMap(team);
  // The sheet's other columns (WhatsApp number, email...), for the Super Admin: one column per heading.
  const headings = new Map([...(details?.values() ?? [])].flat().reverse().map(({ label }) => [label.toLowerCase(), label])); // "Firm Name" and "firm name" are one
  const partners: Table = {
    name: "Partners", filter: true,
    columns: [
      { title: "Name", width: 32 }, { title: "Type", width: 17 }, { title: "Works under", width: 28 }, { title: "Mobile", width: 14 }, { title: "Number on pamphlets", width: 20 },
      { title: "Status", width: 13 }, { title: "QR scans", width: 11 }, { title: "Different people", width: 16 }, { title: "Registered", width: 12 }, { title: "Onboarded", width: 12 },
      { title: "Enquiries", width: 11 }, { title: "Per enquiry", width: 13 }, { title: "From enquiries", width: 16 }, { title: "Amount settled", width: 17 }, { title: "From settlements", width: 17 },
      { title: "Total commission", width: 18 }, { title: "Paid", width: 15 }, { title: "Still to pay", width: 15 }, { title: "Commission updated", width: 20 }, { title: "Added on", width: 14 },
      ...[...headings.values()].map((title) => ({ title, width: 24 })),
    ],
    rows: inOrder.map((partner) => {
      const network = team(partner);
      const total = (key: "scans" | "uniqueScans" | "referrals" | "onboarded") => add(network.map((member) => member[key]));
      const figures = partner.commission;
      return [
        partner.name, levelTitle(partner.kind), above(partner)?.name ?? (partner.parentId ? me?.name : null) ?? "Relive directly", mobile(partner.mobile), mobile(partner.publicPhone),
        STATUS[partner.status as keyof typeof STATUS], total("scans"), total("uniqueScans"), total("referrals"), total("onboarded"),
        figures?.enquiries ?? null, rupees(figures?.perEnquiry), rupees(figures?.enquiryCommission), rupees(figures?.amountSettled), rupees(figures?.settledCommission),
        rupees(figures?.total), rupees(figures?.paid), rupees(figures?.pending), figures ? new Date(figures.uploadedAt) : null, new Date(partner.createdAt),
        ...[...headings.keys()].map((heading) => details?.get(partner.id)?.find(({ label }) => label.toLowerCase() === heading)?.value ?? null),
      ];
    }),
  };

  // The levels between a customer's CSP and whoever is asking.
  const hasLevel = { distributor: manager?.kind !== "DISTRIBUTOR", superDistributor: !manager };
  const customerTable: Table = {
    name: "Customers", filter: true,
    columns: [
      ...(manager ? [] : [{ title: "Signed up on", width: 15 }]), { title: "Registered on", width: 15 }, { title: "Customer", width: 26 }, { title: "Mobile", width: 13 }, { title: "Loan status", width: 18 },
      // Lenders who looked at their credit: for the Super Admin only. Not the commission sheet's enquiries.
      ...(manager ? [] : [{ title: "Credit enquiries, last 6 months", width: 29 }]), { title: "Progress", width: 15 }, { title: "Brought in by", width: 30 },
      ...(hasLevel.distributor ? [{ title: "Distributor", width: 28 }] : []), ...(hasLevel.superDistributor ? [{ title: "Super distributor", width: 28 }] : []), { title: "Came from", width: 24 },
      { title: "Why not onboarded yet", width: 28 },
    ],
    rows: customers.map((customer) => {
      const csp = customer.partnerId ? byId.get(customer.partnerId) : undefined;
      return [
        ...(manager ? [] : [customer.signedUpAt ?? null]), customer.registeredAt, customer.name ?? "No name saved", customer.mobile, loanStatus(customer),
        ...(manager ? [] : [customer.enquiriesLast6Months ?? null]), PROGRESS[customer.status],
        customer.partnerId ? csp?.name ?? null : "Relive directly",
        ...(hasLevel.distributor ? [above(csp)?.name ?? null] : []), ...(hasLevel.superDistributor ? [above(above(csp))?.name ?? null] : []), customer.cameFrom, customer.notOnboarded,
      ];
    }),
  };

  const count = (kind: Partner["kind"]) => agents.filter((partner) => partner.kind === kind && partner.status !== "ARCHIVED").length;
  const referring = agents.filter(({ kind }) => refersCustomers(kind));
  const given = agents.flatMap(({ commission }) => commission ?? []);
  const loansOf = (group: Customer[]) => {
    const withLoan = (category: LoanCategory | null) => group.filter((customer) => onboarded(customer) && customer.category === category).length;
    return loanRows({ writeOff: withLoan("WRITE_OFF"), npa: withLoan("NPA"), other: withLoan("OTHER"), unclassified: withLoan(null) });
  };
  const inStep = (status: Customer["status"]) => customers.filter((customer) => customer.status === status).length;
  const viaPartner = customers.filter(({ partnerId }) => partnerId);
  const levelRows: Cell[][] = LEVEL_KINDS.slice(manager ? LEVEL_KINDS.indexOf(manager.kind) + 1 : 0).map((kind) => [`${levelTitle(kind)}s`, count(kind)]);
  const tables = [
    summary(me ? `${me.name} (${levelTitle(manager!.kind)})` : "Super Admin: everyone", [
      ...levelRows, ...(manager ? [] : [["Agents, hired by Relive", count("AGENT")]]),
      ["QR scans", add(referring.map(({ scans }) => scans))], ["   Different people", add(referring.map(({ uniqueScans }) => uniqueScans))],
      ...(manager ? [] : [
        ["All customers, with or without a partner", customers.length], ["   Came without a partner", customers.length - viaPartner.length],
        ["   Only signed in", inStep("SIGNED_IN")], ["   Registered, no credit report yet", inStep("REGISTERED")], ["   Onboarded (credit report ready)", inStep("COMPLETED")],
        ["Loan status of all onboarded customers"], ...loansOf(customers), ["Brought in by partners"],
      ] as Cell[][]),
      [manager ? "Registered (gave their PAN)" : "   Registered", add(referring.map(({ referrals }) => referrals))],
      [manager ? "Onboarded (credit report ready)" : "   Onboarded", add(referring.map((partner) => partner.onboarded))],
      ...(manager ? loansOf(viaPartner) : []),
      ...(manager ? commissionRows("Your commission", own) : []),
      ...commissionRows(manager ? "Your network's commission" : "Commission", given.length
        ? { total: add(given.map(({ total }) => total)), paid: add(given.map(({ paid }) => paid)), pending: add(given.map(({ pending }) => pending)) } : null),
      ...(manager?.kind === "DISTRIBUTOR" ? [] : [[null], ["In the Partners tab, a distributor's scans and customers include everyone under them. For totals, use the figures above."]]),
    ]),
    partners, customerTable, ...(manager ? [] : await Promise.all([helpTable, enquiryTable].map((table) => table(customers, (id) => byId.get(id)?.name ?? null)))), daily(days, manager ? undefined : customers),
  ];
  return { tables, partners, customers: customerTable };
}

/** For a CSP or agent: their own numbers. */
export async function cspReport(id: string): Promise<Report> {
  const [{ name, kind }, { totals, qrCodes }, customers, { days }, commission] = await Promise.all([
    production.agent.findUniqueOrThrow({ where: { id }, select: { name: true, kind: true } }), partnerPerformance(id), customersFrom([id]), partnerActivity(id, "MERCHANT"), commissionOf(id),
  ]);
  const customerTable: Table = {
    name: "Customers", filter: true,
    columns: [{ title: "Registered on", width: 15 }, { title: "Customer", width: 22 }, { title: "Mobile", width: 13 }, { title: "Loan status", width: 18 }, { title: "Progress", width: 13 }, { title: "Came from", width: 26 }, { title: "Why not onboarded yet", width: 28 }],
    rows: customers.map((customer) => [
      customer.registeredAt, customer.name ?? "No name saved", customer.mobile, loanStatus(customer), PROGRESS[customer.status], customer.cameFrom, customer.notOnboarded,
    ]),
  };
  const tables = [
    summary(`${name} (${levelTitle(kind)})`, [
      ["QR scans", totals.scans], ["   Different people", totals.uniqueScans], ["New sign-ins", totals.mobileVerified],
      ["Registered (gave their PAN)", totals.registrations], ["Onboarded (credit report ready)", totals.onboarded], ...loanRows(totals.onboardedBy),
      ...commissionRows("Your commission", commission),
      ...(commission ? [
        ["   Enquiries", commission.enquiries], ["   Per enquiry", rupees(commission.perEnquiry)], ["   From enquiries", rupees(commission.enquiryCommission)],
        ["   Amount settled", rupees(commission.amountSettled)], ["   From settlements", rupees(commission.settledCommission)], ["   Updated by Relive on", new Date(commission.uploadedAt)],
      ] as Cell[][] : []),
    ]),
    customerTable,
    {
      name: "QR codes", filter: true,
      columns: [{ title: "Label", width: 28 }, { title: "Added on", width: 14 }, { title: "QR scans", width: 12 }, { title: "Different people", width: 16 }, { title: "Registered", width: 12 }, { title: "Onboarded", width: 12 }],
      rows: qrCodes.map((code) => [code.isDefault ? "Main QR code" : code.label, new Date(code.createdAt), code.scans, code.uniqueScans, code.registrations, code.onboarded]),
    },
    daily(days),
  ];
  return { tables, customers: customerTable };
}
