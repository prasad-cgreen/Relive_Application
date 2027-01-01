// The API of partner onboarding (services/onboarding.ts). The same form routes serve the new partner on their own phone and
// whoever fills it in for them; what each may see and do comes from who is asking (req.form), never from the request.
import { addOnboardingSchema, approveOnboardingSchema, IFSC_CODE, onboardingDetailsSchema, PHOTO_KINDS, PHOTO_MAX_BYTES, PIN_CODE, placementSchema, sendBackSchema, STATES, verifyOtpSchema } from "@relive/shared";
import express, { type NextFunction, type Request, type Response } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { env, onboardingOn } from "../config/env.js";
import { production } from "../database/clients.js";
import { HttpError, SUPPORT_EMAIL } from "../lib/errors.js";
import { perIp, scenario } from "../lib/requests.js";
import { writeAudit } from "../services/audit.js";
import { branchesOf, districtsOf, findIfsc, findPin, placesOf } from "../services/directories.js";
import {
  addOnboarding, approveOnboarding, confirmOtp, correctMobile, endOnboardingSession, findOnboarding, isSubmitted, listOnboardings, ONBOARDING_SESSION_MS, onboardingOfSession, onboardingsOf, photoOf,
  placeOnboarding, removeOnboarding, removePhoto, reviewOf, saveDetails, savePhoto, sendBack, sendOnboardingOtp, startOnboardingSession, submitOnboarding, viewOf, type Actor,
} from "../services/onboarding.js";
import { onboardingReport } from "../services/onboarding-report.js";
import { emailPartner } from "../services/partner-email.js";

type Row = Awaited<ReturnType<typeof findOnboarding>>;
declare global {
  namespace Express { interface Request { form?: { row: Row; actor: Actor } } }
}

/** For the audit log: which onboarding, and who did it. Never what is in it. */
const record = (req: Request, eventType: string, row: Row, metadata: Record<string, string | number> = {}) => writeAudit({
  eventType, status: "SUCCESS", requestId: req.requestId, metadata: { onboardingId: row.id, kind: row.kind, mobileLast4: row.mobileLast4, by: req.form?.actor.as === "SELF" ? "SELF" : req.manager?.id ?? "ADMIN", ...metadata },
});
const mustBeOn = (_req: Request, _res: Response, next: NextFunction) => next(onboardingOn ? undefined : new HttpError(503, "ONBOARDING_OFF", `Onboarding isn't switched on yet. Email ${SUPPORT_EMAIL} for help`));

// ─── The form ────────────────────────────────────────────────────────────────

const forms = express.Router();
const saveLimiter = perIp(10 * 60_000, 600); // it saves while they type
const photoLimiter = perIp(10 * 60_000, 80);
const otpLimiter = perIp(10 * 60_000, 20);
const photoKind = z.enum(PHOTO_KINDS, "Unknown photo");

forms.get("/", async (req, res) => { const { row, actor } = req.form!; res.json(await viewOf(row, actor)); });

/** The Super Admin put something right after it was submitted. What it was is in its history. */
const recordEdit = async (req: Request, row: Row) => { if (isSubmitted(row)) await record(req, "ONBOARDING_EDITED", row, { status: row.status }); };

forms.put("/", saveLimiter, async (req, res) => {
  const { row, actor } = req.form!;
  const saved = await saveDetails(row, actor, onboardingDetailsSchema.partial().parse(req.body));
  await recordEdit(req, saved);
  res.json(await viewOf(saved, actor));
});

forms.put("/photos/:kind", photoLimiter, express.raw({ type: "image/jpeg", limit: PHOTO_MAX_BYTES }), async (req, res) => {
  const { row, actor } = req.form!;
  if (!Buffer.isBuffer(req.body)) throw new HttpError(415, "NOT_A_PHOTO", "This photo can't be used. Take it again, or choose another one");
  const saved = await savePhoto(row, actor, photoKind.parse(req.params.kind), req.body);
  await recordEdit(req, saved);
  res.json(await viewOf(saved, actor));
});
forms.delete("/photos/:kind", async (req, res) => {
  const { row, actor } = req.form!;
  const saved = await removePhoto(row, actor, photoKind.parse(req.params.kind));
  await recordEdit(req, saved);
  res.json(await viewOf(saved, actor));
});
// Documents are only opened by whose they are, and by the Super Admin, which is recorded. A distributor sees the photos they
// take themselves on their own screen, but can't get them back from here.
forms.get("/photos/:kind", async (req, res) => {
  const { row, actor } = req.form!;
  const kind = photoKind.parse(req.params.kind);
  if (actor.as === "HELPER") throw new HttpError(403, "SUPER_ADMIN_ONLY", "Only Relive can open the photos");
  const photo = await photoOf(row.id, kind);
  if (actor.as === "STAFF") await record(req, "ONBOARDING_PHOTO_VIEWED", row, { photo: kind });
  res.type("image/jpeg").setHeader("Content-Disposition", "inline").send(photo);
});

forms.put("/mobile", otpLimiter, async (req, res) => {
  const { row, actor } = req.form!;
  const { mobile } = z.object({ mobile: z.string().max(20) }).parse(req.body);
  const saved = await correctMobile(row, actor, mobile, actor.as === "SELF" ? req.cookies?.[ONBOARDING_COOKIE] as string : undefined);
  await record(req, "ONBOARDING_MOBILE_CORRECTED", saved, { from: row.mobileLast4 });
  res.json(await viewOf(saved, actor));
});

forms.post("/submit", async (req, res) => {
  const { row, actor } = req.form!;
  z.object({ consent: z.literal(true, "Tick the box to go on") }).parse(req.body);
  const saved = await submitOnboarding(row, actor);
  await record(req, "ONBOARDING_SUBMITTED", saved, { status: saved.status });
  res.json(await viewOf(saved, actor));
});

export const devOtp = () => (env.NODE_ENV !== "production" && env.OTP_PROVIDER === "mock" ? { devOtp: env.OTP_MOCK_CODE } : {});
forms.post("/otp", otpLimiter, async (req, res) => {
  const { row } = req.form!;
  if (row.status !== "OTP_PENDING") throw new HttpError(409, "OTP_NOT_NEEDED", "No OTP is needed now");
  const sent = await sendOnboardingOtp(row, scenario(req));
  await record(req, "ONBOARDING_OTP_SENT", row);
  res.status(201).json({ ...sent, ...devOtp() });
});
forms.post("/otp/verify", otpLimiter, async (req, res) => {
  const { row, actor } = req.form!;
  const { transactionId, otp } = verifyOtpSchema.parse(req.body);
  const saved = await confirmOtp(row, transactionId, otp, "FORM");
  await record(req, "ONBOARDING_CONFIRMED", saved);
  res.json(await viewOf(saved, actor));
});

// ─── The new partner, on their own phone ─────────────────────────────────────

export const ONBOARDING_COOKIE = "relive_onboarding";
const cookie = () => ({ httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "strict" as const, path: "/api/v1/merchant" });
export async function openForm(req: Request, res: Response, row: Row) {
  res.cookie(ONBOARDING_COOKIE, await startOnboardingSession(row.id), { ...cookie(), maxAge: ONBOARDING_SESSION_MS });
  await writeAudit({ eventType: "ONBOARDING_OPENED", status: "SUCCESS", requestId: req.requestId, metadata: { onboardingId: row.id, mobileLast4: row.mobileLast4 } });
}
export const onThisPhone = (req: Request) => onboardingOfSession(req.cookies?.[ONBOARDING_COOKIE] as string | undefined);

export const ownForm = express.Router();
ownForm.use(mustBeOn);
ownForm.post("/logout", async (req, res) => {
  const token = req.cookies?.[ONBOARDING_COOKIE] as string | undefined;
  if (token) await endOnboardingSession(token);
  res.clearCookie(ONBOARDING_COOKIE, cookie());
  res.status(204).end();
});
ownForm.use("/form", async (req, _res, next) => {
  const row = await onThisPhone(req);
  if (!row) throw new HttpError(401, "ONBOARDING_AUTH_REQUIRED", "Please enter your mobile number again");
  req.form = { row, actor: { as: "SELF", name: "" } };
  next();
}, forms);

// ─── Whoever adds partners: at .../onboardings under the routes of their partners ───

export const onboardings = express.Router();
const addLimiter = perIp(10 * 60_000, 60); // adding tells a distributor whether a number is already registered
onboardings.get("/", async (req, res) => { res.json({ on: onboardingOn, onboardings: onboardingOn ? await listOnboardings(req.manager!) : [] }); });

const staffOnly = (req: Request, _res: Response, next: NextFunction) => next(req.manager ? new HttpError(403, "SUPER_ADMIN_ONLY", `Only Relive can do this. Email ${SUPPORT_EMAIL} for help`) : undefined);
/** Everything all of them filled in, and their photos, as one Excel file. Also while onboarding is switched off: what is saved stays theirs to look at. */
onboardings.get("/report", staffOnly, perIp(10 * 60_000, 10), async (req, res) => {
  const { file, partners, photos } = await onboardingReport();
  await writeAudit({ eventType: "ONBOARDING_REPORT_DOWNLOADED", status: "SUCCESS", requestId: req.requestId, metadata: { partners, photos, by: "ADMIN" } });
  res.attachment("relive-onboarding.xlsx");
  await pipeline(Readable.from(file), res).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ERR_STREAM_PREMATURE_CLOSE") throw error; }); // that one: they closed the page
});

onboardings.use(mustBeOn);
const actorOf = async (req: Request): Promise<Actor> => (req.manager
  ? { as: "HELPER", name: (await production.agent.findUniqueOrThrow({ where: { id: req.manager.id }, select: { name: true } })).name }
  : { as: "STAFF", name: "Super Admin" });

onboardings.post("/", (req, res, next) => (req.manager ? addLimiter(req, res, next) : next()), async (req, res) => {
  const row = await addOnboarding(req.manager!, await actorOf(req), addOnboardingSchema.parse(req.body));
  await record(req, "ONBOARDING_ADDED", row);
  res.status(201).json({ id: row.id });
});
// Someone outside your network doesn't exist for you.
onboardings.param("id", async (req, _res, next, value) => {
  const row = await findOnboarding({ id: z.uuid("Unknown partner").parse(value), AND: [onboardingsOf(req.manager!)] });
  req.form = { row, actor: await actorOf(req) };
  next();
});
onboardings.use("/:id/form", forms);
onboardings.delete("/:id", async (req, res) => {
  const { row } = req.form!;
  await removeOnboarding(row, req.manager!);
  await record(req, "ONBOARDING_REMOVED", row, { status: row.status });
  res.status(204).end();
});

onboardings.get("/:id", staffOnly, async (req, res) => {
  const { row } = req.form!;
  const review = await reviewOf(row);
  await record(req, "ONBOARDING_VIEWED", row);
  res.json(review);
});
onboardings.put("/:id/placement", staffOnly, async (req, res) => {
  const { row } = req.form!;
  const saved = await placeOnboarding(row, placementSchema.parse(req.body));
  await record(req, "ONBOARDING_PLACED", saved, { fromKind: row.kind, fromParentId: row.parentId ?? "none", parentId: saved.parentId ?? "none" });
  res.json(await reviewOf(saved));
});
onboardings.post("/:id/send-back", staffOnly, async (req, res) => {
  const { row } = req.form!;
  const given = sendBackSchema.parse(req.body);
  await sendBack(row, given);
  await record(req, "ONBOARDING_SENT_BACK", row, { step: given.step });
  emailPartner("SENT_BACK", row.id, req.requestId);
  res.status(204).end();
});
onboardings.post("/:id/approve", staffOnly, async (req, res) => {
  const { row } = req.form!;
  const { agentId } = await approveOnboarding(row, approveOnboardingSchema.parse(req.body).version);
  await record(req, "ONBOARDING_APPROVED", row, { agentId });
  emailPartner("APPROVED", row.id, req.requestId);
  res.json({ agentId });
});

// ─── The auto-fill: public lists, so no sign-in ──────────────────────────────

export const directories = express.Router();
directories.use(perIp(10 * 60_000, 600));
const kept = (res: Response) => res.setHeader("Cache-Control", "public, max-age=86400");
const stateIn = z.enum(Object.keys(STATES) as [string, ...string[]], "Unknown state");
directories.get("/pincode/:pin", async (req, res) => { const pin = z.string().regex(PIN_CODE, "Enter the 6-digit PIN code").parse(req.params.pin); kept(res).json(await findPin(pin)); });
directories.get("/districts", async (req, res) => { const { state } = z.object({ state: stateIn }).parse(req.query); kept(res).json({ districts: await districtsOf(state) }); });
directories.get("/places", async (req, res) => {
  const { state, district } = z.object({ state: stateIn, district: z.string().max(80) }).parse(req.query);
  kept(res).json({ places: await placesOf(state, district) });
});
directories.get("/ifsc/:ifsc", async (req, res) => { res.json(await findIfsc(z.string().regex(IFSC_CODE, "Check the IFSC").parse(req.params.ifsc))); });
directories.get("/branches", async (req, res) => {
  const { bank, state, q } = z.object({ bank: z.string().max(120), state: stateIn, q: z.string().trim().min(2).max(60) }).parse(req.query);
  kept(res).json(await branchesOf(bank, state, q));
});
