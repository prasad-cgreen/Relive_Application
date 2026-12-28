// Agents and merchants, QR scans, merchant sign-in and first-touch attribution (docs/referral-database-design.md).
// Like app.e2e.test.ts this writes to the database in DATABASE_URL: run it only against a staging branch.
import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "./app.js";
import { audit, production } from "./database/clients.js";
import { hashMobile, hashToken } from "./lib/crypto.js";
import { setAdminPassword } from "./middleware/auth.js";
import { listAgents, partnerPerformance, saveAgent, scanAreas } from "./services/referral.js";

// Numbers used only here (app.e2e.test.ts uses 912345678x and 912345679x).
const customerNumbers = Array.from({ length: 16 }, (_, i) => `91234570${String(i).padStart(2, "0")}`);
const partnerNumbers = Array.from({ length: 12 }, (_, i) => `91234571${String(i).padStart(2, "0")}`);
const [mA, mB, mC, agentNo, mLock, mBoth, mGone, mAdmin, mAdminBulk, mInactive] = partnerNumbers as [string, ...string[]];
const details = { firstName: "Neha", lastName: "Kulkarni", dateOfBirth: "" };

async function cleanUp() {
  const users = await production.user.findMany({ where: { mobileHash: { in: [...customerNumbers, ...partnerNumbers].map(hashMobile) } }, select: { id: true } });
  const ids = users.map((u) => u.id);
  await audit.auditLog.deleteMany({ where: { userRef: { in: ids } } });
  await audit.onboardingJourney.deleteMany({ where: { userRef: { in: ids } } });
  await production.user.deleteMany({ where: { id: { in: ids } } }); // cascades to referrals; their scans become anonymous
  const partners = { mobileHash: { in: partnerNumbers.map(hashMobile) } };
  await production.referral.deleteMany({ where: { partner: partners } });
  await production.referralVisit.deleteMany({ where: { partner: partners } });
  await production.agent.deleteMany({ where: partners }); // with their QR codes, OTPs and sessions
}

beforeAll(cleanUp);
afterAll(async () => {
  await cleanUp();
  await Promise.all([production.$disconnect(), audit.$disconnect()]);
});

const customerOf = (number: string) => production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(number) } });

/** A customer client signed in with `number` (mock OTP). Skips the resend gap, so a number can sign in again at once. */
async function signIn(number: string, client = request.agent(app)) {
  await production.otpTransaction.updateMany({ where: { user: { mobileHash: hashMobile(number) } }, data: { resendAfter: new Date(0) } });
  const otp = await client.post("/api/v1/auth/request-otp").send({ mobile: number, consent: true }).expect(201);
  await client.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
  return { client, user: await customerOf(number) };
}

/** The landing page opened from a partner's QR code: records the scan and returns its id. */
async function scan(client: ReturnType<typeof request.agent>, partnerId: string, extra: { qrCodeId?: string; deviceId?: string } = {}) {
  const visitId = randomUUID();
  await client.post("/api/v1/public/referral-visits").send({ visitId, partnerId, ...extra }).expect(204);
  return visitId;
}

async function merchantSignIn(number: string, client = request.agent(app)) {
  await production.partnerOtpTransaction.updateMany({ where: { partner: { mobileHash: hashMobile(number) } }, data: { resendAfter: new Date(0) } });
  const otp = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile: number }).expect(201);
  await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
  return client;
}

const referralOf = (userId: string) => production.referral.findUnique({ where: { referredUserId: userId } });
const noneOnboarded = { writeOff: 0, npa: 0, other: 0, unclassified: 0 }; // totals.onboardedBy

describe("Referral ecosystem: agents, merchants, QR scans and first touch", () => {
  it("merchant sign-in: only active, unarchived merchants; one-use OTP; 3 wrong lock it; deactivating ends the session", async () => {
    await saveAgent("Lock Merchant", mLock!, "MERCHANT");
    await saveAgent("An Agent", agentNo!, "AGENT");
    for (const number of [agentNo!, "9000000001"]) {
      const refused = await request(app).post("/api/v1/merchant/auth/request-otp").send({ mobile: number }).expect(403);
      expect(refused.body.error.code).toBe("MERCHANT_NOT_FOUND");
    }
    await request(app).post("/api/v1/merchant/auth/request-otp").send({ mobile: "123" }).expect(400);

    const client = request.agent(app);
    const first = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile: mLock }).expect(201);
    expect(first.body).toMatchObject({ mobileLast4: mLock!.slice(-4), devOtp: "123456" });
    const tooSoon = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile: mLock }).expect(429);
    expect(tooSoon.body.error.code).toBe("RESEND_TOO_SOON");
    const wrong = await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: first.body.transactionId, otp: "000000" }).expect(400);
    expect(wrong.body.error.details.attemptsRemaining).toBe(2);
    await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: first.body.transactionId, otp: "000000" }).expect(400);
    // A resend doesn't reset the count, and supersedes the earlier OTP.
    const partner = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(mLock!) } });
    await production.partnerOtpTransaction.updateMany({ where: { partnerId: partner.id }, data: { resendAfter: new Date(0) } });
    const second = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile: mLock }).expect(201);
    await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: first.body.transactionId, otp: "123456" }).expect(410);
    const locked = await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: second.body.transactionId, otp: "000000" }).expect(429);
    expect(locked.body.error.code).toBe("OTP_ATTEMPTS_EXCEEDED");
    await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: second.body.transactionId, otp: "123456" }).expect(429);
    await client.post("/api/v1/merchant/auth/request-otp").send({ mobile: mLock }).expect(429);

    // After the lock: signs in; the cookie is strict, httpOnly and only for /api/v1/merchant.
    await production.agent.update({ where: { id: partner.id }, data: { otpBlockedUntil: null } });
    await production.partnerOtpTransaction.updateMany({ where: { partnerId: partner.id }, data: { resendAfter: new Date(0) } });
    const third = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile: mLock }).expect(201);
    const ok = await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: third.body.transactionId, otp: "123456" }).expect(200);
    expect(ok.body).toEqual({ name: "Lock Merchant", mobileLast4: mLock!.slice(-4), kind: "MERCHANT" });
    const cookie = String(ok.headers["set-cookie"]);
    expect(cookie).toMatch(/relive_merchant=/);
    expect(cookie).toMatch(/Path=\/api\/v1\/merchant/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: third.body.transactionId, otp: "123456" }).expect(409);
    expect((await client.get("/api/v1/merchant/session").expect(200)).body).toMatchObject({ authenticated: true, name: "Lock Merchant" });
    const token = /relive_merchant=([^;]+)/.exec(cookie)![1]!;
    expect(await production.partnerSession.findMany({ where: { partnerId: partner.id }, select: { tokenHash: true } })).toEqual([{ tokenHash: hashToken(token) }]);

    // Deactivated: the session stops working at once; reactivated, it works again until logout.
    await production.agent.update({ where: { id: partner.id }, data: { active: false } });
    await client.get("/api/v1/merchant/performance").expect(401);
    await production.agent.update({ where: { id: partner.id }, data: { active: true } });
    await client.get("/api/v1/merchant/performance").expect(200);
    await client.post("/api/v1/merchant/auth/logout").expect(204);
    await client.get("/api/v1/merchant/performance").expect(401);
    expect((await client.get("/api/v1/merchant/session").expect(200)).body).toEqual({ authenticated: false });
  }, 60_000);

  it("one number as customer and merchant: two independent sign-ins", async () => {
    await saveAgent("Both Shop", mBoth!, "MERCHANT");
    const client = await merchantSignIn(mBoth!);
    await client.get("/api/v1/workflow").expect(401); // the merchant cookie is not a customer session
    await signIn(mBoth!, client);
    await client.get("/api/v1/workflow").expect(200);
    await client.get("/api/v1/merchant/performance").expect(200);
    // Customer logout leaves the merchant signed in, and the other way round.
    await client.post("/api/v1/auth/logout").expect(204);
    await client.get("/api/v1/merchant/performance").expect(200);
    await signIn(mBoth!, client);
    await client.post("/api/v1/merchant/auth/logout").expect(204);
    await client.get("/api/v1/workflow").expect(200);
    await client.get("/api/v1/merchant/performance").expect(401);
    // A customer session alone gets no merchant data.
    const customerOnly = (await signIn(customerNumbers[15]!)).client;
    await customerOnly.get("/api/v1/merchant/performance").expect(401);
  }, 60_000);

  it("pamphlets: own QR codes only, labels unique, scans and customers per QR code, masked customers", async () => {
    const a = await saveAgent("Sharma Medical", mA!, "MERCHANT");
    const b = await saveAgent("Patil Stores", mB!, "MERCHANT");
    const shopA = await merchantSignIn(mA!);
    const shopB = await merchantSignIn(mB!);

    const counter = await shopA.post("/api/v1/merchant/pamphlets").send({ label: "  Counter " }).expect(201);
    expect(counter.body.label).toBe("Counter");
    expect((await shopA.post("/api/v1/merchant/pamphlets").send({ label: "COUNTER" }).expect(409)).body.error.code).toBe("PAMPHLET_LABEL_TAKEN");
    await shopA.post("/api/v1/merchant/pamphlets").send({ label: "   " }).expect(400);
    await shopA.post("/api/v1/merchant/pamphlets").send({ label: "x".repeat(41) }).expect(400);

    const qr = await shopA.get(`/api/v1/merchant/pamphlets/${counter.body.id}/qr`).set("Origin", "http://127.0.0.1:5173").expect(200);
    expect(qr.body.link).toBe(`http://127.0.0.1:5173/?login=1&ref=${a.id}&qr=${counter.body.id}`);
    // Made on the staff/merchant address (admin.<site>): the QR code still sends customers to the customer site.
    const fromAdmin = await shopA.get(`/api/v1/merchant/pamphlets/${counter.body.id}/qr`).set("Origin", "http://admin.localhost:5173").expect(200);
    expect(fromAdmin.body.link).toBe(`http://localhost:5173/?login=1&ref=${a.id}&qr=${counter.body.id}`);
    expect(qr.body.image).toMatch(/^data:image\/png;base64,/);
    await shopB.get(`/api/v1/merchant/pamphlets/${counter.body.id}/qr`).expect(404); // not B's
    const defaultA = await production.qrCode.findFirstOrThrow({ where: { partnerId: a.id, isDefault: true } });
    expect((await shopA.get(`/api/v1/merchant/pamphlets/${defaultA.id}/qr`).expect(200)).body.link).toBe(`https://relive.co.in/?login=1&ref=${a.id}`);

    // A customer scans A's counter pamphlet, signs in, and completes the PAN step, then onboarding.
    const client = request.agent(app);
    const visitId = await scan(client, a.id, { qrCodeId: counter.body.id });
    const { user } = await signIn(customerNumbers[0]!, client);
    await client.post(`/api/v1/referral/visits/${visitId}/link`).expect(204);
    await client.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: a.id, qrCodeId: counter.body.id, visitId } }).expect(200);
    expect(await referralOf(user.id)).toMatchObject({ partnerId: a.id, qrCodeId: counter.body.id, visitId, source: "QR" });

    const before = (await shopA.get("/api/v1/merchant/performance").expect(200)).body;
    expect(before.totals).toEqual({ scans: 1, uniqueScans: 1, mobileVerified: 1, returningCustomers: 0, registrations: 1, viaQr: 1, onboarded: 0, onboardedBy: noneOnboarded });
    expect(before.qrCodes.map((q: { label: string; scans: number; registrations: number }) => [q.label, q.scans, q.registrations]))
      .toEqual([["Default", 0, 0], ["Counter", 1, 1]]);
    expect(before.recent).toEqual([expect.objectContaining({ initial: "N", name: "Neha ####", mobileLast4: customerNumbers[0]!.slice(-4), qrLabel: "Counter", status: "REGISTERED" })]);
    // Masked: no name beyond the first name, no full number.
    expect(JSON.stringify(before)).not.toContain("Kulkarni");
    expect(JSON.stringify(before)).not.toContain(customerNumbers[0]);

    // Why there's no report yet, from the latest fetch only: the same for the merchant and those above.
    expect(before.recent[0]).toMatchObject({ category: null, noReport: { reason: "NOT_REQUESTED" } });
    const reason = async () => (await partnerPerformance(a.id, "STAFF")).recent[0]!.noReport;
    expect(await reason()).toEqual({ reason: "NOT_REQUESTED", lastTriedAt: null });
    type Call = [bureau: "EXPERIAN" | "CRIF", status: "SUCCESS" | "BUSINESS_FAILURE" | "TECHNICAL_FAILURE" | "TIMEOUT", errorCode?: string];
    const fetches: [string, Call[]][] = [
      ["TECHNICAL_ERROR", [["EXPERIAN", "BUSINESS_FAILURE", "NO_CREDIT_RECORD"], ["CRIF", "TIMEOUT"]]],
      ["REPORT_PAN_MISMATCH", [["EXPERIAN", "TECHNICAL_FAILURE"], ["CRIF", "SUCCESS", "REPORT_PAN_MISMATCH"]]],
      ["NO_CREDIT_RECORD", [["EXPERIAN", "BUSINESS_FAILURE", "NO_CREDIT_RECORD"], ["CRIF", "BUSINESS_FAILURE", "NO_CREDIT_RECORD"]]],
    ];
    for (const [index, [expected, calls]] of fetches.entries()) {
      const idempotencyKey = randomUUID();
      const createdAt = new Date(Date.now() - (fetches.length - index) * 60_000);
      await production.apiTransaction.createMany({
        data: calls.map(([bureau, status, errorCode]) => ({ userId: user.id, provider: "test", operation: `CREDIT_REPORT_${bureau}`, status, errorCode, idempotencyKey, durationMs: 1, createdAt })),
      });
      expect(await reason()).toEqual({ reason: expected, lastTriedAt: createdAt.toISOString() });
    }
    await production.apiTransaction.deleteMany({ where: { userId: user.id, provider: "test" } });

    await client.post("/api/v1/credit/report").send({ idempotencyKey: randomUUID() }).expect(200);
    const after = (await shopA.get("/api/v1/merchant/performance").expect(200)).body;
    expect(after.totals.onboarded).toBe(1);
    expect(after.totals.onboardedBy).toEqual({ ...noneOnboarded, other: 1 }); // the mock bureau's report has no bad loans
    expect(after.recent[0].status).toBe("COMPLETED");
    expect(after.recent[0].name).toBe("Neha ####"); // the full name and number are for the Super Admin only
    expect(after.recent[0]).not.toHaveProperty("mobile");
    expect(after.recent[0]).toMatchObject({ category: "OTHER", noReport: null }); // since 28 Dec 2026: the commission depends on it
    // B sees none of it.
    expect((await shopB.get("/api/v1/merchant/performance").expect(200)).body.totals)
      .toEqual({ scans: 0, uniqueScans: 0, mobileVerified: 0, returningCustomers: 0, registrations: 0, viaQr: 0, onboarded: 0, onboardedBy: noneOnboarded });
    expect(b.kind).toBe("MERCHANT");

    // A customer already registered with Relive scans B's QR code while signed in, then on a second tab: counted apart,
    // as one returning customer, never as a new sign-in or a registration.
    const existing = await signIn(customerNumbers[11]!);
    await existing.client.post("/api/v1/profile/manual").send(details).expect(200);
    const tabDevice = randomUUID();
    await scan(existing.client, b.id, { deviceId: tabDevice });
    await scan(existing.client, b.id, { deviceId: tabDevice });
    await existing.client.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: b.id } }).expect(200);
    expect(await referralOf(existing.user.id)).toBeNull();
    expect((await shopB.get("/api/v1/merchant/performance").expect(200)).body.totals)
      .toEqual({ scans: 2, uniqueScans: 1, mobileVerified: 0, returningCustomers: 1, registrations: 0, viaQr: 0, onboarded: 0, onboardedBy: noneOnboarded });
  }, 60_000);

  it("merchant privacy: customers never get a merchant's number; the pamphlet contact number is optional", async () => {
    const a = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(mA!) } });
    const agent = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(agentNo!) } });
    const shopA = await merchantSignIn(mA!);
    const customer = await signIn(customerNumbers[12]!);
    const contact = "9876543210";

    // What onboarding shows: an agent's number (their referral code), a merchant's name only.
    expect((await customer.client.get(`/api/v1/referral/agents/${agent.id}`).expect(200)).body).toEqual({ name: "An Agent", mobile: agentNo });
    expect((await customer.client.get(`/api/v1/referral/agents/${a.id}`).expect(200)).body).toEqual({ name: "Sharma Medical" });

    // No contact number yet: none on the pamphlets.
    expect((await shopA.get("/api/v1/merchant/session").expect(200)).body).toMatchObject({ authenticated: true, publicPhone: null });
    const defaultA = await production.qrCode.findFirstOrThrow({ where: { partnerId: a.id, isDefault: true } });
    expect((await shopA.get(`/api/v1/merchant/pamphlets/${defaultA.id}/qr`).expect(200)).body.contact).toBeNull();

    // The merchant sets one: on their pamphlets and in their session, never in what customers get.
    await shopA.put("/api/v1/merchant/contact").send({ publicPhone: "12345" }).expect(400);
    await shopA.put("/api/v1/merchant/contact").send({ publicPhone: "98765 43210" }).expect(204); // spaces are fine
    expect((await shopA.get("/api/v1/merchant/session").expect(200)).body.publicPhone).toBe(contact);
    expect((await shopA.get(`/api/v1/merchant/pamphlets/${defaultA.id}/qr`).expect(200)).body.contact).toBe(contact);
    await scan(customer.client, a.id);
    for (const path of [`/api/v1/referral/agents/${a.id}`, "/api/v1/referral/first-touch"]) {
      const body = JSON.stringify((await customer.client.get(path).expect(200)).body);
      expect(body).not.toContain(mA!);
      expect(body).not.toContain(contact);
    }
    expect((await customer.client.get("/api/v1/referral/first-touch").expect(200)).body).toEqual({ touched: true, partner: { name: "Sharma Medical" } });

    // Removed: none printed again. Another merchant's session can't change A's.
    await shopA.put("/api/v1/merchant/contact").send({ publicPhone: null }).expect(204);
    expect((await shopA.get(`/api/v1/merchant/pamphlets/${defaultA.id}/qr`).expect(200)).body.contact).toBeNull();
    await request(app).put("/api/v1/merchant/contact").send({ publicPhone: contact }).expect(401);
    expect((await production.agent.findUniqueOrThrow({ where: { id: a.id } })).publicPhone).toBeNull();
  }, 60_000);

  it("deleting pamphlets: unused ones go, used ones are archived and keep their numbers, the main QR code stays", async () => {
    const d = await saveAgent("Desai Traders", partnerNumbers[10]!, "MERCHANT");
    const shop = await merchantSignIn(partnerNumbers[10]!);
    const other = await merchantSignIn(mB!);
    const rows = async () => (await shop.get("/api/v1/merchant/performance").expect(200)).body as {
      totals: { scans: number; registrations: number }; qrCodes: { label: string; scans: number }[];
    };

    // Unused: deleted for good. Only by its own merchant.
    const flyer = await shop.post("/api/v1/merchant/pamphlets").send({ label: "Flyer" }).expect(201);
    await other.delete(`/api/v1/merchant/pamphlets/${flyer.body.id}`).expect(404);
    await request(app).delete(`/api/v1/merchant/pamphlets/${flyer.body.id}`).expect(401);
    await shop.delete(`/api/v1/merchant/pamphlets/${flyer.body.id}`).expect(204);
    expect(await production.qrCode.findUnique({ where: { id: flyer.body.id } })).toBeNull();
    await shop.delete(`/api/v1/merchant/pamphlets/${flyer.body.id}`).expect(404);
    const main = await production.qrCode.findFirstOrThrow({ where: { partnerId: d.id, isDefault: true } });
    expect((await shop.delete(`/api/v1/merchant/pamphlets/${main.id}`).expect(409)).body.error.code).toBe("QR_DEFAULT");

    // Used (a customer scanned it and registered): archived. Gone from the list; its numbers stay in the totals.
    const counter = await shop.post("/api/v1/merchant/pamphlets").send({ label: "Counter" }).expect(201);
    const customer = request.agent(app);
    const visitId = await scan(customer, d.id, { qrCodeId: counter.body.id });
    const { user } = await signIn(customerNumbers[13]!, customer);
    await customer.post(`/api/v1/referral/visits/${visitId}/link`).expect(204);
    await customer.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: d.id, qrCodeId: counter.body.id, visitId } }).expect(200);
    await shop.delete(`/api/v1/merchant/pamphlets/${counter.body.id}`).expect(204);
    expect((await production.qrCode.findUniqueOrThrow({ where: { id: counter.body.id } })).archivedAt).not.toBeNull();
    expect(await referralOf(user.id)).toMatchObject({ partnerId: d.id, qrCodeId: counter.body.id });
    expect(await rows()).toMatchObject({ totals: { scans: 1, registrations: 1 }, qrCodes: [{ label: "Default", scans: 0 }] });
    await shop.get(`/api/v1/merchant/pamphlets/${counter.body.id}/qr`).expect(404);
    await shop.delete(`/api/v1/merchant/pamphlets/${counter.body.id}`).expect(404);

    // A printed copy still works: its scans count on the main QR code. Its label can be used again.
    await scan(request.agent(app), d.id, { qrCodeId: counter.body.id });
    await shop.post("/api/v1/merchant/pamphlets").send({ label: "counter" }).expect(201);
    const now = await rows();
    expect(now.totals.scans).toBe(2);
    expect(now.qrCodes.map((q) => [q.label, q.scans])).toEqual([["Default", 1], ["counter", 0]]);
  }, 60_000);

  it("scan location: rounded to about 100 m, the first reading stays, rough readings refused, staff only", async () => {
    const d = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(partnerNumbers[10]!) } });
    const where = (id: string) => production.referralVisit.findUniqueOrThrow({ where: { id }, select: { scanLat: true, scanLng: true } });
    const phone = request.agent(app);
    const visitId = await scan(phone, d.id);
    const send = (id: string, body: object) => phone.post(`/api/v1/public/referral-visits/${id}/location`).send(body);

    await send(visitId, { lat: 19.07642, lng: 72.87771, accuracy: 2000 }).expect(400); // worse than 1 km
    await send(visitId, { lat: 19.07642, lng: 72.87771 }).expect(400); // no accuracy
    await send(visitId, { lat: 91, lng: 72.87771, accuracy: 10 }).expect(400);
    expect(await where(visitId)).toEqual({ scanLat: null, scanLng: null });
    await send(visitId, { lat: 19.07642, lng: 72.87771, accuracy: 35 }).expect(204);
    await send(visitId, { lat: 18.5, lng: 73.8, accuracy: 10 }).expect(204); // ignored: the first reading stays
    expect(await where(visitId)).toEqual({ scanLat: 19.076, scanLng: 72.878 });
    await send(randomUUID(), { lat: 19, lng: 72, accuracy: 10 }).expect(204); // no such scan: nothing written

    // Another scan in the same ~100 m area, one in another city. The deleted-pamphlet test's 2 scans have none.
    for (const [lat, lng] of [[19.0761, 72.8779], [18.52043, 73.85674]]) await send(await scan(request.agent(app), d.id), { lat, lng, accuracy: 20 }).expect(204);
    expect(await scanAreas(d.id)).toEqual({ located: 3, top: [{ lat: 19.08, lng: 72.88, scans: 2 }, { lat: 18.52, lng: 73.86, scans: 1 }] });
    // Staff only: never in the merchant's own numbers.
    const shop = await merchantSignIn(partnerNumbers[10]!);
    const mine = (await shop.get("/api/v1/merchant/performance").expect(200)).body;
    expect(mine.totals.scans).toBe(5);
    expect(mine).not.toHaveProperty("areas");
  }, 60_000);

  it("first touch: later scans, typed codes and direct visits never change who is credited", async () => {
    const a = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(mA!) } });
    const b = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(mB!) } });
    const defaultA = await production.qrCode.findFirstOrThrow({ where: { partnerId: a.id, isDefault: true } });

    // Signs in on A's scan, then opens B's QR code (signed in, so linked to them too) and sends B as the referral.
    const one = await signIn(customerNumbers[1]!);
    const firstVisit = await scan(one.client, a.id);
    await scan(one.client, b.id);
    expect((await one.client.get("/api/v1/referral/first-touch").expect(200)).body).toEqual({ touched: true, partner: { name: "Sharma Medical" } });
    await one.client.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: b.id } }).expect(200);
    expect(await referralOf(one.user.id)).toMatchObject({ partnerId: a.id, visitId: firstVisit, qrCodeId: defaultA.id, agentMobileHash: a.mobileHash, source: "QR" });
    // Already registered: nothing replaces it.
    await one.client.post("/api/v1/profile/manual").send({ ...details, referral: { mobile: mB, source: "MANUAL" } }).expect(200);
    expect(await referralOf(one.user.id)).toMatchObject({ partnerId: a.id });

    // Typed code: ignored once there is a first touch.
    const two = await signIn(customerNumbers[2]!);
    await scan(two.client, a.id);
    await two.client.post("/api/v1/profile/manual").send({ ...details, referral: { mobile: mB, source: "MANUAL" } }).expect(200);
    expect(await referralOf(two.user.id)).toMatchObject({ partnerId: a.id, source: "QR" });

    // Direct visit (no referral sent at all): still the first touch.
    const three = await signIn(customerNumbers[3]!);
    await scan(three.client, a.id);
    await three.client.post("/api/v1/profile/manual").send(details).expect(200);
    expect(await referralOf(three.user.id)).toMatchObject({ partnerId: a.id });

    // An anonymous scan isn't a touch: scanned A signed out, then signed in on B's scan. B is the first touch.
    const four = request.agent(app);
    await scan(four, a.id);
    const viaB = await scan(four, b.id);
    const { user: fourUser } = await signIn(customerNumbers[4]!, four);
    await four.post(`/api/v1/referral/visits/${viaB}/link`).expect(204);
    await four.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: b.id, visitId: viaB } }).expect(200);
    expect(await referralOf(fourUser.id)).toMatchObject({ partnerId: b.id, visitId: viaB });

    // The first-touch partner is inactive at the PAN step: nobody is credited, the customer isn't blocked, and a later
    // partner doesn't take over.
    const inactive = await saveAgent("Closed Shop", mInactive!, "MERCHANT");
    const five = await signIn(customerNumbers[5]!);
    await scan(five.client, inactive.id);
    await production.agent.update({ where: { id: inactive.id }, data: { active: false } });
    await scan(five.client, b.id);
    expect((await five.client.get("/api/v1/referral/first-touch").expect(200)).body).toEqual({ touched: true, partner: null });
    const done = await five.client.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: b.id } }).expect(200);
    expect(done.body.stage).toBe("REPORT");
    expect(await referralOf(five.user.id)).toBeNull();

    // No QR visit: today's rules (a typed partner number is credited to that partner).
    const six = await signIn(customerNumbers[6]!);
    expect((await six.client.get("/api/v1/referral/first-touch").expect(200)).body).toEqual({ touched: false, partner: null });
    await six.client.post("/api/v1/profile/manual").send({ ...details, referral: { mobile: mB, source: "MANUAL" } }).expect(200);
    expect(await referralOf(six.user.id)).toMatchObject({ partnerId: b.id, qrCodeId: null, visitId: null, source: "MANUAL" });

    // The website couldn't link the scan at sign-in: the PAN step links it, then credits it.
    const seven = request.agent(app);
    const unlinked = await scan(seven, a.id);
    const { user: sevenUser } = await signIn(customerNumbers[7]!, seven);
    await seven.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: a.id, visitId: unlinked } }).expect(200);
    expect(await referralOf(sevenUser.id)).toMatchObject({ partnerId: a.id, visitId: unlinked });

    // Registered before scanning (returning customer): never credited.
    const eight = await signIn(customerNumbers[8]!);
    await eight.client.post("/api/v1/profile/manual").send(details).expect(200);
    await scan(eight.client, a.id);
    await eight.client.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: a.id } }).expect(200);
    expect(await referralOf(eight.user.id)).toBeNull();

    // A merchant signing up as a customer on their own QR code: not credited to themselves, and not blocked.
    const self = await signIn(mA!);
    await scan(self.client, a.id);
    await self.client.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: a.id } }).expect(200);
    expect(await referralOf(self.user.id)).toBeNull();
  }, 120_000);

  it("scans: a refresh isn't a second scan, unique scans by device, two people on one phone each credited", async () => {
    const c = await saveAgent("Kale Mobiles", mC!, "MERCHANT");
    const otherQr = await production.qrCode.findFirstOrThrow({ where: { partner: { mobileHash: hashMobile(mA!) }, isDefault: false } });
    const phone = request.agent(app);
    const deviceId = randomUUID();
    const visitId = randomUUID();
    for (let i = 0; i < 2; i += 1) await phone.post("/api/v1/public/referral-visits").send({ visitId, partnerId: c.id, deviceId }).expect(204);
    await scan(phone, c.id, { deviceId });
    await scan(phone, c.id, { deviceId: randomUUID(), qrCodeId: otherQr.id }); // another partner's QR code: counts as C's default
    let stats = (await listAgents()).find((p) => p.id === c.id)!;
    expect(stats).toMatchObject({ kind: "MERCHANT", status: "ACTIVE", scans: 3, uniqueScans: 2, referrals: 0 });
    expect(await production.referralVisit.count({ where: { partnerId: c.id, qrCode: { isDefault: true } } })).toBe(3);

    // Login started: recorded once.
    await phone.post(`/api/v1/public/referral-visits/${visitId}/otp-requested`).expect(204);
    const started = (await production.referralVisit.findUniqueOrThrow({ where: { id: visitId } })).otpRequestedAt;
    await phone.post(`/api/v1/public/referral-visits/${visitId}/otp-requested`).expect(204);
    expect((await production.referralVisit.findUniqueOrThrow({ where: { id: visitId } })).otpRequestedAt).toEqual(started);

    // Two people, one phone (same device id): each signs in on their own scan and each is credited.
    const first = await signIn(customerNumbers[9]!, phone);
    await phone.post(`/api/v1/referral/visits/${visitId}/link`).expect(204);
    await phone.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: c.id, visitId } }).expect(200);
    await phone.post("/api/v1/auth/logout").expect(204);
    const secondVisit = await scan(phone, c.id, { deviceId });
    const second = await signIn(customerNumbers[10]!, phone);
    await phone.post(`/api/v1/referral/visits/${visitId}/link`).expect(204); // the first person's scan: no effect
    await phone.post(`/api/v1/referral/visits/${secondVisit}/link`).expect(204);
    await phone.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: c.id, visitId: secondVisit } }).expect(200);
    expect(await referralOf(first.user.id)).toMatchObject({ partnerId: c.id, visitId });
    expect(await referralOf(second.user.id)).toMatchObject({ partnerId: c.id, visitId: secondVisit });
    // A linked scan keeps its device id, so signing in doesn't add a unique visitor: still 2 browsers.
    expect(await production.referralVisit.findMany({ where: { id: { in: [visitId, secondVisit] } }, select: { userId: true, deviceId: true }, orderBy: { landedAt: "asc" } }))
      .toEqual([{ userId: first.user.id, deviceId }, { userId: second.user.id, deviceId }]);
    stats = (await listAgents()).find((p) => p.id === c.id)!;
    expect(stats).toMatchObject({ scans: 4, uniqueScans: 2, referrals: 2, viaQr: 2 });
    expect((await partnerPerformance(c.id)).totals).toMatchObject({ uniqueScans: 2, mobileVerified: 2, returningCustomers: 0 });

    // Unknown partner, or bad input: not recorded.
    await phone.post("/api/v1/public/referral-visits").send({ visitId: randomUUID(), partnerId: randomUUID() }).expect(404);
    await phone.post("/api/v1/public/referral-visits").send({ visitId: "nope", partnerId: c.id }).expect(400);
  }, 60_000);

  it("admin: adds merchants, one list for agents and merchants, archives instead of deleting history", async () => {
    const original = await production.adminPassword.findUnique({ where: { id: 1 } });
    await production.adminPassword.deleteMany();
    await setAdminPassword("test-admin-password");
    const staff = request.agent(app);
    try {
      await staff.post("/api/v1/admin/login").send({ password: "test-admin-password" }).expect(204);
      const added = await staff.post("/api/v1/admin/agents").send({ name: "Gone Shop", mobile: mGone, kind: "MERCHANT", publicPhone: "9876500077" }).expect(201);
      await staff.post("/api/v1/admin/agents").send({ name: "Bad Kind", mobile: mAdmin, kind: "AFFILIATE" }).expect(400);
      await staff.post("/api/v1/admin/agents").send({ name: "Bad Contact", mobile: mAdmin, kind: "MERCHANT", publicPhone: "123" }).expect(400);
      await staff.post("/api/v1/admin/agents/import").send({ kind: "MERCHANT", rows: [{ row: 2, name: "Bulk Shop", mobile: mAdminBulk }] }).expect(200);
      const { body } = await staff.get("/api/v1/admin/agents").expect(200);
      const find = (agents: { id: string; mobile: string }[], mobile: string) => agents.find((p) => p.mobile === mobile);
      expect(find(body.agents, mGone!)).toMatchObject({ id: added.body.id, kind: "MERCHANT", status: "ACTIVE", scans: 0, referrals: 0, publicPhone: "9876500077" });
      expect(find(body.agents, mAdminBulk!)).toMatchObject({ kind: "MERCHANT" });
      expect(find(body.agents, agentNo!)).toMatchObject({ kind: "AGENT" });
      // Re-adding without a kind keeps it; with one, changes it.
      await staff.post("/api/v1/admin/agents").send({ name: "Gone Shop", mobile: mGone }).expect(201);
      expect(await production.agent.findUniqueOrThrow({ where: { id: added.body.id } })).toMatchObject({ kind: "MERCHANT" });

      // The pamphlet contact number, as staff: on the QR card, changed and removed; merchants only; re-adding keeps it.
      expect((await staff.get(`/api/v1/admin/agents/${added.body.id}/qr`).expect(200)).body.contact).toBe("9876500077");
      await staff.put(`/api/v1/admin/agents/${added.body.id}/contact`).send({ publicPhone: "98765" }).expect(400);
      await staff.put(`/api/v1/admin/agents/${added.body.id}/contact`).send({ publicPhone: "9876500088" }).expect(204);
      expect((await staff.get(`/api/v1/admin/agents/${added.body.id}/qr`).expect(200)).body.contact).toBe("9876500088");
      await staff.post("/api/v1/admin/agents").send({ name: "Gone Shop", mobile: mGone, kind: "MERCHANT" }).expect(201);
      expect((await production.agent.findUniqueOrThrow({ where: { id: added.body.id } })).publicPhone).toBe("9876500088");
      await staff.put(`/api/v1/admin/agents/${added.body.id}/contact`).send({ publicPhone: null }).expect(204);
      expect((await staff.get(`/api/v1/admin/agents/${added.body.id}/qr`).expect(200)).body.contact).toBeNull();
      const anAgent = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(agentNo!) } });
      await staff.put(`/api/v1/admin/agents/${anAgent.id}/contact`).send({ publicPhone: "9876500088" }).expect(404);
      await request(app).put(`/api/v1/admin/agents/${added.body.id}/contact`).send({ publicPhone: null }).expect(401);

      // A merchant's numbers and pamphlets, as staff.
      const a = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(mA!) } });
      const perf = (await staff.get(`/api/v1/admin/agents/${a.id}/performance`).expect(200)).body;
      expect(perf.totals.registrations).toBeGreaterThan(0);
      expect(perf.areas).toEqual({ located: 0, top: [] }); // where scans happen: none of A's scans had a location
      // Their activity: 30 days ending today (Indian time), with every scan and registration made in this run.
      expect(perf.activity.days).toHaveLength(30);
      expect(perf.activity.days.at(-1).day).toBe(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
      const sum = (key: "scans" | "registrations") => perf.activity.days.reduce((total: number, day: Record<typeof key, number>) => total + day[key], 0);
      expect({ scans: sum("scans"), registrations: sum("registrations") }).toEqual({ scans: perf.totals.scans, registrations: perf.totals.registrations });
      expect(perf.activity.lastScanAt).not.toBeNull();
      expect(perf.activity.lastSignInAt).not.toBeNull();
      // Staff see each customer in full, with their loan category once onboarded (from their credit report).
      expect(perf.recent.find((customer: { status: string }) => customer.status === "COMPLETED")).toMatchObject({ name: "Neha Kulkarni", mobile: expect.stringMatching(/^\d{10}$/), category: "OTHER", noReport: null });
      const counter = perf.qrCodes.find((q: { label: string }) => q.label === "Counter");
      expect((await staff.get(`/api/v1/admin/agents/${a.id}/qr?qr=${counter.id}`).expect(200)).body.link).toContain(`&qr=${counter.id}`);
      await staff.get(`/api/v1/admin/agents/${added.body.id}/qr?qr=${counter.id}`).expect(404); // not this partner's
      await request(app).get(`/api/v1/admin/agents/${a.id}/performance`).expect(401);

      // With a scan, deleting archives: still listed with its numbers, inactive, can't sign in or be scanned, and can't
      // be switched back on. Adding the number again brings back the same row with its history.
      await scan(request.agent(app), added.body.id);
      await staff.delete(`/api/v1/admin/agents/${added.body.id}`).expect(204);
      const archived = find((await staff.get("/api/v1/admin/agents").expect(200)).body.agents, mGone!);
      expect(archived).toMatchObject({ id: added.body.id, status: "ARCHIVED", active: false, scans: 1 });
      await staff.delete(`/api/v1/admin/agents/${added.body.id}`).expect(404);
      await staff.post(`/api/v1/admin/agents/${added.body.id}/active`).send({ active: true }).expect(404);
      await request(app).post("/api/v1/public/referral-visits").send({ visitId: randomUUID(), partnerId: added.body.id }).expect(404);
      await request(app).post("/api/v1/merchant/auth/request-otp").send({ mobile: mGone }).expect(403);
      const back = await staff.post("/api/v1/admin/agents").send({ name: "Gone Shop", mobile: mGone, kind: "MERCHANT" }).expect(201);
      expect(back.body.id).toBe(added.body.id);
      expect(find((await staff.get("/api/v1/admin/agents").expect(200)).body.agents, mGone!)).toMatchObject({ status: "ACTIVE", scans: 1 });

      // With no history, deleting really deletes (with its QR codes).
      const bulk = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(mAdminBulk!) } });
      await staff.delete(`/api/v1/admin/agents/${bulk.id}`).expect(204);
      expect(await production.agent.findUnique({ where: { id: bulk.id } })).toBeNull();
      expect(await production.qrCode.count({ where: { partnerId: bulk.id } })).toBe(0);
    } finally {
      await production.adminPassword.deleteMany();
      if (original) await production.adminPassword.create({ data: original });
    }
  }, 60_000);
});
