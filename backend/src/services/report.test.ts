import { beforeEach, describe, expect, it, vi } from "vitest";

// Who is in whose report. The database is replaced by a few made-up people, so this runs without a staging database.
const shop = { id: "csp", parentId: "dist", name: "Asha Stores", kind: "MERCHANT", status: "ACTIVE", mobile: "9000000001", publicPhone: null, createdAt: "2026-12-01T00:00:00Z", scans: 5, uniqueScans: 4, referrals: 1, onboarded: 1, commission: null };
const day = new Date("2026-12-27T20:00:00Z"); // 28 December in India
const person = { registeredAt: day, signedUpAt: day, mobileLast4: "0002", category: null, partnerId: null, partner: null, source: null, qrLabel: null, askedForHelp: false };
const allCustomers = vi.fn(async () => [
  { ...person, id: "u1", name: "Neha Kulkarni", mobile: "9000000002", status: "COMPLETED", category: "NPA", partnerId: "csp", partner: "Asha Stores", source: "QR", qrLabel: "Default" },
  { ...person, id: "u2", name: "Ravi Joshi", mobile: "9000000003", status: "COMPLETED", category: "WRITE_OFF" },
  { ...person, id: "u3", name: "Meera Das", mobile: "9000000004", status: "REGISTERED" },
  { ...person, id: "u4", name: null, mobile: "9000000005", status: "SIGNED_IN", registeredAt: null },
]);
const customersOf = vi.fn(async (_ids: string[], _viewer: string) => [
  { partner_id: "csp", referral_id: "r1", pan_completed_at: day, customer_initial: "N", customer_mobile_last4: "0002", qr_label: "Default", source: "QR", referral_status: "COMPLETED", category: "NPA", name: "Neha ####", mobile: null },
]);
vi.mock("./customer.js", () => ({ allCustomers }));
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
    expect(column(customers, "Why not onboarded yet")).toEqual([null, null, "No credit record found", "Stopped before giving their name"]);
    const summary = tables[0]!;
    expect(["All customers, with or without a partner", "Came without a partner", "Only signed in", "Registered, no credit report yet", "Onboarded (credit report ready)", "Write-off", "NPA"].map((label) => figure(summary, label)))
      .toEqual([4, 3, 1, 1, 2, 1, 1]);
    expect(column(tables.at(-1)!, "Signed up (all customers)")).toEqual([0, 4]); // Indian days
  });

  it("gives a distributor their own customers only, masked", async () => {
    const report = await networkReport({ id: "dist", kind: "DISTRIBUTOR" });
    expect(allCustomers).not.toHaveBeenCalled();
    expect(customersOf).toHaveBeenCalledWith(["csp"], "PARTNER");
    expect([column(report.customers, "Customer"), column(report.customers, "Mobile")]).toEqual([["Neha ####"], ["###### 0002"]]);
    expect(report.customers.columns.map(({ title }) => title)).not.toContain("Signed up on");
    expect(JSON.stringify(report)).not.toMatch(/Kulkarni|Ravi|Meera|Relive directly|All customers/);
  });
});
