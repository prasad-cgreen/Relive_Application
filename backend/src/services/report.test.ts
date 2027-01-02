import { beforeEach, describe, expect, it, vi } from "vitest";

// Who is in whose report. The database is replaced by a few made-up people, so this runs without one.
const shop = { id: "csp", parentId: "dist", name: "Asha Stores", kind: "MERCHANT", status: "ACTIVE", mobile: "9000000001", publicPhone: null, createdAt: "2026-12-01T00:00:00Z", scans: 5, uniqueScans: 4, referrals: 1, onboarded: 1, commission: null };
const day = new Date("2026-12-27T20:00:00Z"); // 28 December in India
const person = { registeredAt: day, signedUpAt: day, mobileLast4: "0002", category: null, partnerId: null, partner: null, source: null, qrLabel: null, askedForHelp: false, enquiriesLast6Months: null as number | null };
const allCustomers = vi.fn(async () => [
  { ...person, id: "u1", name: "Neha Kulkarni", mobile: "9000000002", status: "COMPLETED", category: "NPA", partnerId: "csp", partner: "Asha Stores", source: "QR", qrLabel: "Default", enquiriesLast6Months: 3 },
  { ...person, id: "u2", name: "Ravi Joshi", mobile: "9000000003", status: "COMPLETED", category: "WRITE_OFF", enquiriesLast6Months: 0 },
  { ...person, id: "u3", name: "Meera Das", mobile: "9000000004", status: "REGISTERED" },
  { ...person, id: "u4", name: null, mobile: "9000000005", status: "SIGNED_IN", registeredAt: null },
]);
const customersOf = vi.fn(async (_ids: string[], _viewer: string) => [
  { partner_id: "csp", referral_id: "r1", pan_completed_at: day, customer_initial: "N", customer_mobile_last4: "0002", qr_label: "Default", source: "QR", referral_status: "COMPLETED", category: "NPA", name: "Neha ####", mobile: null },
]);
const allEnquiries = vi.fn(async () => new Map([
  ["u1", [{ lender: "Demo Finance", date: "2026-10-20", purpose: "Personal Loan", amount: 50_000, recent: true }, { lender: "Demo Bank", date: "2025-03-01", purpose: null, amount: null, recent: false }]],
  ["u2", [{ lender: "Demo Capital", date: "2026-12-01", purpose: "Credit Card", amount: null, recent: true }]], ["u3", []],
]));
const allHelpRequests = vi.fn(async () => [
  { userId: "u1", at: day, topic: "Understand my options", account: "Demo Bank · •••• 5295", question: "Can I pay in parts?", time: "Morning", language: "Hindi" },
  { userId: "u3", at: day, topic: "Review a notice or disputed detail", account: null, question: "I got a notice", time: "No preference", language: "English" },
]);
vi.mock("./customer.js", () => ({ allCustomers, allEnquiries, allHelpRequests }));
vi.mock("./referral.js", () => ({
  customersOf, everyNoReportReason: async () => new Map([["u3", { reason: "NO_CREDIT_RECORD" }], ["u4", { reason: "NOT_REQUESTED" }]]), noReportReasons: async () => new Map(),
  listAgents: async (manager: unknown) => [...(manager ? [] : [{ ...shop, id: "dist", parentId: null, name: "Joshi Agencies", kind: "DISTRIBUTOR", scans: 0, uniqueScans: 0, referrals: 0, onboarded: 0 }]), shop],
  networkDays: async () => [{ day: "2026-12-27", scans: 0, registrations: 0 }, { day: "2026-12-28", scans: 5, registrations: 1 }], partnerActivity: vi.fn(), partnerPerformance: vi.fn(),
}));
vi.mock("./hierarchy.js", () => ({ allSheetDetails: async () => new Map(), commissionOf: async () => null }));
vi.mock("../database/clients.js", () => ({ production: { agent: { findUniqueOrThrow: async () => ({ name: "Joshi Agencies" }) } } }));
const { networkReport } = await import("./report.js");

type Table = Awaited<ReturnType<typeof networkReport>>["customers"];
const column = ({ columns, rows }: Table, title: string) => rows.map((row) => row[columns.findIndex((one) => one.title === title)]);
const figure = ({ rows }: Table, label: string) => rows.find((row) => String(row[0]).trim() === label)?.[1];

describe("network report", () => {
  beforeEach(() => vi.clearAllMocks());

  it("gives the Super Admin every customer in full, also those who came without a partner", async () => {
    const { customers, tables } = await networkReport(null);
    expect(column(customers, "Customer")).toEqual(["Neha Kulkarni", "Ravi Joshi", "Meera Das", "No name saved"]);
    expect(column(customers, "Mobile")).toEqual(["90000 00002", "90000 00003", "90000 00004", "90000 00005"]);
    expect(column(customers, "Brought in by")).toEqual(["Asha Stores", "Relive directly", "Relive directly", "Relive directly"]);
    expect(column(customers, "Distributor")).toEqual(["Joshi Agencies", null, null, null]);
    expect(column(customers, "Came from")).toEqual(["Main QR code", null, null, null]);
    expect(column(customers, "Progress")).toEqual(["Onboarded", "Onboarded", "Registered", "Only signed in"]);
    expect(column(customers, "Loan status")).toEqual(["NPA", "Write-off", null, null]);
    expect(column(customers, "Credit enquiries, last 6 months")).toEqual([3, 0, null, null]); // 0: nobody asked; empty: no report
    expect(column(customers, "Why not onboarded yet")).toEqual([null, null, "No credit record found", "Stopped before giving their name"]);
    expect(tables.find(({ name }) => name === "Asked for help")!.rows).toEqual([
      [day, "Neha Kulkarni", "90000 00002", "NPA", "Asha Stores", "Understand my options", "Demo Bank · •••• 5295", "Can I pay in parts?", "Morning", "Hindi"],
      [day, "Meera Das", "90000 00004", null, "Relive directly", "Review a notice or disputed detail", "Overall debt situation", "I got a notice", "Any time", "English"],
    ]);
    const enquiries = tables.find(({ name }) => name === "Credit enquiries")!;
    expect(enquiries.rows.map((row) => row.slice(0, 7))).toEqual([ // who, by which lender; the newest first, each customer's together
      ["Ravi Joshi", "90000 00003", "Write-off", "Relive directly", "Demo Capital", "Credit Card", null],
      ["Neha Kulkarni", "90000 00002", "NPA", "Asha Stores", "Demo Finance", "Personal Loan", { rupees: 50_000 }],
      ["Neha Kulkarni", "90000 00002", "NPA", "Asha Stores", "Demo Bank", "Not given", null],
    ]);
    expect(column(enquiries, "In the last 6 months")).toEqual(["Yes", "Yes", "No"]);
    const summary = tables[0]!;
    expect(["All customers, with or without a partner", "Came without a partner", "Only signed in", "Registered, no credit report yet", "Onboarded (credit report ready)", "Write-off", "NPA"].map((label) => figure(summary, label)))
      .toEqual([4, 3, 1, 1, 2, 1, 1]);
    expect(column(tables.at(-1)!, "Signed up (all customers)")).toEqual([0, 4]); // Indian days
  });

  it("gives a distributor their own customers only, masked", async () => {
    const report = await networkReport({ id: "dist", kind: "DISTRIBUTOR" });
    expect(allCustomers).not.toHaveBeenCalled();
    expect(allEnquiries).not.toHaveBeenCalled();
    expect(allHelpRequests).not.toHaveBeenCalled();
    expect(customersOf).toHaveBeenCalledWith(["csp"], "PARTNER");
    expect([column(report.customers, "Customer"), column(report.customers, "Mobile")]).toEqual([["Neha ####"], ["###### 0002"]]);
    expect(report.customers.columns.map(({ title }) => title)).not.toContain("Signed up on");
    expect(JSON.stringify(report)).not.toMatch(/Kulkarni|Ravi|Meera|Relive directly|All customers|Credit enquiries/);
  });
});
