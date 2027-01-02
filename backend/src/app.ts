import { randomUUID } from "node:crypto";
import { request as httpsRequest } from "node:https";
import cors from "cors";
import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import {
  adminLoginSchema, agentImportSchema, agentSchema, bureauMobileSchema, concernSchema, contactSchema, kycSchema, manualProfileSchema, merchantLoginSchema,
  mobileSchema, pamphletSchema, panProfileSchema, parentSchema, refersCustomers, requestOtpSchema, reportRequestSchema, supportRequestSchema, ticketMessageSchema, ticketSchema,
  verifyOtpSchema,
} from "@relive/shared";
import { z, ZodError } from "zod";
import { env, onboardingOn, turnstileOn } from "./config/env.js";
import { audit, production } from "./database/clients.js";
import { savedOnce } from "./database/sql.js";
import {
  ADMIN_COOKIE, ADMIN_TTL_MS, adminToken, canSignIn, findPartnerSession, findSession, MERCHANT_COOKIE, requireAdmin, requireAuth, requireDistributor,
  requireMerchant, requirePartner, SESSION_COOKIE,
} from "./middleware/auth.js";
import { decrypt, encrypt, hashMobile, hashOtp, hashPan, hashToken, newToken, secureEqual } from "./lib/crypto.js";
import { HttpError, ProviderError, SUPPORT_EMAIL, SUPPORT_PHONE } from "./lib/errors.js";
import {
  assertSendAllowed, LOCKOUT_MS, OTP_MAX_FAILED_ATTEMPTS, OTP_RESEND_AFTER_MS, OTP_SEND_WINDOW_MS, OTP_TTL_MS, perIp, scenario, secondsUntil,
} from "./lib/requests.js";
import { toCsv, toXlsx } from "./lib/spreadsheet.js";
import { devOtp, directories, onboardings, onThisPhone, openForm, ownForm } from "./routes/onboarding.js";
import { stepForStage, trackJourney, writeAudit } from "./services/audit.js";
import { maskPanPhone, panPhoneMatches, providers, type BureauInput } from "./services/providers.js";
import { getWorkflow, lastReportRefusal } from "./services/workflow.js";
import { placeName, scansByCity } from "./services/geocode.js";
import { cspReport, networkReport, type Report } from "./services/report.js";
import { allTickets, closeTicket, emailTicket, markRead, openTicket, ticketsOf, writeMessage } from "./services/tickets.js";
import { allCustomers, customerDetails, customerPlaces, customerReportPdf } from "./services/customer.js";
import { loanReport } from "./services/loan-report.js";
import { commissionOf, importPartners, movePartner, networkOf, placeUnder, savePartner, setPartnerActive, sheetDetails } from "./services/hierarchy.js";
import {
  activeReferrer, agentQr, createPamphlet, deletePamphlet, firstTouch, linkVisit, listAgents, markOtpRequested, networkDays, partnerActivity, partnerPerformance, publicPartner, recordVisit, referralLink, removeAgent,
  scanAreas, setVisitLocation,
  resolveReferral, saveReferral, setPublicPhone,
} from "./services/referral.js";
import { confirmOtp, findOnboarding, findOnboardingOtp, onboardingByMobile, opensWithoutOtp, sendOnboardingOtp } from "./services/onboarding.js";
import { getCreditOverview } from "./services/credit-score.js";
import { getDashboardInsight } from "./services/dashboard-insight.js";
import { getHindiName } from "./services/hindi-name.js";
import { emailLead } from "./services/lead-email.js";
import { emailOnboarded } from "./services/onboarding-email.js";
import { hasVerifiedProfile, profileOf, saveProfile } from "./services/profile.js";
import { echoedRequestIdentity, extractReportIdentity, matchReportIdentity, reportListsMobile } from "./services/report-identity.js";
import { reportPdfLink, saveReportPdf } from "./services/report-pdf.js";
import { collectionsSummary } from "./services/collections.js";
import { checkAdmin } from "./services/company-admin.js";

const app = express();
app.disable("x-powered-by");
// The client IP (rate limits) comes from X-Forwarded-For only when the connection is from a private address, i.e. our
// own reverse proxy. A direct connection to the API port from the internet can't spoof it.
if (env.NODE_ENV === "production") app.set("trust proxy", "loopback, linklocal, uniquelocal");
app.use(helmet());
app.use(cors({ origin: env.FRONTEND_ORIGIN.split(",").map((v) => v.trim()), credentials: true }));
app.use(express.json({ limit: "32kb" }));
app.use(cookieParser());
app.use((req, res, next) => {
  req.requestId = req.header("x-request-id")?.slice(0, 100) || randomUUID(); // saved with each event: a longer one wouldn't fit
  res.setHeader("x-request-id", req.requestId);
  // Responses carry personal data: never let the browser or a proxy cache them (incl. back/forward cache).
  res.setHeader("Cache-Control", "no-store");
  next();
});

const authLimiter = perIp(10 * 60_000, 20);
const sensitiveLimiter = perIp(10 * 60_000, 30);

function userContext(req: Request) {
  if (!req.userId) throw new HttpError(401, "AUTH_REQUIRED", "Please log in to continue");
  return req.userId;
}

const providersInUse = { otp: env.OTP_PROVIDER, pan: env.PAN_PROVIDER, bureau: env.BUREAU_PROVIDER };
/** The server asks this every 30 seconds, so it leaves the database alone. */
app.get("/health", (_req, res) => { res.json({ status: "ok", services: { api: "ok" }, providers: providersInUse }); });
/** To check the database by hand. */
app.get("/health/database", perIp(10 * 60_000, 20), async (_req, res) => {
  await production.$queryRaw`SELECT 1`;
  res.json({ status: "ok", services: { api: "ok", database: "ok" }, providers: providersInUse });
});

// Landing page "Resolution in action": CGreen's latest payments and resolved POS, live from its collections database.
// { summary: null } = not configured or unreachable right now; the page then shows "—" placeholders.
app.get("/api/v1/public/collections", async (_req, res) => {
  try {
    res.json({ summary: await collectionsSummary() });
  } catch (error) {
    console.warn("Collection figures unavailable:", error instanceof Error ? error.message : error);
    res.json({ summary: null });
  }
});

const SESSION_TTL_MS = 8 * 60 * 60_000;
// Customer care number shown in user-facing errors. Keep in sync with frontend/lib/contact.ts.
// Same options when setting and clearing, or the browser keeps the old cookie.
const sessionCookie = () => ({ httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" });

function assertNotLocked(user: { status: string; blockedUntil: Date | null }) {
  if (user.status === "BLOCKED") throw new HttpError(403, "ACCOUNT_BLOCKED", `This account is blocked. Please contact customer care on ${SUPPORT_PHONE}`);
  if (user.blockedUntil && user.blockedUntil > new Date()) {
    throw new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many attempts. Please try again later", true, { retryAfterSeconds: secondsUntil(user.blockedUntil) });
  }
}

async function assertCanSendOtp(userId: string) {
  const [last, recentSends] = await Promise.all([
    production.otpTransaction.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } }),
    production.otpTransaction.count({ where: { userId, createdAt: { gt: new Date(Date.now() - OTP_SEND_WINDOW_MS) } } }),
  ]);
  assertSendAllowed(last, recentSends);
}

/** Sends an OTP to `mobile` (login number or an alternate bureau number). Cooldown and limits are shared per user. */
async function issueOtp(req: Request, user: { id: string }, mobile: string, purpose: "LOGIN" | "BUREAU_MOBILE") {
  await assertCanSendOtp(user.id);
  const otpStep = purpose === "LOGIN" ? "OTP" : "ALT_MOBILE";
  const transactionId = randomUUID();
  let sent: { providerRef: string | null; otp: string | null };
  try {
    sent = await providers.sendOtp(user.id, mobile, scenario(req), transactionId);
  } catch (error) {
    await trackJourney({
      userRef: user.id, eventType: "OTP_SEND_FAILED", step: otpStep, outcome: error instanceof ProviderError ? error.code : "UNKNOWN",
      requestId: req.requestId, transactionId, metadata: { purpose, mobileLast4: mobile.slice(-4) },
    });
    throw error;
  }
  const now = Date.now();
  await production.$transaction([
    // A new OTP supersedes any earlier one still pending.
    production.otpTransaction.updateMany({ where: { userId: user.id, status: "PENDING" }, data: { status: "EXPIRED" } }),
    production.otpTransaction.create({ data: {
      id: transactionId, userId: user.id, status: "PENDING", purpose,
      targetMobileEncrypted: purpose === "BUREAU_MOBILE" ? encrypt(mobile) : null,
      providerRef: sent.providerRef, otpHash: sent.otp ? hashOtp(transactionId, sent.otp) : null,
      expiresAt: new Date(now + OTP_TTL_MS), resendAfter: new Date(now + OTP_RESEND_AFTER_MS),
    }}),
  ]);
  await trackJourney({
    userRef: user.id, eventType: "OTP_SENT", step: otpStep, outcome: "SUCCESS", requestId: req.requestId, transactionId,
    metadata: { purpose, mobileLast4: mobile.slice(-4), provider: env.OTP_PROVIDER.toUpperCase() }, increment: ["otpSends"],
  });
  return {
    transactionId,
    mobileLast4: mobile.slice(-4),
    expiresInSeconds: OTP_TTL_MS / 1000,
    resendAfterSeconds: OTP_RESEND_AFTER_MS / 1000,
    // Only the fixed mock code is ever echoed back; a real OTP must reach the user only by SMS.
    ...(env.NODE_ENV !== "production" && env.OTP_PROVIDER === "mock" && { devOtp: env.OTP_MOCK_CODE }),
  };
}

/**
 * Verifies an OTP and marks it used. Wrong attempts count per user across purposes and resends;
 * 3 wrong -> 15-minute lockout. `ownerId` pins the OTP to the signed-in user for non-login purposes.
 */
async function consumeOtp(req: Request, data: { transactionId: string; otp: string }, purpose: "LOGIN" | "BUREAU_MOBILE", ownerId?: string) {
  const transaction = await production.otpTransaction.findUnique({ where: { id: data.transactionId }, include: { user: true } });
  // No user: a partner's OTP, which only works at /merchant/login.
  if (!transaction?.user || transaction.purpose !== purpose || (ownerId && transaction.userId !== ownerId)) {
    throw new HttpError(400, "OTP_TRANSACTION_NOT_FOUND", "OTP request was not found. Request a new OTP");
  }
  const userId = transaction.user.id;
  assertNotLocked(transaction.user);
  if (transaction.status === "USED") throw new HttpError(409, "OTP_ALREADY_USED", "This OTP has already been used. Request a new OTP");
  if (transaction.status === "BLOCKED") throw new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many attempts. Please try again later");
  if (transaction.status === "EXPIRED" || transaction.expiresAt <= new Date()) {
    if (transaction.status === "PENDING") await production.otpTransaction.update({ where: { id: transaction.id }, data: { status: "EXPIRED" } });
    throw new HttpError(410, "OTP_EXPIRED", "This OTP has expired. Request a new OTP", true);
  }

  // Every check takes an attempt first, in one conditional update: parallel guesses can't all get in before the lockout.
  const now = new Date();
  const notLocked = { OR: [{ blockedUntil: null }, { blockedUntil: { lte: now } }] };
  const reserved = await production.user.updateMany({
    where: { id: userId, failedOtpWindow: { lt: OTP_MAX_FAILED_ATTEMPTS }, ...notLocked }, data: { failedOtpWindow: { increment: 1 } },
  });
  if (reserved.count !== 1) {
    // Out of attempts (or locked meanwhile): make sure the 15-minute lockout is on, never a lock with no end.
    await production.user.updateMany({ where: { id: userId, ...notLocked }, data: { failedOtpWindow: 0, blockedUntil: new Date(Date.now() + LOCKOUT_MS) } });
    throw new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many incorrect attempts. Please try again in 15 minutes", false, { retryAfterSeconds: LOCKOUT_MS / 1000 });
  }

  let valid: boolean;
  // No stored hash = IndiConnect generated the OTP and checks it. Otherwise (mock, Smartping) Relive checks its own hash.
  if (transaction.otpHash === null && transaction.providerRef) {
    try {
      await providers.verifyOtp(userId, transaction.providerRef, data.otp);
      valid = true;
    } catch (error) {
      // Only a definite "wrong OTP" counts as an attempt; outages surface as 503/504 and are retryable, so the attempt is given back.
      if (!(error instanceof ProviderError && error.kind === "BUSINESS_FAILURE")) {
        await production.user.updateMany({ where: { id: userId, failedOtpWindow: { gt: 0 } }, data: { failedOtpWindow: { decrement: 1 } } });
        throw error;
      }
      valid = false;
    }
  } else {
    valid = transaction.otpHash !== null && secureEqual(transaction.otpHash, hashOtp(transaction.id, data.otp));
  }

  if (!valid) {
    // ponytail: failedOtpWindow only resets on success or lockout, add a last-failure timestamp if stale failures should expire
    const user = await production.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, failedOtpWindow: true, blockedUntil: true } });
    // Already locked counts too: a parallel request may have locked it (and reset the counter) since this one reserved.
    const locked = user.failedOtpWindow >= OTP_MAX_FAILED_ATTEMPTS || (user.blockedUntil !== null && user.blockedUntil > new Date());
    if (locked) {
      await production.$transaction([
        production.user.update({ where: { id: user.id }, data: { failedOtpWindow: 0, blockedUntil: new Date(Date.now() + LOCKOUT_MS) } }),
        production.otpTransaction.updateMany({ where: { userId: user.id, status: "PENDING" }, data: { status: "BLOCKED" } }),
      ]);
    }
    await trackJourney({
      userRef: user.id, eventType: locked ? "OTP_LOCKED" : "OTP_INVALID", step: locked && purpose === "LOGIN" ? "MOBILE" : purpose === "LOGIN" ? "OTP" : "ALT_MOBILE",
      outcome: locked ? "OTP_ATTEMPTS_EXCEEDED" : "INVALID_OTP", requestId: req.requestId, transactionId: transaction.id,
      metadata: { purpose, failedAttempts: user.failedOtpWindow }, increment: ["otpFailures"],
    });
    if (locked) throw new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many incorrect attempts. Please try again in 15 minutes", false, { retryAfterSeconds: LOCKOUT_MS / 1000 });
    const attemptsRemaining = OTP_MAX_FAILED_ATTEMPTS - user.failedOtpWindow;
    throw new HttpError(400, "INVALID_OTP", `Invalid OTP. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} left`, false, { attemptsRemaining });
  }

  // Conditional update makes the OTP single-use even under concurrent requests.
  const claimed = await production.otpTransaction.updateMany({ where: { id: transaction.id, status: "PENDING" }, data: { status: "USED", verifiedAt: new Date() } });
  if (claimed.count !== 1) throw new HttpError(409, "OTP_ALREADY_USED", "This OTP has already been used. Request a new OTP");
  await production.user.update({ where: { id: userId }, data: { failedOtpWindow: 0, blockedUntil: null } });
  return { ...transaction, userId };
}

/** POSTs a form and parses the JSON answer. `ipv4Only` skips the host's IPv6 addresses. Rejects on any network error or timeout. */
function postForm(url: string, form: URLSearchParams, timeoutMs: number, ipv4Only: boolean): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const payload = form.toString();
    const request = httpsRequest(url, {
      method: "POST",
      ...(ipv4Only && { family: 4 }),
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(payload) },
    }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => {
        try {
          resolve({ status: response.statusCode ?? 0, json: JSON.parse(text) });
        } catch {
          reject(new Error(`answered ${response.statusCode} with a non-JSON body`));
        }
      });
    });
    // One deadline for the whole exchange: DNS, connect, TLS and the answer.
    const timer = setTimeout(() => request.destroy(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
    request.on("close", () => clearTimeout(timer));
    request.on("error", reject);
    request.end(payload);
  });
}

/** Cloudflare Turnstile check, so bots cannot trigger billed OTP SMS. Skipped when off (config/env.ts, turnstileOn). */
async function assertHuman(token: string | undefined, requestId?: string) {
  if (!turnstileOn || !env.TURNSTILE_SECRET_KEY) return;
  if (!token) throw new HttpError(400, "CAPTCHA_REQUIRED", "Please wait for the security check to finish, then try again");
  // A token can be checked only once, so the retries share an idempotency key: Cloudflare then answers a
  // repeat of the same check instead of rejecting it as a duplicate.
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token, idempotency_key: randomUUID() });
  let result: { success?: boolean; "error-codes"?: string[] } | undefined;
  // The call from the server to Cloudflare has been failing about half the time in production (it normally
  // answers in well under a second). Try up to 4 times, about 8 s in total; the retries go over IPv4 only,
  // because challenges.cloudflare.com also has IPv6 addresses and a host without working IPv6 fails on those.
  const ATTEMPTS = 4;
  for (let attempt = 1; attempt <= ATTEMPTS && !result; attempt += 1) {
    try {
      const answer = await postForm("https://challenges.cloudflare.com/turnstile/v0/siteverify", body, 2_000, attempt > 1);
      if (answer.status >= 500) throw new Error(`siteverify answered ${answer.status}`);
      result = answer.json as typeof result;
    } catch (error) {
      const code = (error as { code?: string })?.code;
      console.warn(`Turnstile siteverify attempt ${attempt} failed:`, code ?? (error instanceof Error ? error.message : error));
      if (attempt < ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!result) {
    // Cloudflare could not be reached at all: let the login through instead of locking real users out. The
    // browser still had to produce a token, and the per-IP and per-number OTP limits still apply. A token
    // Cloudflare actually rejects is still blocked below.
    console.warn("Turnstile could not be reached: allowing this OTP request without the check");
    try {
      await writeAudit({ eventType: "CAPTCHA_SKIPPED", status: "CAPTCHA_UNAVAILABLE", requestId });
    } catch { /* the audit entry must never block a login */ }
    return;
  }
  if (!result.success) {
    console.warn("Turnstile rejected the token:", result["error-codes"]?.join(", ") ?? "no error code");
    throw new HttpError(400, "CAPTCHA_FAILED", "The security check failed. Please try again");
  }
}

app.post("/api/v1/auth/request-otp", authLimiter, async (req, res) => {
  const data = requestOtpSchema.parse(req.body);
  await assertHuman(data.turnstileToken, req.requestId);
  const mobileHash = hashMobile(data.mobile);
  // New numbers are allowed: the "existing user?" decision happens after OTP verification.
  const user = await savedOnce(() => production.user.upsert({
    where: { mobileHash },
    update: { mobile: data.mobile, mobileEncrypted: encrypt(data.mobile) },
    create: { mobileHash, mobile: data.mobile, mobileLast4: data.mobile.slice(-4), mobileEncrypted: encrypt(data.mobile) },
  }));
  assertNotLocked(user);

  await assertCanSendOtp(user.id);

  // The single checkbox is recorded per purpose, before the OTP leaves (consent is what authorises sending it).
  const purposes = ["LOGIN", "CREDIT_REPORT", "MARKETING"] as const;
  await production.userConsent.createMany({ data: purposes.map((purpose) => ({
    userId: user.id, purpose, version: data.consentVersion, status: "GRANTED" as const,
    ipAddress: req.ip, userAgent: req.header("user-agent"),
  }))});
  await trackJourney({
    userRef: user.id, eventType: "CONSENT_GRANTED", step: "MOBILE", outcome: "SUCCESS", requestId: req.requestId,
    metadata: { purposes: [...purposes], version: data.consentVersion, ipAddress: req.ip ?? null, userAgent: req.header("user-agent") ?? null },
    set: { mobileLast4: data.mobile.slice(-4) },
  });

  res.status(201).json(await issueOtp(req, user, data.mobile, "LOGIN"));
});

app.post("/api/v1/auth/verify-otp", authLimiter, async (req, res) => {
  const transaction = await consumeOtp(req, verifyOtpSchema.parse(req.body), "LOGIN");

  const token = newToken();
  await production.session.create({ data: { userId: transaction.userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + SESSION_TTL_MS) } });
  res.cookie(SESSION_COOKIE, token, { ...sessionCookie(), maxAge: SESSION_TTL_MS });
  const workflow = await getWorkflow(transaction.userId);
  await trackJourney({
    userRef: transaction.userId, eventType: "LOGIN", step: stepForStage(workflow.stage), outcome: "SUCCESS",
    requestId: req.requestId, transactionId: transaction.id, metadata: { stage: workflow.stage, existingUser: workflow.stage === "DASHBOARD" },
  });
  res.json(workflow);
});

// Always succeeds: an already-expired session must still be able to log out and clear its cookie.
app.post("/api/v1/auth/logout", async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  const session = await findSession(req);
  if (token) await production.session.updateMany({ where: { tokenHash: hashToken(token), userId: { not: null }, revokedAt: null }, data: { revokedAt: new Date() } });
  res.clearCookie(SESSION_COOKIE, sessionCookie());
  if (session) await writeAudit({ eventType: "LOGOUT", userRef: session.userId, status: "SUCCESS", requestId: req.requestId });
  res.status(204).end();
});

// Session check for the frontend's route guards. 200 either way, so signed-out visitors don't log errors.
app.get("/api/v1/auth/session", async (req, res) => {
  const session = await findSession(req);
  if (!session) {
    if (req.cookies?.[SESSION_COOKIE]) res.clearCookie(SESSION_COOKIE, sessionCookie()); // stale cookie
    return res.json({ authenticated: false });
  }
  const { stage } = await getWorkflow(session.userId);
  res.json({ authenticated: true, stage, expiresAt: session.expiresAt.toISOString() });
});

app.get("/api/v1/workflow", requireAuth, async (req, res) => res.json(await getWorkflow(userContext(req))));
app.get("/api/v1/credit/overview", requireAuth, async (req, res) => res.json(await getCreditOverview(userContext(req))));

// "What brings you to Relive today?" answers, sent right after login. Latest answers replace earlier ones.
app.post("/api/v1/concern", requireAuth, sensitiveLimiter, async (req, res) => {
  const userId = userContext(req);
  const { selected_concern, customer_text } = concernSchema.parse(req.body);
  await production.user.update({ where: { id: userId }, data: { concerns: selected_concern, concernTextEncrypted: customer_text ? encrypt(customer_text) : null }, select: { id: true } });
  // The options are a fixed list; the free text can hold personal details, so only its presence is logged.
  await writeAudit({ eventType: "CONCERN_SAVED", userRef: userId, status: "SUCCESS", requestId: req.requestId, metadata: { selected_concern, hasText: Boolean(customer_text) } });
  res.status(204).end();
});

// The customer's name in Hindi for the Hindi dashboard ({ name: null } without a profile). Display only.
app.get("/api/v1/profile/name-hi", requireAuth, async (req, res) => {
  res.json({ name: await getHindiName(userContext(req)) });
});

// Personalised dashboard summary (AI). { insight: null } = keep the rule-based summary (AI off, no report, or it failed).
app.get("/api/v1/credit/insight", requireAuth, async (req, res) => {
  const userId = userContext(req);
  try {
    // ?lang=hi: written in Hindi for the Hindi dashboard. Anything else: English, as before.
    const language = req.query.lang === "hi" ? "hi" : "en";
    const insight = await getDashboardInsight(userId, language, (metadata) =>
      writeAudit({ eventType: "INSIGHT_GENERATED", userRef: userId, status: "SUCCESS", requestId: req.requestId, metadata }));
    res.json({ insight });
  } catch (error) {
    // Not an error for the user: the dashboard already shows the rule-based summary.
    const cause = error instanceof Error ? error : new Error(String(error));
    console.error(cause);
    await audit.errorLog.create({ data: {
      code: "INSIGHT_FAILED", message: cause.message.slice(0, 1000), requestId: req.requestId, userRef: userId,
      metadata: { method: req.method, path: req.path, stack: cause.stack?.slice(0, 4000) ?? null },
    }}).catch(() => undefined);
    res.json({ insight: null });
  }
});

// A QR link carries the partner's id, not their number; onboarding shows who it is once the user has signed in: an
// agent's name and number (their referral code), a merchant's name only (their number is private).
app.get("/api/v1/referral/agents/:id", requireAuth, async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const agent = id.success
    ? await production.agent.findFirst({ where: { id: id.data, ...activeReferrer }, select: { kind: true, name: true, mobileEncrypted: true } })
    : null;
  if (!agent) throw new HttpError(404, "REFERRAL_QR_INACTIVE", "This QR code is no longer active. Enter a referrer's number, or leave the field blank");
  res.json(publicPartner(agent));
});

// ---- QR scans, recorded by the website in the background. They only count; they never create a referral or block a
// customer. No IP, user agent, name or number is stored; deviceId is a random id the browser keeps, for unique counts. ----

const scanLimiter = perIp(10 * 60_000, 60);
const locationLimiter = perIp(10 * 60_000, 60); // its own budget: location calls never use up the scans'
const uuid = z.string().uuid();
const visitSchema = z.object({ visitId: uuid, deviceId: uuid.optional(), partnerId: uuid, qrCodeId: uuid.optional() });
// A phone's reading, in metres of accuracy: one worse than 1 km is refused, as rounded to 100 m it would look precise.
const visitLocationSchema = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().nonnegative().max(1000) });

// The landing page opened from a QR code or link. Signed in already: linked to the customer straight away.
app.post("/api/v1/public/referral-visits", scanLimiter, async (req, res) => {
  const visit = visitSchema.parse(req.body);
  const session = await findSession(req);
  if (!(await recordVisit(visit, session?.userId))) throw new HttpError(404, "PARTNER_NOT_FOUND", "Unknown QR code");
  res.status(204).end();
});

// The scan's location, sent once the customer allows it. Only fills in a scan that has none.
app.post("/api/v1/public/referral-visits/:id/location", locationLimiter, async (req, res) => {
  const { lat, lng } = visitLocationSchema.parse(req.body);
  await setVisitLocation(uuid.parse(req.params.id), lat, lng);
  res.status(204).end();
});

app.post("/api/v1/public/referral-visits/:id/otp-requested", scanLimiter, async (req, res) => {
  await markOtpRequested(uuid.parse(req.params.id));
  res.status(204).end();
});

// Right after the customer's OTP is verified (mobile verification). Links only a scan nobody has yet.
app.post("/api/v1/referral/visits/:id/link", requireAuth, async (req, res) => {
  await linkVisit(uuid.parse(req.params.id), userContext(req));
  res.status(204).end();
});

// Who onboarding shows, locked, as "Referred by": the first-touch partner, who will be credited. touched with no
// partner: nobody will be credited, so there's no referral field to fill in either.
app.get("/api/v1/referral/first-touch", requireAuth, async (req, res) => {
  const { touched, credit } = await firstTouch(userContext(req));
  res.json({ touched, partner: credit && publicPartner(credit.partner) });
});

app.post("/api/v1/profile/manual", requireAuth, sensitiveLimiter, async (req, res) => {
  const userId = userContext(req);
  const { referral: referralInput, ...data } = manualProfileSchema.parse(req.body);
  // NSDL's answer wins over anything typed by hand: once a PAN is verified, the name and date of birth are NSDL's.
  // (The other way round still works: verifying a PAN later replaces hand-typed details.)
  if (await hasVerifiedProfile(userId)) {
    throw new HttpError(409, "PROFILE_VERIFIED", "Your name and date of birth are already verified from your PAN, so they can't be changed here");
  }
  const referral = await resolveReferral(userId, referralInput);
  const dateOfBirth = data.dateOfBirth ? new Date(data.dateOfBirth) : null; // optional
  const profile = await saveProfile(userId, { ...data, dateOfBirth, source: "MANUAL_UNVERIFIED", verified: false });
  await trackJourney({
    userRef: userId, eventType: "DETAILS_SAVED", step: "REPORT", outcome: "SUCCESS", requestId: req.requestId,
    metadata: { source: profile.source, hasEmail: Boolean(profile.email), hasDob: Boolean(profile.dateOfBirth) }, set: { identitySource: "MANUAL" },
  });
  await saveReferral(userId, referral, req.requestId);
  res.json(await getWorkflow(userId));
});

// Signup step 2: first name, last name and PAN as typed. No NSDL lookup (not billed): the PAN goes to the bureaus with
// the name and the OTP-verified mobile, and a report naming a different PAN is never shown (POST /credit/report).
app.post("/api/v1/profile/pan", requireAuth, sensitiveLimiter, async (req, res) => {
  const userId = userContext(req);
  const { referral: referralInput, pan, removePan, ...name } = panProfileSchema.parse(req.body);
  if (await hasVerifiedProfile(userId)) {
    throw new HttpError(409, "PROFILE_VERIFIED", "Your name and date of birth are already verified from your PAN, so they can't be changed here");
  }
  const referral = await resolveReferral(userId, referralInput);
  const panHash = pan ? hashPan(pan) : null;
  if (panHash) {
    const linkedElsewhere = await production.kycVerification.findFirst({ where: { panHash, status: "VERIFIED", userId: { not: userId } }, select: { id: true } });
    if (linkedElsewhere) {
      throw new HttpError(409, "PAN_ALREADY_LINKED", `This PAN is already registered with another mobile number. Log in with that number, or call customer care on ${SUPPORT_PHONE}`);
    }
  }
  // The form no longer asks for a date of birth: one typed on the old form is cleared, so it can't refuse a report
  // with nothing on screen to correct it.
  const profile = { ...name, dateOfBirth: null, source: "MANUAL_UNVERIFIED" as const, verified: false };
  await production.$transaction(async (tx) => {
    await saveProfile(userId, profile, tx);
    if (pan && panHash) {
      await tx.kycVerification.create({ data: { userId, panHash, panLast4: pan.slice(-4), panEncrypted: encrypt(pan), status: "UNVERIFIED" } });
    } else if (removePan) {
      // Asked to go on without a PAN: the one typed earlier is no longer sent to the bureaus (row kept for the audit
      // trail). PAN left blank without that: the one on file is kept, e.g. when only the name is corrected.
      await tx.kycVerification.updateMany({ where: { userId, status: "UNVERIFIED", panEncrypted: { not: null } }, data: { panEncrypted: null } });
    }
  });
  const panLast4 = pan?.slice(-4) ?? null;
  await trackJourney({
    userRef: userId, eventType: "DETAILS_SAVED", step: "REPORT", outcome: "SUCCESS", requestId: req.requestId,
    metadata: { source: "MANUAL_UNVERIFIED", panTyped: Boolean(pan), panLast4 }, set: { identitySource: "MANUAL", ...(panLast4 && { panLast4 }) },
  });
  await saveReferral(userId, referral, req.requestId);
  res.json(await getWorkflow(userId));
});

app.post("/api/v1/kyc/verify", requireAuth, sensitiveLimiter, async (req, res) => {
  const userId = userContext(req);
  const { pan, referral: referralInput } = kycSchema.parse(req.body);
  const referral = await resolveReferral(userId, referralInput); // before the billed PAN lookup
  const panHash = hashPan(pan);
  const [linkedElsewhere, recentAttempts] = await Promise.all([
    production.kycVerification.findFirst({ where: { panHash, status: "VERIFIED", userId: { not: userId } } }),
    // Billed lookups only: a PAN typed with the name (UNVERIFIED, POST /profile/pan) costs nothing.
    production.kycVerification.count({ where: { userId, status: { not: "UNVERIFIED" }, createdAt: { gt: new Date(Date.now() - DAY_MS) } } }),
  ]);
  if (linkedElsewhere) {
    throw new HttpError(409, "PAN_ALREADY_LINKED", `This PAN is already registered with another mobile number. Log in with that number, or call customer care on ${SUPPORT_PHONE}`);
  }
  if (recentAttempts >= PAN_ATTEMPTS_PER_DAY) {
    throw new HttpError(429, "PAN_ATTEMPT_LIMIT", "Too many PAN attempts today. Continue by entering your name as on PAN", false);
  }

  let details;
  try {
    details = await providers.panDetails(userId, pan, scenario(req));
  } catch (error) {
    const reason = error instanceof ProviderError ? error.code : "KYC_ERROR";
    await production.kycVerification.create({ data: { userId, panHash, panLast4: pan.slice(-4), status: "FAILED", failureReason: reason } });
    await trackJourney({
      userRef: userId, eventType: "PAN_FAILED", step: "PAN", outcome: reason, requestId: req.requestId,
      metadata: { panLast4: pan.slice(-4), provider: env.PAN_PROVIDER }, increment: ["panAttempts"],
    });
    throw error;
  }
  // The PAN record is the verified identity: it fills a new profile or replaces manual details.
  const { providerRef, email, phone, ...identity } = details;
  const user = await production.user.findUniqueOrThrow({ where: { id: userId }, select: { mobileLast4: true, mobileEncrypted: true, bureauMobileEncrypted: true } });
  // Numbers this user proved by OTP: the login number and, once verified, the alternate one.
  const ownMobiles = [user.mobileEncrypted, user.bureauMobileEncrypted].flatMap((value) => {
    try { return value ? [decrypt(value)] : []; } catch { return []; } // unreadable (key rotated): not proven
  });
  // IndiConnect masks the middle ("91XXXXXX81"): compare only the digits it shows. null = no mobile on the PAN record.
  const panMobileMatched = phone ? ownMobiles.some((mobile) => panPhoneMatches(phone, mobile)) : null;
  const panPhoneLog = { panPhone: phone ? maskPanPhone(phone) : null, panMobileMatched };
  // NSDL's answer is kept on the lookup row itself, so it survives later profile edits. On a mobile mismatch it is
  // stored for staff review only and never sent to the browser: the PAN may be someone else's.
  const fromNsdl = { nameOnPan: `${identity.firstName} ${identity.lastName}`.trim(), dobOnPan: new Date(identity.dateOfBirth) };
  // Anyone can type any PAN: unless the PAN record names a mobile this user proved by OTP, don't reveal or adopt
  // that identity (name, DOB, email); a person reviews it instead. A record with no mobile proves nothing either way.
  if (panMobileMatched !== true) {
    const reason = panMobileMatched === false ? "PAN_MOBILE_MISMATCH" : "PAN_NOT_CONFIRMED";
    await production.kycVerification.create({ data: { userId, panHash, panLast4: pan.slice(-4), ...fromNsdl, status: "MANUAL_REVIEW", providerRef, failureReason: reason } });
    await trackJourney({
      userRef: userId, eventType: reason, step: "PAN", outcome: "MANUAL_REVIEW", requestId: req.requestId,
      metadata: { panLast4: pan.slice(-4), provider: env.PAN_PROVIDER, loginMobileLast4: user.mobileLast4, ...panPhoneLog }, increment: ["panAttempts"],
    });
    throw new HttpError(409, reason, panMobileMatched === false
      ? "This PAN is registered with a different mobile number, so we couldn't verify it here. Log in with that number, or continue by entering your details"
      : "We couldn't confirm this PAN belongs to you, so it wasn't verified. Your details stay as you entered them", false);
  }
  const fields = { ...identity, dateOfBirth: new Date(identity.dateOfBirth), source: "NSDL" as const, verified: true };
  await production.$transaction(async (tx) => {
    await saveProfile(userId, { ...fields, ...(email && { email }) }, tx);
    await tx.kycVerification.create({ data: { userId, panHash, panLast4: pan.slice(-4), panEncrypted: encrypt(pan), ...fromNsdl, status: "VERIFIED", providerRef, verifiedAt: new Date() } });
  });
  await trackJourney({
    userRef: userId, eventType: "PAN_VERIFIED", step: "REPORT", outcome: "SUCCESS", requestId: req.requestId,
    // Only a PAN record naming one of this user's own mobiles gets here (panMobileMatched is true).
    metadata: { panLast4: pan.slice(-4), provider: env.PAN_PROVIDER, ...panPhoneLog },
    increment: ["panAttempts"],
    set: { identitySource: "PAN", panLast4: pan.slice(-4) },
  });
  await saveReferral(userId, referral, req.requestId);
  res.json(await getWorkflow(userId));
});

// ponytail: in-memory lock, single API instance only; use a DB advisory lock if the API is scaled out
const reportsInFlight = new Set<string>();
const REPORT_TTL_MS = 30 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const PAN_ATTEMPTS_PER_DAY = 5; // PAN lookups are billed
const REPORT_ATTEMPTS_PER_DAY = 3; // each attempt = up to two billed bureau answers (Experian, then CRIF)

/**
 * A customer's dashboard was just made for the first time: email the team (same inbox as "Get help" leads).
 * Sent after replying: a slow or failing mail server must not hold up or fail the customer's request.
 */
function notifyOnboarded(req: Request, userId: string) {
  emailOnboarded(userId).catch((error: unknown) =>
    writeAudit({
      eventType: "ONBOARDING_EMAIL_FAILED", userRef: userId, status: "FAILURE", requestId: req.requestId,
      metadata: { reason: String(error instanceof Error ? error.message : error).slice(0, 300) },
    }).catch(() => undefined),
  );
}

app.post("/api/v1/credit/report", requireAuth, sensitiveLimiter, async (req, res) => {
  const userId = userContext(req);
  const { idempotencyKey } = reportRequestSchema.parse(req.body);
  // Taken before the first await, so two taps (or tabs) can never both reach the billed pulls.
  if (reportsInFlight.has(userId)) throw new HttpError(409, "REPORT_IN_PROGRESS", "Your report is already being fetched. Please wait", true);
  reportsInFlight.add(userId);
  try {
    const duplicate = await production.creditReport.findUnique({ where: { idempotencyKey } });
    if (duplicate) {
      if (duplicate.userId !== userId) throw new HttpError(409, "IDEMPOTENCY_CONFLICT", "This request key is already in use");
      return res.json(await getWorkflow(userId));
    }
    const [user, authorization, current] = await Promise.all([
      production.user.findUniqueOrThrow({ where: { id: userId } }),
      production.userConsent.findFirst({ where: { userId, purpose: "CREDIT_REPORT", status: "GRANTED" }, orderBy: { grantedAt: "desc" } }),
      production.creditReport.findFirst({ where: { userId, status: "CURRENT", expiresAt: { gt: new Date() } } }),
    ]);
    // Bureau pulls are billed: a current report is reused until it expires.
    if (current) return res.json(await getWorkflow(userId));
    const profile = profileOf(user);
    if (!profile) throw new HttpError(409, "PROFILE_REQUIRED", "Complete your profile before requesting a report");
    // Granted with the signup checkbox; older accounts re-consent by logging in again.
    if (!authorization) throw new HttpError(409, "CONSENT_REQUIRED", "Please log out and log in again to give consent for fetching your credit report");
    // Billed bureau answers today (a report or "no record"), Experian and CRIF together. Outages don't count, so a
    // bureau being down never locks the customer out for the day.
    // ponytail: assumes IndiConnect doesn't bill timeouts; if it does, add "TIMEOUT" to the statuses below.
    const billedToday = await production.apiTransaction.count({
      where: {
        userId, operation: { in: ["CREDIT_REPORT_EXPERIAN", "CREDIT_REPORT_CRIF"] }, status: { in: ["SUCCESS", "BUSINESS_FAILURE"] },
        createdAt: { gt: new Date(Date.now() - DAY_MS) },
      },
    });
    if (billedToday >= REPORT_ATTEMPTS_PER_DAY * 2) {
      throw new HttpError(429, "REPORT_ATTEMPT_LIMIT", "You've reached today's limit for fetching your credit report. Please try again tomorrow", false);
    }
    // Missing or unreadable (e.g. DATA_ENCRYPTION_KEY rotated): the next login re-saves it.
    let mobile: string;
    try {
      // An OTP-verified alternate number (the one the bureaus have) wins over the login number.
      mobile = decrypt(user.bureauMobileEncrypted ?? user.mobileEncrypted ?? "");
    } catch {
      throw new HttpError(409, "MOBILE_REVERIFY_REQUIRED", "Please log out and log in again to fetch your report", false);
    }

    // PAN-verified users: send the verified PAN + DOB too, so the bureau matches on identity, not just name + mobile.
    // Otherwise the PAN typed at signup (UNVERIFIED), on its own. A hand-typed DOB is never sent as identity.
    // A typed PAN counts only while it's on file: saving the details again without a PAN clears it (POST /profile/pan).
    const [verifiedKyc, typedKyc] = await Promise.all([
      production.kycVerification.findFirst({ where: { userId, status: "VERIFIED" }, orderBy: { createdAt: "desc" } }),
      production.kycVerification.findFirst({ where: { userId, status: "UNVERIFIED", panEncrypted: { not: null } }, orderBy: { createdAt: "desc" } }),
    ]);
    const panKyc = verifiedKyc ?? typedKyc;
    let pan: string | undefined;
    try {
      pan = panKyc?.panEncrypted ? decrypt(panKyc.panEncrypted) : undefined;
    } catch {
      pan = undefined; // unreadable (key rotated): fall back to name + mobile; the identity check still applies
    }
    const dateOfBirth = profile.dateOfBirth?.toISOString().slice(0, 10) ?? null;
    const input: BureauInput = {
      name: `${profile.firstName} ${profile.lastName}`.trim(),
      mobile,
      ...(pan && (verifiedKyc ? profile.verified && dateOfBirth && { pan, dob: dateOfBirth } : { pan })),
    };
    // Experian first; CRIF only when Experian fails for any reason.
    const failures: ProviderError[] = [];
    let pull;
    for (const bureau of ["EXPERIAN", "CRIF"] as const) {
      try {
        pull = await providers.bureau(bureau, userId, input, idempotencyKey, scenario(req));
        break;
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        failures.push(error);
        await trackJourney({
          userRef: userId, eventType: "BUREAU_FAILED", step: "REPORT", outcome: error.code, requestId: req.requestId, transactionId: idempotencyKey,
          metadata: { bureau, kind: error.kind, mobileLast4: mobile.slice(-4), usingAlternateMobile: Boolean(user.bureauMobileEncrypted) },
        });
      }
    }
    if (!pull) {
      // Only when BOTH bureaus answered "no record" can we tell the user to fix their details.
      // Any outage/timeout means we don't know yet, so the safe answer is "try again".
      const noRecord = failures.every((failure) => failure.kind === "BUSINESS_FAILURE");
      await trackJourney({
        userRef: userId, eventType: noRecord ? "REPORT_NO_RECORD" : "REPORT_UNAVAILABLE", step: "REPORT",
        outcome: noRecord ? "NO_CREDIT_RECORD" : "REPORT_UNAVAILABLE", requestId: req.requestId, transactionId: idempotencyKey,
        metadata: { mobileLast4: mobile.slice(-4), usingAlternateMobile: Boolean(user.bureauMobileEncrypted) }, increment: ["reportAttempts"],
      });
      if (noRecord) {
        throw new HttpError(422, "NO_CREDIT_RECORD",
          `We couldn't find a credit record for "${input.name}" with the mobile number ending ${mobile.slice(-4)}. Bureaus match on the number you gave your bank or lender, so try that number${input.pan ? "" : ", or check your name matches your PAN"}`,
          false, { mobileLast4: mobile.slice(-4), triedAlternate: Boolean(user.bureauMobileEncrypted) });
      }
      throw new HttpError(503, "REPORT_UNAVAILABLE", "Credit bureaus aren't responding right now. Please try again in a few minutes", true);
    }
    // The pull is keyed on name + mobile only: never show a report whose PAN / DOB isn't this user's
    // (shared phone, recycled number, SIM swap). Mock reports carry no identity and aren't real people.
    // Date of birth is optional: with neither a verified PAN nor a DOB there's nothing to compare, so the
    // report is shown on name + OTP-verified mobile alone (product decision, accepts the recycled-number risk).
    // A PAN typed at signup (not NSDL-checked) proves nothing by itself: someone who knows another person's name and
    // PAN could pull that person's report with their own mobile (CRIF can match on PAN alone). So a typed-PAN report
    // must not name a different PAN AND must list the OTP-verified mobile we sent among the customer's own numbers.
    if (!(pull.raw as { mock?: boolean } | null)?.mock && (panKyc || dateOfBirth)) {
      const identity = extractReportIdentity(pull.raw);
      const verdict = matchReportIdentity(identity, { verifiedPanHash: panKyc?.panHash ?? null, dateOfBirth }, hashPan);
      const typedPanOnly = !verifiedKyc && Boolean(typedKyc);
      const mobileListed = !typedPanOnly || reportListsMobile(identity, mobile);
      if (typedPanOnly ? verdict === "MISMATCH" || !mobileListed : verdict !== "MATCH") {
        const refusal = typedPanOnly ? (verdict === "MISMATCH" ? "REPORT_PAN_MISMATCH" : "REPORT_MOBILE_NOT_LISTED") : "REPORT_IDENTITY_MISMATCH";
        // Not saved, and wiped from the billed call's record too (api_transactions.raw_response): it may be
        // someone else's credit report. Why it was refused stays there (error_code): GET /workflow shows it again.
        await production.apiTransaction.updateMany({
          where: { userId, idempotencyKey, operation: `CREDIT_REPORT_${pull.bureau}`, status: "SUCCESS" },
          data: { rawResponse: { purged: "identity mismatch" }, errorCode: refusal },
        });
        await trackJourney({
          userRef: userId, eventType: "REPORT_IDENTITY_MISMATCH", step: "REPORT", outcome: mobileListed ? verdict : "MOBILE_NOT_LISTED",
          requestId: req.requestId, transactionId: idempotencyKey,
          metadata: { bureau: pull.bureau, panVerified: Boolean(verifiedKyc), panTyped: typedPanOnly, mobileLast4: mobile.slice(-4), usingAlternateMobile: Boolean(user.bureauMobileEncrypted) },
          increment: ["reportAttempts"],
        });
        if (refusal === "REPORT_PAN_MISMATCH") {
          throw new HttpError(422, "REPORT_PAN_MISMATCH",
            "The credit report we found doesn't match the PAN you entered, so we can't show it. Check your PAN and name, and try again", false);
        }
        if (refusal === "REPORT_MOBILE_NOT_LISTED") {
          throw new HttpError(422, "REPORT_MOBILE_NOT_LISTED",
            "The credit report we found doesn't list this mobile number, so we can't show it. Use the number registered with your bank or lender, or check your name and PAN", false);
        }
        throw new HttpError(422, "REPORT_IDENTITY_MISMATCH",
          verifiedKyc
            ? "The credit report we received doesn't match your verified PAN, so we can't show it. If this mobile number was recently assigned to you, use the number registered with your bank"
            : "The credit report we received doesn't match your date of birth, so we can't show it. Check your date of birth, or verify your PAN in your profile",
          false);
      }
    }
    const { loanCategory, dpdDays, loanMarks: _loanMarks, ...report } = pull.report; // these have their own columns, or are for staff only
    const firstDashboard = !(await production.creditReport.findFirst({ where: { userId }, select: { id: true } }));
    const saved = await production.creditReport.create({ data: {
      userId, bureau: pull.bureau, score: report.score, reportJson: report, loanCategory, dpdDays, rawResponse: pull.raw as object,
      providerRef: pull.providerRef, idempotencyKey, status: "CURRENT", expiresAt: new Date(Date.now() + REPORT_TTL_MS),
    }});
    // The bureau's PDF link is temporary: copy the file now, in the background, so "Download PDF" keeps working.
    void saveReportPdf(saved.id, pull.raw);
    await trackJourney({
      userRef: userId, eventType: "REPORT_FETCHED", step: "DASHBOARD", outcome: "SUCCESS", requestId: req.requestId, transactionId: idempotencyKey,
      metadata: {
        bureau: pull.bureau, score: pull.report.score, crifFallback: failures.length > 0, mobileLast4: mobile.slice(-4),
        // Sent PAN/DOB vs what the bureau echoes back: false/false while sent=true means IndiConnect dropped them.
        identitySent: Boolean(input.pan), ...(input.pan && { identityReceived: echoedRequestIdentity(pull.raw) }),
      },
      increment: ["reportAttempts"], set: { status: "COMPLETED", bureau: pull.bureau },
    });
    if (firstDashboard) notifyOnboarded(req, userId); // before the reply: if building it fails, the retry finds a report and never emails
    res.json(await getWorkflow(userId));
  } finally {
    reportsInFlight.delete(userId);
  }
});

// ---- "Get help" from the dashboard: stored as a lead; the team calls back on the verified login number ----
app.post("/api/v1/support-requests", requireAuth, sensitiveLimiter, async (req, res) => {
  const userId = userContext(req);
  const data = supportRequestSchema.parse(req.body);
  const request = await production.supportRequest.create({
    data: {
      userId, topic: data.topic, accountLabel: data.account, question: data.question,
      preferredTime: data.preferredTime, preferredLanguage: data.preferredLanguage,
    },
  });
  // The question can hold personal details, so the audit log only records that a request was made.
  await writeAudit({ eventType: "SUPPORT_REQUESTED", userRef: userId, status: "SUCCESS", requestId: req.requestId, metadata: { supportRequestId: request.id, topic: data.topic } });
  res.status(201).json({ id: request.id });
  // Sent after replying: a slow or failing mail server must not hold up or fail the user's request.
  emailLead(request.id).catch((error: unknown) =>
    writeAudit({
      eventType: "SUPPORT_EMAIL_FAILED", userRef: userId, status: "FAILURE", requestId: req.requestId,
      metadata: { supportRequestId: request.id, reason: String(error instanceof Error ? error.message : error).slice(0, 300) },
    }).catch(() => undefined),
  );
});

// ---- No record on the login number: try the number the bureaus may have on file ----

app.post("/api/v1/credit/bureau-mobile/request-otp", requireAuth, authLimiter, async (req, res) => {
  const userId = userContext(req);
  const { mobile } = bureauMobileSchema.parse(req.body);
  const user = await production.user.findUniqueOrThrow({ where: { id: userId } });
  assertNotLocked(user);
  if (hashMobile(mobile) === user.mobileHash) {
    throw new HttpError(400, "SAME_MOBILE", "That's the number you logged in with. Enter the other number registered with your bank or lender");
  }
  // Only after a fetch that found nothing (or was refused), or from "no credit history": each OTP is a billed SMS to a
  // number nobody has proved yet. Never another Relive customer's login number: their report is theirs.
  const [current, refusal, noRecord, owner] = await Promise.all([
    production.creditReport.findFirst({ where: { userId, status: "CURRENT", expiresAt: { gt: new Date() } }, select: { id: true } }),
    lastReportRefusal(userId),
    production.creditReport.findFirst({ where: { userId, status: "NO_RECORD" }, select: { id: true } }),
    production.user.findUnique({ where: { mobileHash: hashMobile(mobile) }, select: { id: true } }),
  ]);
  if (current) throw new HttpError(409, "ALT_MOBILE_NOT_ALLOWED", "Your credit report is already here, so there's no need to add another number");
  if (!refusal && !noRecord) {
    throw new HttpError(409, "ALT_MOBILE_NOT_ALLOWED", "Fetch your credit report first: another number is only needed when the bureaus can't find you with this one");
  }
  if (owner) throw new HttpError(409, "ALT_MOBILE_NOT_ALLOWED", "This number is registered with another Relive account, so it can't be used here. Log in with it instead");
  res.status(201).json(await issueOtp(req, user, mobile, "BUREAU_MOBILE"));
});

app.post("/api/v1/credit/bureau-mobile/verify", requireAuth, authLimiter, async (req, res) => {
  const userId = userContext(req);
  const transaction = await consumeOtp(req, verifyOtpSchema.parse(req.body), "BUREAU_MOBILE", userId);
  const mobile = decrypt(transaction.targetMobileEncrypted!);
  await production.user.update({ where: { id: userId }, data: { bureauMobileEncrypted: transaction.targetMobileEncrypted, bureauMobileLast4: mobile.slice(-4) } });
  await trackJourney({
    userRef: userId, eventType: "ALT_MOBILE_VERIFIED", step: "REPORT", outcome: "SUCCESS", requestId: req.requestId,
    transactionId: transaction.id, set: { altMobileLast4: mobile.slice(-4) },
  });
  res.json(await getWorkflow(userId));
});

// ---- Both bureaus confirmed "no record" and the user has no other number: genuinely new to credit ----

app.post("/api/v1/credit/no-history", requireAuth, sensitiveLimiter, async (req, res) => {
  const userId = userContext(req);
  // Only allowed right after both bureaus said "no record" (not after an outage).
  if ((await lastReportRefusal(userId)) !== "NO_CREDIT_RECORD") {
    throw new HttpError(409, "NO_RECORD_UNCONFIRMED", "Please fetch your credit report first", false);
  }
  const existing = await production.creditReport.findFirst({ where: { userId } });
  if (!existing) {
    await production.creditReport.create({ data: {
      userId, bureau: "NONE", score: 0, reportJson: { noRecord: true }, loanCategory: "OTHER", dpdDays: [], status: "NO_RECORD", // no loans: other
      idempotencyKey: randomUUID(), expiresAt: new Date(Date.now() + REPORT_TTL_MS),
    }});
    await trackJourney({
      userRef: userId, eventType: "NO_CREDIT_HISTORY_CONFIRMED", step: "DASHBOARD", outcome: "SUCCESS", requestId: req.requestId,
      set: { status: "NO_CREDIT_HISTORY" },
    });
    notifyOnboarded(req, userId);
  }
  res.json(await getWorkflow(userId));
});

// The bureau's own PDF of the latest report, as a file. Served from our stored copy: the bureau's link is
// temporary, so it is only used (and copied) if it still happens to work.
app.get("/api/v1/credit/report-pdf", requireAuth, sensitiveLimiter, async (req, res) => {
  const userId = userContext(req);
  const report = await production.creditReport.findFirst({
    where: { userId, status: "CURRENT" }, orderBy: { retrievedAt: "desc" }, select: { id: true, bureau: true, rawResponse: true, pdf: true },
  });
  if (!report || !reportPdfLink(report.rawResponse)) throw new HttpError(404, "REPORT_PDF_UNAVAILABLE", "The bureau did not provide a PDF for this report");
  const pdf = report.pdf ? Buffer.from(report.pdf) : await saveReportPdf(report.id, report.rawResponse);
  if (!pdf) {
    throw new HttpError(410, "REPORT_PDF_EXPIRED", "The bureau's PDF for this report is no longer available. It will be available again after your next report update");
  }
  await writeAudit({ eventType: "REPORT_PDF_OPENED", userRef: userId, status: "SUCCESS", requestId: req.requestId, metadata: { bureau: report.bureau } });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="Relive-${report.bureau === "CRIF" ? "CRIF" : "Experian"}-credit-report.pdf"`);
  res.send(pdf);
});

app.get("/api/v1/dashboard", requireAuth, async (req, res) => {
  const userId = userContext(req);
  const report = await production.creditReport.findFirst({ where: { userId, status: "CURRENT", expiresAt: { gt: new Date() } }, orderBy: { retrievedAt: "desc" } });
  if (!report) throw new HttpError(404, "REPORT_NOT_FOUND", "No current credit report is available");
  res.json(await getCreditOverview(userId));
});

// Super Admin (/admin/agents): the super admins in CGreen's own staff table, with the alias and password they have there
// (services/company-admin.ts). They change them there, never here. Strict cookie, scoped to these routes.
const adminCookie = () => ({ httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "strict" as const, path: "/api/v1/admin" });
const adminLoginLimiter = perIp(15 * 60_000, 10);
const agentId = z.string().uuid("Unknown agent");

app.post("/api/v1/admin/login", adminLoginLimiter, async (req, res) => {
  const { alias, password } = adminLoginSchema.parse(req.body);
  const admin = await checkAdmin(alias, password);
  // What was typed is never written down: people type passwords into the wrong box.
  await writeAudit({
    eventType: "ADMIN_LOGIN", status: admin ? "SUCCESS" : "WRONG_PASSWORD", requestId: req.requestId,
    metadata: { ipAddress: req.ip ?? null, ...(admin && { companyUserId: admin.id, alias: admin.alias }) },
  });
  if (!admin) throw new HttpError(401, "ADMIN_LOGIN_WRONG", "That alias or password isn't right");
  res.cookie(ADMIN_COOKIE, adminToken(Date.now() + ADMIN_TTL_MS, admin), { ...adminCookie(), maxAge: ADMIN_TTL_MS });
  res.status(204).end();
});

app.post("/api/v1/admin/logout", (_req, res) => {
  res.clearCookie(ADMIN_COOKIE, adminCookie());
  res.status(204).end();
});

// Partners: one set of routes for everyone who manages them. The Super Admin (req.manager null) manages everybody at
// /api/v1/admin/agents; a super distributor or distributor only the partners under them, at /api/v1/merchant/network.
// Levels and places: services/hierarchy.ts.
const partners = express.Router();
const superAdminOnly = (req: Request<{ id: string }>, _res: Response, next: NextFunction) =>
  next(req.manager ? new HttpError(403, "SUPER_ADMIN_ONLY", `Only Relive can do this. Email ${SUPPORT_EMAIL} for help`) : undefined);
// Adding tells a distributor whether a number is already registered, so it is limited for them.
const addLimiter = perIp(10 * 60_000, 60);
const limitAdding = (req: Request, res: Response, next: NextFunction) => (req.manager ? addLimiter(req, res, next) : next());
// With onboarding on, only the Super Admin adds someone as a partner at once. A distributor's new partner fills in the form
// (routes/onboarding.ts) and works after Relive approves them.
const needsApproval = (req: Request, _res: Response, next: NextFunction) =>
  next(req.manager && onboardingOn ? new HttpError(403, "ONBOARDING_NEEDED", "New partners fill in their form first. Use Add partner on your dashboard") : undefined);
/** Who made a change, for the audit log. */
const changedBy = (req: Request) => ({ by: req.manager?.id ?? "ADMIN" });

// Every route with an :id passes here first: a partner outside your network doesn't exist for you.
partners.param("id", async (req, _res, next, value) => {
  const id = agentId.parse(value);
  const partner = await production.agent.findFirst({ where: { id, AND: [networkOf(req.manager!)] }, select: { id: true } });
  next(partner ? undefined : new HttpError(404, "AGENT_NOT_FOUND", "This partner no longer exists"));
});

partners.get("/", async (req, res) => res.json({ agents: await listAgents(req.manager!) }));

// Everyone under you, added up per day for the last 30 days. A distributor also gets their own commission.
partners.get("/overview", async (req, res) => {
  const [days, commission] = await Promise.all([networkDays(req.manager!), req.manager ? commissionOf(req.manager.id) : null]);
  res.json({ days, commission });
});

// The report everyone downloads from their dashboard: Excel with everything, or one table as CSV (services/report.ts).
const reportLimiter = perIp(10 * 60_000, 30);
async function sendReport(req: Request, res: Response, file: "excel" | "partners" | "customers", report: Report, by: string) {
  const body = file === "excel" ? toXlsx(report.tables) : toCsv(report[file]!);
  await writeAudit({ eventType: "REPORT_DOWNLOADED", status: "SUCCESS", requestId: req.requestId, metadata: { file, customers: file === "partners" ? 0 : report.customers.rows.length, by } });
  res.attachment(file === "excel" ? "relive-report.xlsx" : `relive-${file}.csv`).send(body);
}
partners.get("/report", reportLimiter, async (req, res) => {
  const { file } = z.object({ file: z.enum(["excel", "partners", "customers"]) }).parse(req.query);
  await sendReport(req, res, file, await networkReport(req.manager!), changedBy(req).by);
});

// Adds a partner. For the Super Admin an existing number is updated instead (and brought back if it was archived).
partners.post("/", needsApproval, limitAdding, async (req, res) => {
  const { parentId, ...partner } = agentSchema.parse(req.body);
  const agent = await savePartner(req.manager!, { ...partner, parentId: await placeUnder(req.manager!, partner.kind, parentId) });
  await writeAudit({
    eventType: "AGENT_SAVED", status: "SUCCESS", requestId: req.requestId,
    metadata: { agentId: agent.id, kind: agent.kind, parentId: agent.parentId, mobileLast4: agent.mobileLast4, ...changedBy(req) },
  });
  res.status(201).json({ id: agent.id });
});

// Sheet upload: the browser reads the file and sends its rows in batches (services/hierarchy.ts importPartners).
partners.post("/import", needsApproval, limitAdding, async (req, res) => {
  const sheet = agentImportSchema.parse(req.body);
  const { added, updated, errors } = await importPartners(req.manager!, sheet);
  await writeAudit({
    eventType: "AGENTS_IMPORTED", status: "SUCCESS", requestId: req.requestId,
    metadata: { added, updated, skipped: errors.length, kind: sheet.kind ?? null, parentId: sheet.parentId ?? null, ...changedBy(req) },
  });
  res.json({ added, updated, errors });
});

// An archived partner comes back only by adding its number again.
partners.post("/:id/active", async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  await setPartnerActive(req.manager!, req.params.id, active);
  await writeAudit({ eventType: active ? "AGENT_ACTIVATED" : "AGENT_DEACTIVATED", status: "SUCCESS", requestId: req.requestId, metadata: { agentId: req.params.id, ...changedBy(req) } });
  res.status(204).end();
});

// Moves a distributor or CSP under someone else, with everyone under them. null: directly under the Super Admin.
partners.put("/:id/parent", superAdminOnly, async (req, res) => {
  const { parentId } = parentSchema.parse(req.body);
  await movePartner(req.params.id, parentId);
  await writeAudit({ eventType: "PARTNER_MOVED", status: "SUCCESS", requestId: req.requestId, metadata: { agentId: req.params.id, parentId, ...changedBy(req) } });
  res.status(204).end();
});

// A CSP's pamphlet contact number: set, or removed with null. Never their sign-in number unless they choose it.
partners.put("/:id/contact", async (req, res) => {
  const { publicPhone } = contactSchema.parse(req.body);
  if (!(await setPublicPhone(req.params.id, publicPhone))) throw new HttpError(404, "AGENT_NOT_FOUND", "This CSP no longer exists");
  await writeAudit({ eventType: "PARTNER_CONTACT_SAVED", status: "SUCCESS", requestId: req.requestId, metadata: { agentId: req.params.id, contact: Boolean(publicPhone), ...changedBy(req) } });
  res.status(204).end();
});

// Removes a partner. With no history they are deleted; otherwise archived, so their history and analytics stay
// (referrals belong to the users who signed up). Adding the same number again brings them back.
partners.delete("/:id", superAdminOnly, async (req, res) => {
  const { id } = req.params;
  const removed = await removeAgent(id);
  if (!removed) throw new HttpError(404, "AGENT_NOT_FOUND", "This partner no longer exists");
  await writeAudit({
    eventType: removed.archived ? "AGENT_ARCHIVED" : "AGENT_DELETED", status: "SUCCESS", requestId: req.requestId,
    metadata: { agentId: id, kind: removed.kind, mobileLast4: removed.mobileLast4, ...changedBy(req) },
  });
  res.status(204).end();
});

/**
 * The customer site a QR code points to: the site the page is open on, if it is an allowed origin (so a local test gets
 * local links), without "admin." (staff and merchants work on admin.relive.co.in; customers sign up on relive.co.in);
 * else the live site.
 */
function siteFor(req: Request) {
  const origin = req.header("origin");
  return origin && env.FRONTEND_ORIGIN.split(",").map((v) => v.trim()).includes(origin) ? origin.replace("://admin.", "://") : "https://relive.co.in";
}

// A partner's default QR code, or (?qr=) one of a CSP's pamphlets. Distributors have none.
partners.get("/:id/qr", async (req, res) => {
  const qrCodeId = uuid.optional().parse(req.query.qr);
  const agent = await production.agent.findUniqueOrThrow({ where: { id: req.params.id } });
  const pamphlet = qrCodeId ? await production.qrCode.findFirst({ where: { id: qrCodeId, partnerId: agent.id, archivedAt: null } }) : null;
  if (!refersCustomers(agent.kind) || (qrCodeId && !pamphlet)) throw new HttpError(404, "QR_NOT_FOUND", "This QR code no longer exists");
  const qr = pamphlet && !pamphlet.isDefault ? pamphlet.id : undefined;
  const site = siteFor(req);
  res.json({ link: referralLink(site, agent.id, qr), image: await agentQr(site, agent.id, qr), contact: agent.publicPhone });
});

// One partner's numbers: totals, each QR code, activity by day, their commission and their latest customers (first name,
// last 4 digits, loan category): whoever is above them sees it. The Super Admin also gets why a customer has no report,
// where scans happen, and the other details of the uploaded sheet.
partners.get("/:id/performance", async (req, res) => {
  const { id } = req.params;
  const staff = !req.manager;
  const { kind } = await production.agent.findUniqueOrThrow({ where: { id }, select: { kind: true } });
  const [performance, areas, activity, commission, details] = await Promise.all([
    partnerPerformance(id, staff ? "STAFF" : "PARTNER"), staff ? scanAreas(id) : undefined, partnerActivity(id, kind), commissionOf(id), staff ? sheetDetails(id) : undefined,
  ]);
  res.json({ ...performance, areas, activity, commission, details });
});

// The `areas` above as scans per city. On its own, as a new area takes about a second to name (services/geocode.ts).
partners.get("/:id/places", superAdminOnly, async (req, res) => {
  const { top, located } = await scanAreas(req.params.id);
  res.json(scansByCity(await Promise.all(top.map(async (spot) => ({ ...spot, name: await placeName(spot.lat, spot.lng) }))), located));
});

// ---- Every customer, also those who came without a partner: the Super Admin only. ----
app.get("/api/v1/admin/customers", requireAdmin, async (_req, res) => res.json({ customers: await allCustomers() }));
// Every loan of every onboarded customer, as one Excel file.
app.get("/api/v1/admin/customers/loans-report", requireAdmin, reportLimiter, async (req, res) => {
  const { tables, customers } = await loanReport();
  await writeAudit({ eventType: "REPORT_DOWNLOADED", status: "SUCCESS", requestId: req.requestId, metadata: { file: "loans", customers, by: "ADMIN" } });
  res.attachment("relive-loans.xlsx").send(toXlsx(tables));
});

// ---- One customer in full: the Super Admin only. Partners see theirs masked, in the performance above. Each look is
// recorded, as it shows a credit report. ----
const customerId = z.string().uuid("Unknown customer");
app.get("/api/v1/admin/customers/:id", requireAdmin, async (req, res) => {
  const id = customerId.parse(req.params.id);
  const customer = await customerDetails(id);
  if (!customer) throw new HttpError(404, "CUSTOMER_NOT_FOUND", "This customer no longer exists");
  await writeAudit({ eventType: "CUSTOMER_VIEWED", userRef: id, status: "SUCCESS", requestId: req.requestId, metadata: { by: "ADMIN" } });
  res.json(customer);
});
app.get("/api/v1/admin/customers/:id/report-pdf", requireAdmin, reportLimiter, async (req, res) => {
  const id = customerId.parse(req.params.id);
  const pdf = await customerReportPdf(id);
  if (!pdf) throw new HttpError(404, "REPORT_PDF_UNAVAILABLE", "The bureau's PDF of this report wasn't saved");
  await writeAudit({ eventType: "REPORT_PDF_EXPORTED", userRef: id, status: "SUCCESS", requestId: req.requestId, metadata: { reportId: pdf.reportId, bureau: pdf.bureau, via: "admin page" } });
  res.attachment("credit-report.pdf").send(pdf.content);
});
app.get("/api/v1/admin/customers/:id/places", requireAdmin, async (req, res) => res.json(await customerPlaces(customerId.parse(req.params.id))));

// ---- Help tickets: any signed-in partner asks, the Super Admin answers (services/tickets.ts). The text can hold personal
// details, so the audit log only records who wrote on which ticket. ----
const ticketAudit = (req: Request, eventType: string, ticketId: string, partnerId: string, by: string) =>
  writeAudit({ eventType, status: "SUCCESS", requestId: req.requestId, metadata: { ticketId, partnerId, by } });
/** After replying: a slow or failing mail server must not hold up or fail the partner's message. */
const tellRelive = (req: Request, ticketId: string) => void emailTicket(ticketId).catch((error: unknown) =>
  writeAudit({ eventType: "TICKET_EMAIL_FAILED", status: "FAILURE", requestId: req.requestId, metadata: { ticketId, reason: String(error instanceof Error ? error.message : error).slice(0, 300) } }).catch(() => undefined));

app.get("/api/v1/merchant/tickets", requirePartner, async (req, res) => res.json({ tickets: await ticketsOf(req.partnerId!) }));

app.post("/api/v1/merchant/tickets", requirePartner, sensitiveLimiter, async (req, res) => {
  const { topic, message } = ticketSchema.parse(req.body);
  const ticket = await openTicket(req.partnerId!, topic, message);
  await ticketAudit(req, "TICKET_OPENED", ticket.id, req.partnerId!, req.partnerId!);
  res.status(201).json(ticket);
  tellRelive(req, ticket.id);
});

app.post("/api/v1/merchant/tickets/:id/messages", requirePartner, sensitiveLimiter, async (req, res) => {
  const { message } = ticketMessageSchema.parse(req.body);
  const { partnerId, ...ticket } = await writeMessage(uuid.parse(req.params.id), req.partnerId!, message);
  await ticketAudit(req, "TICKET_REPLIED", ticket.id, partnerId, partnerId);
  res.status(201).json(ticket);
  tellRelive(req, ticket.id);
});

app.post("/api/v1/merchant/tickets/:id/read", requirePartner, async (req, res) => {
  await markRead(uuid.parse(req.params.id), req.partnerId!);
  res.status(204).end();
});

app.get("/api/v1/admin/tickets", requireAdmin, async (_req, res) => res.json({ tickets: await allTickets() }));

app.post("/api/v1/admin/tickets/:id/messages", requireAdmin, async (req, res) => {
  const { message } = ticketMessageSchema.parse(req.body);
  const { partnerId, ...ticket } = await writeMessage(uuid.parse(req.params.id), null, message);
  await ticketAudit(req, "TICKET_REPLIED", ticket.id, partnerId, "ADMIN");
  res.status(201).json(ticket);
});

app.post("/api/v1/admin/tickets/:id/close", requireAdmin, async (req, res) => {
  const id = uuid.parse(req.params.id);
  await ticketAudit(req, "TICKET_CLOSED", id, (await closeTicket(id)).partnerId, "ADMIN");
  res.status(204).end();
});

// Partner onboarding (routes/onboarding.ts): the new partners of whoever manages them, and a new partner's own form.
app.use("/api/v1/admin/agents/onboardings", requireAdmin, onboardings);
app.use("/api/v1/merchant/network/onboardings", requireDistributor, onboardings);
app.use("/api/v1/merchant/onboarding", ownForm);
app.use("/api/v1/public/directories", directories);

app.use("/api/v1/admin/agents", requireAdmin, partners);
app.use("/api/v1/merchant/network", requireDistributor, partners);

// ---- Partner sign-in (/merchant/login), for CSPs (then /merchant) and distributors (then /network): the number they
// were added with, and an OTP. Only active, unarchived partners; no public sign-up. Same OTP rules as customers (one use, expiry, resend gap, send limit, 3 wrong = 15-minute
// lock), but a strict cookie sent only to /api/v1/merchant. Their OTPs and sign-ins carry partner_id, customers' user_id. ----

const merchantCookie = () => ({ httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "strict" as const, path: "/api/v1/merchant" });
const notAPartner = () => new HttpError(403, "MERCHANT_NOT_FOUND", `This number isn't registered as a Relive partner. Email ${SUPPORT_EMAIL} to get access`);

app.post("/api/v1/merchant/auth/request-otp", authLimiter, async (req, res) => {
  const { mobile, turnstileToken } = merchantLoginSchema.parse(req.body);
  await assertHuman(turnstileToken, req.requestId);
  const partner = await production.agent.findFirst({ where: { mobileHash: hashMobile(mobile) } });
  if (!partner || !canSignIn(partner)) {
    // Being onboarded: their form opens, in place of a dashboard. An OTP only when there is something personal in it already.
    const onboarding = onboardingOn && (!partner || partner.archivedAt) ? await onboardingByMobile(mobile) : null;
    if (onboarding) {
      const here = await onThisPhone(req);
      if (opensWithoutOtp(onboarding, here)) {
        if (here?.id !== onboarding.id) await openForm(req, res, onboarding);
        return void res.json({ onboarding: true });
      }
      const sent = await sendOnboardingOtp(onboarding, scenario(req));
      await writeAudit({ eventType: "ONBOARDING_OTP_SENT", status: "SUCCESS", requestId: req.requestId, metadata: { onboardingId: onboarding.id, mobileLast4: mobile.slice(-4), by: "SIGN_IN" } });
      return void res.status(201).json({ ...sent, ...devOtp() });
    }
    await writeAudit({ eventType: "MERCHANT_LOGIN_REFUSED", status: "NOT_A_MERCHANT", requestId: req.requestId, metadata: { mobileLast4: mobile.slice(-4) } });
    throw notAPartner();
  }
  assertNotLocked({ status: "ACTIVE", blockedUntil: partner.otpBlockedUntil });
  const [last, recentSends] = await Promise.all([
    production.otpTransaction.findFirst({ where: { partnerId: partner.id }, orderBy: { createdAt: "desc" } }),
    production.otpTransaction.count({ where: { partnerId: partner.id, createdAt: { gt: new Date(Date.now() - OTP_SEND_WINDOW_MS) } } }),
  ]);
  assertSendAllowed(last, recentSends);
  const transactionId = randomUUID();
  const sent = await providers.sendOtp(undefined, mobile, scenario(req), transactionId);
  const now = Date.now();
  await production.$transaction([
    production.otpTransaction.updateMany({ where: { partnerId: partner.id, status: "PENDING" }, data: { status: "EXPIRED" } }),
    production.otpTransaction.create({ data: {
      id: transactionId, partnerId: partner.id, providerRef: sent.providerRef, otpHash: sent.otp ? hashOtp(transactionId, sent.otp) : null,
      expiresAt: new Date(now + OTP_TTL_MS), resendAfter: new Date(now + OTP_RESEND_AFTER_MS),
    }}),
  ]);
  await writeAudit({ eventType: "MERCHANT_OTP_SENT", status: "SUCCESS", requestId: req.requestId, transactionId, metadata: { partnerId: partner.id, mobileLast4: mobile.slice(-4) } });
  res.status(201).json({
    transactionId, mobileLast4: mobile.slice(-4), expiresInSeconds: OTP_TTL_MS / 1000, resendAfterSeconds: OTP_RESEND_AFTER_MS / 1000, ...devOtp(),
  });
});

// Mirrors consumeOtp (customers), for partners.
app.post("/api/v1/merchant/auth/verify-otp", authLimiter, async (req, res) => {
  const data = verifyOtpSchema.parse(req.body);
  const transaction = await production.otpTransaction.findUnique({ where: { id: data.transactionId }, include: { partner: true } });
  // No partner: a customer's OTP, which never works here.
  if (!transaction?.partner) {
    // Someone being onboarded: signing in confirms their number too.
    const sent = onboardingOn ? await findOnboardingOtp(data.transactionId) : null;
    if (!sent) throw new HttpError(400, "OTP_TRANSACTION_NOT_FOUND", "OTP request was not found. Request a new OTP");
    const onboarding = await confirmOtp(await findOnboarding({ id: sent.onboardingId }), sent.id, data.otp, "SIGN_IN");
    await openForm(req, res, onboarding);
    return void res.json({ onboarding: true });
  }
  const { partner } = transaction;
  if (!canSignIn(partner)) throw notAPartner();
  assertNotLocked({ status: "ACTIVE", blockedUntil: partner.otpBlockedUntil });
  if (transaction.status === "USED") throw new HttpError(409, "OTP_ALREADY_USED", "This OTP has already been used. Request a new OTP");
  if (transaction.status === "BLOCKED") throw new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many attempts. Please try again later");
  if (transaction.status === "EXPIRED" || transaction.expiresAt <= new Date()) {
    if (transaction.status === "PENDING") await production.otpTransaction.update({ where: { id: transaction.id }, data: { status: "EXPIRED" } });
    throw new HttpError(410, "OTP_EXPIRED", "This OTP has expired. Request a new OTP", true);
  }

  const now = new Date();
  const notLocked = { OR: [{ otpBlockedUntil: null }, { otpBlockedUntil: { lte: now } }] };
  const reserved = await production.agent.updateMany({
    where: { id: partner.id, otpFailedCount: { lt: OTP_MAX_FAILED_ATTEMPTS }, ...notLocked }, data: { otpFailedCount: { increment: 1 } },
  });
  if (reserved.count !== 1) {
    await production.agent.updateMany({ where: { id: partner.id, ...notLocked }, data: { otpFailedCount: 0, otpBlockedUntil: new Date(Date.now() + LOCKOUT_MS) } });
    throw new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many incorrect attempts. Please try again in 15 minutes", false, { retryAfterSeconds: LOCKOUT_MS / 1000 });
  }

  let valid: boolean;
  if (transaction.otpHash === null && transaction.providerRef) {
    try {
      await providers.verifyOtp(undefined, transaction.providerRef, data.otp);
      valid = true;
    } catch (error) {
      if (!(error instanceof ProviderError && error.kind === "BUSINESS_FAILURE")) {
        await production.agent.updateMany({ where: { id: partner.id, otpFailedCount: { gt: 0 } }, data: { otpFailedCount: { decrement: 1 } } });
        throw error;
      }
      valid = false;
    }
  } else {
    valid = transaction.otpHash !== null && secureEqual(transaction.otpHash, hashOtp(transaction.id, data.otp));
  }

  if (!valid) {
    const { otpFailedCount, otpBlockedUntil } = await production.agent.findUniqueOrThrow({ where: { id: partner.id }, select: { otpFailedCount: true, otpBlockedUntil: true } });
    const locked = otpFailedCount >= OTP_MAX_FAILED_ATTEMPTS || (otpBlockedUntil !== null && otpBlockedUntil > new Date());
    if (locked) {
      await production.$transaction([
        production.agent.update({ where: { id: partner.id }, data: { otpFailedCount: 0, otpBlockedUntil: new Date(Date.now() + LOCKOUT_MS) } }),
        production.otpTransaction.updateMany({ where: { partnerId: partner.id, status: "PENDING" }, data: { status: "BLOCKED" } }),
      ]);
    }
    await writeAudit({
      eventType: locked ? "MERCHANT_OTP_LOCKED" : "MERCHANT_OTP_INVALID", status: locked ? "OTP_ATTEMPTS_EXCEEDED" : "INVALID_OTP", requestId: req.requestId,
      transactionId: transaction.id, metadata: { partnerId: partner.id, failedAttempts: otpFailedCount },
    });
    if (locked) throw new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many incorrect attempts. Please try again in 15 minutes", false, { retryAfterSeconds: LOCKOUT_MS / 1000 });
    const attemptsRemaining = OTP_MAX_FAILED_ATTEMPTS - otpFailedCount;
    throw new HttpError(400, "INVALID_OTP", `Invalid OTP. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} left`, false, { attemptsRemaining });
  }

  const claimed = await production.otpTransaction.updateMany({ where: { id: transaction.id, status: "PENDING" }, data: { status: "USED", verifiedAt: new Date() } });
  if (claimed.count !== 1) throw new HttpError(409, "OTP_ALREADY_USED", "This OTP has already been used. Request a new OTP");
  await production.agent.update({ where: { id: partner.id }, data: { otpFailedCount: 0, otpBlockedUntil: null } });
  const token = newToken();
  await production.session.create({ data: { partnerId: partner.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + SESSION_TTL_MS) } });
  res.cookie(MERCHANT_COOKIE, token, { ...merchantCookie(), maxAge: SESSION_TTL_MS });
  await writeAudit({ eventType: "MERCHANT_LOGIN", status: "SUCCESS", requestId: req.requestId, transactionId: transaction.id, metadata: { partnerId: partner.id, kind: partner.kind } });
  res.json({ name: partner.name, mobileLast4: partner.mobileLast4, kind: partner.kind }); // kind: which dashboard to open
});

// For the guards of the /merchant and /network pages. 200 either way, like the customer's session check.
app.get("/api/v1/merchant/session", async (req, res) => {
  const session = await findPartnerSession(req);
  if (!session) {
    if (req.cookies?.[MERCHANT_COOKIE]) res.clearCookie(MERCHANT_COOKIE, merchantCookie()); // stale, or the partner was deactivated
    return res.json({ authenticated: false });
  }
  res.json({
    authenticated: true, kind: session.partner.kind, name: session.partner.name, mobileLast4: session.partner.mobileLast4, publicPhone: session.partner.publicPhone,
    expiresAt: session.expiresAt.toISOString(),
  });
});

app.post("/api/v1/merchant/auth/logout", async (req, res) => {
  const token = req.cookies?.[MERCHANT_COOKIE] as string | undefined;
  if (token) await production.session.updateMany({ where: { tokenHash: hashToken(token), partnerId: { not: null }, revokedAt: null }, data: { revokedAt: new Date() } });
  res.clearCookie(MERCHANT_COOKIE, merchantCookie());
  res.status(204).end();
});

// Everything below is the signed-in CSP's own: req.partnerId comes from the session, never from the request.
app.get("/api/v1/merchant/performance", requireMerchant, async (req, res) => {
  const id = req.partnerId!;
  const [performance, activity, commission] = await Promise.all([partnerPerformance(id), partnerActivity(id, "MERCHANT"), commissionOf(id)]);
  res.json({ ...performance, activity, commission });
});

app.get("/api/v1/merchant/report", requireMerchant, reportLimiter, async (req, res) => {
  const { file } = z.object({ file: z.enum(["excel", "customers"]) }).parse(req.query);
  await sendReport(req, res, file, await cspReport(req.partnerId!), req.partnerId!);
});

app.post("/api/v1/merchant/pamphlets", requireMerchant, sensitiveLimiter, async (req, res) => {
  const { label } = pamphletSchema.parse(req.body);
  const pamphlet = await createPamphlet(req.partnerId!, label);
  await writeAudit({ eventType: "PAMPHLET_CREATED", status: "SUCCESS", requestId: req.requestId, metadata: { partnerId: req.partnerId!, qrCodeId: pamphlet.id, label } });
  res.status(201).json(pamphlet);
});

app.delete("/api/v1/merchant/pamphlets/:id", requireMerchant, async (req, res) => {
  const id = uuid.parse(req.params.id);
  const deleted = await deletePamphlet(req.partnerId!, id);
  if (!deleted) throw new HttpError(404, "QR_NOT_FOUND", "This QR code no longer exists");
  await writeAudit({ eventType: "PAMPHLET_DELETED", status: "SUCCESS", requestId: req.requestId, metadata: { partnerId: req.partnerId!, qrCodeId: id, ...deleted } });
  res.status(204).end();
});

app.put("/api/v1/merchant/contact", requireMerchant, async (req, res) => {
  const { publicPhone } = contactSchema.parse(req.body);
  if (!(await setPublicPhone(req.partnerId!, publicPhone))) throw new HttpError(403, "WRONG_PARTNER_LEVEL", "Your own number is on your pamphlets, so there is nothing to change"); // an agent
  await writeAudit({ eventType: "PARTNER_CONTACT_SAVED", status: "SUCCESS", requestId: req.requestId, metadata: { agentId: req.partnerId!, by: "MERCHANT", contact: Boolean(publicPhone) } });
  res.status(204).end();
});

app.get("/api/v1/merchant/pamphlets/:id/qr", requireMerchant, async (req, res) => {
  const qr = await production.qrCode.findFirst({ where: { id: uuid.parse(req.params.id), partnerId: req.partnerId!, archivedAt: null }, include: { partner: true } });
  if (!qr) throw new HttpError(404, "QR_NOT_FOUND", "This QR code no longer exists");
  const site = siteFor(req);
  const pamphlet = qr.isDefault ? undefined : qr.id;
  res.json({
    label: qr.label, link: referralLink(site, qr.partnerId, pamphlet), image: await agentQr(site, qr.partnerId, pamphlet), contact: qr.partner.publicPhone,
    ...(qr.partner.kind === "AGENT" && { mobile: decrypt(qr.partner.mobileEncrypted) }), // printed as their referral code
  });
});

app.use((_req, _res, next) => next(new HttpError(404, "NOT_FOUND", "Route not found")));
app.use(async (error: unknown, req: Request, res: Response, _next: NextFunction) => {
  let status = 500;
  let code = "INTERNAL_ERROR";
  let message = "Something went wrong. Please try again";
  let retryable = false;
  let details: unknown;
  if (error instanceof HttpError) ({ status, code, message, retryable, details } = error);
  else if (error instanceof ZodError) { status = 400; code = "VALIDATION_ERROR"; message = error.issues[0]?.message ?? "Invalid request"; details = error.flatten(); }
  else if (error instanceof ProviderError) {
    status = error.kind === "BUSINESS_FAILURE" ? 422 : error.kind === "TIMEOUT" ? 504 : 503;
    code = error.code; message = error.message; retryable = error.retryable;
  }
  // express.json(): malformed or oversized body. The client's mistake, not an internal error.
  else if (typeof (error as { status?: unknown })?.status === "number" && (error as { status: number }).status < 500) {
    status = (error as { status: number }).status; code = "BAD_REQUEST"; message = "Invalid request";
  }
  else {
    // Unexpected: the response hides the cause and API_ERROR below keeps only the code, so error_logs keeps the cause.
    console.error(error);
    const cause = error instanceof Error ? error : new Error(String(error));
    try {
      await audit.errorLog.create({ data: {
        code, message: cause.message.slice(0, 1000), requestId: req.requestId, userRef: req.userId,
        metadata: { method: req.method, path: req.path, stack: cause.stack?.slice(0, 4000) ?? null },
      }});
    } catch { /* same as below: never mask the original response */ }
  }
  try { await writeAudit({ eventType: "API_ERROR", userRef: req.userId, status: code, requestId: req.requestId, metadata: { method: req.method, path: req.path } }); } catch { /* preserve the original response if audit storage is unavailable */ }
  if (res.headersSent) return void res.destroy(); // halfway through a download: it fails there, instead of looking complete
  res.status(status).json({ error: { code, message, retryable, ...(details !== undefined && { details }) } });
});

export { app };
