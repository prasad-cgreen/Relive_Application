import { createHmac } from "node:crypto";
import { isManager, refersCustomers, type PartnerKind } from "@relive/shared";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { production } from "../database/clients.js";
import { hashToken, secureEqual } from "../lib/crypto.js";
import { HttpError } from "../lib/errors.js";
import { activeAdmin, type CompanyAdmin } from "../services/company-admin.js";
import type { Manager } from "../services/hierarchy.js";

declare global {
  namespace Express { interface Request { userId?: string; partnerId?: string; manager?: Manager; requestId?: string } }
}

export const SESSION_COOKIE = "relive_session";

/** The live (unrevoked, unexpired) session behind the request's cookie, or null. */
export async function findSession(req: Request) {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (!token) return null;
  const session = await production.session.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!session?.userId || session.revokedAt || session.expiresAt <= new Date()) return null;
  // Local dev: each `npm run dev` starts signed out (sessions from earlier runs don't count). Never in production.
  if (env.NODE_ENV === "development" && env.RELIVE_DEV_RUN_STARTED_AT && session.createdAt.getTime() < env.RELIVE_DEV_RUN_STARTED_AT) return null;
  return { ...session, userId: session.userId };
}

// Super Admin (the admin page): the super admins in CGreen's staff table, with their alias and password from there
// (services/company-admin.ts). The sign-in cookie is "<expiry>.<their id>.<signature>"; the signature covers the stored
// password hash (it is never in the cookie itself), so a new password signs them out.
export const ADMIN_COOKIE = "relive_admin";
export const ADMIN_TTL_MS = 8 * 60 * 60_000;
export const adminToken = (expiresAt: number, { id, password }: Pick<CompanyAdmin, "id" | "password">) =>
  `${expiresAt}.${id}.${createHmac("sha256", env.SESSION_SECRET).update(`admin:${expiresAt}:${id}:${password}`).digest("base64url")}`;

export async function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = String(req.cookies?.[ADMIN_COOKIE] ?? "");
    const [expiry, id] = token.split(".");
    const expiresAt = Number(expiry);
    const admin = id && expiresAt > Date.now() ? await activeAdmin(id) : undefined;
    if (!admin || !secureEqual(token, adminToken(expiresAt, admin))) throw new HttpError(401, "ADMIN_AUTH_REQUIRED", "Please sign in as Super Admin");
    req.manager = null; // manages everyone
    next();
  } catch (error) { next(error); }
}

// Partners who sign in: CSPs and agents (/merchant), super distributors and distributors (/network). Their own sessions
// (sessions.partner_id) and cookie, sent only to /api/v1/merchant, so a partner who is also a customer is signed in to each
// independently.
export const MERCHANT_COOKIE = "relive_merchant";

/** Who may sign in at /merchant/login: every partner, while active and not archived. */
export const canSignIn = (partner: { active: boolean; archivedAt: Date | null }) => partner.active && !partner.archivedAt;

/**
 * The live partner session behind the request's cookie, with its partner, or null. Checked on every request, so
 * deactivating or archiving a partner ends their sessions at once.
 */
export async function findPartnerSession(req: Request) {
  const token = req.cookies?.[MERCHANT_COOKIE] as string | undefined;
  if (!token) return null;
  const session = await production.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { partner: { select: { name: true, mobileLast4: true, publicPhone: true, kind: true, active: true, archivedAt: true } } },
  });
  if (!session?.partnerId || !session.partner || session.revokedAt || session.expiresAt <= new Date()) return null;
  return canSignIn(session.partner) ? { ...session, partnerId: session.partnerId, partner: session.partner } : null;
}

async function partnerSession(req: Request) {
  const session = await findPartnerSession(req);
  if (!session) throw new HttpError(401, "MERCHANT_AUTH_REQUIRED", "Please sign in to continue");
  return session;
}
const wrongLevel = () => new HttpError(403, "WRONG_PARTNER_LEVEL", "This isn't available for your account");

/** Anyone signed in at /merchant/login. */
export async function requirePartner(req: Request, _res: Response, next: NextFunction) {
  try {
    req.partnerId = (await partnerSession(req)).partnerId;
    next();
  } catch (error) { next(error); }
}

/** A signed-in CSP or agent: those who bring in customers themselves. */
export async function requireMerchant(req: Request, _res: Response, next: NextFunction) {
  try {
    const { partnerId, partner } = await partnerSession(req);
    if (!refersCustomers(partner.kind)) throw wrongLevel();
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
