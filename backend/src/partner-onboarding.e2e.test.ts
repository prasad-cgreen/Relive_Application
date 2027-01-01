// Partner onboarding from the first number to the approval: who may do and see what, the OTP, and what is never let through
// (docs/partner-onboarding.md). Writes to DATABASE_URL: only ever the throwaway MySQL of `npm test`.
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { unzipSync } from "fflate";
import readXlsxFile from "read-excel-file/node";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingReview, OnboardingRow, OnboardingView } from "@relive/shared";
import { app } from "./app.js";
import { audit, production } from "./database/clients.js";
import { decrypt, hashMobile, sealBytes } from "./lib/crypto.js";
import { STAFF_LOGIN } from "./testing/cgreen-staff.js";

// CGreen's staff table, where Super Admins come from, is a stand-in here.
vi.mock("./database/cgreen.js", () => import("./testing/cgreen-staff.js"));

// Numbers used only here.
const numbers = Array.from({ length: 80 }, (_, i) => `91234580${String(i).padStart(2, "0")}`);
let next = 0;
const fresh = () => numbers[next++]!;
type Client = ReturnType<typeof request.agent>;
const ADMIN = "/api/v1/admin/agents/onboardings";
const NETWORK = "/api/v1/merchant/network/onboardings";
const FORM = "/api/v1/merchant/onboarding/form";
let staff: Client, boss: Client, distributor: Client, rival: Client;
const ids = {} as Record<"sd" | "d" | "rivalD", string>;

async function cleanUp() {
  const mobileHash = { in: numbers.map(hashMobile) };
  await production.partnerOnboarding.deleteMany({ where: { OR: [{ mobileHash }, { agent: { mobileHash } }] } });
  for (const kind of ["MERCHANT", "AGENT", "DISTRIBUTOR", "SUPER_DISTRIBUTOR"] as const) await production.agent.deleteMany({ where: { mobileHash, kind } });
}

const jpeg = (size = 5000) => Buffer.concat([Buffer.from("ffd8ffe0", "hex"), randomBytes(size)]);
// One server for the whole file. Otherwise supertest starts and stops one around every request, and now and then a request comes while it stops.
const server = app.listen(0, "127.0.0.1");
const visitor = () => request.agent(server);
const login = (client: Client, mobile: string) => client.post("/api/v1/merchant/auth/request-otp").send({ mobile });
async function signIn(mobile: string, client = visitor()) {
  const otp = await login(client, mobile).expect(201);
  const { body } = await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
  return { client, body };
}
/** The next OTP may be asked for at once. */
const noWait = (id: string) => production.partnerOnboardingOtp.updateMany({ where: { onboardingId: id }, data: { resendAfter: new Date(0) } });
const add = async (client: Client, base: string, body: object, status = 201) => (await client.post(base).send(body).expect(status)).body;
const newCsp = async (client = distributor, base = NETWORK, more: object = {}) => { const mobile = fresh(); return { mobile, id: (await add(client, base, { kind: "MERCHANT", mobile, ...more })).id as string }; };
const rows = async (client: Client, base = NETWORK) => (await client.get(base).expect(200)).body.onboardings as OnboardingRow[];
const review = async (id: string) => (await staff.get(`${ADMIN}/${id}`).expect(200)).body as OnboardingReview;
const row = (id: string) => production.partnerOnboarding.findUniqueOrThrow({ where: { id } });

let account = 50100200300400;
const letters = "ABCDEFGHJKLMNOPQRSTUVWXY";
const pan = () => `${letters[Math.floor(Math.random() * 24)]}${letters[Math.floor(Math.random() * 24)]}APS${String(Math.floor(Math.random() * 10_000)).padStart(4, "0")}K`;
const answers = (more: object = {}) => {
  account += 1;
  return {
    placement: "RIGHT", name: "Ramesh Suresh Sharma", firm: "Shree Ganesh Mobile", whatsapp: "9876543210", email: "ramesh@example.com",
    pin: "400601", state: "Maharashtra", district: "Thane", taluka: "Thane", city: "Thane", address: "Room 4, Sai Plaza, Gokhale Road", shopAddress: "Shop 12, Sai Plaza, Gokhale Road",
    place: { lat: 19.195, lng: 72.979, accuracy: 12, at: new Date().toISOString() }, aadhaarLast4: "7058", pan: pan(),
    ifsc: "HDFC0000146", bankType: "Private Sector Bank", bank: "HDFC Bank", bankState: "Maharashtra", branch: "Mumbai - Thane West", account: String(account), accountAgain: String(account), ...more,
  };
};
const NEEDED = ["shop", "aadhaarFront", "aadhaarBack", "panFront", "panBack", "bankProof"];
async function fill(client: Client, base = FORM, more: object = {}, photos = NEEDED) {
  await client.put(base).send(answers(more)).expect(200);
  for (const kind of photos) await client.put(`${base}/photos/${kind}`).set("Content-Type", "image/jpeg").send(jpeg()).expect(200);
}
const submit = (client: Client, base = FORM) => client.post(`${base}/submit`).send({ consent: true });
async function confirm(client: Client, base = FORM) {
  const sent = await client.post(`${base}/otp`).expect(201);
  return (await client.post(`${base}/otp/verify`).send({ transactionId: sent.body.transactionId, otp: "123456" }).expect(200)).body as OnboardingView;
}
/** Someone who filled in and confirmed everything themselves. */
async function waiting(more: object = {}, added = newCsp()) {
  const { mobile, id } = await added;
  const client = visitor();
  await login(client, mobile).expect(200);
  await fill(client, FORM, more);
  await submit(client).expect(200);
  await confirm(client);
  return { mobile, id, client };
}

beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  await cleanUp();
  staff = visitor();
  await staff.post("/api/v1/admin/login").send(STAFF_LOGIN).expect(204);
  const partner = async (name: string, kind: string, parentId?: string) => { const mobile = fresh(); return { mobile, id: (await staff.post("/api/v1/admin/agents").send({ name, mobile, kind, parentId }).expect(201)).body.id as string }; };
  const sd = await partner("Mehta Enterprises", "SUPER_DISTRIBUTOR");
  const d = await partner("Patil Traders", "DISTRIBUTOR", sd.id);
  const other = await partner("Konkan Distributors", "SUPER_DISTRIBUTOR");
  const otherD = await partner("Patil Trading Co", "DISTRIBUTOR", other.id);
  Object.assign(ids, { sd: sd.id, d: d.id, rivalD: otherD.id });
  [boss, distributor, rival] = (await Promise.all([sd, d, otherD].map(({ mobile }) => signIn(mobile)))).map(({ client }) => client) as [Client, Client, Client];
}, 60_000);
// The IFSC website is never really asked: every code that isn't in our own list doesn't exist.
beforeEach(() => { vi.stubGlobal("fetch", async () => new Response("Not Found", { status: 404 })); });

afterAll(async () => {
  vi.unstubAllGlobals();
  server.close();
  await cleanUp();
  await Promise.all([production.$disconnect(), audit.$disconnect()]);
});

describe("Adding a new partner", { timeout: 20_000 }, () => {
  it("a distributor's CSP goes under them, whatever is sent; the Super Admin and super distributors choose", async () => {
    const { id } = await newCsp(distributor, NETWORK, { parentId: ids.rivalD });
    expect(await row(id)).toMatchObject({ kind: "MERCHANT", parentId: ids.d, status: "DRAFT", agentId: null });
    expect(await row((await add(boss, NETWORK, { kind: "DISTRIBUTOR", mobile: fresh() })).id)).toMatchObject({ parentId: ids.sd });
    expect((await add(boss, NETWORK, { kind: "MERCHANT", mobile: fresh() }, 422)).error.code).toBe("PARENT_REQUIRED");
    expect((await add(boss, NETWORK, { kind: "MERCHANT", mobile: fresh(), parentId: ids.rivalD }, 422)).error.code).toBe("PARENT_INVALID");
    expect((await add(staff, ADMIN, { kind: "MERCHANT", mobile: fresh() }, 422)).error.code).toBe("PARENT_REQUIRED");
    expect((await add(staff, ADMIN, { kind: "MERCHANT", mobile: fresh(), parentId: ids.sd }, 422)).error.code).toBe("PARENT_INVALID");
    await add(distributor, NETWORK, { kind: "DISTRIBUTOR", mobile: fresh() }, 403);
    expect(await row((await add(staff, ADMIN, { kind: "SUPER_DISTRIBUTOR", mobile: fresh() })).id)).toMatchObject({ parentId: null });
  });

  it("agents only by the Super Admin, always directly under Relive", async () => {
    for (const client of [distributor, boss]) await add(client, NETWORK, { kind: "AGENT", mobile: fresh() }, 403);
    for (const parentId of [ids.d, ids.sd]) expect((await add(staff, ADMIN, { kind: "AGENT", mobile: fresh(), parentId }, 422)).error).toMatchObject({ code: "PARENT_INVALID", message: "An agent can't work under another partner" });
    const mobile = fresh();
    const { id } = await add(staff, ADMIN, { kind: "AGENT", mobile });
    expect(await row(id)).toMatchObject({ kind: "AGENT", parentId: null });
    for (const client of [distributor, boss]) expect((await rows(client)).map((one) => one.id)).not.toContain(id);
    expect((await add(staff, ADMIN, { kind: "MERCHANT", mobile, parentId: ids.d }, 409)).error.message).toContain(`number ending ${mobile.slice(-4)}, an agent. Nobody was added`);
  });

  it("nobody is added twice, and a stranger's number isn't named", async () => {
    const { mobile } = await newCsp();
    expect((await add(distributor, NETWORK, { kind: "MERCHANT", mobile }, 409)).error.message).toContain("Nobody was added");
    expect((await add(rival, NETWORK, { kind: "MERCHANT", mobile }, 409)).error.message).toContain("already registered with Relive");
    const both = await (async () => { const contested = fresh(); return Promise.all([distributor, rival].map((client) => client.post(NETWORK).send({ kind: "MERCHANT", mobile: contested }))); })();
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
  });

  it("isn't a partner yet, and a distributor can't make one without the form", async () => {
    const { mobile } = await newCsp();
    expect(await production.agent.count({ where: { mobileHash: hashMobile(mobile) } })).toBe(0);
    expect((await distributor.post("/api/v1/merchant/network").send({ name: "Quick One", mobile: fresh(), kind: "MERCHANT" }).expect(403)).body.error.code).toBe("ONBOARDING_NEEDED");
    await distributor.post("/api/v1/merchant/network/import").send({ kind: "MERCHANT", rows: [{ row: 2, name: "Sheet One", mobile: fresh() }] }).expect(403);
  });

  it("each sees only their own network's new partners", async () => {
    const mine = await newCsp();
    const theirs = await newCsp(rival);
    const seen = async (client: Client, base = NETWORK) => (await rows(client, base)).map(({ id }) => id);
    expect(await seen(distributor)).toEqual(expect.arrayContaining([mine.id]));
    expect(await seen(distributor)).not.toContain(theirs.id);
    expect(await seen(boss)).toContain(mine.id);
    expect(await seen(boss)).not.toContain(theirs.id);
    expect(await seen(staff, ADMIN)).toEqual(expect.arrayContaining([mine.id, theirs.id]));
    // The whole number only for the Super Admin, to call them.
    expect((await rows(distributor)).find(({ id }) => id === mine.id)).toMatchObject({ mobile: null, mobileLast4: mine.mobile.slice(-4), started: false, step: 0, under: "Patil Traders" });
    expect((await rows(staff, ADMIN)).find(({ id }) => id === mine.id)).toMatchObject({ mobile: mine.mobile });
    for (const [method, path] of [["get", "/form"], ["put", "/form"], ["post", "/form/submit"], ["post", "/form/otp"], ["delete", ""]] as const) await rival[method](`${NETWORK}/${mine.id}${path}`).send({}).expect(404);
    for (const path of ["", "/placement", "/send-back", "/approve"]) {
      const method = path === "" ? "get" : path === "/placement" ? "put" : "post";
      expect((await distributor[method](`${NETWORK}/${mine.id}${path}`).send({ version: 0 })).status).toBe(403);
    }
    await request(server).get(ADMIN).expect(401);
    await request(server).get(NETWORK).expect(401);
    await request(server).get(FORM).expect(401);
  });

  it("can be taken off the list: by a distributor only while it is empty", async () => {
    const { id, mobile } = await newCsp();
    await distributor.put(`${NETWORK}/${id}/form`).send({ name: "Ramesh" }).expect(200);
    await distributor.delete(`${NETWORK}/${id}`).expect(403);
    await staff.delete(`${ADMIN}/${id}`).expect(204);
    await login(visitor(), mobile).expect(403);
    const empty = await newCsp();
    await distributor.delete(`${NETWORK}/${empty.id}`).expect(204);
    await add(rival, NETWORK, { kind: "MERCHANT", mobile: empty.mobile });
  });
});

describe("The form on the new partner's phone", { timeout: 20_000 }, () => {
  it("opens without an OTP while it is empty, and later only on the same phone", async () => {
    const { mobile, id } = await newCsp();
    const phone = visitor();
    expect((await login(phone, mobile).expect(200)).body).toEqual({ onboarding: true });
    expect((await phone.get(FORM).expect(200)).body).toMatchObject({ id, mobile, status: "DRAFT", mobileConfirmed: false, above: [{ name: "Mehta Enterprises" }, { name: "Patil Traders" }] });
    await phone.put(FORM).send({ name: "Ramesh Sharma", firm: "Sharma Stores" }).expect(200);
    expect((await login(phone, mobile).expect(200)).body).toEqual({ onboarding: true });
    const stranger = visitor();
    const sent = await login(stranger, mobile).expect(201);
    expect(sent.body).toMatchObject({ transactionId: expect.any(String), mobileLast4: mobile.slice(-4), devOtp: "123456" });
    await stranger.get(FORM).expect(401);
    expect((await stranger.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: sent.body.transactionId, otp: "123456" }).expect(200)).body).toEqual({ onboarding: true });
    expect((await stranger.get(FORM).expect(200)).body).toMatchObject({ mobileConfirmed: true, details: { name: "RAMESH SHARMA" } });
    // It is no dashboard sign-in.
    expect((await stranger.get("/api/v1/merchant/session").expect(200)).body).toEqual({ authenticated: false });
    await stranger.get("/api/v1/merchant/performance").expect(401);
    await stranger.post("/api/v1/merchant/onboarding/logout").expect(204);
    await stranger.get(FORM).expect(401);
  });

  it("asks for the OTP first when someone else already filled something in", async () => {
    const { mobile, id } = await newCsp();
    await distributor.put(`${NETWORK}/${id}/form`).send({ name: "Ramesh Sharma" }).expect(200);
    await login(visitor(), mobile).expect(201);
  });

  it("is saved encrypted, and only the Aadhaar's last 4 digits can be sent", async () => {
    const { mobile, id } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    await phone.put(FORM).send({ aadhaarLast4: "999941057058" }).expect(400);
    const saved = await phone.put(FORM).send({ name: "Ramesh Sharma", account: "123456789012", aadhaarLast4: "7058", aadhaar: "999941057058" }).expect(200);
    expect(JSON.stringify(saved.body)).not.toContain("999941057058");
    const photo = jpeg();
    await phone.put(`${FORM}/photos/panFront`).set("Content-Type", "image/jpeg").send(photo).expect(200);
    const { details } = await row(id);
    for (const secret of ["Ramesh", "123456789012", "7058"]) expect(Buffer.from(details!).includes(secret)).toBe(false);
    const stored = await production.partnerOnboardingPhoto.findFirstOrThrow({ where: { onboardingId: id } });
    expect(Buffer.from(stored.content).includes(photo.subarray(10, 60))).toBe(false);
    expect(Buffer.compare((await phone.get(`${FORM}/photos/panFront`).buffer(true).parse((res, done) => { const parts: Buffer[] = []; res.on("data", (part: Buffer) => parts.push(part)); res.on("end", () => done(null, Buffer.concat(parts))); }).expect(200)).body as Buffer, photo)).toBe(0);
    // A photo moved to someone else's row can't be opened.
    const other = await newCsp();
    await production.partnerOnboardingPhoto.create({ data: { onboardingId: other.id, kind: "panFront", content: stored.content, bytes: stored.bytes } });
    await staff.get(`${ADMIN}/${other.id}/form/photos/panFront`).expect(500);
  });

  it("takes only photos", async () => {
    const { mobile } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    const put = (kind: string, type: string, body: Buffer) => phone.put(`${FORM}/photos/${kind}`).set("Content-Type", type).send(body);
    expect((await put("shop", "image/jpeg", Buffer.concat([Buffer.from("<svg onload=alert(1)>"), randomBytes(2000)]))).status).toBe(422);
    expect((await put("shop", "image/svg+xml", Buffer.from("<svg/>"))).status).toBe(415);
    expect((await put("shop", "image/jpeg", jpeg(3_200_000))).status).toBe(413);
    expect((await put("passport", "image/jpeg", jpeg())).status).toBe(400);
    await put("shop", "image/jpeg", jpeg()).expect(200);
    expect((await phone.delete(`${FORM}/photos/shop`).expect(200)).body.photos).toEqual({});
  });

  it("keeps everything in capitals, however it was typed, and also what was saved in small letters before", async () => {
    const { mobile, id } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    const typed = { placementNote: "csp under Patil", name: " Ramesh sharma ", firm: "Shree ganesh", email: "Ramesh@Example.com", city: "Thane", address: "Room 4, Sai plaza", otherDoc: "Voter id", bank: "Hdfc bank" };
    const capitals = { placementNote: "CSP UNDER PATIL", name: "RAMESH SHARMA", firm: "SHREE GANESH", email: "RAMESH@EXAMPLE.COM", city: "THANE", address: "ROOM 4, SAI PLAZA", otherDoc: "VOTER ID", bank: "HDFC BANK" };
    await phone.put(FORM).send(typed).expect(200);
    expect((await phone.get(FORM).expect(200)).body.details).toMatchObject(capitals);
    const place = { lat: 19.2, lng: 72.97, accuracy: 12, at: "2026-12-30T10:00:00.000Z" };
    await production.partnerOnboarding.update({ where: { id }, data: { details: sealBytes(Buffer.from(JSON.stringify({ name: "Ramesh Sharma", state: "Maharashtra", placement: "RIGHT", place })), `${id}:details`) } });
    expect((await phone.get(FORM).expect(200)).body.details).toMatchObject({ name: "RAMESH SHARMA", state: "MAHARASHTRA", placement: "RIGHT", place });
  });

  it("saves two things at the same moment without losing one", async () => {
    const { mobile } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    const done = await Promise.all([phone.put(FORM).send({ name: "Ramesh Sharma" }), phone.put(FORM).send({ firm: "Sharma Stores" }), phone.put(`${FORM}/photos/shop`).set("Content-Type", "image/jpeg").send(jpeg())]);
    expect(done.map(({ status }) => status)).toEqual([200, 200, 200]);
    const { body } = await phone.get(FORM);
    expect(body).toMatchObject({ details: { name: "RAMESH SHARMA", firm: "SHARMA STORES" }, photos: { shop: { bytes: 5004 } } });
  });

  it("the number can be corrected until it is confirmed, and the old one no longer opens it", async () => {
    const { mobile, id } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    await phone.put(FORM).send({ whatsapp: mobile, name: "Ramesh Sharma" }).expect(200);
    const taken = await newCsp();
    await phone.put(`${FORM}/mobile`).send({ mobile: taken.mobile }).expect(409);
    await phone.put(`${FORM}/mobile`).send({ mobile: "12345" }).expect(400);
    const right = fresh();
    expect((await phone.put(`${FORM}/mobile`).send({ mobile: right }).expect(200)).body).toMatchObject({ mobile: right, details: { whatsapp: right } });
    await login(visitor(), mobile).expect(403);
    await login(visitor(), right).expect(201);
    expect((await review(id)).checks.find(({ title }) => title === "Mobile number")).toMatchObject({ ok: false });
    // Corrected by whoever added them: the phone with the wrong number is signed out.
    await distributor.put(`${NETWORK}/${id}/form/mobile`).send({ mobile: fresh() }).expect(200);
    await phone.get(FORM).expect(401);
  });
});

describe("Submitting and the OTP", { timeout: 20_000 }, () => {
  it("isn't taken with something missing, and says which step", async () => {
    const { mobile, id } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    const missing = async (step: number, key: string) => expect((await submit(phone).expect(422)).body.error).toMatchObject({ code: "ONBOARDING_INCOMPLETE", details: { step, problems: { [key]: expect.any(String) } } });
    await missing(0, "name");
    await fill(phone, FORM, { ifsc: "HDFC0666666" }, []);
    await missing(1, "shop");
    for (const kind of NEEDED) await phone.put(`${FORM}/photos/${kind}`).set("Content-Type", "image/jpeg").send(jpeg()).expect(200);
    await missing(3, "ifsc"); // there is no such IFSC
    await phone.put(FORM).send({ ifsc: "HDFC0000146", accountAgain: "111111111" }).expect(200);
    await missing(3, "accountAgain");
    expect((await phone.post(`${FORM}/submit`).send({}).expect(400)).body.error.message).toBe("Tick the box to go on");
    expect((await row(id)).status).toBe("DRAFT");
  });

  it("carries on when the IFSC website doesn't answer, and marks it for the Super Admin", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    const { id } = await waiting({ ifsc: "HDFC0888888" });
    expect((await review(id)).checks.find(({ title }) => title === "IFSC")).toMatchObject({ ok: false });
  });

  it("saves everything before the OTP, which can come later by signing in", async () => {
    const { mobile, id } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    await fill(phone);
    expect((await submit(phone).expect(200)).body).toMatchObject({ status: "OTP_PENDING", details: { firm: "SHREE GANESH MOBILE" } });
    expect(await row(id)).toMatchObject({ consentVersion: "partner-onboarding-v1", consentAt: expect.any(Date), submittedAt: expect.any(Date) });
    // Closed now: nothing changes behind the Super Admin's back.
    expect((await phone.put(FORM).send({ account: "999999999" }).expect(409)).body.error.code).toBe("ONBOARDING_CLOSED");
    await phone.put(`${FORM}/photos/bankProof`).set("Content-Type", "image/jpeg").send(jpeg()).expect(409);
    await submit(phone).expect(409);
    const { version } = await review(id);
    expect((await staff.post(`${ADMIN}/${id}/approve`).send({ version }).expect(409)).body.error.message).toContain("First the OTP");
    await signIn(mobile);
    expect((await row(id)).status).toBe("WAITING");
  });

  it("three wrong OTPs lock it for 15 minutes, and an OTP works once", async () => {
    const { mobile, id } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    await fill(phone);
    await submit(phone).expect(200);
    const first = await phone.post(`${FORM}/otp`).expect(201);
    expect((await phone.post(`${FORM}/otp`).expect(429)).body.error.code).toBe("RESEND_TOO_SOON");
    const verify = (transactionId: string, otp: string) => phone.post(`${FORM}/otp/verify`).send({ transactionId, otp });
    expect((await verify(first.body.transactionId, "000000").expect(400)).body.error.message).toContain("2 attempts left");
    await noWait(id);
    const second = await phone.post(`${FORM}/otp`).expect(201);
    expect((await verify(first.body.transactionId, "123456").expect(410)).body.error.code).toBe("OTP_EXPIRED");
    await verify(second.body.transactionId, "000000").expect(400);
    await verify(second.body.transactionId, "000000").expect(429);
    await verify(second.body.transactionId, "123456").expect(429);
    await login(visitor(), mobile).expect(429);
    await production.partnerOnboarding.update({ where: { id }, data: { otpBlockedUntil: null } });
    await noWait(id);
    const third = await phone.post(`${FORM}/otp`).expect(201);
    const both = await Promise.all([verify(third.body.transactionId, "123456"), verify(third.body.transactionId, "123456")]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect((await row(id)).status).toBe("WAITING");
    // Someone else's OTP doesn't confirm it.
    const other = await newCsp();
    await distributor.put(`${NETWORK}/${other.id}/form`).send({ name: "Someone Else" }).expect(200);
    const theirs = await login(visitor(), other.mobile).expect(201);
    await phone.post(`${FORM}/otp/verify`).send({ transactionId: theirs.body.transactionId, otp: "123456" }).expect(400);
  });

  it("stops after five OTPs in half an hour", async () => {
    const { mobile, id } = await newCsp();
    await distributor.put(`${NETWORK}/${id}/form`).send({ name: "Ramesh Sharma" }).expect(200);
    for (let i = 0; i < 5; i += 1) { await login(visitor(), mobile).expect(201); await noWait(id); }
    expect((await login(visitor(), mobile).expect(429)).body.error.code).toBe("OTP_SEND_LIMIT");
  });

  it("filled in by someone else: always an OTP, and after submitting they no longer see it", async () => {
    const { id } = await newCsp(distributor, NETWORK, { together: true });
    const form = `${NETWORK}/${id}/form`;
    await fill(distributor, form);
    expect((await distributor.get(form).expect(200)).body.details.account).not.toBe("");
    await distributor.get(`${form}/photos/panFront`).expect(403);
    const sent = (await submit(distributor, form).expect(200)).body as OnboardingView;
    expect(sent).toMatchObject({ status: "OTP_PENDING", filledBy: "Patil Traders", photos: {}, details: { firm: "SHREE GANESH MOBILE", account: "", pan: "", address: "" } });
    expect((await confirm(distributor, form)).status).toBe("WAITING");
    expect((await review(id)).history.map(({ by, what }) => `${by}: ${what}`)).toEqual(expect.arrayContaining(["Patil Traders: Added, filling it in with them", "Patil Traders: Filled in for them, and submitted", "SHREE GANESH MOBILE: OTP confirmed"]));
  });
});

describe("The Super Admin's decision", { timeout: 20_000 }, () => {
  it("approves: only now there is a partner, with a QR code, who can sign in", async () => {
    const { mobile, id, client } = await waiting();
    const { version, checks, photos, history } = await review(id);
    expect(checks.filter(({ ok }) => !ok)).toEqual([]);
    expect(Object.keys(photos).sort()).toEqual([...NEEDED].sort());
    expect(history.map(({ what }) => what)).toEqual(["OTP confirmed", "Submitted from their own phone", "Added"]);
    await staff.get(`${ADMIN}/${id}/form/photos/panFront`).expect(200).expect("Content-Type", /image\/jpeg/);
    expect(await audit.auditLog.count({ where: { eventType: "ONBOARDING_PHOTO_VIEWED", metadata: { path: "$.onboardingId", equals: id } } })).toBe(1);
    const { agentId } = (await staff.post(`${ADMIN}/${id}/approve`).send({ version }).expect(200)).body;
    expect(await production.agent.findUniqueOrThrow({ where: { id: agentId }, include: { qrCodes: true } })).toMatchObject({ name: "SHREE GANESH MOBILE", kind: "MERCHANT", parentId: ids.d, active: true, qrCodes: [{ isDefault: true }] });
    await staff.post(`${ADMIN}/${id}/approve`).send({ version: version + 2 }).expect(409);
    await client.get(FORM).expect(401);
    expect((await signIn(mobile)).body).toMatchObject({ kind: "MERCHANT", name: "SHREE GANESH MOBILE" });
    expect((await rows(staff, ADMIN)).map((one) => one.id)).not.toContain(id);
    const listed = async (one: Client, path: string) => (await one.get(path).expect(200)).body.agents.find((agent: { id: string }) => agent.id === agentId);
    expect(await listed(staff, "/api/v1/admin/agents")).toMatchObject({ person: "RAMESH SURESH SHARMA", city: "THANE", onboardingId: id });
    expect(await listed(distributor, "/api/v1/merchant/network")).not.toHaveProperty("onboardingId");
    // Their documents stay: deleting them as a partner archives them instead, and they can be onboarded again.
    await staff.delete(`/api/v1/admin/agents/${agentId}`).expect(204);
    expect(await production.agent.findUniqueOrThrow({ where: { id: agentId } })).toMatchObject({ archivedAt: expect.any(Date) });
    const again = await waiting({}, (async () => ({ mobile, id: (await add(staff, ADMIN, { kind: "MERCHANT", mobile, parentId: ids.d })).id as string }))());
    expect((await staff.post(`${ADMIN}/${again.id}/approve`).send({ version: (await review(again.id)).version }).expect(200)).body.agentId).toBe(agentId);
  });

  it("doesn't approve what has changed since it was opened, and only once", async () => {
    const { id } = await waiting();
    const { version } = await review(id);
    await staff.put(`${ADMIN}/${id}/placement`).send({ version, kind: "MERCHANT", parentId: ids.rivalD }).expect(200);
    expect((await staff.post(`${ADMIN}/${id}/approve`).send({ version }).expect(409)).body.error.code).toBe("ONBOARDING_CHANGED");
    const now = (await review(id)).version;
    const both = await Promise.all([1, 2].map(() => staff.post(`${ADMIN}/${id}/approve`).send({ version: now })));
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await production.agent.count({ where: { mobileHash: (await row(id)).mobileHash } })).toBe(1);
  });

  it("a wrong level or person above has to be settled first, and the level can change", async () => {
    const { id } = await waiting({ placement: "WRONG", placementNote: "I am a distributor under Mehta" });
    const { version, checks } = await review(id);
    expect(checks.find(({ title }) => title.startsWith("Level"))).toMatchObject({ ok: false, text: expect.stringContaining("I AM A DISTRIBUTOR UNDER MEHTA") });
    expect((await staff.post(`${ADMIN}/${id}/approve`).send({ version }).expect(422)).body.error.code).toBe("PLACE_OPEN");
    await staff.put(`${ADMIN}/${id}/placement`).send({ version, kind: "DISTRIBUTOR", parentId: ids.d }).expect(422);
    await staff.put(`${ADMIN}/${id}/placement`).send({ version, kind: "DISTRIBUTOR", parentId: null }).expect(422);
    const moved = (await staff.put(`${ADMIN}/${id}/placement`).send({ version, kind: "DISTRIBUTOR", parentId: ids.sd }).expect(200)).body as OnboardingReview;
    expect(moved).toMatchObject({ kind: "DISTRIBUTOR", details: { placement: "RIGHT", placementNote: "", firm: "SHREE GANESH MOBILE" }, above: [{ name: "Mehta Enterprises" }] });
    expect(moved.history[0]).toMatchObject({ by: "Super Admin", what: "Level changed from CSP to distributor, under Mehta Enterprises" });
    const { agentId } = (await staff.post(`${ADMIN}/${id}/approve`).send({ version: moved.version }).expect(200)).body;
    expect(await production.agent.findUniqueOrThrow({ where: { id: agentId }, include: { qrCodes: true } })).toMatchObject({ kind: "DISTRIBUTOR", parentId: ids.sd, qrCodes: [] });
  });

  it("an agent needs no firm, and after the approval has a CSP's dashboard under their own name", async () => {
    const mobile = fresh();
    const { id, client } = await waiting({ firm: "" }, (async () => ({ mobile, id: (await add(staff, ADMIN, { kind: "AGENT", mobile })).id as string }))());
    const { version, checks, above } = await review(id);
    expect(above).toEqual([]);
    expect(checks.filter(({ ok }) => !ok)).toEqual([]);
    expect(checks.map(({ title }) => title)).toContain("Work location");
    const { agentId } = (await staff.post(`${ADMIN}/${id}/approve`).send({ version }).expect(200)).body;
    expect(await production.agent.findUniqueOrThrow({ where: { id: agentId }, include: { qrCodes: true } })).toMatchObject({ name: "RAMESH SURESH SHARMA", kind: "AGENT", parentId: null, active: true, qrCodes: [{ isDefault: true }] });
    await client.get(FORM).expect(401);
    const agent = await signIn(mobile);
    expect(agent.body).toMatchObject({ kind: "AGENT", name: "RAMESH SURESH SHARMA" });
    const { qrCodes } = (await agent.client.get("/api/v1/merchant/performance").expect(200)).body;
    expect((await agent.client.get(`/api/v1/merchant/pamphlets/${qrCodes[0].id}/qr`).expect(200)).body).toMatchObject({ mobile, contact: null });
    await agent.client.get("/api/v1/merchant/report?file=excel").expect(200);
    await agent.client.put("/api/v1/merchant/contact").send({ publicPhone: "9876543210" }).expect(403); // their own number is on their posters
    await agent.client.get("/api/v1/merchant/network").expect(403);
  });

  it("an agent who turns out to be a CSP needs a firm name first, and the other way round their own name is used", async () => {
    const added = async () => { const mobile = fresh(); return { mobile, id: (await add(staff, ADMIN, { kind: "AGENT", mobile })).id as string }; };
    const { id, client } = await waiting({ firm: "" }, added());
    const place = async (one: string, kind: string, parentId: string | null, status = 200) => (await staff.put(`${ADMIN}/${one}/placement`).send({ version: (await review(one)).version, kind, parentId }).expect(status)).body;
    const approve = async (one: string, status = 200) => (await staff.post(`${ADMIN}/${one}/approve`).send({ version: (await review(one)).version }).expect(status)).body;
    const moved = await place(id, "MERCHANT", ids.d) as OnboardingReview;
    expect(moved.history[0]).toMatchObject({ what: "Level changed from agent to CSP, under Patil Traders" });
    expect(moved.checks.find(({ title }) => title === "Firm name")).toMatchObject({ ok: false });
    expect((await approve(id, 422)).error).toMatchObject({ code: "FIRM_MISSING", message: "A CSP needs a firm name first" });
    await staff.post(`${ADMIN}/${id}/send-back`).send({ version: moved.version, step: 0, reason: "Please add the name of your shop." }).expect(204);
    expect((await submit(client).expect(422)).body.error).toMatchObject({ details: { step: 0, problems: { firm: "Enter the firm name" } } });
    await client.put(FORM).send({ firm: "Sharma Stores" }).expect(200);
    await submit(client).expect(200);
    const partner = async (agentId: string) => production.agent.findUniqueOrThrow({ where: { id: agentId } });
    expect(await partner((await approve(id)).agentId)).toMatchObject({ kind: "MERCHANT", parentId: ids.d, name: "SHARMA STORES" });

    const shop = await waiting({ firm: "Kept For Later" });
    await place(shop.id, "AGENT", ids.d, 422);
    expect(await place(shop.id, "AGENT", null)).toMatchObject({ kind: "AGENT", above: [] });
    expect(await partner((await approve(shop.id)).agentId)).toMatchObject({ kind: "AGENT", parentId: null, name: "RAMESH SURESH SHARMA" });
  });

  it("sends back with a reason; the partner fixes it without a new OTP, someone else with one", async () => {
    const { id, client } = await waiting();
    const back = async (reason: string) => staff.post(`${ADMIN}/${id}/send-back`).send({ version: (await review(id)).version, step: 3, reason });
    expect((await back("x")).status).toBe(400);
    expect((await back("The passbook photo is blurred.")).status).toBe(204);
    expect((await client.get(FORM).expect(200)).body).toMatchObject({ status: "SENT_BACK", sentBack: { step: 3, reason: "The passbook photo is blurred." } });
    expect((await rows(distributor)).find((one) => one.id === id)).toMatchObject({ status: "SENT_BACK", sentBack: "The passbook photo is blurred." });
    await client.put(`${FORM}/photos/bankProof`).set("Content-Type", "image/jpeg").send(jpeg()).expect(200);
    expect((await submit(client).expect(200)).body).toMatchObject({ status: "WAITING", sentBack: null });
    expect((await back("The passbook photo is still blurred.")).status).toBe(204);
    await distributor.put(`${NETWORK}/${id}/form/photos/bankProof`).set("Content-Type", "image/jpeg").send(jpeg()).expect(200);
    expect((await submit(distributor, `${NETWORK}/${id}/form`).expect(200)).body.status).toBe("OTP_PENDING");
    // Confirmed once, so the number can't be exchanged for another one.
    await distributor.put(`${NETWORK}/${id}/form/mobile`).send({ mobile: fresh() }).expect(409);
  });

  it("the Super Admin edits a submitted form, which nobody else can, and the history says what was changed", async () => {
    const account = "700100200300";
    const { id, client } = await waiting({ account, accountAgain: account });
    const at = `${ADMIN}/${id}/form`;
    const { version } = await review(id);
    await client.put(FORM).send({ name: "Someone Else" }).expect(409);
    await distributor.put(`${NETWORK}/${id}/form`).send({ name: "Someone Else" }).expect(409);
    await staff.put(at).send({ name: "Ramesh Sureshbhai Sharma", firm: "Ganesh Telecom", address: "Room 4, Sai Plaza, Gokhale Road" }).expect(200);
    expect(await review(id)).toMatchObject({ status: "WAITING", filledBy: null, details: { name: "RAMESH SURESHBHAI SHARMA", firm: "GANESH TELECOM" } });
    expect((await review(id)).history[0]).toMatchObject({ by: "Super Admin", what: "Changed: Name, Firm name" });
    expect((await staff.post(`${ADMIN}/${id}/approve`).send({ version }).expect(409)).body.error.code).toBe("ONBOARDING_CHANGED"); // looked at before the change
    // What was right can't be broken by it, and the level has its own window.
    expect((await staff.put(at).send({ account: "12" }).expect(422)).body.error).toMatchObject({ code: "ONBOARDING_INCOMPLETE", message: "Enter the account number, 9 to 18 digits" });
    await staff.put(at).send({ name: "" }).expect(422);
    await staff.put(at).send({ placement: "WRONG", placementNote: "no" }).expect(200);
    expect(await review(id)).toMatchObject({ details: { placement: "RIGHT", placementNote: "", name: "RAMESH SURESHBHAI SHARMA", account } });
    // Photos: a new one takes the place of the old one, and only those that aren't needed can go.
    expect((await staff.delete(`${at}/photos/panFront`).expect(422)).body.error.code).toBe("PHOTO_NEEDED");
    await staff.put(`${at}/photos/panFront`).set("Content-Type", "image/jpeg").send(jpeg(7000)).expect(200);
    await staff.put(`${at}/photos/other1`).set("Content-Type", "image/jpeg").send(jpeg()).expect(200);
    await staff.delete(`${at}/photos/other1`).expect(200);
    const now = await review(id);
    expect(now.photos).toMatchObject({ panFront: { bytes: 7004 } });
    expect(now.photos.other1).toBeUndefined();
    expect(now.history.slice(0, 3).map(({ what }) => what.split(":")[0])).toEqual(["Photo removed", "New photo", "New photo"]);
    expect((await staff.post(`${at}/submit`).send({ consent: true }).expect(409)).body.error.code).toBe("ONBOARDING_CLOSED");
    // Approved: still the Super Admin only, and the dashboards show the new name.
    const { agentId } = (await staff.post(`${ADMIN}/${id}/approve`).send({ version: now.version }).expect(200)).body;
    expect(await production.agent.findUniqueOrThrow({ where: { id: agentId } })).toMatchObject({ name: "GANESH TELECOM" });
    await staff.put(at).send({ firm: "Ganesh Mobile World", account: "998877665544", accountAgain: "998877665544" }).expect(200);
    expect(await production.agent.findUniqueOrThrow({ where: { id: agentId } })).toMatchObject({ name: "GANESH MOBILE WORLD", active: true });
    expect((await review(id)).history[0]).toMatchObject({ what: "Changed: Firm name, Account number" });
    await distributor.put(`${NETWORK}/${id}/form`).send({ firm: "Mine" }).expect(409);
    expect((await staff.put(`${at}/mobile`).send({ mobile: fresh() }).expect(409)).body.error.code).toBe("NUMBER_CONFIRMED");
  });

  it("the Super Admin corrects a number that was confirmed: the new one needs an OTP before the approval", async () => {
    const { id, mobile } = await waiting();
    const right = fresh();
    expect((await staff.put(`${ADMIN}/${id}/form/mobile`).send({ mobile: right }).expect(200)).body).toMatchObject({ status: "OTP_PENDING", mobile: right, mobileConfirmed: false });
    expect((await review(id)).history[0]).toMatchObject({ by: "Super Admin", what: `Mobile number corrected from the one ending ${mobile.slice(-4)}. The new one needs an OTP` });
    expect((await staff.post(`${ADMIN}/${id}/approve`).send({ version: (await review(id)).version }).expect(409)).body.error.code).toBe("NOT_WAITING");
    await login(visitor(), mobile).expect(403);
    await noWait(id);
    expect((await signIn(right)).body).toEqual({ onboarding: true });
    expect(await review(id)).toMatchObject({ status: "WAITING", mobileConfirmed: true });
  });

  it("marks what doesn't fit: the same PAN and account, a PAN of someone else, a PIN code and a shop far away", async () => {
    const shared = { pan: pan(), account: "777788889999", accountAgain: "777788889999" };
    await waiting({ ...shared, firm: "First Shop" });
    const { mobile, id } = await newCsp();
    const phone = visitor();
    await login(phone, mobile);
    await fill(phone, FORM, { ...shared, name: "Imran Khan", pin: "400109", place: { lat: 28.6, lng: 77.2, accuracy: 400, at: new Date().toISOString() } });
    expect((await phone.get(FORM)).body).toMatchObject({ panUsed: true, accountUsed: true, pinLookup: "MISSING" });
    await submit(phone).expect(200);
    await confirm(phone);
    const { checks } = await review(id);
    const wrong = Object.fromEntries(checks.filter(({ ok }) => !ok).map(({ title, text }) => [title, text]));
    expect(Object.keys(wrong).sort()).toEqual(["Bank account", "Name", "PAN", "PIN code", "Shop location"]);
    expect(wrong.PAN).toBe("Already used by FIRST SHOP");
    expect((await rows(staff, ADMIN)).find((one) => one.id === id)).toMatchObject({ status: "WAITING", toLookAt: 5 });
    expect((await rows(distributor)).find((one) => one.id === id)).toMatchObject({ toLookAt: 0 });
  });

  it("the Super Admin downloads everyone's details and photos as one Excel file, and nobody else can", async () => {
    const report = async () => {
      const { body } = await staff.get(`${ADMIN}/report`).buffer(true).parse((res, done) => { const parts: Buffer[] = []; res.on("data", (part: Buffer) => parts.push(part)).on("end", () => done(null, Buffer.concat(parts))); })
        .expect(200).expect("Content-Disposition", /relive-onboarding\.xlsx/).expect("Cache-Control", "no-store");
      const [details, photos] = await readXlsxFile(body as Buffer);
      // By heading, as a partner is called in the file.
      const of = (tab: typeof details, mobile: string) => { const line = tab!.data.find((cells) => cells.includes(`${mobile.slice(0, 5)} ${mobile.slice(5)}`)); return line && Object.fromEntries(tab!.data[0]!.map((title, index) => [title, line[index]])); };
      return { file: unzipSync(body as Buffer), details: (mobile: string) => of(details, mobile), photos: (mobile: string) => of(photos, mobile) };
    };
    // A real picture's first bytes, as the size is read from them: 1200 wide, 1600 high.
    const real = () => Buffer.concat([Buffer.from("ffd8ffe000104a46494600010100000100010000ffc0000b0804b0064003", "hex"), randomBytes(4000)]);
    const own = pan();
    const { mobile, id, client } = await waiting({ pan: own, account: "00123456789012", accountAgain: "00123456789012" });
    const form = `${ADMIN}/${id}/form`;
    const taken = real();
    await staff.put(`${form}/photos/panFront`).set("Content-Type", "image/jpeg").send(taken).expect(200);
    await staff.put(`${form}/photos/other1`).set("Content-Type", "image/jpeg").send(real()).expect(200);
    const { version } = await review(id);
    await staff.post(`${ADMIN}/${id}/approve`).send({ version }).expect(200);
    const unfinished = await newCsp();
    await staff.put(`${ADMIN}/${unfinished.id}/form`).send({ name: "Asha Patil" }).expect(200);
    await staff.put(`${ADMIN}/${unfinished.id}/form/photos/shop`).set("Content-Type", "image/jpeg").send(real()).expect(200);
    const empty = await newCsp();

    const made = await report();
    expect(made.details(mobile)).toMatchObject({
      Partner: "SHREE GANESH MOBILE", Type: "CSP", Onboarding: "Approved", "Works under": "Patil Traders", "Full name": "RAMESH SURESH SHARMA", WhatsApp: "98765 43210", Email: "RAMESH@EXAMPLE.COM",
      "PIN code": "400601", "City or village": "THANE", "Shop or work address": "SHOP 12, SAI PLAZA, GOKHALE ROAD", "Location (coordinates)": "19.195, 72.979",
      "Aadhaar, last 4 digits": "7058", PAN: own, Bank: "HDFC BANK", IFSC: "HDFC0000146", "Account number": "00123456789012", Photos: "All 7 added", "Approved on": expect.any(Date), "Filled in by": "Themselves",
    });
    expect(made.details(unfinished.mobile)).toMatchObject({ Partner: "ASHA PATIL", Onboarding: "Not finished", Photos: "1 added, 5 missing", "Approved on": null });
    expect(made.details(empty.mobile)).toMatchObject({ Partner: "No name yet", Photos: "0 added, 6 missing" });
    const sheetAdded = await production.agent.findUniqueOrThrow({ where: { id: ids.d }, select: { mobileEncrypted: true } });
    expect(made.details(decrypt(sheetAdded.mobileEncrypted))).toMatchObject({ Partner: "Patil Traders", Type: "Distributor", Onboarding: "Added without the form", "Works under": "Mehta Enterprises", PAN: null, Photos: "None", "Added on": expect.any(Date) });

    // The photo is in the file as it was sent. What isn't a real picture, or is missing, is said in its cell.
    const pictures = Object.entries(made.file).filter(([path]) => path.startsWith("xl/media/")).map(([, one]) => Buffer.from(one));
    expect(pictures.some((one) => one.equals(taken))).toBe(true);
    expect(made.photos(mobile)).toMatchObject({ "PAN front": null, "Other document 1": null, "Other document 2": null });
    expect(made.photos(unfinished.mobile)).toMatchObject({ "Shop selfie": null, "PAN front": "Not added", "Other document 1": null });
    expect(made.photos(empty.mobile)).toBeUndefined();
    // One that was saved with another key doesn't stop the rest.
    await production.partnerOnboardingPhoto.updateMany({ where: { onboardingId: id, kind: "panFront" }, data: { content: randomBytes(300) } });
    const later = await report();
    expect(later.photos(mobile)).toMatchObject({ "PAN front": "This photo can't be opened" });
    expect(Object.keys(later.file).filter((path) => path.startsWith("xl/media/"))).toHaveLength(pictures.length - 1);

    for (const other of [distributor, boss]) await other.get(`${NETWORK}/report`).expect(403);
    for (const other of [distributor, boss, client, visitor()]) await other.get(`${ADMIN}/report`).expect(401);
    await visitor().get(`${NETWORK}/report`).expect(401);
    expect(await audit.auditLog.findFirstOrThrow({ where: { eventType: "ONBOARDING_REPORT_DOWNLOADED" }, orderBy: { createdAt: "desc" } })).toMatchObject({ metadata: { by: "ADMIN", partners: expect.any(Number), photos: expect.any(Number) } });
  });

  it("the database itself refuses an approval without the OTP or without a partner", async () => {
    const { id } = await newCsp();
    await expect(production.partnerOnboarding.update({ where: { id }, data: { status: "WAITING" } })).rejects.toThrow();
    await expect(production.partnerOnboarding.update({ where: { id }, data: { status: "APPROVED", mobileConfirmedAt: new Date() } })).rejects.toThrow();
    await staff.get(`${ADMIN}/${randomUUID()}`).expect(404);
    await staff.get(`${ADMIN}/not-an-id`).expect(400);
  });
});

describe("The auto-fill", { timeout: 20_000 }, () => { // the first look-up reads the whole list
  const get = async (path: string, status = 200) => (await request(server).get(`/api/v1/public/directories/${path}`).expect(status)).body;
  it("PIN code to place, and place to PIN code", async () => {
    expect(await get("pincode/410209")).toMatchObject({ lookup: "FOUND", state: "MAHARASHTRA", district: "RAIGAD", places: [{ name: "KAMOTHE" }] });
    expect(await get("pincode/400109")).toMatchObject({ lookup: "MISSING", state: "MAHARASHTRA", places: [] });
    await get("pincode/000000", 400);
    expect((await get("districts?state=GOA")).districts).toEqual(["NORTH GOA", "SOUTH GOA"]);
    expect((await get("places?state=MAHARASHTRA&district=PUNE")).places).toEqual(expect.arrayContaining([{ name: "DHAYARI", taluka: "HAVELI", pin: "411041" }]));
  });
  it("IFSC to branch, and branch to IFSC", async () => {
    expect(await get("ifsc/HDFC0000146")).toMatchObject({ lookup: "FOUND", branch: { bank: "HDFC BANK", bankType: "PRIVATE SECTOR BANK", branch: "MUMBAI - THANE WEST", state: "MAHARASHTRA" } });
    expect(await get("ifsc/HDFC0777777")).toEqual({ lookup: "MISSING", branch: null });
    const { total, list } = await get("branches?bank=STATE+BANK+OF+INDIA&state=MAHARASHTRA&q=panvel");
    expect(total).toBeGreaterThan(1);
    expect(list).toEqual(expect.arrayContaining([expect.objectContaining({ ifsc: "SBIN0000448" })]));
  });
});
