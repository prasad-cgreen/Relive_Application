// Help tickets: partners ask, the Super Admin answers, and nobody else can read them (docs/partner-hierarchy.md).
// Writes to DATABASE_URL: staging only (npm test).
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "./app.js";
import { audit, production } from "./database/clients.js";
import { hashMobile } from "./lib/crypto.js";
import { setAdminPassword } from "./middleware/auth.js";

// Numbers used only here.
const [superMobile, distributorMobile, cspMobile, otherMobile] = ["9123457900", "9123457901", "9123457902", "9123457903"] as const;
const numbers = [superMobile, distributorMobile, cspMobile, otherMobile];
type Client = ReturnType<typeof request.agent>;
type Ticket = { id: string; number: number; topic: string; status: string; unread: boolean; messages: { fromRelive: boolean; body: string }[]; partner?: { name: string; kind: string; mobile: string; under: string | null } };
const MINE = "/api/v1/merchant/tickets";
const ALL = "/api/v1/admin/tickets";
let original: { id: number; password: string; updatedAt: Date } | null;
let staff: Client, boss: Client, distributor: Client, csp: Client, other: Client;

async function cleanUp() {
  const mobileHash = { in: numbers.map(hashMobile) };
  await production.partnerTicket.deleteMany({ where: { partner: { mobileHash } } });
  for (const kind of ["MERCHANT", "DISTRIBUTOR", "SUPER_DISTRIBUTOR"] as const) await production.agent.deleteMany({ where: { mobileHash, kind } });
}

async function signIn(mobile: string) {
  const client = request.agent(app);
  const otp = await client.post("/api/v1/merchant/auth/request-otp").send({ mobile }).expect(201);
  await client.post("/api/v1/merchant/auth/verify-otp").send({ transactionId: otp.body.transactionId, otp: "123456" }).expect(200);
  return client;
}

const ticketsOf = async (client: Client, path = MINE) => (await client.get(path).expect(200)).body.tickets as Ticket[];
const raise = async (client: Client, message = "When is my commission paid?", topic = "COMMISSION") => (await client.post(MINE).send({ topic, message }).expect(201)).body as Ticket;
const forStaff = async (id: string) => (await ticketsOf(staff, ALL)).find((ticket) => ticket.id === id)!;

beforeAll(async () => {
  await cleanUp();
  original = await production.adminPassword.findUnique({ where: { id: 1 } });
  await setAdminPassword("test-admin-password");
  staff = request.agent(app);
  await staff.post("/api/v1/admin/login").send({ password: "test-admin-password" }).expect(204);
  const rows = [
    { row: 2, name: "Ticket Super", mobile: superMobile, level: "Super Distributor" },
    { row: 3, name: "Ticket Distributor", mobile: distributorMobile, level: "Distributor", under: superMobile },
    { row: 4, name: "Ticket CSP", mobile: cspMobile, level: "CSP", under: distributorMobile },
    { row: 5, name: "Ticket Other", mobile: otherMobile, level: "CSP" },
  ];
  expect((await staff.post("/api/v1/admin/agents/import").send({ rows, kind: "MERCHANT" }).expect(200)).body).toMatchObject({ added: 4, errors: [] });
  [boss, distributor, csp, other] = await Promise.all([signIn(superMobile), signIn(distributorMobile), signIn(cspMobile), signIn(otherMobile)]);
}, 60_000);

afterAll(async () => {
  await cleanUp();
  await production.adminPassword.deleteMany();
  if (original) await production.adminPassword.create({ data: original });
  await Promise.all([production.$disconnect(), audit.$disconnect()]);
});

describe("Help tickets", () => {
  it("goes from the partner to Relive and back, for every level", async () => {
    for (const [client, name, kind, under] of [[boss, "Ticket Super", "SUPER_DISTRIBUTOR", null], [distributor, "Ticket Distributor", "DISTRIBUTOR", "Ticket Super"], [csp, "Ticket CSP", "MERCHANT", "Ticket Distributor"]] as const) {
      const { id } = await raise(client);
      expect(await forStaff(id)).toMatchObject({ topic: "COMMISSION", status: "OPEN", partner: { name, kind, under }, messages: [{ fromRelive: false, body: "When is my commission paid?" }] });

      await staff.post(`${ALL}/${id}/messages`).send({ message: "On the 5th." }).expect(201);
      expect((await ticketsOf(client)).find((ticket) => ticket.id === id)).toMatchObject({ status: "ANSWERED", unread: true, messages: [{ fromRelive: false }, { fromRelive: true, body: "On the 5th." }] });

      await client.post(`${MINE}/${id}/read`).expect(204);
      expect((await ticketsOf(client)).find((ticket) => ticket.id === id)).toMatchObject({ status: "ANSWERED", unread: false });
    }
    expect((await forStaff((await ticketsOf(csp))[0]!.id)).partner!.mobile).toBe(cspMobile);
  }, 60_000);

  it("is read only by the partner who asked and the Super Admin", async () => {
    const { id } = await raise(csp, "My distributor doesn't answer me", "OTHER");
    // Not by another CSP, nor by the distributor and super distributor above.
    for (const client of [other, distributor, boss]) {
      expect((await ticketsOf(client)).some((ticket) => ticket.id === id)).toBe(false);
      expect((await client.post(`${MINE}/${id}/messages`).send({ message: "Hello" }).expect(404)).body.error.code).toBe("TICKET_NOT_FOUND");
      await client.get(ALL).expect(401);
      await client.post(`${ALL}/${id}/messages`).send({ message: "Hello" }).expect(401);
      await client.post(`${ALL}/${id}/close`).expect(401);
    }
    // Someone else can't mark its answer as read either.
    await staff.post(`${ALL}/${id}/messages`).send({ message: "We'll call them." }).expect(201);
    await other.post(`${MINE}/${id}/read`).expect(204);
    expect((await ticketsOf(csp)).find((ticket) => ticket.id === id)).toMatchObject({ unread: true, messages: [{}, {}] });
    // Signed out: nothing. The Super Admin's sign-in isn't a partner's.
    for (const client of [request.agent(app), staff]) {
      await client.get(MINE).expect(401);
      await client.post(MINE).send({ topic: "OTHER", message: "Hello" }).expect(401);
    }
  }, 60_000);

  it("closes, opens again when the partner writes, and shows waiting tickets first", async () => {
    const { id } = await raise(other);
    await staff.post(`${ALL}/${id}/close`).expect(204);
    expect((await ticketsOf(other))[0]).toMatchObject({ id, status: "CLOSED" });
    expect((await csp.post(MINE).send({ topic: "QR_CODE", message: "My QR code is torn" }).expect(201)).body).toMatchObject({ status: "OPEN" });
    await other.post(`${MINE}/${id}/messages`).send({ message: "Still not paid" }).expect(201);
    expect((await ticketsOf(staff, ALL))[0]).toMatchObject({ id, status: "OPEN" }); // the newest of those waiting
    const order = (await ticketsOf(staff, ALL)).map(({ status }) => ["OPEN", "ANSWERED", "CLOSED"].indexOf(status));
    expect(order).toEqual([...order].sort());
    await staff.post(`${ALL}/00000000-0000-4000-8000-000000000000/close`).expect(404);
  }, 60_000);

  it("refuses an empty or endless message and an unknown topic", async () => {
    for (const body of [{ topic: "OTHER", message: "   " }, { topic: "OTHER", message: "x".repeat(2001) }, { topic: "WEATHER", message: "Hello" }, { message: "Hello" }]) await other.post(MINE).send(body).expect(400);
  });

  it("keeps the text out of the audit log, and the tickets when the partner is removed", async () => {
    const { id } = await raise(other, "Secret words 4471");
    const entries = (await audit.auditLog.findMany({ where: { eventType: { startsWith: "TICKET_" } }, orderBy: { createdAt: "desc" }, take: 50 })).filter((entry) => JSON.stringify(entry.metadata).includes(id));
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries)).not.toContain("4471");

    const partner = await production.agent.findUniqueOrThrow({ where: { mobileHash: hashMobile(otherMobile) } });
    await staff.delete(`/api/v1/admin/agents/${partner.id}`).expect((response) => expect(response.status).toBeLessThan(300));
    await other.get(MINE).expect(401); // removed: signed out
    expect(await forStaff(id)).toMatchObject({ messages: [{ body: "Secret words 4471" }] });
  }, 60_000);
});
