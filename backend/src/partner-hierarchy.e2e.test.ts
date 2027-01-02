// Super Admin > super distributor > distributor > CSP: levels, sign-in, and who may see and change what
// (docs/partner-hierarchy.md). Like the other end-to-end files this writes to DATABASE_URL: only ever the throwaway MySQL of `npm test`.
import { randomUUID } from "node:crypto";
import readXlsxFile from "read-excel-file/node";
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
const numbers = Array.from({ length: 30 }, (_, i) => `91234572${String(i).padStart(2, "0")}`);
let next = 0;
const fresh = () => numbers[next++]!;
type Client = ReturnType<typeof request.agent>;
type Row = { id: string; mobile: string; kind: string; parentId: string | null; active: boolean; locked: boolean; status: string; scans: number; referrals: number };

const ADMIN = "/api/v1/admin/agents";
const NETWORK = "/api/v1/merchant/network";
let staff: Client;
// Two separate networks: sd1 > d1 > c1, and sd1 > d2 > c2; sd3 > d3 > c3.
const ids = {} as Record<"sd1" | "d1" | "d2" | "c1" | "c2" | "sd3" | "d3" | "c3", string>;
const mobiles = {} as typeof ids;
const signedIn = {} as Record<"sd1" | "d1" | "d2" | "c1", Client>;

async function cleanUp() {
  const mobileHash = { in: numbers.map(hashMobile) };
  const users = (await production.user.findMany({ where: { mobileHash }, select: { id: true } })).map((user) => user.id);
  await audit.auditLog.deleteMany({ where: { userRef: { in: users } } });
  await audit.onboardingJourney.deleteMany({ where: { userRef: { in: users } } });
  await production.user.deleteMany({ where: { id: { in: users } } });
  await production.referral.deleteMany({ where: { partner: { mobileHash } } });
  await production.referralVisit.deleteMany({ where: { partner: { mobileHash } } });
  await production.partnerCommission.deleteMany({ where: { partner: { mobileHash } } });
  for (const kind of ["MERCHANT", "AGENT", "DISTRIBUTOR", "SUPER_DISTRIBUTOR"] as const) await production.agent.deleteMany({ where: { mobileHash, kind } });
}

const add = async (client: Client, base: string, body: object, status = 201) => (await client.post(base).send(body).expect(status)).body;
const list = async (client: Client, base = NETWORK) => (await client.get(base).expect(200)).body.agents as Row[];
const idsOf = (rows: Row[]) => rows.map((row) => row.id).sort();
const row = (id: string) => production.agent.findUniqueOrThrow({ where: { id } });

async function signIn(mobile: string, client = request.agent(app)) {
  await production.otpTransaction.updateMany({ where: { partner: { mobileHash: hashMobile(mobile) } }, data: { resendAfter: new Date(0) } });
  const otp = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile }).expect(201);
  const { body } = await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
  return { client, body };
}

beforeAll(async () => {
  await cleanUp();
  staff = request.agent(app);
  await staff.post("/api/v1/admin/login").send(STAFF_LOGIN).expect(204);
  const make = async (key: keyof typeof ids, kind: string, parentId?: string) => {
    mobiles[key] = fresh();
    ids[key] = (await add(staff, ADMIN, { name: `Partner ${key}`, mobile: mobiles[key], kind, parentId })).id;
  };
  await make("sd1", "SUPER_DISTRIBUTOR");
  await make("d1", "DISTRIBUTOR", ids.sd1);
  await make("d2", "DISTRIBUTOR", ids.sd1);
  await make("c1", "MERCHANT", ids.d1);
  await make("c2", "MERCHANT", ids.d2);
  await make("sd3", "SUPER_DISTRIBUTOR");
  await make("d3", "DISTRIBUTOR", ids.sd3);
  await make("c3", "MERCHANT", ids.d3);
  for (const key of ["sd1", "d1", "d2", "c1"] as const) signedIn[key] = (await signIn(mobiles[key])).client;
}, 60_000);

afterAll(async () => {
  await cleanUp();
  await Promise.all([production.$disconnect(), audit.$disconnect()]);
});

describe("Partner hierarchy", () => {
  it("the Super Admin builds the levels; only agents and CSPs get a QR code", async () => {
    const all = await list(staff, ADMIN);
    const find = (id: string) => all.find((partner) => partner.id === id);
    expect(find(ids.sd1)).toMatchObject({ kind: "SUPER_DISTRIBUTOR", parentId: null, status: "ACTIVE", locked: false });
    expect(find(ids.d1)).toMatchObject({ kind: "DISTRIBUTOR", parentId: ids.sd1 });
    expect(find(ids.c1)).toMatchObject({ kind: "MERCHANT", parentId: ids.d1 });
    expect(await production.qrCode.count({ where: { partnerId: { in: [ids.sd1, ids.d1] } } })).toBe(0);
    expect(await production.qrCode.count({ where: { partnerId: ids.c1, isDefault: true } })).toBe(1);
    await staff.get(`${ADMIN}/${ids.d1}/qr`).expect(404);
    await staff.get(`${ADMIN}/${ids.c1}/qr`).expect(200);
  });

  it("refuses a place that isn't one level up", async () => {
    const refused = async (kind: string, parentId: string) => expect((await add(staff, ADMIN, { name: "Wrong Place", mobile: numbers[29], kind, parentId }, 422)).error.code).toBe("PARENT_INVALID");
    await refused("MERCHANT", ids.sd1); // a CSP straight under a super distributor
    await refused("DISTRIBUTOR", ids.d1);
    await refused("SUPER_DISTRIBUTOR", ids.sd3);
    await refused("AGENT", ids.d1);
    await refused("MERCHANT", randomUUID());
    expect(await production.agent.count({ where: { mobileHash: hashMobile(numbers[29]!) } })).toBe(0);
    await expect(production.agent.delete({ where: { id: ids.d1 } })).rejects.toThrow(); // c1 is under them: the database itself refuses
  });

  it("everyone signs in, each to their own part", async () => {
    const { body } = await signIn(mobiles.d3);
    expect(body).toEqual({ name: "Partner d3", mobileLast4: mobiles.d3.slice(-4), kind: "DISTRIBUTOR" });
    expect((await signedIn.sd1.get("/api/v1/merchant/session").expect(200)).body).toMatchObject({ authenticated: true, kind: "SUPER_DISTRIBUTOR" });
    const agent = fresh();
    await add(staff, ADMIN, { name: "Relive Agent", mobile: agent, kind: "AGENT" });
    const asAgent = await signIn(agent);
    expect(asAgent.body).toMatchObject({ name: "Relive Agent", kind: "AGENT" });
    await asAgent.client.get("/api/v1/merchant/performance").expect(200);
    await asAgent.client.get(NETWORK).expect(403);
    await asAgent.client.get(ADMIN).expect(401);
    // A distributor has no CSP dashboard, a CSP no network, and neither is staff.
    for (const path of ["performance", `pamphlets/${randomUUID()}/qr`]) expect((await signedIn.d1.get(`/api/v1/merchant/${path}`).expect(403)).body.error.code).toBe("WRONG_PARTNER_LEVEL");
    await signedIn.c1.get("/api/v1/merchant/performance").expect(200);
    await signedIn.c1.get(NETWORK).expect(403);
    await signedIn.c1.post(NETWORK).send({ name: "Sneaky", mobile: numbers[29], kind: "MERCHANT" }).expect(403);
    await signedIn.sd1.get(ADMIN).expect(401);
    await request(app).get(NETWORK).expect(401);
    await staff.get(NETWORK).expect(401);
  }, 30_000);

  it("each level sees everyone under them and nobody else, on every route", async () => {
    expect(idsOf(await list(signedIn.sd1))).toEqual([ids.d1, ids.d2, ids.c1, ids.c2].sort());
    expect(idsOf(await list(signedIn.d1))).toEqual([ids.c1]);
    const outside: [Client, string][] = [
      ...[ids.c2, ids.d2, ids.d1, ids.sd1, ids.c3].map((id) => [signedIn.d1, id] as [Client, string]), // sibling's CSP, sibling, self, above, elsewhere
      ...[ids.sd1, ids.sd3, ids.d3, ids.c3].map((id) => [signedIn.sd1, id] as [Client, string]),
    ];
    for (const [client, id] of outside) {
      await client.get(`${NETWORK}/${id}/performance`).expect(404);
      await client.get(`${NETWORK}/${id}/qr`).expect(404);
      await client.get(`${NETWORK}/${id}/places`).expect(404);
      await client.post(`${NETWORK}/${id}/active`).send({ active: false }).expect(404);
      await client.put(`${NETWORK}/${id}/contact`).send({ publicPhone: "9876500077" }).expect(404);
      await client.put(`${NETWORK}/${id}/parent`).send({ parentId: null }).expect(404);
      await client.delete(`${NETWORK}/${id}`).expect(404);
    }
    expect(await production.agent.count({ where: { id: { in: Object.values(ids) }, active: true, publicPhone: null } })).toBe(8); // nothing changed
    // Their own: numbers and QR code, but nothing staff-only.
    const own = (await signedIn.sd1.get(`${NETWORK}/${ids.c1}/performance`).expect(200)).body;
    expect(own.totals).toMatchObject({ scans: 0, registrations: 0 });
    expect(own.activity.days).toHaveLength(30);
    expect(own.areas).toBeUndefined();
    // Per day, a network's numbers are its CSPs' added up: a scan in one shows for everyone above it and nobody else.
    const scansOf = async (client: Client) => ((await client.get(`${NETWORK}/overview`).expect(200)).body.days as { scans: number }[]).reduce((sum, item) => sum + item.scans, 0);
    const qrCode = await production.qrCode.findFirstOrThrow({ where: { partnerId: ids.c1! } });
    const visit = await production.referralVisit.create({ data: { id: randomUUID(), partnerId: ids.c1!, qrCodeId: qrCode.id } });
    try {
      expect([await scansOf(signedIn.sd1), await scansOf(signedIn.d1), await scansOf(signedIn.d2)]).toEqual([1, 1, 0]);
      const seen = (await signedIn.sd1.get(`${NETWORK}/${ids.d1}/performance`).expect(200)).body.activity.days as { scans: number }[];
      expect(seen.at(-1)!.scans).toBe(1);
    } finally { await production.referralVisit.delete({ where: { id: visit.id } }); }
    await signedIn.d1.get(`${NETWORK}/${ids.c1}/qr`).expect(200);
    await signedIn.d1.put(`${NETWORK}/${ids.c1}/contact`).send({ publicPhone: "9876500077" }).expect(204);
  }, 60_000);

  it("adding: only below your level, only in your own network, and never someone who is already registered", async () => {
    // Placed under the distributor who adds them, whatever the request says.
    const mine = await add(signedIn.d1, NETWORK, { name: "New Shop", mobile: fresh(), kind: "MERCHANT", parentId: ids.d3 });
    expect(await row(mine.id)).toMatchObject({ kind: "MERCHANT", parentId: ids.d1, active: true });
    expect(await production.qrCode.count({ where: { partnerId: mine.id, isDefault: true } })).toBe(1);
    for (const kind of ["DISTRIBUTOR", "SUPER_DISTRIBUTOR", "AGENT", undefined]) await add(signedIn.d1, NETWORK, { name: "Too High", mobile: numbers[29], kind }, 403);
    const d = await add(signedIn.sd1, NETWORK, { name: "New Distributor", mobile: fresh(), kind: "DISTRIBUTOR" });
    expect(await row(d.id)).toMatchObject({ parentId: ids.sd1 });
    // A super distributor says which of their distributors a CSP is for.
    expect((await add(signedIn.sd1, NETWORK, { name: "Whose", mobile: numbers[29], kind: "MERCHANT" }, 422)).error.code).toBe("PARENT_REQUIRED");
    await add(signedIn.sd1, NETWORK, { name: "Not Mine", mobile: numbers[29], kind: "MERCHANT", parentId: ids.d3 }, 422);
    const c = await add(signedIn.sd1, NETWORK, { name: "Shop For D2", mobile: fresh(), kind: "MERCHANT", parentId: ids.d2 });
    expect(await row(c.id)).toMatchObject({ parentId: ids.d2 });

    // Numbers already registered: no rename, no take-over, no hint whose it is.
    for (const key of ["c1", "c2", "c3", "d3"] as const) {
      const before = await row(ids[key]);
      const { error } = await add(signedIn.d1, NETWORK, { name: "Stolen", mobile: mobiles[key], kind: "MERCHANT" }, 409);
      expect(error.code).toBe("PARTNER_EXISTS");
      expect(error.message).toMatch(key === "c1" ? /already in your network/ : /already registered with Relive/);
      expect(error.message).not.toContain(before.name);
      expect(await row(ids[key])).toEqual(before);
    }
    const good = fresh();
    const result = (await signedIn.d1.post(`${NETWORK}/import`).send({
      kind: "MERCHANT", rows: [{ row: 2, name: "Csv Shop", mobile: good }, { row: 3, name: "Taken", mobile: mobiles.c3 }, { row: 4, name: "Bad", mobile: "12" }],
    }).expect(200)).body;
    expect(result).toMatchObject({ added: 1, updated: 0 });
    expect(result.errors.map((error: { row: number }) => error.row).sort()).toEqual([3, 4]);
    expect(await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(good) } })).toMatchObject({ parentId: ids.d1, kind: "MERCHANT" });
    await signedIn.d1.post(`${NETWORK}/import`).send({ kind: "DISTRIBUTOR", rows: [{ row: 2, name: "Csv Dist", mobile: numbers[29] }] }).expect(403);
  }, 60_000);

  it("two distributors adding the same new number at once: one gets it, the other is told", async () => {
    const mobile = fresh();
    const [a, b] = await Promise.all([signedIn.d1, signedIn.d2].map((client) => client.post(NETWORK).send({ name: "Contested", mobile, kind: "MERCHANT" })));
    expect([a!.status, b!.status].sort()).toEqual([201, 409]);
    const winner = a!.status === 201 ? ids.d1 : ids.d2;
    expect(await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(mobile) } })).toMatchObject({ parentId: winner });
  }, 30_000);

  it("a switch-off from above can't be undone below", async () => {
    const set = (client: Client, base: string, active: boolean, status = 204) => client.post(`${base}/${ids.c1}/active`).send({ active }).expect(status);
    const lockedFor = async (client: Client) => (await list(client)).find((partner) => partner.id === ids.c1)!.locked;
    // Switched off by their distributor: signed out at once; the distributor, or anyone above, can switch them on.
    await set(signedIn.d1, NETWORK, false);
    await signedIn.c1.get("/api/v1/merchant/performance").expect(401);
    expect([await lockedFor(signedIn.d1), await lockedFor(signedIn.sd1)]).toEqual([false, false]);
    await set(signedIn.sd1, NETWORK, true);
    // By the super distributor: the distributor can't.
    await set(signedIn.sd1, NETWORK, false);
    expect((await set(signedIn.d1, NETWORK, true, 403)).body.error.code).toBe("DEACTIVATED_ABOVE");
    expect([await lockedFor(signedIn.d1), await lockedFor(signedIn.sd1)]).toEqual([true, false]);
    // By the Super Admin: neither can, not even by switching them off again first.
    await set(staff, ADMIN, false);
    for (const client of [signedIn.d1, signedIn.sd1]) {
      await set(client, NETWORK, false);
      await set(client, NETWORK, true, 403);
      expect(await lockedFor(client)).toBe(true);
    }
    expect((await row(ids.c1)).active).toBe(false);
    await set(staff, ADMIN, true);
    expect(await row(ids.c1)).toMatchObject({ active: true, deactivatedById: null });

    // A distributor who is switched off is signed out; the CSPs under them carry on.
    await staff.post(`${ADMIN}/${ids.d1}/active`).send({ active: false }).expect(204);
    await signedIn.d1.get(NETWORK).expect(401);
    await signedIn.c1.get("/api/v1/merchant/performance").expect(200);
    await staff.post(`${ADMIN}/${ids.d1}/active`).send({ active: true }).expect(204);
    await signedIn.d1.get(NETWORK).expect(200);
  }, 60_000);

  it("only the Super Admin moves and deletes; a moved distributor takes their CSPs along", async () => {
    for (const client of [signedIn.sd1, signedIn.d1]) {
      expect((await client.put(`${NETWORK}/${ids.c1}/parent`).send({ parentId: null }).expect(403)).body.error.code).toBe("SUPER_ADMIN_ONLY");
      await client.delete(`${NETWORK}/${ids.c1}`).expect(403);
      await client.get(`${NETWORK}/${ids.c1}/places`).expect(403);
    }
    const move = (id: string, parentId: string | null, status = 204) => staff.put(`${ADMIN}/${id}/parent`).send({ parentId }).expect(status);
    await move(ids.c2, ids.sd1, 422);
    await move(ids.sd1, ids.sd3, 422);
    await staff.put(`${ADMIN}/${ids.c2}/parent`).send({}).expect(400);
    const sd3 = (await signIn(mobiles.sd3)).client;
    await move(ids.d2, ids.sd3);
    expect(idsOf(await list(sd3))).toEqual(expect.arrayContaining([ids.d2, ids.c2]));
    expect(idsOf(await list(signedIn.sd1))).not.toEqual(expect.arrayContaining([ids.c2]));
    await signedIn.sd1.get(`${NETWORK}/${ids.c2}/performance`).expect(404);
    await move(ids.d2, null); // directly under the Super Admin
    expect(idsOf(await list(sd3))).not.toEqual(expect.arrayContaining([ids.d2]));
    await move(ids.d2, ids.sd1);

    // Someone with partners under them stays until those are moved or deleted.
    const refused = await staff.delete(`${ADMIN}/${ids.d3}`).expect(409);
    expect(refused.body.error).toMatchObject({ code: "PARTNER_HAS_NETWORK", message: "1 partner works under them. Move or delete that one first" });
    const temporary = await add(staff, ADMIN, { name: "Empty Distributor", mobile: fresh(), kind: "DISTRIBUTOR", parentId: ids.sd3 });
    await staff.delete(`${ADMIN}/${temporary.id}`).expect(204);
    expect(await production.agent.findUnique({ where: { id: temporary.id } })).toBeNull();
  }, 60_000);

  it("customers: a CSP's numbers reach their distributors, with first name and loan status; a distributor's own number is no referral code", async () => {
    const customerNo = fresh();
    const customer = request.agent(app);
    const visitId = randomUUID();
    await customer.post("/api/v1/public/referral-visits").send({ visitId, partnerId: ids.c1 }).expect(204);
    await customer.post("/api/v1/public/referral-visits").send({ visitId: randomUUID(), partnerId: ids.d1 }).expect(404); // no QR code
    const otp = await customer.post("/api/v1/auth/request-otp").send({ mobile: customerNo, consent: true }).expect(201);
    await customer.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
    await customer.get(`/api/v1/referral/agents/${ids.d1}`).expect(404);
    const details = { firstName: "Neha", lastName: "Kulkarni", dateOfBirth: "" };
    expect((await customer.post("/api/v1/profile/manual").send({ ...details, referral: { mobile: mobiles.d1 } }).expect(422)).body.error.code).toBe("REFERRAL_NOT_FOUND");
    await customer.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: ids.c1, visitId } }).expect(200);

    const seen = { registeredAt: expect.any(String), initial: "N", name: "Neha ####", mobileLast4: customerNo.slice(-4), qrLabel: "Default", source: "QR" };
    for (const [status, category] of [["REGISTERED", null], ["COMPLETED", "OTHER"]]) {
      if (category) await customer.post("/api/v1/credit/report").send({ idempotencyKey: randomUUID() }).expect(200);
      for (const client of [signedIn.sd1, signedIn.d1]) expect((await list(client)).find((partner) => partner.id === ids.c1)).toMatchObject({ scans: 1, referrals: 1 });
      // The same for every level below the Super Admin, the CSP included.
      for (const [client, path] of [[signedIn.sd1, `${NETWORK}/${ids.c1}/performance`], [signedIn.d1, `${NETWORK}/${ids.c1}/performance`], [signedIn.c1, "/api/v1/merchant/performance"]] as const) {
        const { body } = await client.get(path).expect(200);
        // Until there is a report: why not. This customer stopped after the PAN step.
        expect(body.recent).toEqual([{ ...seen, status, category, noReport: category ? null : { reason: "NOT_REQUESTED", lastTriedAt: null } }]);
        expect(JSON.stringify(body)).not.toMatch(new RegExp(`Kulkarni|${customerNo}`)); // the rest of the name and number stay on the server
      }
    }
    // A name saved in capitals, all of it in the first-name field (also with a dot or hyphen), or with no last name.
    const { referredUserId: userId } = await production.referral.findFirstOrThrow({ where: { partnerId: ids.c1 }, select: { referredUserId: true } });
    for (const [firstName, lastName, shown] of [[" NEHA  RAVI KULKARNI ", "", "Neha ####"], ["Neha.Kulkarni", "", "Neha ####"], ["Neha-Kulkarni", "", "Neha ####"], ["NEHA", " ", "Neha"]] as const) {
      await production.user.update({ where: { id: userId }, data: { firstName, lastName } });
      for (const [client, path] of [[signedIn.d1, `${NETWORK}/${ids.c1}/performance`], [signedIn.c1, "/api/v1/merchant/performance"]] as const) expect((await client.get(path).expect(200)).body.recent[0].name).toBe(shown);
    }
    expect((await list(signedIn.d2)).every((partner) => partner.referrals === 0)).toBe(true);
    // How many customers count for commission is only for the Super Admin, who uploads it: this one has no NPA or written-off loan...
    const eligible = async () => ((await list(staff, ADMIN)).find((partner) => partner.id === ids.c1) as Row & { eligible: object }).eligible;
    expect(await eligible()).toEqual({ offer: 0, other: 0 });
    for (const client of [signedIn.sd1, signedIn.d1]) expect((await list(client)).some((partner) => "eligible" in partner)).toBe(false);
    // ...and now has, by the day they registered in India: the offer ran until midnight on 31 December 2026.
    await production.creditReport.updateMany({ where: { userId }, data: { loanCategory: "NPA" } });
    const { createdAt } = await production.referral.findFirstOrThrow({ where: { referredUserId: userId }, select: { createdAt: true } });
    for (const [at, counted] of [["2026-12-31T23:59:00+05:30", { offer: 1, other: 0 }], ["2027-01-01T00:00:00+05:30", { offer: 0, other: 1 }]] as const) {
      await production.referral.updateMany({ where: { referredUserId: userId }, data: { createdAt: new Date(at) } });
      expect(await eligible()).toEqual(counted);
    }
    await production.referral.updateMany({ where: { referredUserId: userId }, data: { createdAt } });
    await production.creditReport.updateMany({ where: { userId }, data: { loanCategory: "OTHER" } });
    // The Super Admin sees them in full.
    await production.user.update({ where: { id: userId }, data: { firstName: "NEHA  RAVI ", lastName: "Kulkarni" } });
    expect((await staff.get(`${ADMIN}/${ids.c1}/performance`).expect(200)).body.recent).toEqual([{ ...seen, name: "NEHA RAVI Kulkarni", mobile: customerNo, id: userId, status: "COMPLETED", category: "OTHER", noReport: null }]);
    // Their own page: the Super Admin only, and every look is recorded.
    const page = `/api/v1/admin/customers/${userId}`;
    for (const client of [request.agent(app), signedIn.sd1, signedIn.d1, signedIn.c1]) for (const path of [page, `${page}/places`, `${page}/report-pdf`]) await client.get(path).expect(401);
    const { body } = await staff.get(page).expect(200);
    expect(body).toMatchObject({
      id: userId, name: "NEHA RAVI Kulkarni", mobile: customerNo, referral: { source: "QR", partner: { id: ids.c1 }, qrLabel: null, place: null }, visits: [{ id: visitId, place: null }],
      fetches: [{ outcome: "READY" }], report: { noHistory: false, bureau: "EXPERIAN", score: 782, category: "OTHER" },
    });
    expect(body.report.loans.length).toBeGreaterThan(0);
    // Who looked at their credit report, newest first; the older one isn't in the number for the last 6 months.
    expect(body.report).toMatchObject({ enquiriesLast6Months: 1, enquiries: [{ lender: "Demo Finance", purpose: "Personal Loan", amount: 200_000 }, { lender: "Demo Bank", purpose: "Credit Card", amount: null }] });
    // The bureau's PDF, once there is one (the mock bureau has none).
    expect(body.report.pdf).toBe(false);
    await staff.get(`${page}/report-pdf`).expect(404);
    const { id: reportId } = await production.creditReport.findFirstOrThrow({ where: { userId }, select: { id: true } });
    const content = new Uint8Array(Buffer.from("%PDF-1.4 test"));
    await production.creditReport.update({ where: { id: reportId }, data: { pdf: content, pdfSavedAt: new Date() } });
    const file = await staff.get(`${page}/report-pdf`).expect(200).expect("Content-Type", /application\/pdf/);
    expect(Buffer.from(file.body).equals(Buffer.from(content))).toBe(true);
    expect(await audit.auditLog.count({ where: { eventType: "REPORT_PDF_EXPORTED", userRef: userId } })).toBe(1);
    expect((await staff.get(`${page}/places`).expect(200)).body).toEqual({}); // no visit shared a location
    expect(await audit.auditLog.count({ where: { eventType: "CUSTOMER_VIEWED", userRef: userId } })).toBe(1);
    await staff.get(`/api/v1/admin/customers/${randomUUID()}`).expect(404);
    await staff.get("/api/v1/admin/customers/not-an-id").expect(400);
    // What they need: nothing yet, then their answers at signup and a request for help.
    expect(body).toMatchObject({ needs: null, helpRequests: [], report: { old: false } });
    await customer.post("/api/v1/concern").send({ selected_concern: ["My monthly repayments are too high"], customer_text: "Call my brother" }).expect(204);
    await customer.post("/api/v1/support-requests").send({ topic: "NOTICE", account: null, question: "What does this notice mean?", preferredTime: "Evening", preferredLanguage: "Hindi" }).expect(201);
    await production.creditReport.updateMany({ where: { userId }, data: { expiresAt: new Date(0) } });
    expect((await staff.get(page).expect(200)).body).toMatchObject({
      needs: { answers: ["My monthly repayments are too high"], words: "Call my brother" },
      helpRequests: [{ topic: "Review a notice or disputed detail", account: null, question: "What does this notice mean?", time: "Evening", language: "Hindi" }], report: { old: true },
    });
    // The list of all customers: the Super Admin only. Someone who never entered the OTP isn't in it.
    const typedOnly = fresh();
    await request(app).post("/api/v1/auth/request-otp").send({ mobile: typedOnly, consent: true }).expect(201);
    for (const client of [request.agent(app), signedIn.sd1, signedIn.d1, signedIn.c1]) await client.get("/api/v1/admin/customers").expect(401);
    const { customers } = (await staff.get("/api/v1/admin/customers").expect(200)).body as { customers: { id: string; mobile: string }[] };
    expect(customers.find((one) => one.id === userId)).toEqual({
      id: userId, name: "NEHA RAVI Kulkarni", mobile: customerNo, mobileLast4: customerNo.slice(-4), signedUpAt: expect.any(String), registeredAt: expect.any(String),
      status: "COMPLETED", category: "OTHER", partnerId: ids.c1, partner: "Partner c1", source: "QR", qrLabel: "Default", askedForHelp: true, enquiriesLast6Months: 1,
    });
    expect(customers.some((one) => one.mobile === typedOnly)).toBe(false);
  }, 60_000);

  it("each level downloads a report of its own people only, masked as on the page", async () => {
    const { referredUserId: userId } = await production.referral.findFirstOrThrow({ where: { partnerId: ids.c1 }, select: { referredUserId: true } });
    await production.user.update({ where: { id: userId }, data: { firstName: "NEHA", lastName: "Kulkarni" } });
    await production.partnerCommission.create({ data: { partnerId: ids.c1, enquiries: 5, perEnquiry: 40, total: 2200, paid: 1000, pending: 1200 } });
    const { mobile: customerNo } = await production.user.findUniqueOrThrow({ where: { id: userId }, select: { mobile: true } });
    const spaced = `${customerNo!.slice(0, 5)} ${customerNo!.slice(5)}`;
    const excel = async (client: Client, path: string) => {
      const { body } = await client.get(`${path}?file=excel`).buffer(true).parse((res, done) => {
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => parts.push(part)).on("end", () => done(null, Buffer.concat(parts)));
      }).expect(200).expect("Content-Disposition", /relive-report\.xlsx/);
      const tabs = Object.fromEntries((await readXlsxFile(body as Buffer)).map(({ sheet, data }) => [sheet, data]));
      if (client !== staff) expect(JSON.stringify(tabs)).not.toMatch(new RegExp(`Kulkarni|${customerNo}|${spaced}`, "i"));
      return tabs;
    };
    const column = (rows: unknown[][], title: string) => rows.slice(1).map((cells) => cells[rows[0]!.indexOf(title)]);
    const partner = (rows: unknown[][], name: string) => Object.fromEntries(rows[0]!.map((title, i) => [title, rows.find((cells) => cells[0] === name)?.[i]]));
    const namesIn = async (client: Client, base = NETWORK) => (await list(client, base)).map((one) => (one as Row & { name: string }).name).sort();
    const figure = (rows: unknown[][], label: string) => rows.find((cells) => String(cells[0]).trim() === label)?.[1];

    // Exactly the people on their page, each right under their manager.
    const sd = await excel(signedIn.sd1, `${NETWORK}/report`);
    expect(Object.keys(sd)).toEqual(["Summary", "Partners", "Customers", "Last 30 days"]);
    const names = column(sd.Partners!, "Name");
    expect([...names].sort()).toEqual(await namesIn(signedIn.sd1));
    expect(names.indexOf("Partner c1")).toBeGreaterThan(names.indexOf("Partner d1"));
    expect(names.indexOf("Partner c1")).toBeLessThan(names.indexOf("Partner d2"));
    expect(partner(sd.Partners!, "Partner d1")).toMatchObject({ Type: "Distributor", "Works under": "Partner sd1", Registered: 1, "QR scans": 1, "Still to pay": null }); // their network's numbers
    expect(partner(sd.Partners!, "Partner c1")).toMatchObject({ Type: "CSP", "Works under": "Partner d1", Registered: 1, Onboarded: 1, "Total commission": 2200, "Still to pay": 1200 });
    expect([figure(sd.Summary!, "Registered (gave their PAN)"), figure(sd.Summary!, "Your commission"), figure(sd.Summary!, "Your network's commission")]).toEqual([1, "No figures yet", 2200]); // not counted twice
    expect(sd.Customers![0]).toEqual(["Registered on", "Customer", "Mobile", "Loan status", "Progress", "Brought in by", "Distributor", "Came from", "Why not onboarded yet"]);
    expect(sd.Customers![1]!.slice(1)).toEqual(["Neha ####", expect.stringMatching(/^###### \d{4}$/), "Other", "Onboarded", "Partner c1", "Partner d1", "Main QR code", null]);
    expect(sd["Last 30 days"]).toHaveLength(31);
    const d = await excel(signedIn.d1, `${NETWORK}/report`);
    expect([...column(d.Partners!, "Name")].sort()).toEqual(await namesIn(signedIn.d1));
    expect(d.Customers![0]).not.toContain("Distributor");
    expect((await excel(signedIn.d2, `${NETWORK}/report`)).Customers).toHaveLength(1); // the headings: c1's customer isn't theirs

    // The Super Admin: everyone and everything, with full names and numbers.
    const all = await excel(staff, `${ADMIN}/report`);
    expect([...column(all.Partners!, "Name")].sort()).toEqual(await namesIn(staff, ADMIN));
    expect(all.Customers![0]).toEqual(expect.arrayContaining(["Signed up on", "Super distributor", "Why not onboarded yet"]));
    expect(all.Customers!.find((cells) => cells[3] === spaced)).toEqual(expect.arrayContaining(["NEHA Kulkarni", "Partner c1", "Partner d1", "Partner sd1"]));
    expect(all.Customers!.find((cells) => cells[3] === spaced)![all.Customers![0]!.indexOf("Credit enquiries, last 6 months")]).toBe(1); // read from their saved report
    expect(all["Credit enquiries"]!.slice(1).filter((cells) => cells[1] === spaced).map((cells) => [cells[0], cells[3], ...cells.slice(4, 7), cells[8]]))
      .toEqual([["NEHA Kulkarni", "Partner c1", "Demo Finance", "Personal Loan", 200_000, "Yes"], ["NEHA Kulkarni", "Partner c1", "Demo Bank", "Credit Card", null, "No"]]);
    expect(all["Asked for help"]!.find((cells) => cells[2] === spaced)).toEqual([
      expect.any(Date), "NEHA Kulkarni", spaced, "Other", "Partner c1", "Review a notice or disputed detail", "Overall debt situation", "What does this notice mean?", "Evening", "Hindi",
    ]);
    // Also those who came without a partner: the same people as on the Customers page.
    const { customers } = (await staff.get("/api/v1/admin/customers").expect(200)).body as { customers: { mobile: string; partner: string | null }[] };
    expect(column(all.Customers!, "Mobile")).toEqual(customers.map(({ mobile }) => `${mobile.slice(0, 5)} ${mobile.slice(5)}`));
    expect(column(all.Customers!, "Brought in by")).toEqual(customers.map(({ partner }) => partner ?? "Relive directly"));
    expect(figure(all.Summary!, "All customers, with or without a partner")).toBe(customers.length);

    // Every loan of every onboarded customer, from the bureau's own answer: for the Super Admin only.
    const loansPath = "/api/v1/admin/customers/loans-report";
    for (const client of [request.agent(app), signedIn.sd1, signedIn.d1, signedIn.c1]) await client.get(loansPath).expect(401);
    const saved = await production.creditReport.findFirstOrThrow({ where: { userId }, orderBy: { retrievedAt: "desc" }, select: { id: true, bureau: true, rawResponse: true } });
    const loan = (number: string, more: object) => ({ "LOAN-DETAILS": { "ACCT-TYPE": "Personal Loan", "CREDIT-GUARANTOR": "DEMO BANK", "ACCT-NUMBER": number, "ACCOUNT-STATUS": "Active", "DISBURSED-DT": "08-09-2025", "DISBURSED-AMT": "1,00,000", "CURRENT-BAL": "60,000", "SECURITY-STATUS": "Un-Secured", ...more } });
    await production.creditReport.update({ where: { id: saved.id }, data: { bureau: "CRIF", rawResponse: { bureauData: { credit_report: {
      HEADER: { "DATE-OF-ISSUE": "30-12-2026" }, "ACCOUNTS-SUMMARY": { "PRIMARY-ACCOUNTS-SUMMARY": { "PRIMARY-NUMBER-OF-ACCOUNTS": "2", "PRIMARY-CURRENT-BALANCE": "60,000" } },
      RESPONSES: { RESPONSE: [loan("00123", { "OVERDUE-AMT": "5,000" }), loan("456", { "ACCOUNT-STATUS": "Closed", "CURRENT-BAL": "0", "CLOSED-DATE": "01-10-2026" })] },
    } } } } });
    const loansFile = async () => {
      const { body } = await staff.get(loansPath).buffer(true).parse((res, done) => { const parts: Buffer[] = []; res.on("data", (part: Buffer) => parts.push(part)).on("end", () => done(null, Buffer.concat(parts))); }).expect(200).expect("Content-Disposition", /relive-loans\.xlsx/);
      return Object.fromEntries((await readXlsxFile(body as Buffer)).map(({ sheet, data }) => [sheet, data]));
    };
    const file = await loansFile();
    expect(Object.keys(file)).toEqual(["Loan accounts", "Primary Account Summary"]);
    expect(file["Loan accounts"]!.filter((cells) => cells[16] === spaced)).toEqual([
      ["NEHA Kulkarni", "Personal Loan", "DEMO BANK", "00123", "ACTIVE", 0, new Date("2025-09-08"), 100_000, 0, 60_000, 0, 0, 5000, 0, 0, 0, spaced, "CRIF"],
      ["NEHA Kulkarni", "Personal Loan", "DEMO BANK", "456", "CLOSED", 0, new Date("2025-09-08"), 100_000, new Date("2026-10-01"), 0, 0, 0, 0, 0, 0, 0, spaced, "CRIF"],
    ]);
    const lines = file["Primary Account Summary"]!;
    expect(lines.find((cells) => cells[15] === spaced)).toEqual(["NEHA Kulkarni", new Date("2026-12-30"), expect.any(Number), 2, 0, 0, 0, 0, 0, 60_000, 0, 60_000, 0, 0, 0, spaced, "CRIF"]);
    expect(lines.slice(1).map((cells) => cells[15])).toEqual(column(all.Customers!, "Mobile").filter((_, at) => column(all.Customers!, "Progress")[at] === "Onboarded")); // everyone who is onboarded, once
    await production.creditReport.update({ where: { id: saved.id }, data: { bureau: saved.bureau, rawResponse: saved.rawResponse as object } });

    // A CSP: masked the same way. Nobody gets another level's report.
    const csp = await excel(signedIn.c1, "/api/v1/merchant/report");
    expect(Object.keys(csp)).toEqual(["Summary", "Customers", "QR codes", "Last 30 days"]);
    expect(csp.Customers).toEqual([["Registered on", "Customer", "Mobile", "Loan status", "Progress", "Came from", "Why not onboarded yet"], [expect.any(Date), "Neha ####", expect.stringMatching(/^###### \d{4}$/), "Other", "Onboarded", "Main QR code", null]]);
    expect([figure(csp.Summary!, "Other"), figure(csp.Summary!, "Your commission"), figure(csp.Summary!, "Per enquiry")]).toEqual([1, 2200, 40]);
    await signedIn.c1.get("/api/v1/merchant/report?file=partners").expect(400);
    await signedIn.c1.get(`${NETWORK}/report?file=excel`).expect(403);
    await signedIn.d1.get("/api/v1/merchant/report?file=excel").expect(403);
    await signedIn.sd1.get(`${ADMIN}/report?file=excel`).expect(401);
    await request(app).get(`${NETWORK}/report?file=excel`).expect(401);
    await request(app).get(`${ADMIN}/report?file=excel`).expect(401);

    // One list as CSV. Every download is recorded.
    const csv = async (file: string) => (await signedIn.d1.get(`${NETWORK}/report?file=${file}`).expect(200).expect("Content-Type", /text\/csv/)).text.trim().split("\r\n");
    expect((await csv("partners")).filter((line) => line.startsWith('"Partner c1","CSP","Partner d1",'))).toHaveLength(1);
    expect((await csv("customers"))[1]).toContain('"Neha ####","###### ');
    const [last] = await audit.auditLog.findMany({ where: { eventType: "REPORT_DOWNLOADED" }, orderBy: { createdAt: "desc" }, take: 1 });
    expect(last!.metadata).toEqual({ file: "customers", customers: 1, by: ids.d1 });
  }, 60_000);

  it("changing someone's level takes two steps, and keeps their history", async () => {
    const mobile = fresh();
    const shop = await add(staff, ADMIN, { name: "Rising Shop", mobile, kind: "MERCHANT", parentId: ids.d1 });
    await request(app).post("/api/v1/public/referral-visits").send({ visitId: randomUUID(), partnerId: shop.id }).expect(204);
    const { error } = await add(staff, ADMIN, { name: "Rising Shop", mobile, kind: "DISTRIBUTOR", parentId: ids.sd1 }, 409);
    expect(error.message).toMatch(/already a CSP \(Rising Shop\)/);
    const csv = (await staff.post(`${ADMIN}/import`).send({ kind: "DISTRIBUTOR", rows: [{ row: 2, name: "Rising Shop", mobile }] }).expect(200)).body;
    expect(csv).toMatchObject({ added: 0, updated: 0, errors: [{ row: 2 }] });
    expect(await row(shop.id)).toMatchObject({ kind: "MERCHANT", parentId: ids.d1 });

    await staff.delete(`${ADMIN}/${shop.id}`).expect(204); // archived: it has a scan
    // Their distributor can't bring back what the Super Admin deleted.
    await add(signedIn.d1, NETWORK, { name: "Rising Shop", mobile, kind: "MERCHANT" }, 409);
    const promoted = await add(staff, ADMIN, { name: "Rising Distribution", mobile, kind: "DISTRIBUTOR", parentId: ids.sd1 });
    expect(promoted.id).toBe(shop.id);
    expect((await list(staff, ADMIN)).find((partner) => partner.id === shop.id)).toMatchObject({ kind: "DISTRIBUTOR", parentId: ids.sd1, status: "ACTIVE", scans: 1 });
    // Re-adding without saying where leaves them where they are.
    await add(staff, ADMIN, { name: "Rising Distribution Co", mobile, kind: "DISTRIBUTOR" });
    expect(await row(shop.id)).toMatchObject({ name: "Rising Distribution Co", parentId: ids.sd1 });
  }, 60_000);
});
