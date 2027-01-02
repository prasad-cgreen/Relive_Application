import { randomUUID } from "node:crypto";
import { mobileSchema } from "@relive/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { app } from "./app.js";
import { audit, production } from "./database/clients.js";
import { encrypt, hashMobile, hashPan } from "./lib/crypto.js";
import { ProviderError } from "./lib/errors.js";
import { providers } from "./services/providers.js";
import { forgetAdmins } from "./services/company-admin.js";
import { customerDetails, customerReportPdf } from "./services/customer.js";
import { listAgents } from "./services/referral.js";
import { company, STAFF_LOGIN, storedPassword } from "./testing/cgreen-staff.js";

// CGreen's staff table, where Super Admins come from, is a stand-in here.
vi.mock("./database/cgreen.js", () => import("./testing/cgreen-staff.js"));

const mobile = "9123456789";
let userId = "";

beforeAll(async () => {
  const existing = await production.user.findUnique({ where: { mobileHash: hashMobile(mobile) } });
  if (existing) {
    await audit.auditLog.deleteMany({ where: { userRef: existing.id } });
    await audit.onboardingJourney.deleteMany({ where: { userRef: existing.id } });
    await production.user.delete({ where: { id: existing.id } });
  }
  const user = await production.user.create({ data: { mobileHash: hashMobile(mobile), mobileLast4: mobile.slice(-4) } });
  userId = user.id;
  // The happy-path PAN must not be linked to another test account.
  await production.kycVerification.deleteMany({ where: { panHash: hashPan("ABCDE1234F") } });
});

afterAll(async () => {
  if (userId) {
    await audit.auditLog.deleteMany({ where: { userRef: userId } });
    await audit.onboardingJourney.deleteMany({ where: { userRef: userId } });
    await production.user.deleteMany({ where: { id: userId } });
  }
  await Promise.all([production.$disconnect(), audit.$disconnect()]);
});

describe("Relive end-to-end member workflow", () => {
  it("answers the server's health check without waking the database", async () => {
    const query = vi.spyOn(production, "$queryRaw");
    const health = await request(app).get("/health");
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ status: "ok", services: { api: "ok" }, providers: { otp: "mock" } });
    expect(query).not.toHaveBeenCalled();
    expect((await request(app).get("/health/database")).body.services).toEqual({ api: "ok", database: "ok" });
    expect(query).toHaveBeenCalledOnce();
    query.mockRestore();
  });

  it("rejects invalid mobile numbers and missing consent", async () => {
    await request(app).post("/api/v1/auth/request-otp").send({ mobile: "123", consent: true }).expect(400);
    await request(app).post("/api/v1/auth/request-otp").send({ mobile: "9123456780", consent: false }).expect(400);
  });

  it("accepts a pasted +91 or 0-prefixed number as the same 10 digits", () => {
    expect(mobileSchema.parse("+91 98765 43210")).toBe("9876543210");
    expect(mobileSchema.parse("09876543210")).toBe("9876543210");
    expect(() => mobileSchema.parse("919876543")).toThrow();
  });

  it("locks the user after 3 wrong OTPs, even across resends", async () => {
    const lockMobile = "9123456781";
    const first = await request(app).post("/api/v1/auth/request-otp").send({ mobile: lockMobile, consent: true }).expect(201);
    const lockUser = await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(lockMobile) } });
    try {
      const wrong = await request(app).post("/api/v1/auth/verify-otp").send({ transactionId: first.body.transactionId, otp: "000000" }).expect(400);
      expect(wrong.body.error.details.attemptsRemaining).toBe(2);
      await request(app).post("/api/v1/auth/verify-otp").send({ transactionId: first.body.transactionId, otp: "000000" }).expect(400);
      // A resend must not reset the counter.
      await production.otpTransaction.updateMany({ where: { userId: lockUser.id }, data: { resendAfter: new Date(0) } });
      const second = await request(app).post("/api/v1/auth/request-otp").send({ mobile: lockMobile, consent: true }).expect(201);
      await request(app).post("/api/v1/auth/verify-otp").send({ transactionId: first.body.transactionId, otp: "123456" }).expect(410);
      const locked = await request(app).post("/api/v1/auth/verify-otp").send({ transactionId: second.body.transactionId, otp: "000000" }).expect(429);
      expect(locked.body.error.code).toBe("OTP_ATTEMPTS_EXCEEDED");
      expect(await audit.onboardingJourney.findUnique({ where: { userRef: lockUser.id } })).toMatchObject({
        status: "IN_PROGRESS", currentStep: "MOBILE", lastEvent: "OTP_LOCKED", otpSends: 2, otpFailures: 3, mobileLast4: "6781",
      });
      await request(app).post("/api/v1/auth/verify-otp").send({ transactionId: second.body.transactionId, otp: "123456" }).expect(429);
    } finally {
      await audit.auditLog.deleteMany({ where: { userRef: lockUser.id } });
    await audit.onboardingJourney.deleteMany({ where: { userRef: lockUser.id } });
      await production.user.delete({ where: { id: lockUser.id } });
    }
  }, 30_000);

  it("parallel guesses can't get past the 3-attempt limit", async () => {
    const raceMobile = "9123456787";
    const sent = await request(app).post("/api/v1/auth/request-otp").send({ mobile: raceMobile, consent: true }).expect(201);
    const lockUser = await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(raceMobile) } });
    try {
      const guesses = await Promise.all(["000001", "000002", "000003", "000004", "000005", "000006", "000007", "000008"].map((otp) =>
        request(app).post("/api/v1/auth/verify-otp").send({ transactionId: sent.body.transactionId, otp })));
      // At most 3 guesses are ever compared; every other one is refused before its OTP is looked at.
      expect(guesses.filter((guess) => guess.status === 400).length).toBeLessThanOrEqual(2);
      expect(guesses.every((guess) => guess.status === 400 || guess.status === 429)).toBe(true);
      expect((await audit.onboardingJourney.findUniqueOrThrow({ where: { userRef: lockUser.id } })).otpFailures).toBeLessThanOrEqual(3);
      // Locked: even the right code is refused now.
      await request(app).post("/api/v1/auth/verify-otp").send({ transactionId: sent.body.transactionId, otp: "123456" }).expect(429);
    } finally {
      await audit.auditLog.deleteMany({ where: { userRef: lockUser.id } });
    await audit.onboardingJourney.deleteMany({ where: { userRef: lockUser.id } });
      await production.user.delete({ where: { id: lockUser.id } });
    }
  }, 30_000);

  it("handles provider business, technical, timeout, invalid-response, retry and recovery paths", async () => {
    await expect(providers.panDetails(userId, "ABCDE1234F", "business_failure")).rejects.toMatchObject<Partial<ProviderError>>({
      kind: "BUSINESS_FAILURE", retryable: false,
    });
    await expect(providers.panDetails(userId, "ABCDE1234F", "invalid_response")).rejects.toMatchObject<Partial<ProviderError>>({
      kind: "TECHNICAL_FAILURE", code: "INVALID_PROVIDER_RESPONSE", retryable: false,
    });
    await expect(providers.panDetails(userId, "ABCDE1234F", "technical_failure")).resolves.toMatchObject({ firstName: "Aarav" });
    await expect(providers.panDetails(userId, "ABCDE1234F", "timeout")).resolves.toMatchObject({ lastName: "Sharma" });
    const statuses = await production.apiTransaction.groupBy({
      by: ["status"], where: { userId, provider: "MOCK_NSDL" }, _count: true,
    });
    expect(statuses.map((entry) => entry.status)).toEqual(expect.arrayContaining(["SUCCESS", "BUSINESS_FAILURE", "TECHNICAL_FAILURE", "TIMEOUT"]));
  }, 15_000);

  it("keeps the provider's whole answer with each call, successful or not", async () => {
    const accepted = { data: { verify: { ok: true, message: "verified", result: { provider: "test", otpValidate: true } } } };
    const answers = [new Response(JSON.stringify(accepted), { status: 200 }), new Response("upstream down", { status: 502 })];
    const realFetch = globalThis.fetch;
    // Only the provider's endpoint is faked: anything else (the database driver) goes out as usual.
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes("/idverifygr/verification") ? Promise.resolve(answers.shift()!) : realFetch(input, init));
    try {
      await providers.verifyOtp(userId, "request-1", "123456");
      await expect(providers.verifyOtp(userId, "request-1", "123456")).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    } finally {
      vi.unstubAllGlobals();
    }
    const rows = await production.apiTransaction.findMany({
      where: { userId, operation: "VERIFY_OTP" }, orderBy: { createdAt: "asc" }, select: { status: true, rawResponse: true },
    });
    expect(rows).toEqual([
      { status: "SUCCESS", rawResponse: [{ httpStatus: 200, body: accepted }] },
      { status: "TECHNICAL_FAILURE", rawResponse: [{ httpStatus: 502, body: "upstream down" }] },
    ]);
  }, 15_000);

  it("lets a user without PAN reach an Experian report via manual details", async () => {
    const noPanMobile = "9123456782";
    const agent = request.agent(app);
    const otp = await agent.post("/api/v1/auth/request-otp").send({ mobile: noPanMobile, consent: true }).expect(201);
    const noPanUser = await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(noPanMobile) } });
    try {
      await agent.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
      const profile = await agent.post("/api/v1/profile/manual")
        .send({ firstName: "Neha", lastName: "Kulkarni", email: "neha@relive.test", dateOfBirth: "1994-03-02" }).expect(200);
      expect(profile.body.stage).toBe("REPORT");
      // The single signup checkbox records every purpose, so no separate bureau authorization step is needed.
      const consents = await production.userConsent.findMany({ where: { userId: noPanUser.id } });
      expect(consents.map((consent) => consent.purpose).sort()).toEqual(["CREDIT_REPORT", "LOGIN", "MARKETING"]);

      // Billing guard: 3 attempts = 6 billed bureau answers (Experian and CRIF) in 24h block further pulls...
      const fake = (operation: string, status: "BUSINESS_FAILURE" | "TECHNICAL_FAILURE") => ({ userId: noPanUser.id, provider: "MOCK", operation, status, durationMs: 1 });
      await production.apiTransaction.createMany({ data: [1, 2, 3].flatMap(() => [fake("CREDIT_REPORT_EXPERIAN", "BUSINESS_FAILURE"), fake("CREDIT_REPORT_CRIF", "BUSINESS_FAILURE")]) });
      const limited = await agent.post("/api/v1/credit/report").send({ idempotencyKey: randomUUID() }).expect(429);
      expect(limited.body.error.code).toBe("REPORT_ATTEMPT_LIMIT");
      await production.apiTransaction.deleteMany({ where: { userId: noPanUser.id, durationMs: 1 } });
      // ...but outages are not billed answers: a bureau being down never locks the customer out for the day.
      await production.apiTransaction.createMany({ data: [1, 2, 3, 4, 5, 6, 7].map(() => fake("CREDIT_REPORT_EXPERIAN", "TECHNICAL_FAILURE")) });

      const report = await agent.post("/api/v1/credit/report").send({ idempotencyKey: randomUUID() }).expect(200);
      expect(report.body.stage).toBe("DASHBOARD");
      const stored = await production.creditReport.findFirstOrThrow({ where: { userId: noPanUser.id } });
      expect(stored).toMatchObject({ bureau: "EXPERIAN", score: 782 });
    } finally {
      await audit.auditLog.deleteMany({ where: { userRef: noPanUser.id } });
    await audit.onboardingJourney.deleteMany({ where: { userRef: noPanUser.id } });
      await production.user.delete({ where: { id: noPanUser.id } });
    }
  }, 30_000);

  it("signup with first name, last name and PAN: the typed PAN goes to the bureau, a report naming another PAN or not listing the mobile is refused", async () => {
    const typedMobile = "9123456784";
    const typedPan = "PQRST6789K";
    const agent = request.agent(app);
    const otp = await agent.post("/api/v1/auth/request-otp").send({ mobile: typedMobile, consent: true }).expect(201);
    const typedUser = await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(typedMobile) } });
    // The mock bureau carries no identity: answer as a live one would, with the report's PAN in it.
    const mockBureau = providers.bureau;
    let reportPan = "ZZZZZ9999Z";
    let reportPhone = "9000000009";
    const sent: unknown[] = [];
    const spy = vi.spyOn(providers, "bureau").mockImplementation(async (bureau, user, input, key, scenario) => {
      sent.push(input);
      return {
        ...(await mockBureau(bureau, user, input, key, scenario)),
        raw: { CAIS_Holder_Details: { Income_TAX_PAN: reportPan }, CAIS_Holder_Phone_Details: { Mobile_Telephone_Number: reportPhone } },
      };
    });
    try {
      await agent.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
      await agent.post("/api/v1/profile/pan").send({ firstName: "रवि", lastName: "Patil", pan: typedPan }).expect(400); // English letters only: bureaus can't match Devanagari
      await agent.post("/api/v1/profile/pan").send({ firstName: "Ravi", lastName: "Patil", pan: "NOTAPAN" }).expect(400); // a typed PAN must be valid
      const saved = await agent.post("/api/v1/profile/pan").send({ firstName: "Ravi", lastName: "Patil", pan: typedPan.toLowerCase() }).expect(200);
      expect(saved.body).toMatchObject({ stage: "REPORT", kycStatus: "UNVERIFIED", profile: { firstName: "Ravi", lastName: "Patil", source: "MANUAL_UNVERIFIED" } });
      expect(await production.apiTransaction.count({ where: { userId: typedUser.id, operation: "PAN_DETAILED" } })).toBe(0); // no NSDL lookup

      const refused = await agent.post("/api/v1/credit/report").send({ idempotencyKey: randomUUID() }).expect(422);
      expect(refused.body.error.code).toBe("REPORT_PAN_MISMATCH");
      expect(sent[0]).toEqual({ name: "Ravi Patil", mobile: typedMobile, pan: typedPan });
      expect(await production.creditReport.count({ where: { userId: typedUser.id } })).toBe(0);

      // Right PAN, but the report doesn't list this mobile: someone who knows a name and PAN can't pull that report.
      reportPan = typedPan;
      const notListedKey = randomUUID();
      const notListed = await agent.post("/api/v1/credit/report").send({ idempotencyKey: notListedKey }).expect(422);
      expect(notListed.body.error.code).toBe("REPORT_MOBILE_NOT_LISTED");
      expect(await production.creditReport.count({ where: { userId: typedUser.id } })).toBe(0);
      // Coming back later: the same refusal (and so the same options), without paying for another pull to see it.
      expect((await agent.get("/api/v1/workflow").expect(200)).body).toMatchObject({ stage: "REPORT", lastReportError: { code: "REPORT_MOBILE_NOT_LISTED" } });
      // The refused answer may be someone else's report: it is not kept with the billed call either.
      expect(await production.apiTransaction.findFirstOrThrow({ where: { idempotencyKey: notListedKey, operation: "CREDIT_REPORT_EXPERIAN" }, select: { rawResponse: true } }))
        .toEqual({ rawResponse: { purged: "identity mismatch" } });

      reportPhone = `+91 ${typedMobile}`;
      const report = await agent.post("/api/v1/credit/report").send({ idempotencyKey: randomUUID() }).expect(200);
      expect(report.body.stage).toBe("DASHBOARD");
    } finally {
      spy.mockRestore();
      await audit.auditLog.deleteMany({ where: { userRef: typedUser.id } });
      await audit.onboardingJourney.deleteMany({ where: { userRef: typedUser.id } });
      await production.user.delete({ where: { id: typedUser.id } });
    }
  }, 30_000);

  it("signup without PAN: name + mobile go to the bureau; a typed PAN is kept when left blank and removed only when asked", async () => {
    const noPanMobile = "9123456770";
    const agent = request.agent(app);
    const otp = await agent.post("/api/v1/auth/request-otp").send({ mobile: noPanMobile, consent: true }).expect(201);
    const noPanUser = await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(noPanMobile) } });
    const mockBureau = providers.bureau;
    const sent: unknown[] = [];
    const spy = vi.spyOn(providers, "bureau").mockImplementation(async (bureau, user, input, key, scenario) => {
      sent.push(input);
      return { ...(await mockBureau(bureau, user, input, key, scenario)), raw: { CAIS_Holder_Details: { Income_TAX_PAN: "ZZZZZ9999Z" } } };
    });
    try {
      await agent.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
      // A date of birth from the old form: the new one can't show or correct it, so saving the details clears it.
      await agent.post("/api/v1/profile/manual").send({ firstName: "Meena", lastName: "", dateOfBirth: "1990-01-01" }).expect(200);
      // A PAN typed first (it doesn't match the report).
      const typed = await agent.post("/api/v1/profile/pan").send({ firstName: "Meena", lastName: "", pan: "PQRST6789K" }).expect(200); // single-name PAN: no last name
      expect(typed.body).toMatchObject({ panLast4: "789K", profile: { dateOfBirth: null } });
      // Only the name corrected, PAN left blank: the PAN on file is kept.
      const renamed = await agent.post("/api/v1/profile/pan").send({ firstName: "Meena", lastName: "Joshi", pan: "" }).expect(200);
      expect(renamed.body).toMatchObject({ panLast4: "789K", profile: { lastName: "Joshi" } });
      // "Continue without a PAN": kept for the audit trail, but no longer usable for bureau pulls.
      const saved = await agent.post("/api/v1/profile/pan").send({ firstName: "Meena", lastName: "Joshi", pan: "", removePan: "true" }).expect(200);
      expect(saved.body).toMatchObject({ stage: "REPORT", panLast4: null, profile: { firstName: "Meena", lastName: "Joshi", source: "MANUAL_UNVERIFIED" } });
      expect(await production.kycVerification.findFirstOrThrow({ where: { userId: noPanUser.id } })).toMatchObject({ status: "UNVERIFIED", panLast4: "789K", panEncrypted: null });

      const report = await agent.post("/api/v1/credit/report").send({ idempotencyKey: randomUUID() }).expect(200);
      expect(report.body.stage).toBe("DASHBOARD");
      expect(sent[0]).toEqual({ name: "Meena Joshi", mobile: noPanMobile });
    } finally {
      spy.mockRestore();
      await audit.auditLog.deleteMany({ where: { userRef: noPanUser.id } });
      await audit.onboardingJourney.deleteMany({ where: { userRef: noPanUser.id } });
      await production.user.delete({ where: { id: noPanUser.id } });
    }
  }, 30_000);

  it("records referrals: an agent's number earns a benefit, another user's is recorded without one", async () => {
    const agentMobile = "9123456790";
    const agentRow = await production.agent.upsert({
      where: { mobileHash: hashMobile(agentMobile) },
      create: { name: "E2E Agent", mobileHash: hashMobile(agentMobile), mobileLast4: agentMobile.slice(-4), mobileEncrypted: encrypt(agentMobile) },
      update: { active: true },
    });
    const signIn = async (number: string) => {
      const client = request.agent(app);
      const otp = await client.post("/api/v1/auth/request-otp").send({ mobile: number, consent: true }).expect(201);
      await client.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
      return { client, user: await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(number) } }) };
    };
    const details = { firstName: "Asha", lastName: "Rao", dateOfBirth: "" };
    const users: string[] = [];
    try {
      const a = await signIn("9123456783");
      users.push(a.user.id);
      const own = await a.client.post("/api/v1/profile/manual").send({ ...details, referral: { mobile: "9123456783" } }).expect(422);
      expect(own.body.error.code).toBe("REFERRAL_SELF");
      const unknown = await a.client.post("/api/v1/profile/manual").send({ ...details, referral: { mobile: "9000000001" } }).expect(422);
      expect(unknown.body.error.code).toBe("REFERRAL_NOT_FOUND");
      // A bad code is rejected before the billed PAN lookup.
      await a.client.post("/api/v1/kyc/verify").send({ pan: "ABCDE1234F", referral: { mobile: "9000000001" } }).expect(422);
      expect(await production.kycVerification.count({ where: { userId: a.user.id } })).toBe(0);

      // An agent's QR code carries their id, not their number; signed-in onboarding fetches the number to show it.
      await request(app).get(`/api/v1/referral/agents/${agentRow.id}`).expect(401);
      expect((await a.client.get(`/api/v1/referral/agents/${agentRow.id}`).expect(200)).body).toEqual({ mobile: agentMobile, name: "E2E Agent" });
      await a.client.get("/api/v1/referral/agents/00000000-0000-4000-8000-000000000000").expect(404);
      // An unknown id is rejected.
      const gone = await a.client.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: "00000000-0000-4000-8000-000000000000", source: "QR" } }).expect(422);
      expect(gone.body.error.code).toBe("REFERRAL_QR_INACTIVE");
      // The agent's id: saved with the agent's number. A later referral (here an older QR code's number) doesn't replace it.
      await a.client.post("/api/v1/profile/manual").send({ ...details, referral: { agentId: agentRow.id, source: "QR" } }).expect(200);
      await a.client.post("/api/v1/profile/manual").send({ ...details, referral: { mobile: agentMobile, source: "QR" } }).expect(200);
      expect(await production.referral.findUnique({ where: { referredUserId: a.user.id } })).toMatchObject({ agentMobileHash: agentRow.mobileHash, agentMobileLast4: "6790", agentUserId: null, source: "QR" });

      // Another user's number, typed: recorded with no agent (no benefit).
      const b = await signIn("9123456784");
      users.push(b.user.id);
      await b.client.post("/api/v1/profile/manual").send({ ...details, referral: { mobile } }).expect(200);
      expect(await production.referral.findUnique({ where: { referredUserId: b.user.id } })).toMatchObject({ agentMobileHash: hashMobile(mobile), agentUserId: userId, source: "MANUAL" });
      // The agent's referral shows on the admin page's count.
      expect((await listAgents()).find((agent) => agent.id === agentRow.id)).toMatchObject({ referrals: 1, viaQr: 1 });
      // A number that becomes an agent's later: referrals from before that don't count as the agent's.
      const later = await production.agent.create({ data: { name: "Later Agent", mobileHash: hashMobile(mobile), mobileLast4: mobile.slice(-4), mobileEncrypted: encrypt(mobile) } });
      try {
        expect((await listAgents()).find((agent) => agent.id === later.id)).toMatchObject({ referrals: 0, viaQr: 0 });
      } finally {
        await production.agent.delete({ where: { id: later.id } });
      }
    } finally {
      await audit.auditLog.deleteMany({ where: { userRef: { in: users } } });
      await audit.onboardingJourney.deleteMany({ where: { userRef: { in: users } } });
      await production.user.deleteMany({ where: { id: { in: users } } }); // cascades to their referrals
      await production.agent.delete({ where: { id: agentRow.id } });
    }
  }, 30_000);

  it("Super Admin signs in with their CGreen alias and password, and is out as soon as the company's table says so", async () => {
    const since = new Date();
    const login = (body: object, client = request.agent(app)) => client.post("/api/v1/admin/login").send(body);
    const list = (client: ReturnType<typeof request.agent>) => client.get("/api/v1/admin/agents");
    try {
      company.connected = false;
      expect((await login(STAFF_LOGIN).expect(404)).body.error.code).toBe("ADMIN_DISABLED");
      company.reset();

      await request(app).get("/api/v1/admin/agents").expect(401);
      const { alias, password } = STAFF_LOGIN;
      // The old shared password alone, blanks, and things that aren't text.
      for (const body of [{ password }, { alias, password: "" }, { alias: " ", password }, { alias: { $ne: null }, password }, { alias, password: ["x"] }, {}]) await login(body).expect(400);
      const messages = new Set<string>();
      for (const body of [{ alias, password: "wrong-password" }, { alias: "nobody", password }, { alias: "switched.off", password }, { alias: "plain.admin", password }, { alias: "' OR 1=1 -- ", password }]) {
        const { body: reply } = await login(body).expect(401);
        messages.add(`${reply.error.code} ${reply.error.message}`);
      }
      expect([...messages]).toEqual(["ADMIN_LOGIN_WRONG That alias or password isn't right"]); // never says which part is wrong

      const first = request.agent(app);
      const second = request.agent(app);
      const { headers } = await login({ alias: alias.toLowerCase(), password }, first).expect(204);
      await login({ alias: "second.admin", password }, second).expect(204);
      const cookie = String(headers["set-cookie"]);
      expect(cookie).toMatch(/^relive_admin=\d+\.1\.[\w-]+; .*HttpOnly; SameSite=Strict/);
      await list(first).expect(200);
      await list(second).expect(200);

      // The cookie can't be forged, given to someone else, made to last longer, or be one from the shared-password days.
      const [expiry, , signature] = cookie.slice("relive_admin=".length).split(";")[0]!.split(".");
      for (const forged of ["99999999999999.forged", `${expiry}.${signature}`, `${expiry}.2.${signature}`, `${Number(expiry) + 1}.1.${signature}`, `${expiry}.1.`, "..", ""]) {
        await request(app).get("/api/v1/admin/agents").set("Cookie", `relive_admin=${forged}`).expect(401);
      }

      // A new password in the company's app signs that person out here, and nobody else.
      company.users[0]!.password = storedPassword("a-new-long-password");
      forgetAdmins(); // as after 30 seconds
      await list(first).expect(401);
      await list(second).expect(200);
      await login(STAFF_LOGIN).expect(401);
      await login({ alias, password: "a-new-long-password" }, first).expect(204);
      await list(first).expect(200);

      // Switched off, or no longer a super admin.
      company.users[0]!.is_active = 0;
      company.users[1]!.user_type = "admin";
      forgetAdmins();
      await list(first).expect(401);
      await list(second).expect(401);

      // Recorded: who signed in, and wrong tries without what was typed.
      const logged = (await audit.auditLog.findMany({ where: { eventType: "ADMIN_LOGIN", createdAt: { gte: since } } })).map((entry) => ({ status: entry.status, ...(entry.metadata as object) }));
      expect(logged).toContainEqual(expect.objectContaining({ status: "SUCCESS", companyUserId: "2", alias: "second.admin" }));
      expect(logged.filter((entry) => entry.status === "WRONG_PASSWORD")).toHaveLength(6);
      expect(JSON.stringify(logged)).not.toMatch(/nobody|OR 1=1|password-|\$2y\$/);

      // Changing the password from here is gone.
      await second.post("/api/v1/admin/password").send({ current: password, next: "something-else" }).expect(404);
    } finally {
      company.reset();
      forgetAdmins();
    }
  }, 30_000);

  it("agents admin page: add agent, QR code, deactivate, upload, delete", async () => {
    const agentMobile = "9123456791";
    const staff = request.agent(app);
    await staff.post("/api/v1/admin/login").send(STAFF_LOGIN).expect(204);
    const added = await staff.post("/api/v1/admin/agents").send({ name: "  Admin Agent ", mobile: agentMobile }).expect(201);
    try {
      await staff.post("/api/v1/admin/agents").send({ name: "A", mobile: "12345" }).expect(400);
      const { body } = await staff.get("/api/v1/admin/agents").expect(200);
      expect(body.agents.find((a: { id: string }) => a.id === added.body.id)).toMatchObject({ name: "Admin Agent", mobile: agentMobile, active: true, referrals: 0 });

      const qr = await staff.get(`/api/v1/admin/agents/${added.body.id}/qr`).set("Origin", "http://127.0.0.1:5173").expect(200);
      expect(qr.body.link).toBe(`http://127.0.0.1:5173/?login=1&ref=${added.body.id}`); // the id, never the number
      expect(qr.body.image).toMatch(/^data:image\/png;base64,/);
      await staff.get("/api/v1/admin/agents/not-an-id/qr").expect(400);

      await staff.post(`/api/v1/admin/agents/${added.body.id}/active`).send({ active: false }).expect(204);
      expect(await production.agent.findUnique({ where: { id: added.body.id } })).toMatchObject({ active: false });
      // Adding the same number again reactivates (and renames) the agent rather than duplicating it.
      const again = await staff.post("/api/v1/admin/agents").send({ name: "Admin Agent Two", mobile: agentMobile }).expect(201);
      expect(again.body.id).toBe(added.body.id);
      expect(await production.agent.findUnique({ where: { id: added.body.id } })).toMatchObject({ active: true, name: "Admin Agent Two" });

      // CSV upload: good rows are saved, bad rows reported by row number; uploading again updates instead of duplicating.
      const rows = [
        { row: 2, name: "Bulk One", mobile: "9123456792" },
        { row: 3, name: "", mobile: "9123456793" },
        { row: 4, name: "Bulk Two", mobile: "12345" },
        { row: 5, name: "Bulk One Renamed", mobile: "9123456792" },
        { row: 6, name: "Bulk Three", mobile: "9123456794" },
      ];
      const imported = await staff.post("/api/v1/admin/agents/import").send({ rows }).expect(200);
      expect(imported.body).toEqual({ added: 2, updated: 0, errors: [{ row: 3, message: "Enter a name" }, { row: 4, message: "Enter a valid mobile number" }] });
      expect(await production.agent.findUnique({ where: { mobileHash: hashMobile("9123456792") } })).toMatchObject({ name: "Bulk One Renamed" });
      const reimported = await staff.post("/api/v1/admin/agents/import").send({ rows }).expect(200);
      expect(reimported.body).toMatchObject({ added: 0, updated: 2 });
      await staff.post("/api/v1/admin/agents/import").send({ rows: [] }).expect(400);

      // Delete: gone from the list; deleting again is a 404.
      const bulkThree = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile("9123456794") } });
      await staff.delete(`/api/v1/admin/agents/${bulkThree.id}`).expect(204);
      expect((await staff.get("/api/v1/admin/agents").expect(200)).body.agents.some((a: { id: string }) => a.id === bulkThree.id)).toBe(false);
      await staff.delete(`/api/v1/admin/agents/${bulkThree.id}`).expect(404);
      await request(app).delete(`/api/v1/admin/agents/${added.body.id}`).expect(401);

      await staff.post("/api/v1/admin/logout").expect(204);
      await request(app).post("/api/v1/admin/agents/import").send({ rows }).expect(401);
      await staff.get("/api/v1/admin/agents").expect(401);
    } finally {
      await production.agent.deleteMany({ where: { mobileHash: { in: [agentMobile, "9123456792", "9123456794"].map(hashMobile) } } });
    }
  }, 30_000);

  it("stores a 'Get help' request as a lead for the signed-in user", async () => {
    const helpMobile = "9123456784";
    const body = { topic: "LENDER_DISCUSSION", account: "ICICI Bank · •••• 5295", question: "I need help understanding ICICI Bank.", preferredTime: "Morning", preferredLanguage: "Hindi" };
    await request(app).post("/api/v1/support-requests").send(body).expect(401);

    const agent = request.agent(app);
    const otp = await agent.post("/api/v1/auth/request-otp").send({ mobile: helpMobile, consent: true }).expect(201);
    const helpUser = await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(helpMobile) } });
    try {
      await agent.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
      await agent.post("/api/v1/support-requests").send({ ...body, topic: "SOMETHING_ELSE" }).expect(400);
      await agent.post("/api/v1/support-requests").send({ ...body, question: "   " }).expect(400);

      const created = await agent.post("/api/v1/support-requests").send(body).expect(201);
      const lead = await production.supportRequest.findUniqueOrThrow({ where: { id: created.body.id } });
      expect(lead).toMatchObject({ userId: helpUser.id, topic: "LENDER_DISCUSSION", accountLabel: body.account, status: "NEW", preferredLanguage: "Hindi" });
    } finally {
      await audit.auditLog.deleteMany({ where: { userRef: helpUser.id } });
      await audit.onboardingJourney.deleteMany({ where: { userRef: helpUser.id } });
      await production.user.delete({ where: { id: helpUser.id } }); // cascades to the support request
    }
  }, 30_000);

  it("no record on the login number: alternate mobile via OTP, then 'no credit history'", async () => {
    const loginMobile = "9123456783";
    const otherMobile = "9123456784";
    const agent = request.agent(app);
    const otp = await agent.post("/api/v1/auth/request-otp").send({ mobile: loginMobile, consent: true }).expect(201);
    const user = await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(loginMobile) } });
    try {
      await agent.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
      await agent.post("/api/v1/profile/manual").send({ firstName: "Ravi", lastName: "Patil", dateOfBirth: "" }).expect(200); // DOB is optional
      // Another number is only for when the bureaus can't find this one: not before a fetch.
      const early = await agent.post("/api/v1/credit/bureau-mobile/request-otp").send({ mobile: otherMobile }).expect(409);
      expect(early.body.error.code).toBe("ALT_MOBILE_NOT_ALLOWED");

      // Both bureaus: no record for the login number.
      const noRecord = await agent.post("/api/v1/credit/report").set("x-relive-mock-scenario", "no_record").send({ idempotencyKey: randomUUID() }).expect(422);
      expect(noRecord.body.error).toMatchObject({ code: "NO_CREDIT_RECORD", details: { mobileLast4: "6783", triedAlternate: false } });
      // Coming back later shows the same options (another number, edit, no history) without another pull.
      expect((await agent.get("/api/v1/workflow").expect(200)).body.lastReportError)
        .toEqual({ code: "NO_CREDIT_RECORD", details: { mobileLast4: "6783", triedAlternate: false } });

      // A login OTP can't be used for the alternate number, and the login number itself is rejected.
      await agent.post("/api/v1/credit/bureau-mobile/request-otp").send({ mobile: loginMobile }).expect(400);
      // Another Relive customer's login number is theirs: it can't be used to pull a report here.
      await request(app).post("/api/v1/auth/request-otp").send({ mobile: "9123456786", consent: true }).expect(201);
      const taken = await agent.post("/api/v1/credit/bureau-mobile/request-otp").send({ mobile: "9123456786" }).expect(409);
      expect(taken.body.error.code).toBe("ALT_MOBILE_NOT_ALLOWED");
      await production.otpTransaction.updateMany({ where: { userId: user.id }, data: { resendAfter: new Date(0) } });
      const altOtp = await agent.post("/api/v1/credit/bureau-mobile/request-otp").send({ mobile: otherMobile }).expect(201);
      expect(altOtp.body.mobileLast4).toBe("6784");
      await agent.post("/api/v1/auth/verify-otp").send({ transactionId: altOtp.body.transactionId, otp: "123456" }).expect(400);
      await agent.post("/api/v1/credit/bureau-mobile/verify").send({ transactionId: altOtp.body.transactionId, otp: "123456" }).expect(200);
      expect((await production.user.findUniqueOrThrow({ where: { id: user.id } })).bureauMobileLast4).toBe("6784");

      // Still no record with the alternate number -> user confirms they're new to credit.
      const again = await agent.post("/api/v1/credit/report").set("x-relive-mock-scenario", "no_record").send({ idempotencyKey: randomUUID() }).expect(422);
      expect(again.body.error.details).toMatchObject({ mobileLast4: "6784", triedAlternate: true });
      const noHistory = await agent.post("/api/v1/credit/no-history").expect(200);
      expect(noHistory.body).toMatchObject({ stage: "DASHBOARD", reportStatus: "NO_RECORD" });
      const overview = await agent.get("/api/v1/credit/overview").expect(200);
      expect(overview.body).toMatchObject({ status: "NO_RECORD", score: null });
      // Every onboarded customer has a loan category stored; no credit history counts as other.
      expect(await production.creditReport.findFirstOrThrow({ where: { userId: user.id }, select: { loanCategory: true, dpdDays: true } }))
        .toEqual({ loanCategory: "OTHER", dpdDays: [] });
      expect(await audit.onboardingJourney.findUnique({ where: { userRef: user.id } })).toMatchObject({
        status: "NO_CREDIT_HISTORY", currentStep: "DASHBOARD", identitySource: "MANUAL", altMobileLast4: "6784", reportAttempts: 2,
      });
      const events = await audit.auditLog.findMany({ where: { userRef: user.id }, orderBy: { createdAt: "asc" }, select: { eventType: true, metadata: true } });
      expect(events.map((event) => event.eventType)).toEqual(expect.arrayContaining([
        "CONSENT_GRANTED", "OTP_SENT", "LOGIN", "DETAILS_SAVED", "BUREAU_FAILED", "REPORT_NO_RECORD", "ALT_MOBILE_VERIFIED", "NO_CREDIT_HISTORY_CONFIRMED",
      ]));
      // Only masked numbers ever reach the audit DB.
      expect(JSON.stringify(events)).not.toContain(otherMobile);
    } finally {
      await audit.auditLog.deleteMany({ where: { userRef: user.id } });
    await audit.onboardingJourney.deleteMany({ where: { userRef: user.id } });
      await production.user.delete({ where: { id: user.id } });
      const taken = await production.user.findUnique({ where: { mobileHash: hashMobile("9123456786") }, select: { id: true } });
      if (taken) {
        await audit.auditLog.deleteMany({ where: { userRef: taken.id } });
        await audit.onboardingJourney.deleteMany({ where: { userRef: taken.id } });
        await production.user.delete({ where: { id: taken.id } });
      }
    }
  }, 30_000);

  it("refuses 'no credit history' unless both bureaus actually said no record", async () => {
    const mobile2 = "9123456785";
    const agent = request.agent(app);
    const otp = await agent.post("/api/v1/auth/request-otp").send({ mobile: mobile2, consent: true }).expect(201);
    const user = await production.user.findUniqueOrThrow({ where: { mobileHash: hashMobile(mobile2) } });
    try {
      await agent.post("/api/v1/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
      const refused = await agent.post("/api/v1/credit/no-history").expect(409);
      expect(refused.body.error.code).toBe("NO_RECORD_UNCONFIRMED");
    } finally {
      await audit.auditLog.deleteMany({ where: { userRef: user.id } });
    await audit.onboardingJourney.deleteMany({ where: { userRef: user.id } });
      await production.user.delete({ where: { id: user.id } });
    }
  }, 30_000);

  it("moves from consent and OTP to a protected dashboard, falling back to CRIF", async () => {
    const agent = request.agent(app);
    // OTP sends are never retried (a retry would text the user twice), so an outage surfaces as 503.
    const outage = await agent.post("/api/v1/auth/request-otp")
      .set("x-relive-mock-scenario", "technical_failure")
      .send({ mobile, consent: true, consentVersion: "relive-consent-v2" })
      .expect(503);
    expect(outage.body.error.retryable).toBe(true);

    const otpRequest = await agent.post("/api/v1/auth/request-otp")
      .send({ mobile, consent: true, consentVersion: "relive-consent-v2" })
      .expect(201);
    expect(otpRequest.body.devOtp).toBe("123456");

    const incorrect = await agent.post("/api/v1/auth/verify-otp")
      .send({ transactionId: otpRequest.body.transactionId, otp: "000000" }).expect(400);
    expect(incorrect.body.error.code).toBe("INVALID_OTP");

    const verified = await agent.post("/api/v1/auth/verify-otp")
      .send({ transactionId: otpRequest.body.transactionId, otp: "123456" }).expect(200);
    expect(verified.body.stage).toBe("PROFILE");

    await agent.get("/api/v1/dashboard").expect(404);
    const failedPan = await agent.post("/api/v1/kyc/verify").send({ pan: "AAAAA0000A" }).expect(422);
    expect(failedPan.body.error.code).toBe("PAN_NOT_VERIFIED");

    // A PAN record with no mobile on it proves nothing: its name and DOB are not revealed or adopted.
    const unconfirmed = await agent.post("/api/v1/kyc/verify").send({ pan: "BBBBB0000B" }).expect(409);
    expect(unconfirmed.body.error.code).toBe("PAN_NOT_CONFIRMED");
    expect(JSON.stringify(unconfirmed.body)).not.toContain("Aarav");

    const kyc = await agent.post("/api/v1/kyc/verify").send({ pan: "ABCDE1234F" }).expect(200);
    expect(kyc.body.stage).toBe("REPORT");
    expect(kyc.body.profile).toMatchObject({ firstName: "Aarav", source: "NSDL", verified: true });
    // NSDL's answer is kept on the lookup itself, and the number is stored readable next to its hash.
    expect(await production.kycVerification.findFirst({ where: { userId, status: "VERIFIED" } }))
      .toMatchObject({ nameOnPan: "Aarav Sharma", dobOnPan: new Date("1992-06-14") });
    expect(await production.user.findUnique({ where: { id: userId }, select: { mobile: true } })).toEqual({ mobile });
    // NSDL's details win: details typed by hand cannot replace them.
    const typed = await agent.post("/api/v1/profile/manual").send({ firstName: "Someone", lastName: "Else" }).expect(409);
    expect(typed.body.error.code).toBe("PROFILE_VERIFIED");
    expect(await production.user.findUnique({ where: { id: userId } })).toMatchObject({ firstName: "Aarav", profileSource: "NSDL", profileVerified: true });

    const idempotencyKey = randomUUID();
    // Experian fails (mock business failure) -> CRIF fallback is used.
    const report = await agent.post("/api/v1/credit/report").set("x-relive-mock-scenario", "business_failure").send({ idempotencyKey }).expect(200);
    expect(report.body.stage).toBe("DASHBOARD");
    await agent.post("/api/v1/credit/report").send({ idempotencyKey }).expect(200);
    // A current report is reused: a new key must not trigger another (billed) pull.
    await agent.post("/api/v1/credit/report").send({ idempotencyKey: randomUUID() }).expect(200);
    expect(await production.creditReport.count({ where: { userId } })).toBe(1);

    const dashboard = await agent.get("/api/v1/dashboard").expect(200);
    expect(dashboard.body).toMatchObject({ bureau: "CRIF", score: 731, status: "CURRENT", category: { label: "Good" } });
    expect(dashboard.body.report.accounts).toHaveLength(3);
    expect(dashboard.body.report.raw).toBeUndefined();

    const [auditEvents, providerTransactions] = await Promise.all([
      audit.auditLog.count({ where: { userRef: userId } }),
      production.apiTransaction.count({ where: { userId } }),
    ]);
    expect(auditEvents).toBeGreaterThanOrEqual(6);
    expect(providerTransactions).toBeGreaterThanOrEqual(5);

    const session = await agent.get("/api/v1/auth/session").expect(200);
    expect(session.body).toMatchObject({ authenticated: true, stage: "DASHBOARD" });
    expect(new Date(session.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(session.headers["cache-control"]).toBe("no-store");

    // Real reports are big: the bureau's answer is up to 0.5 MB and its PDF as much, where MySQL sorts in 256 KB unless told
    // otherwise (database/clients.ts). Everyone who opens the newest of two such reports must get it.
    const pdf = new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.4 "), Buffer.alloc(3_000_000, "x")]));
    const { id, ...saved } = await production.creditReport.findFirstOrThrow({ where: { userId } });
    const big = { rawResponse: { credit_report_link: "https://bureau.example/report.pdf", padding: "x".repeat(2_000_000) }, pdf, pdfSavedAt: new Date() };
    await production.creditReport.update({ where: { id }, data: big });
    await production.creditReport.create({ data: { ...saved, ...big, reportJson: saved.reportJson!, dpdDays: saved.dpdDays!, insightEn: undefined, insightHi: undefined, idempotencyKey: randomUUID(), retrievedAt: new Date(saved.retrievedAt.getTime() - 86_400_000) } });
    expect((await agent.get("/api/v1/dashboard").expect(200)).body).toMatchObject({ bureau: "CRIF", score: 731 });
    expect((await agent.get("/api/v1/credit/overview").expect(200)).body.report.enquiries).toMatchObject([{ lender: "Demo Finance" }, { lender: "Demo Bank" }]);
    expect((await agent.get("/api/v1/credit/report-pdf").expect(200)).body).toHaveLength(pdf.length);
    expect((await customerDetails(userId))!.report).toMatchObject({ bureau: "CRIF", score: 731, pdf: true });
    expect((await customerReportPdf(userId))!.content).toHaveLength(pdf.length);

    await agent.post("/api/v1/auth/logout").expect(204);
    await agent.get("/api/v1/workflow").expect(401);
    expect((await agent.get("/api/v1/auth/session").expect(200)).body).toEqual({ authenticated: false });
    // Logging out again (e.g. an expired session) still succeeds, so the UI can always sign out.
    await agent.post("/api/v1/auth/logout").expect(204);
  }, 30_000);
});
