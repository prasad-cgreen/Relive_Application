// The Super Admin's onboarding sheet: partners of every level, with whatever else it says about them
// (docs/partner-hierarchy.md). Writes to DATABASE_URL: only ever the throwaway MySQL of `npm test`.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { app } from "./app.js";
import { audit, production } from "./database/clients.js";
import { hashMobile } from "./lib/crypto.js";
import { STAFF_LOGIN } from "./testing/cgreen-staff.js";

// CGreen's staff table, where Super Admins come from, is a stand-in here.
vi.mock("./database/cgreen.js", () => import("./testing/cgreen-staff.js"));

// Onboarding off, as on a server with PARTNER_ONBOARDING=off: distributors add partners at once. With it on: partner-onboarding.e2e.test.ts.
vi.mock("./config/env.js", async (original) => ({ ...(await original<typeof import("./config/env.js")>()), onboardingOn: false }));

// Numbers used only here.
const numbers = Array.from({ length: 80 }, (_, i) => `91234574${String(i).padStart(2, "0")}`);
let next = 0;
const fresh = () => numbers[next++]!;
type Client = ReturnType<typeof request.agent>;
const ADMIN = "/api/v1/admin/agents";
let staff: Client;

async function cleanUp() {
  const mobileHash = { in: numbers.map(hashMobile) };
  await production.partnerCommission.deleteMany({ where: { partner: { mobileHash } } });
  for (const kind of ["MERCHANT", "AGENT", "DISTRIBUTOR", "SUPER_DISTRIBUTOR"] as const) await production.agent.deleteMany({ where: { mobileHash, kind } });
}

type Cells = { name?: string; mobile: string; level?: string; under?: string; commission?: Record<string, string>; details?: { label: string; value: string }[] };
/** Uploads rows as the page does; row numbers start at 2, below the header. */
const upload = async (rows: Cells[], extra: object = { kind: "MERCHANT" }, client = staff, base = ADMIN) =>
  (await client.post(`${base}/import`).send({ rows: rows.map((cells, index) => ({ row: index + 2, name: `Sheet ${cells.mobile.slice(-2)}`, ...cells })), ...extra }).expect(200)).body as
    { added: number; updated: number; errors: { row: number; message: string }[] };
const find = (mobile: string) => production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(mobile) }, include: { qrCodes: true } });
const sheetOf = async (id: string) => (await staff.get(`${ADMIN}/${id}/performance`).expect(200)).body as { commission: Record<string, unknown> | null; details: { label: string; value: string }[] };
const detailsOf = async (id: string) => (await sheetOf(id)).details;

async function signIn(mobile: string) {
  const client = request.agent(app);
  const otp = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile }).expect(201);
  await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
  return client;
}

beforeAll(async () => {
  await cleanUp();
  staff = request.agent(app);
  await staff.post("/api/v1/admin/login").send(STAFF_LOGIN).expect(204);
}, 60_000);

afterAll(async () => {
  await cleanUp();
  await Promise.all([production.$disconnect(), audit.$disconnect()]);
});

describe("Onboarding sheet", () => {
  it("makes the profiles of a whole network from one sheet, in any order, and everyone can sign in", async () => {
    const [sd, d, csp, agent] = [fresh(), fresh(), fresh(), fresh()];
    const result = await upload([
      { mobile: csp, level: "CSP", under: d }, // names someone further down the sheet
      { mobile: d, level: "Distributor", under: "sheet mehta" },
      { mobile: agent, level: "Agent" },
      { mobile: sd, name: "Sheet Mehta", level: "Super Distributor" },
    ]);
    expect(result).toEqual({ added: 4, updated: 0, errors: [] });
    expect(await find(agent)).toMatchObject({ kind: "AGENT", parentId: null, qrCodes: [{}] });
    const [top, middle, shop] = [await find(sd), await find(d), await find(csp)];
    expect([top.kind, middle.kind, shop.kind]).toEqual(["SUPER_DISTRIBUTOR", "DISTRIBUTOR", "MERCHANT"]);
    expect([top.parentId, middle.parentId, shop.parentId]).toEqual([null, top.id, middle.id]);
    expect([top, middle, shop].map((partner) => partner.qrCodes.length)).toEqual([0, 0, 1]);

    for (const mobile of [sd, d, csp, agent]) expect((await (await signIn(mobile)).get("/api/v1/merchant/session").expect(200)).body).toMatchObject({ authenticated: true });
  }, 60_000);

  it("an agent is under nobody, and a CSP doesn't become one by a typo: an agent's number is shown to customers", async () => {
    const [agent, csp] = [fresh(), fresh()];
    await upload([{ mobile: csp, level: "CSP" }]);
    const { added, errors } = await upload([{ mobile: agent, level: "Agent", under: "Sheet Mehta" }, { mobile: csp, level: "Agent" }]);
    expect(added).toBe(0);
    expect(errors.map(({ message }: { message: string }) => message)).toEqual([expect.stringContaining("An agent can't work under another partner"), expect.stringContaining("This number is already a CSP")]);
    expect(await find(csp)).toMatchObject({ kind: "MERCHANT" });
  });

  it("commission figures are copied from the sheet, the latest one counts, and earlier ones are kept", async () => {
    const [csp, blank] = [fresh(), fresh()];
    const first = { enquiries: "5", perEnquiry: "40", enquiryCommission: "200", amountSettled: "50000", settledCommission: "2000", total: "2200", paid: "1000", pending: "1200" };
    const zeros = { perEnquiry: "0", enquiryCommission: "0", total: "0", pending: "0" }; // what the formulas say for someone new
    await upload([{ mobile: csp, commission: first }, { mobile: blank, commission: zeros }]);
    const { id } = await find(csp);
    const saved = { uploadedAt: expect.any(String), enquiries: 5, perEnquiry: 40, enquiryCommission: 200, amountSettled: 50_000, settledCommission: 2_000, total: 2_200, paid: 1_000, pending: 1_200 };
    expect((await sheetOf(id)).commission).toEqual(saved);
    expect((await sheetOf((await find(blank)).id)).commission).toBeNull();
    const count = () => production.partnerCommission.count({ where: { partnerId: id } });
    await upload([{ mobile: csp, commission: first }]); // the same sheet again
    await upload([{ mobile: csp }]); // a sheet without these columns
    expect(await count()).toBe(1);
    // Not worked out here, even when the sheet doesn't add up.
    await upload([{ mobile: csp, commission: { ...first, paid: "2500", pending: "-300", total: "9999.99" } }]);
    expect(await count()).toBe(2);
    expect((await sheetOf(id)).commission).toEqual({ ...saved, paid: 2_500, pending: -300, total: 9_999.99 });
    expect((await upload([{ mobile: csp, commission: { ...first, total: "abc" } }])).errors[0]!.message).toContain("“Total commission” must be an amount");
    expect(await count()).toBe(2);
    // Someone with figures is archived, not deleted.
    await staff.delete(`${ADMIN}/${id}`).expect(204);
    expect((await find(csp)).archivedAt).not.toBeNull();
  }, 60_000);

  it("uploading the sheet again leaves someone switched off as they are; someone deleted comes back", async () => {
    const [off, gone] = [fresh(), fresh()];
    const figures = { enquiries: "1", total: "40" };
    await upload([{ mobile: off, commission: figures }, { mobile: gone, commission: figures }]);
    await staff.post(`${ADMIN}/${(await find(off)).id}/active`).send({ active: false }).expect(204);
    await staff.delete(`${ADMIN}/${(await find(gone)).id}`).expect(204);
    expect(await upload([{ mobile: off, name: "New Name", commission: { ...figures, enquiries: "2" } }, { mobile: gone }])).toMatchObject({ updated: 2, errors: [] });
    expect(await find(off)).toMatchObject({ active: false, name: "New Name" });
    expect((await sheetOf((await find(off)).id)).commission).toMatchObject({ enquiries: 2 });
    expect(await find(gone)).toMatchObject({ active: true, archivedAt: null });
    // Adding the number by hand does switch them on, as before.
    await staff.post(ADMIN).send({ name: "New Name", mobile: off }).expect(201);
    expect(await find(off)).toMatchObject({ active: true });
  }, 60_000);

  it("the other columns, commission too, are kept as written: encrypted, for the Super Admin only, and a later sheet adds to them", async () => {
    const [d, csp] = [fresh(), fresh()];
    await upload([
      { mobile: d, level: "Distributor" },
      { mobile: csp, level: "CSP", under: d, commission: { enquiries: "7", total: "280" }, details: [
        { label: "Commission per registration", value: "₹40" }, { label: "Settlement commission", value: "4%" }, { label: "Firm name", value: "Sharma & Sons" }, { label: "PAN", value: "ABCDE1234F" }, { label: "Aadhaar number", value: "1234 5678 9012" },
      ] },
    ]);
    const { id, detailsEncrypted } = await find(csp);
    for (const secret of ["Sharma", "ABCDE1234F", "9012"]) expect(detailsEncrypted).not.toContain(secret);
    expect(await detailsOf(id)).toEqual([
      { label: "Commission per registration", value: "₹40" }, { label: "Settlement commission", value: "4%" }, { label: "Firm name", value: "Sharma & Sons" }, { label: "PAN", value: "ABCDE1234F" }, { label: "Aadhaar number", value: "XXXX XXXX 9012" },
    ]);
    await upload([{ mobile: csp, details: [{ label: "firm name", value: "Sharma Stores" }, { label: "Settlement Commission", value: "2%" }, { label: "Email", value: "shop@example.com" }] }]);
    expect((await detailsOf(id)).map(({ value }) => value)).toEqual(["₹40", "2%", "Sharma Stores", "ABCDE1234F", "XXXX XXXX 9012", "shop@example.com"]);
    await upload([{ mobile: csp }]); // a sheet without them leaves them
    expect(await detailsOf(id)).toHaveLength(6);

    const distributor = await signIn(d);
    const seen = await distributor.get(`/api/v1/merchant/network/${id}/performance`).expect(200);
    const own = await (await signIn(csp)).get("/api/v1/merchant/session").expect(200);
    const list = await distributor.get("/api/v1/merchant/network").expect(200);
    expect(seen.body.details).toBeUndefined();
    const theirs = await distributor.get("/api/v1/merchant/network/report?file=partners").expect(200);
    for (const response of [seen, own, list, theirs]) expect(response.text).not.toMatch(/ABCDE1234F|detailsEncrypted|Sharma Stores/);
    // The Super Admin's report has them, in the column of that heading.
    const [headings, ...partners] = (await staff.get(`${ADMIN}/report?file=partners`).expect(200)).text.trim().split("\r\n").map((line) => line.slice(1, -1).split('","'));
    expect(headings!.filter((title) => /^firm name$/i.test(title))).toHaveLength(1);
    expect(partners.some((cells) => cells.includes("Sharma Stores"))).toBe(true);
  }, 60_000);

  it("commission is seen by the partner, everyone above them and the Super Admin, and nobody else", async () => {
    const [sd, d, csp, otherSd, otherD, otherCsp] = [fresh(), fresh(), fresh(), fresh(), fresh(), fresh()];
    await upload([
      { mobile: sd, level: "Super Distributor", commission: { total: "7101" } }, { mobile: d, level: "Distributor", under: sd, commission: { total: "7102" } },
      { mobile: csp, level: "CSP", under: d, commission: { enquiries: "5", total: "7103", paid: "7000", pending: "103" } },
      { mobile: otherSd, level: "Super Distributor" }, { mobile: otherD, level: "Distributor", under: sd }, { mobile: otherCsp, level: "CSP", under: d },
    ]);
    const { id } = await find(csp);
    const theirs = { uploadedAt: expect.any(String), enquiries: 5, perEnquiry: null, enquiryCommission: null, amountSettled: null, settledCommission: null, total: 7_103, paid: 7_000, pending: 103 };
    const NETWORK = "/api/v1/merchant/network";
    const [top, middle, shop, elsewhere, sibling, neighbour] = [await signIn(sd), await signIn(d), await signIn(csp), await signIn(otherSd), await signIn(otherD), await signIn(otherCsp)];
    for (const above of [top, middle]) {
      const { agents } = (await above.get(NETWORK).expect(200)).body as { agents: { id: string; commission: unknown }[] };
      expect(agents.find((agent) => agent.id === id)!.commission).toEqual(theirs);
      expect((await above.get(`${NETWORK}/${id}/performance`).expect(200)).body.commission).toEqual(theirs);
    }
    // Their own, on their own dashboard.
    expect((await shop.get("/api/v1/merchant/performance").expect(200)).body.commission).toEqual(theirs);
    expect((await middle.get(`${NETWORK}/overview`).expect(200)).body.commission).toMatchObject({ total: 7_102 });
    expect((await top.get(`${NETWORK}/overview`).expect(200)).body.commission).toMatchObject({ total: 7_101 });
    expect((await neighbour.get("/api/v1/merchant/performance").expect(200)).body.commission).toBeNull();
    // Nobody sees the commission of someone above them, beside them or in another network.
    // Without the ids: a random one can have these digits in it.
    const all = async (client: typeof top, paths: string[]) => (await Promise.all(paths.map((path) => client.get(path)))).map((response) => response.text.replace(/[0-9a-f-]{36}/g, "id")).join();
    const [own, network] = [["/api/v1/merchant/session", "/api/v1/merchant/performance"], [NETWORK, `${NETWORK}/overview`, `${NETWORK}/${id}/performance`]];
    expect(await all(shop, [...own, ...network])).not.toMatch(/710[12]/);
    expect(await all(middle, network)).not.toMatch(/7101/);
    for (const client of [elsewhere, sibling, neighbour]) expect(await all(client, [...own, ...network])).not.toMatch(/710[123]/);
    // The Super Admin sees everyone's, in the list too.
    const { agents } = (await staff.get(ADMIN).expect(200)).body as { agents: { id: string; commission: unknown }[] };
    expect(agents.find((agent) => agent.id === id)!.commission).toEqual(theirs);
    expect((await staff.get(`${ADMIN}/overview`).expect(200)).body.commission).toBeNull();
  }, 60_000);

  it("a row that can't be saved is reported by its row number, and the rest go in", async () => {
    const [d, csp, good, taken] = [fresh(), fresh(), fresh(), fresh()];
    await upload([{ mobile: taken, level: "Distributor" }, { mobile: d, level: "Distributor", name: "Sheet Twins" }, { mobile: fresh(), level: "Distributor", name: "Sheet Twins" }]);
    const { added, errors } = await upload([
      { mobile: csp, level: "Boss" }, { mobile: csp, under: "Nobody Known" }, { mobile: csp, under: fresh() }, { mobile: "123", name: "Bad Number" },
      { mobile: good, level: "CSP" }, { mobile: taken, level: "CSP" },
    ].map((cells, index) => ({ ...cells, mobile: index < 3 ? [csp, fresh(), fresh()][index]! : cells.mobile })));
    expect(added).toBe(1);
    expect(errors.map(({ row }) => row)).toEqual([2, 3, 4, 5, 7]);
    expect(errors.map(({ message }) => message)).toEqual([
      expect.stringContaining("User type “Boss” isn't known"), expect.stringContaining("No distributor is called “Nobody Known”"), expect.stringContaining("No distributor has the number"),
      "Enter a valid mobile number", expect.stringContaining("already a distributor"),
    ]);
    expect((await upload([{ mobile: fresh(), under: "Sheet Twins" }])).errors[0]!.message).toContain("More than one distributor");
    await staff.post(`${ADMIN}/import`).send({ rows: [{ row: 2, name: "Too much", mobile: good, details: Array.from({ length: 41 }, (_, i) => ({ label: `C${i}`, value: "x" })) }] }).expect(400);
  }, 60_000);

  it("rows that don't say go to the level and distributor picked on the page", async () => {
    const [d, csp, other] = [fresh(), fresh(), fresh()];
    await upload([{ mobile: d, level: "Distributor" }]);
    const parentId = (await find(d)).id;
    await upload([{ mobile: csp }, { mobile: other, level: "Distributor" }], { kind: "MERCHANT", parentId });
    expect(await find(csp)).toMatchObject({ kind: "MERCHANT", parentId });
    expect(await find(other)).toMatchObject({ kind: "DISTRIBUTOR", parentId: null });
  }, 30_000);

  it("a distributor's sheet gives names and numbers only: no details or level of their choosing", async () => {
    const [d, csp] = [fresh(), fresh()];
    await upload([{ mobile: d, level: "Distributor" }]);
    const distributor = await signIn(d);
    const row = { mobile: csp, level: "Super distributor", under: fresh(), commission: { total: "99999" }, details: [{ label: "Commission", value: "20%" }] };
    expect(await upload([row], { kind: "MERCHANT" }, distributor, "/api/v1/merchant/network")).toEqual({ added: 1, updated: 0, errors: [] });
    expect(await find(csp)).toMatchObject({ kind: "MERCHANT", parentId: (await find(d)).id, detailsEncrypted: null });
    expect(await production.partnerCommission.count({ where: { partner: { mobileHash: hashMobile(csp) } } })).toBe(0);
  }, 30_000);
});
