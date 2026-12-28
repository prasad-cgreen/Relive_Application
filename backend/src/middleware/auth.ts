import { createHmac } from "node:crypto";
import { isManager, type PartnerKind } from "@relive/shared";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { production } from "../database/clients.js";
import { hashToken, secureEqual } from "../lib/crypto.js";
import { HttpError } from "../lib/errors.js";
import type { Manager } from "../services/hierarchy.js";

declare global {
  namespace Express { interface Request { userId?: string; partnerId?: string; manager?: Manager; requestId?: string } }
}

export const SESSION_COOKIE = "relive_session";

/** The live (unrevoked, unexpired) session behind the request's cookie, or null. */
export async function findSession(req: Request) {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (!token) return null;
  const session = await production.userSession.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;
  // Local dev: each `npm run dev` starts signed out (sessions from earlier runs don't count). Never in production.
  if (env.NODE_ENV === "development" && env.RELIVE_DEV_RUN_STARTED_AT && session.createdAt.getTime() < env.RELIVE_DEV_RUN_STARTED_AT) return null;
  return session;
}

// Super Admin (the admin page): one shared password, stored readable in the admin_password table. The sign-in cookie is
// "<expiry>.<signature>"; the signature covers the password (it is never in the cookie itself), so changing the password
// signs everyone else out.
export const ADMIN_COOKIE = "relive_admin";
export const ADMIN_TTL_MS = 8 * 60 * 60_000;
export const adminToken = (expiresAt: number, password: string) =>
  `${expiresAt}.${createHmac("sha256", env.SESSION_SECRET).update(`admin:${expiresAt}:${password}`).digest("base64url")}`;

/** The stored admin password; none yet = the admin page is switched off. */
export async function adminPassword() {
  const row = await production.adminPassword.findUnique({ where: { id: 1 } });
  if (!row) throw new HttpError(404, "ADMIN_DISABLED", "The admin page has no password yet. A developer can set one with: npm run admin-password -w backend");
  return row.password;
}

/** Saves a new admin password (check it with adminPasswordSchema first). */
export async function setAdminPassword(password: string) {
  await production.adminPassword.upsert({ where: { id: 1 }, create: { id: 1, password }, update: { password } });
}

export async function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  try {
    const password = await adminPassword();
    const token = req.cookies?.[ADMIN_COOKIE] as string | undefined;
    const expiresAt = Number(token?.split(".")[0]);
    if (!token || !(expiresAt > Date.now()) || !secureEqual(token, adminToken(expiresAt, password))) {
      throw new HttpError(401, "ADMIN_AUTH_REQUIRED", "Please enter the admin password");
    }
    req.manager = null; // manages everyone
    next();
  } catch (error) { next(error); }
}

// Partners who sign in: CSPs (/merchant), super distributors and distributors (/network). Their own sessions
// (partner_sessions) and cookie, sent only to /api/v1/merchant, so a partner who is also a customer is signed in to each
// independently.
export const MERCHANT_COOKIE = "relive_merchant";

/** Who may sign in at /merchant/login: everyone but company agents, while active and not archived. */
export const canSignIn = (partner: { kind: PartnerKind; active: boolean; archivedAt: Date | null }) => partner.kind !== "AGENT" && partner.active && !partner.archivedAt;

/**
 * The live partner session behind the request's cookie, with its partner, or null. Checked on every request, so
 * deactivating or archiving a partner (or making them an agent) ends their sessions at once.
 */
export async function findPartnerSession(req: Request) {
  const token = req.cookies?.[MERCHANT_COOKIE] as string | undefined;
  if (!token) return null;
  const session = await production.partnerSession.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { partner: { select: { name: true, mobileLast4: true, publicPhone: true, kind: true, active: true, archivedAt: true } } },
  });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;
  return canSignIn(session.partner) ? session : null;
}

async function partnerSession(req: Request) {
  const session = await findPartnerSession(req);
  if (!session) throw new HttpError(401, "MERCHANT_AUTH_REQUIRED", "Please sign in to continue");
  return session;
}
const wrongLevel = () => new HttpError(403, "WRONG_PARTNER_LEVEL", "This isn't available for your account");

/** Anyone signed in at /merchant/login: a CSP, distributor or super distributor. */
export async function requirePartner(req: Request, _res: Response, next: NextFunction) {
  try {
    req.partnerId = (await partnerSession(req)).partnerId;
    next();
  } catch (error) { next(error); }
}

/** A signed-in CSP. */
export async function requireMerchant(req: Request, _res: Response, next: NextFunction) {
  try {
    const { partnerId, partner } = await partnerSession(req);
    if (partner.kind !== "MERCHANT") throw wrongLevel();
    req.partnerId = partnerId; // merchant data is always scoped by this, never by the URL or body
    next();
  } catch (error) { next(error); }
}

/** A signed-in super distributor or distributor. */
export async function requireDistributor(req: Request, _res: Response, next: NextFunction) {
  try {
    const { partnerId, partner } = await partnerSession(req);
    if (!isManager(partner.kind)) throw wrongLevel();
    req.manager = { id: partnerId, kind: partner.kind }; // limits every partner route to their own network
    next();
  } catch (error) { next(error); }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    if (!req.cookies?.[SESSION_COOKIE]) throw new HttpError(401, "AUTH_REQUIRED", "Please log in to continue");
    const session = await findSession(req);
    if (!session) throw new HttpError(401, "SESSION_EXPIRED", "Your session has expired. Please log in again");
    req.userId = session.userId;
    next();
  } catch (error) { next(error); }
}
