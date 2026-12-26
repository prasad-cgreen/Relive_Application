// Super Admin > super distributor > distributor > CSP: levels, sign-in, and who may see and change what
// (docs/partner-hierarchy.md). Like the other end-to-end files this writes to DATABASE_URL: staging only (npm test).
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "./app.js";
import { audit, production } from "./database/clients.js";
import { hashMobile } from "./lib/crypto.js";
import { setAdminPassword } from "./middleware/auth.js";

// Numbers used only here.
const numbers = Array.from({ length: 30 }, (_, i) => `91234572${String(i).padStart(2, "0")}`);
let next = 0;
const fresh = () => numbers[next++]!;
type Client = ReturnType<typeof request.agent>;
type Row = { id: string; mobile: string; kind: string; parentId: string | null; active: boolean; locked: boolean; status: string; scans: number; referrals: number };

const ADMIN = "/api/v1/admin/agents";
const NETWORK = "/api/v1/merchant/network";
let original: { id: number; password: string; updatedAt: Date } | null;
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
  for (const kind of ["MERCHANT", "AGENT", "DISTRIBUTOR", "SUPER_DISTRIBUTOR"] as const) await production.agent.deleteMany({ where: { mobileHash, kind } });
}

const add = async (client: Client, base: string, body: object, status = 201) => (await client.post(base).send(body).expect(status)).body;
const list = async (client: Client, base = NETWORK) => (await client.get(base).expect(200)).body.agents as Row[];
const idsOf = (rows: Row[]) => rows.map((row) => row.id).sort();
const row = (id: string) => production.agent.findUniqueOrThrow({ where: { id } });

async function signIn(mobile: string, client = request.agent(app)) {
  await production.partnerOtpTransaction.updateMany({ where: { partner: { mobileHash: hashMobile(mobile) } }, data: { resendAfter: new Date(0) } });
  const otp = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile }).expect(201);
  const { body } = await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
  return { client, body };
}

beforeAll(async () => {
  await cleanUp();
  original = await production.adminPassword.findUnique({ where: { id: 1 } });
  await setAdminPassword("test-admin-password");
  staff = request.agent(app);
  await staff.post("/api/v1/admin/login").send({ password: "test-admin-password" }).expect(204);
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
  await production.adminPassword.deleteMany();
  if (original) await production.adminPassword.create({ data: original });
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

  it("refuses a place that isn't one level up, in the API and in the database", async () => {
    const refused = async (kind: string, parentId: string) => expect((await add(staff, ADMIN, { name: "Wrong Place", mobile: numbers[29], kind, parentId }, 422)).error.code).toBe("PARENT_INVALID");
    await refused("MERCHANT", ids.sd1); // a CSP straight under a super distributor
    await refused("DISTRIBUTOR", ids.d1);
    await refused("SUPER_DISTRIBUTOR", ids.sd3);
    await refused("AGENT", ids.d1);
    await refused("MERCHANT", randomUUID());
    expect(await production.agent.count({ where: { mobileHash: hashMobile(numbers[29]!) } })).toBe(0);
    await expect(production.agent.update({ where: { id: ids.c1 }, data: { parentId: ids.sd1 } })).rejects.toThrow();
    await expect(production.agent.update({ where: { id: ids.d1 }, data: { kind: "AGENT", parentId: null } })).rejects.toThrow(); // c1 is under them
    await expect(production.agent.delete({ where: { id: ids.d1 } })).rejects.toThrow();
  });

  it("everyone but agents signs in, each to their own part", async () => {
    const { body } = await signIn(mobiles.d3);
    expect(body).toEqual({ name: "Partner d3", mobileLast4: mobiles.d3.slice(-4), kind: "DISTRIBUTOR" });
    expect((await signedIn.sd1.get("/api/v1/merchant/session").expect(200)).body).toMatchObject({ authenticated: true, kind: "SUPER_DISTRIBUTOR" });
    const agent = fresh();
    await add(staff, ADMIN, { name: "Company Agent", mobile: agent, kind: "AGENT" });
    await request(app).post("/api/v1/merchant/auth/request-otp").send({ mobile: agent }).expect(403);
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

  it("customers: a CSP's numbers reach their distributors, masked; a distributor's own number is no referral code", async () => {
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

    for (const client of [signedIn.sd1, signedIn.d1]) {
      expect((await list(client)).find((partner) => partner.id === ids.c1)).toMatchObject({ scans: 1, referrals: 1 });
      const { recent } = (await client.get(`${NETWORK}/${ids.c1}/performance`).expect(200)).body;
      expect(recent).toEqual([{ registeredAt: expect.any(String), initial: "N", mobileLast4: customerNo.slice(-4), qrLabel: "Default", source: "QR", status: "REGISTERED" }]);
    }
    expect((await list(signedIn.d2)).every((partner) => partner.referrals === 0)).toBe(true);
    expect((await staff.get(`${ADMIN}/${ids.c1}/performance`).expect(200)).body.recent[0]).toHaveProperty("noReport");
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
