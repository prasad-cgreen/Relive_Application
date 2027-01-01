// Partner onboarding: from the mobile number someone above adds, through the form and the OTP, to the Super Admin's approval.
// Only then is there a partner (a row in agents), so nothing that works for partners works before. Design: docs/partner-onboarding.md.
import {
  aboutKm, aLevel, BLANK_DETAILS, calledAs, COARSE_LOCATION, firstOpenStep, hasFirm, kmBetween, LEVEL_NAME, metres, mobileSchema, NEEDED_PHOTOS, ONBOARDING_CONSENT_VERSION, PAN_CODE, PARENT_KIND, panOdd, photoLabel, problemsIn,
  type OnboardingAbove, type OnboardingAnswers, type OnboardingCheck, type OnboardingDetails, type OnboardingReview, type OnboardingRow, type OnboardingStatus,
  type OnboardingStep, type OnboardingView, type PartnerKind, type PhotoKind,
} from "@relive/shared";
import { randomUUID } from "node:crypto";
import { production } from "../database/clients.js";
import type { Prisma } from "../generated/relive/client.js";
import { decrypt, encrypt, hashAccount, hashMobile, hashOtp, hashPan, hashToken, newToken, openBytes, sealBytes, secureEqual } from "../lib/crypto.js";
import { HttpError, ProviderError, SUPPORT_EMAIL } from "../lib/errors.js";
import { assertSendAllowed, LOCKOUT_MS, OTP_MAX_FAILED_ATTEMPTS, OTP_RESEND_AFTER_MS, OTP_SEND_WINDOW_MS, OTP_TTL_MS, secondsUntil } from "../lib/requests.js";
import { findIfsc, findPin, isListedIfsc } from "./directories.js";
import { placeUnder, savePartner, type Manager } from "./hierarchy.js";
import { providers, type MockScenario } from "./providers.js";

/** Whoever has the form open. SELF: the new partner. HELPER: a distributor above them. STAFF: the Super Admin. */
export type Actor = { as: "SELF" | "HELPER" | "STAFF"; name: string };
const helps = (actor: Actor) => actor.as !== "SELF";

const above = { select: { id: true, name: true, kind: true, mobileLast4: true, parentId: true } } as const;
const include = {
  parent: { select: { ...above.select, parent: above } },
  photos: { select: { kind: true, bytes: true, createdAt: true } },
} satisfies Prisma.PartnerOnboardingInclude;
type Row = Prisma.PartnerOnboardingGetPayload<{ include: typeof include }>;
const gone = () => new HttpError(404, "ONBOARDING_NOT_FOUND", "This new partner is no longer in the list");
const changed = () => new HttpError(409, "ONBOARDING_CHANGED", "Something changed in the meantime. Look at it again", true);

/** The new partners someone manages: those who will work in their network. The Super Admin: everyone. */
export const onboardingsOf = (manager: Manager): Prisma.PartnerOnboardingWhereInput => (manager ? { OR: [{ parentId: manager.id }, { parent: { parentId: manager.id } }] } : {});

export async function findOnboarding(where: Prisma.PartnerOnboardingWhereInput): Promise<Row> {
  const row = await production.partnerOnboarding.findFirst({ where, include });
  if (!row) throw gone();
  return row;
}

// ─── What they filled in ─────────────────────────────────────────────────────

/** In capitals, also what was saved before the form did that by itself. */
export const read = (row: { id: string; details: Uint8Array | null }): OnboardingDetails => ({
  ...BLANK_DETAILS,
  ...(row.details && JSON.parse(openBytes(row.details, `${row.id}:details`).toString("utf8"), (_, value: unknown) => (typeof value === "string" ? value.toUpperCase() : value)) as Partial<OnboardingDetails>),
});
const photosOf = (row: Row) => Object.fromEntries(row.photos.map(({ kind, bytes, createdAt }) => [kind, { bytes, at: createdAt.toISOString() }])) as OnboardingView["photos"];
/** How someone is called: their firm or their name, or their number while neither is known. */
const titleOf = (row: Row, details = read(row)) => calledAs(row.kind, details) || `New ${LEVEL_NAME[row.kind]}, number ending ${row.mobileLast4}`;
const event = (by: string, what: string) => ({ create: { by, what } });

/** With what our lists say. full: also asks for a new IFSC that isn't in them yet; otherwise it only counts as not checked. */
async function answers(row: Row, details: OnboardingDetails, { full, consent = false }: { full: boolean; consent?: boolean }): Promise<OnboardingAnswers & { pinSpot: [number, number] | null }> {
  const pin = /^\d{6}$/.test(details.pin) ? await findPin(details.pin) : null;
  const ifsc = details.ifsc.length === 11 ? (full ? (await findIfsc(details.ifsc)).lookup : (await isListedIfsc(details.ifsc)) ? "FOUND" : "OFFLINE") : null;
  return { ...details, kind: row.kind, pinLookup: pin?.lookup ?? null, pinSpot: pin?.spot ?? null, ifscLookup: ifsc, photos: photosOf(row), consent };
}

/** Name, person and city of partners, as they filled them in themselves when they were onboarded. */
export async function onboardedAs(agentIds: string[]) {
  const rows = await production.partnerOnboarding.findMany({ where: { agentId: { in: agentIds } }, orderBy: { approvedAt: "asc" }, select: { id: true, agentId: true, details: true } });
  return new Map(rows.map((row) => { const { name, city } = read(row); return [row.agentId!, { id: row.id, person: name, city }]; })); // the latest one wins
}
async function chainOf(row: Row): Promise<OnboardingAbove[]> {
  const chain = [row.parent?.parent, row.parent].filter((one) => one != null);
  const known = await onboardedAs(chain.map(({ id }) => id));
  return chain.map((one) => ({ kind: one.kind, name: one.name, person: known.get(one.id)?.person ?? "", city: known.get(one.id)?.city ?? "", mobileLast4: one.mobileLast4 }));
}

/** Others with the same PAN or bank account. */
async function sameAs(row: Row) {
  const either = [...(row.panHash ? [{ panHash: row.panHash }] : []), ...(row.accountHash ? [{ accountHash: row.accountHash }] : [])];
  const others = either.length ? await production.partnerOnboarding.findMany({ where: { id: { not: row.id }, mobileHash: { not: row.mobileHash }, OR: either }, include }) : [];
  return {
    pan: others.filter((one) => row.panHash && one.panHash === row.panHash).map((one) => titleOf(one)),
    account: others.filter((one) => row.accountHash && one.accountHash === row.accountHash).map((one) => titleOf(one)),
  };
}

const OPEN: OnboardingStatus[] = ["DRAFT", "SENT_BACK"]; // can be filled in. The Super Admin can put something right at any time
export const isSubmitted = (row: Row) => !OPEN.includes(row.status);
const closed = () => new HttpError(409, "ONBOARDING_CLOSED", "This form was already submitted, so it can't be changed now");
/** The form, for whoever has it open. After submitting, only the partner and the Super Admin still see what is in it. */
export async function viewOf(row: Row, actor: Actor): Promise<OnboardingView> {
  const details = read(row);
  const hidden = actor.as === "HELPER" && !OPEN.includes(row.status);
  const [form, chain, same] = await Promise.all([answers(row, details, { full: true }), chainOf(row), sameAs(row)]);
  const { pinLookup, ifscLookup, pinSpot } = form;
  return {
    id: row.id, kind: row.kind, status: row.status, mobile: decrypt(row.mobileEncrypted), mobileConfirmed: Boolean(row.mobileConfirmedAt), createdAt: row.createdAt.toISOString(), version: row.version,
    details: hidden ? { ...BLANK_DETAILS, name: details.name, firm: details.firm } : details, pinLookup, ifscLookup, pinSpot, photos: hidden ? {} : photosOf(row), above: chain,
    sentBack: row.sentBackReason ? { step: (row.sentBackStep ?? 0) as OnboardingStep, reason: row.sentBackReason } : null, filledBy: row.filledBy,
    panUsed: !hidden && same.pan.length > 0, accountUsed: !hidden && same.account.length > 0,
  };
}

// ─── Adding someone ──────────────────────────────────────────────────────────

/** Adds a new partner by level and number. Their form is open from then on, at the normal sign-in page. */
export async function addOnboarding(manager: Manager, actor: Actor, given: { kind: PartnerKind; parentId: string | null; mobile: string; together: boolean }) {
  const mobile = mobileSchema.parse(given.mobile);
  const parentId = (await placeUnder(manager, given.kind, given.parentId)) ?? null;
  const needed = PARENT_KIND[given.kind];
  if (needed && !parentId) throw new HttpError(422, "PARENT_REQUIRED", `Choose the ${LEVEL_NAME[needed]} they work under`);
  const mobileHash = hashMobile(mobile);
  const [partner, waiting] = await Promise.all([
    production.agent.findFirst({ where: { mobileHash }, select: { name: true, kind: true, archivedAt: true, parentId: true, parent: { select: { parentId: true } } } }),
    production.partnerOnboarding.findFirst({ where: { mobileHash, status: { not: "APPROVED" } }, include }),
  ]);
  const mine = (one: { parentId: string | null; parent: { parentId: string | null } | null }) => !manager || one.parentId === manager.id || one.parent?.parentId === manager.id;
  // Someone deleted earlier comes back when the Super Admin adds them again.
  const taken = partner && !(partner.archivedAt && !manager) ? { title: partner.name, one: partner } : waiting ? { title: titleOf(waiting), one: waiting } : null;
  if (taken) {
    throw new HttpError(409, "PARTNER_EXISTS", mine(taken.one)
      ? `This number is already ${taken.title}, ${aLevel(taken.one.kind)}. Nobody was added`
      : `This number is already registered with Relive, so it can't be added here. Email ${SUPPORT_EMAIL} for help`);
  }
  try {
    return await production.partnerOnboarding.create({
      data: {
        kind: given.kind, parentId, mobileHash, mobileLast4: mobile.slice(-4), mobileEncrypted: encrypt(mobile), filledBy: given.together ? actor.name : null,
        events: event(actor.name, given.together ? "Added, filling it in with them" : "Added"),
      },
      include,
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error; // someone else added this number at the same moment
    throw new HttpError(409, "PARTNER_EXISTS", "This number was just added by someone else");
  }
}

/** Everyone who isn't a partner yet, the longest waiting last. */
export async function listOnboardings(manager: Manager): Promise<OnboardingRow[]> {
  const rows = await production.partnerOnboarding.findMany({
    where: { status: { not: "APPROVED" }, AND: [onboardingsOf(manager)] }, orderBy: { updatedAt: "desc" }, include: { ...include, events: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  return Promise.all(rows.map(async (row) => {
    const details = read(row);
    const form = await answers(row, details, { full: false });
    const [last] = row.events;
    return {
      id: row.id, kind: row.kind, parentId: row.parentId, status: row.status as OnboardingRow["status"], name: details.name, firm: details.firm, city: details.city, under: row.parent?.name ?? null,
      mobile: manager ? null : decrypt(row.mobileEncrypted), mobileLast4: row.mobileLast4, started: !isBlank(row), step: firstOpenStep(form),
      toLookAt: !manager && row.status === "WAITING" ? (await checksOf(row)).filter((check) => !check.ok).length : 0,
      sentBack: row.sentBackReason, last: last ? { what: last.what, at: last.createdAt.toISOString() } : null,
    };
  }));
}

/** Nothing personal is in it yet. */
export const isBlank = (row: Row) => !row.details && row.photos.length === 0 && !row.mobileConfirmedAt;

/** Takes someone off the list, with everything they filled in. A distributor only while nothing is filled in. */
export async function removeOnboarding(row: Row, manager: Manager) {
  if (manager && !isBlank(row)) throw new HttpError(403, "SUPER_ADMIN_ONLY", `They started filling it in, so only Relive can remove them. Email ${SUPPORT_EMAIL} for help`);
  const { count } = await production.partnerOnboarding.deleteMany({ where: { id: row.id, version: row.version, status: { not: "APPROVED" } } });
  if (!count) throw changed();
}

// ─── Filling it in ───────────────────────────────────────────────────────────

/**
 * Saves while the form is open and nobody else saved at the same moment; then it is tried again with what they saved. After it
 * is submitted only the Super Admin can still change it. `what`: that change in words, for the history.
 */
async function change(row: Row, actor: Actor, data: (row: Row) => Prisma.PartnerOnboardingUncheckedUpdateManyInput, also?: (tx: Prisma.TransactionClient, row: Row) => Promise<unknown>, what?: (row: Row) => string): Promise<Row> {
  for (let attempt = 0, now = row; attempt < 5; attempt += 1, now = await findOnboarding({ id: row.id })) {
    const late = isSubmitted(now);
    if (late && actor.as !== "STAFF") throw closed();
    const helped = helps(actor) && !late;
    const told = late ? what?.(now) : helped && now.filledBy !== actor.name && (now.status === "DRAFT" ? "Fills it in for them" : "Fixes it for them");
    const saved = await production.$transaction(async (tx) => {
      const { count } = await tx.partnerOnboarding.updateMany({
        where: { id: row.id, version: now.version, status: now.status }, data: { ...data(now), ...(helped && { filledBy: actor.name }), version: { increment: 1 } },
      });
      if (!count) return false;
      if (told) await tx.partnerOnboardingEvent.create({ data: { onboardingId: row.id, by: actor.name, what: told } });
      await also?.(tx, now);
      return true;
    });
    if (saved) return findOnboarding({ id: row.id });
  }
  throw changed();
}

/** As the form calls them, for the history: what was changed, never from what to what. */
const FIELD_NAME: Partial<Record<keyof OnboardingDetails, string>> = {
  name: "Name", firm: "Firm name", whatsapp: "WhatsApp no.", email: "Email ID", pin: "Pincode", state: "State", district: "District", taluka: "Taluka", city: "City / village", address: "Full address",
  shopAddress: "Shop or work address", place: "Location", aadhaarLast4: "Aadhaar number", pan: "PAN number", otherDoc: "Other document", ifsc: "IFSC code", bankType: "Bank type", bank: "Bank name",
  bankState: "Bank branch state", branch: "Bank branch name", account: "Account number",
};
const allProblems = (form: OnboardingAnswers) => Object.assign({}, ...([0, 1, 2, 3] as const).map((step) => problemsIn(step, form))) as Record<string, string>;

export async function saveDetails(row: Row, actor: Actor, changes: Partial<OnboardingDetails>) {
  const merged = (now: Row) => {
    const before = read(now);
    // The Super Admin settles the level and who they work under in its own window.
    return { before, details: { ...before, ...changes, ...(isSubmitted(now) && { placement: before.placement, placementNote: before.placementNote }) } };
  };
  if (isSubmitted(row) && actor.as === "STAFF") {
    // What was complete stays complete.
    const { before, details } = merged(row);
    const [was, is] = (await Promise.all([answers(row, before, { full: true }), answers(row, details, { full: true })])).map(allProblems) as [Record<string, string>, Record<string, string>];
    const problems = Object.fromEntries(Object.entries(is).filter(([key]) => !was[key]));
    const [first] = Object.values(problems);
    if (first) throw new HttpError(422, "ONBOARDING_INCOMPLETE", first, false, { problems });
  }
  return change(row, actor, (now) => {
    const { details } = merged(now);
    return {
      details: sealBytes(Buffer.from(JSON.stringify(details)), `${row.id}:details`), panHash: PAN_CODE.test(details.pan) ? hashPan(details.pan) : null,
      accountHash: details.account.length >= 9 ? hashAccount(details.account) : null,
      ...(changes.placement && !isSubmitted(now) && { placedByRelive: false }), // their own answer again
    };
  }, async (tx, now) => {
    if (!now.agentId) return;
    // Already a partner: the dashboards show the new name too.
    const [was, is] = [read(now), merged(now).details].map((details) => calledAs(now.kind, details));
    if (was !== is) await tx.agent.update({ where: { id: now.agentId }, data: { name: is } });
  }, (now) => {
    const { before, details } = merged(now);
    const names = (Object.keys(FIELD_NAME) as (keyof OnboardingDetails)[]).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(details[key])).map((key) => FIELD_NAME[key]);
    return names.length ? `Changed: ${names.join(", ")}` : "";
  });
}

/** Only JPEG: the browser always sends that, and nothing else is ever shown on the Super Admin's page. */
export function savePhoto(row: Row, actor: Actor, kind: PhotoKind, photo: Buffer) {
  if (photo.length < 1000 || photo.subarray(0, 3).toString("hex") !== "ffd8ff") throw new HttpError(422, "NOT_A_PHOTO", "This photo can't be used. Take it again, or choose another one");
  const content = sealBytes(photo, `${row.id}:${kind}`);
  const given = { content, bytes: photo.length, createdAt: new Date() };
  return change(row, actor, () => ({}), (tx) => tx.partnerOnboardingPhoto.upsert({ where: { onboardingId_kind: { onboardingId: row.id, kind } }, create: { onboardingId: row.id, kind, ...given }, update: given }),
    (now) => `New photo: ${photoLabel(kind, now.kind)}`);
}
export async function removePhoto(row: Row, actor: Actor, kind: PhotoKind) {
  if (isSubmitted(row) && actor.as === "STAFF" && Object.values(NEEDED_PHOTOS).flat().includes(kind)) throw new HttpError(422, "PHOTO_NEEDED", "This photo is needed. Choose the new one, and it takes its place");
  return change(row, actor, () => ({}), (tx) => tx.partnerOnboardingPhoto.deleteMany({ where: { onboardingId: row.id, kind } }), (now) => `Photo removed: ${photoLabel(kind, now.kind)}`);
}

export async function photoOf(id: string, kind: PhotoKind) {
  const photo = await production.partnerOnboardingPhoto.findUnique({ where: { onboardingId_kind: { onboardingId: id, kind } }, select: { content: true } });
  if (!photo) throw new HttpError(404, "PHOTO_NOT_FOUND", "This photo isn't there any more");
  return openBytes(photo.content, `${id}:${kind}`);
}

/** All photos of one partner, for the report. Null: this one can't be unlocked. */
export async function photosIn(id: string) {
  const photos = await production.partnerOnboardingPhoto.findMany({ where: { onboardingId: id }, select: { kind: true, content: true } });
  return photos.map(({ kind, content }) => {
    let jpeg: Buffer | null = null;
    try { jpeg = openBytes(content, `${id}:${kind}`); } catch { /* saved with another key, or damaged */ }
    return { kind: kind as PhotoKind, jpeg };
  });
}

/**
 * Only until the number is confirmed: after that it is how they sign in. The Super Admin can until the approval, and the new
 * number needs an OTP again. `session`: the phone this is done on stays signed in.
 */
export async function correctMobile(row: Row, actor: Actor, given: string, session?: string) {
  const mobile = mobileSchema.parse(given);
  const mobileHash = hashMobile(mobile);
  if (mobileHash === row.mobileHash) return row;
  const staff = actor.as === "STAFF" && row.status !== "APPROVED";
  if (row.mobileConfirmedAt && !staff) throw new HttpError(409, "NUMBER_CONFIRMED", "This number is confirmed, so it can't be changed here");
  if (await production.agent.findFirst({ where: { mobileHash, archivedAt: null }, select: { id: true } })) throw new HttpError(409, "PARTNER_EXISTS", "This number is already registered with Relive");
  const details = read(row);
  try {
    const { count } = await production.partnerOnboarding.updateMany({
      where: { id: row.id, version: row.version, ...(!staff && { mobileConfirmedAt: null }), status: row.status },
      data: {
        mobileConfirmedAt: null, ...(row.status === "WAITING" && { status: "OTP_PENDING" }),
        mobileHash, mobileLast4: mobile.slice(-4), mobileEncrypted: encrypt(mobile), mobileWasLast4: row.mobileWasLast4 ?? row.mobileLast4, version: { increment: 1 },
        ...(row.details && details.whatsapp === decrypt(row.mobileEncrypted) && { details: sealBytes(Buffer.from(JSON.stringify({ ...details, whatsapp: mobile })), `${row.id}:details`) }),
      },
    });
    if (!count) throw changed();
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") throw new HttpError(409, "PARTNER_EXISTS", "This number is already registered with Relive");
    throw error;
  }
  await production.$transaction([
    production.partnerOnboardingEvent.create({ data: { onboardingId: row.id, by: helps(actor) ? actor.name : titleOf(row, details), what: `Mobile number corrected from the one ending ${row.mobileLast4}${row.mobileConfirmedAt ? ". The new one needs an OTP" : ""}` } }),
    production.partnerOnboardingOtp.updateMany({ where: { onboardingId: row.id, status: "PENDING" }, data: { status: "EXPIRED" } }),
    production.partnerOnboardingSession.deleteMany({ where: { onboardingId: row.id, ...(session && { tokenHash: { not: hashToken(session) } }) } }),
  ]);
  return findOnboarding({ id: row.id });
}

/**
 * Everything is saved already; this checks it and closes the form. The OTP is only asked after that, so nobody is lost when
 * it doesn't arrive. It isn't asked again of a partner who fixes something themselves.
 */
export async function submitOnboarding(row: Row, actor: Actor) {
  if (isSubmitted(row)) throw closed();
  const details = read(row);
  const form = await answers(row, details, { full: true, consent: true });
  const step = firstOpenStep(form);
  if (step < 4) throw new HttpError(422, "ONBOARDING_INCOMPLETE", "Something is still missing", false, { step, problems: problemsIn(step, form) });
  const status = row.mobileConfirmedAt && !helps(actor) ? "WAITING" : "OTP_PENDING";
  const now = new Date();
  return change(row, actor, (current) => {
    if (current.version !== row.version) throw changed(); // not what was just checked
    return { status, submittedAt: now, consentAt: now, consentVersion: ONBOARDING_CONSENT_VERSION, sentBackStep: null, sentBackReason: null };
  }, (tx) => tx.partnerOnboardingEvent.create({ data: { onboardingId: row.id, by: helps(actor) ? actor.name : titleOf(row, details), what: helps(actor) ? "Filled in for them, and submitted" : "Submitted from their own phone" } }));
}

// ─── The OTP ─────────────────────────────────────────────────────────────────

// The same rules as for partners who sign in (app.ts), on the onboarding's own tables.
const notLocked = () => ({ OR: [{ otpBlockedUntil: null }, { otpBlockedUntil: { lte: new Date() } }] });
const lockedOut = () => new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many incorrect attempts. Please try again in 15 minutes", false, { retryAfterSeconds: LOCKOUT_MS / 1000 });
function assertNotLocked({ otpBlockedUntil }: { otpBlockedUntil: Date | null }) {
  if (otpBlockedUntil && otpBlockedUntil > new Date()) throw new HttpError(429, "OTP_ATTEMPTS_EXCEEDED", "Too many attempts. Please try again later", true, { retryAfterSeconds: secondsUntil(otpBlockedUntil) });
}

export async function sendOnboardingOtp(row: Row, scenario: MockScenario) {
  assertNotLocked(row);
  const [last, recentSends] = await Promise.all([
    production.partnerOnboardingOtp.findFirst({ where: { onboardingId: row.id, status: { not: "EXPIRED" } }, orderBy: { createdAt: "desc" } }), // expired: sent to a number that was corrected
    production.partnerOnboardingOtp.count({ where: { onboardingId: row.id, createdAt: { gt: new Date(Date.now() - OTP_SEND_WINDOW_MS) } } }),
  ]);
  assertSendAllowed(last, recentSends);
  const transactionId = randomUUID();
  const sent = await providers.sendOtp(undefined, decrypt(row.mobileEncrypted), scenario, transactionId);
  const now = Date.now();
  await production.$transaction([
    production.partnerOnboardingOtp.updateMany({ where: { onboardingId: row.id, status: "PENDING" }, data: { status: "EXPIRED" } }),
    production.partnerOnboardingOtp.create({ data: {
      id: transactionId, onboardingId: row.id, providerRef: sent.providerRef, otpHash: sent.otp ? hashOtp(transactionId, sent.otp) : null,
      expiresAt: new Date(now + OTP_TTL_MS), resendAfter: new Date(now + OTP_RESEND_AFTER_MS),
    } }),
  ]);
  return { transactionId, mobileLast4: row.mobileLast4, expiresInSeconds: OTP_TTL_MS / 1000, resendAfterSeconds: OTP_RESEND_AFTER_MS / 1000 };
}

export const findOnboardingOtp = (transactionId: string) => production.partnerOnboardingOtp.findUnique({ where: { id: transactionId } });

/** Checks an OTP and marks the number as confirmed. If only that was missing, the Super Admin can look at them now. */
export async function confirmOtp(row: Row, transactionId: string, otp: string, how: "FORM" | "SIGN_IN") {
  const sent = await production.partnerOnboardingOtp.findFirst({ where: { id: transactionId, onboardingId: row.id } });
  if (!sent) throw new HttpError(400, "OTP_TRANSACTION_NOT_FOUND", "OTP request was not found. Request a new OTP");
  assertNotLocked(row);
  if (sent.status === "USED") throw new HttpError(409, "OTP_ALREADY_USED", "This OTP has already been used. Request a new OTP");
  if (sent.status === "BLOCKED") throw lockedOut();
  if (sent.status === "EXPIRED" || sent.expiresAt <= new Date()) throw new HttpError(410, "OTP_EXPIRED", "This OTP has expired. Request a new OTP", true);

  // Counted before it is checked, so that many tries at the same moment can't get around the limit.
  const counted = await production.partnerOnboarding.updateMany({ where: { id: row.id, otpFailedCount: { lt: OTP_MAX_FAILED_ATTEMPTS }, ...notLocked() }, data: { otpFailedCount: { increment: 1 } } });
  if (!counted.count) throw lockedOut();
  let valid = sent.otpHash !== null && secureEqual(sent.otpHash, hashOtp(sent.id, otp));
  if (sent.otpHash === null && sent.providerRef) {
    try {
      await providers.verifyOtp(undefined, sent.providerRef, otp);
      valid = true;
    } catch (error) {
      if (!(error instanceof ProviderError && error.kind === "BUSINESS_FAILURE")) {
        await production.partnerOnboarding.updateMany({ where: { id: row.id, otpFailedCount: { gt: 0 } }, data: { otpFailedCount: { decrement: 1 } } }); // not their mistake
        throw error;
      }
    }
  }
  if (!valid) {
    const { otpFailedCount } = await production.partnerOnboarding.findUniqueOrThrow({ where: { id: row.id }, select: { otpFailedCount: true } });
    const left = OTP_MAX_FAILED_ATTEMPTS - otpFailedCount;
    if (left > 0) throw new HttpError(400, "INVALID_OTP", `Invalid OTP. ${left} attempt${left === 1 ? "" : "s"} left`, false, { attemptsRemaining: left });
    await production.$transaction([
      production.partnerOnboarding.update({ where: { id: row.id }, data: { otpFailedCount: 0, otpBlockedUntil: new Date(Date.now() + LOCKOUT_MS) } }),
      production.partnerOnboardingOtp.updateMany({ where: { onboardingId: row.id, status: "PENDING" }, data: { status: "BLOCKED" } }),
    ]);
    throw lockedOut();
  }

  await production.$transaction(async (tx) => {
    const used = await tx.partnerOnboardingOtp.updateMany({ where: { id: sent.id, status: "PENDING" }, data: { status: "USED", verifiedAt: new Date() } });
    if (!used.count) throw new HttpError(409, "OTP_ALREADY_USED", "This OTP has already been used. Request a new OTP");
    const now = await tx.partnerOnboarding.findUniqueOrThrow({ where: { id: row.id }, include });
    if (now.mobileHash !== row.mobileHash) throw changed(); // the number was corrected a moment ago
    const waiting = now.status === "OTP_PENDING";
    await tx.partnerOnboarding.update({ where: { id: row.id }, data: { otpFailedCount: 0, otpBlockedUntil: null, ...((waiting || !now.mobileConfirmedAt) && { mobileConfirmedAt: new Date(), version: { increment: 1 } }), ...(waiting && { status: "WAITING" }) } });
    if (waiting || !now.mobileConfirmedAt) await tx.partnerOnboardingEvent.create({ data: { onboardingId: row.id, by: titleOf(now), what: how === "SIGN_IN" ? "OTP confirmed by signing in" : "OTP confirmed" } });
  });
  return findOnboarding({ id: row.id });
}

// ─── The new partner's own form, on their phone ──────────────────────────────

export const ONBOARDING_SESSION_MS = 7 * 24 * 60 * 60_000; // so that they can finish it another day without an OTP
export async function startOnboardingSession(onboardingId: string) {
  const token = newToken();
  await production.partnerOnboardingSession.create({ data: { onboardingId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ONBOARDING_SESSION_MS) } });
  return token;
}
export const endOnboardingSession = (token: string) => production.partnerOnboardingSession.deleteMany({ where: { tokenHash: hashToken(token) } });
export async function onboardingOfSession(token: string | undefined): Promise<Row | null> {
  if (!token) return null;
  const session = await production.partnerOnboardingSession.findUnique({ where: { tokenHash: hashToken(token) }, include: { onboarding: { include } } });
  return session && session.expiresAt > new Date() ? session.onboarding : null;
}
/** Whoever is being onboarded with this number, for the sign-in page. */
export const onboardingByMobile = (mobile: string) => production.partnerOnboarding.findFirst({ where: { mobileHash: hashMobile(mobile), status: { not: "APPROVED" } }, include });
/** A new partner's form opens without an OTP while nothing personal is in it, and again on the same phone. */
export const opensWithoutOtp = (row: Row, onThisPhone: Row | null) => row.status === "DRAFT" && (isBlank(row) || onThisPhone?.id === row.id);

// ─── The Super Admin's decision ──────────────────────────────────────────────

/** What doesn't fit, for the Super Admin to look at. Never refused by itself: the lists aren't complete, and people do move. */
async function checksOf(row: Row): Promise<OnboardingCheck[]> {
  const details = read(row);
  const [{ pinLookup, pinSpot, ifscLookup }, same] = await Promise.all([answers(row, details, { full: false }), sameAs(row)]);
  const odd = panOdd(details.pan, details.name);
  const { place } = details;
  const place_ = `${LEVEL_NAME[row.kind]}${row.parent ? ` under ${row.parent.name}` : PARENT_KIND[row.kind] ? ", but nobody they work under" : ", directly under Relive"}`;
  const missing = Boolean(PARENT_KIND[row.kind] && !row.parent);
  const km = place && pinSpot ? kmBetween(pinSpot, place) : null;
  const rough = Boolean(place && place.accuracy > COARSE_LOCATION);
  return [
    !row.mobileConfirmedAt || row.status === "OTP_PENDING" ? { ok: false, title: "Mobile number", text: "Not confirmed with the OTP yet. The details are saved" }
      : row.mobileWasLast4 ? { ok: false, title: "Mobile number", text: `Confirmed with an OTP, but it was changed after they were added: from the one ending ${row.mobileWasLast4}` }
        : { ok: true, title: "Mobile number", text: "Confirmed with an OTP sent to their phone" },
    details.placement === "WRONG" ? { ok: false, title: "Level and who they work under", text: `They say “${place_}” is wrong. They wrote: “${details.placementNote}”` }
      : { ok: !missing, title: "Level and who they work under", text: `${row.placedByRelive ? "Corrected by the Super Admin" : "They confirmed it"}: ${place_}` },
    ...(hasFirm(row.kind) && !details.firm ? [{ ok: false, title: "Firm name", text: `Not filled in, and ${aLevel(row.kind)} needs one` }] : []), // they were an agent first
    { ok: !odd, title: "Name", text: `${odd ?? "The first letter of the surname fits the PAN"}. Compare the name with the PAN photo` },
    { ok: !same.pan.length, title: "PAN", text: same.pan.length ? `Already used by ${same.pan.join(", ")}` : "Not used by anyone else" },
    { ok: !same.account.length, title: "Bank account", text: same.account.length ? `Already used by ${same.account.join(", ")}` : "Not used by anyone else" },
    ...(details.pin && pinLookup === "MISSING" ? [{ ok: false, title: "PIN code", text: `${details.pin} isn't in the PIN code lists. Compare it with the address on the Aadhaar` }] : []),
    ...(details.ifsc && ifscLookup !== "FOUND" ? [{ ok: false, title: "IFSC", text: `${details.ifsc} isn't in our list of branches yet. Compare the bank and branch with the passbook` }] : []),
    ...(place ? [{
      ok: !rough && (km ?? 0) <= 10, title: hasFirm(row.kind) ? "Shop location" : "Work location",
      text: rough ? `Only accurate to about ${metres(place.accuracy)}, so it doesn't show where ${hasFirm(row.kind) ? "the shop is" : "they work"}` : km === null ? "Saved. The distance from this PIN code isn't known"
        : `${aboutKm(km)} ${km <= 10 ? "from the middle of" : "away from"} PIN ${details.pin}`,
    }] : []),
  ];
}

const STAFF: Actor = { as: "STAFF", name: "Super Admin" };
export async function reviewOf(row: Row): Promise<OnboardingReview> {
  const [view, checks, events] = await Promise.all([viewOf(row, STAFF), checksOf(row), production.partnerOnboardingEvent.findMany({ where: { onboardingId: row.id }, orderBy: { createdAt: "desc" } })]);
  return { ...view, checks, history: events.map(({ by, what, createdAt }) => ({ by, what, at: createdAt.toISOString() })), consentAt: row.consentAt?.toISOString() ?? null, agentId: row.agentId, parentId: row.parentId };
}

const decide = async (row: Row, version: number, statuses: OnboardingStatus[], data: Prisma.PartnerOnboardingUncheckedUpdateManyInput, what: string) => {
  if (row.version !== version) throw changed();
  await production.$transaction(async (tx) => {
    const { count } = await tx.partnerOnboarding.updateMany({ where: { id: row.id, version, status: { in: statuses } }, data: { ...data, version: { increment: 1 } } });
    if (!count) throw changed();
    await tx.partnerOnboardingEvent.create({ data: { onboardingId: row.id, by: STAFF.name, what } });
  });
  return findOnboarding({ id: row.id });
};

export const sendBack = (row: Row, { version, step, reason }: { version: number; step: number; reason: string }) =>
  decide(row, version, ["WAITING", "OTP_PENDING"], { status: "SENT_BACK", sentBackStep: step, sentBackReason: reason, consentAt: null, consentVersion: null }, `Sent back: ${reason}`);

/** Another level, or someone else above them. Everything they filled in stays. */
export async function placeOnboarding(row: Row, { version, kind, parentId }: { version: number; kind: PartnerKind; parentId: string | null }) {
  const under = (await placeUnder(null, kind, parentId)) ?? null;
  const needed = PARENT_KIND[kind];
  if (needed && !under) throw new HttpError(422, "PARENT_REQUIRED", `Choose the ${LEVEL_NAME[needed]} they work under`);
  const parent = under && await production.agent.findUnique({ where: { id: under }, select: { name: true } });
  const where = parent ? `under ${parent.name}` : "directly under Relive";
  const what = kind === row.kind ? `Moved from ${row.parent?.name ?? "nobody"} to ${parent ? parent.name : "Relive"}` : `Level changed from ${LEVEL_NAME[row.kind]} to ${LEVEL_NAME[kind]}, ${where}`;
  const details = sealBytes(Buffer.from(JSON.stringify({ ...read(row), placement: "RIGHT", placementNote: "" })), `${row.id}:details`);
  return decide(row, version, ["DRAFT", "OTP_PENDING", "WAITING", "SENT_BACK"], { kind, parentId: under, placedByRelive: true, ...(row.details && { details }) }, what);
}

/** Makes them a partner: from now on they sign in to their dashboard, and a CSP's QR code works. */
export async function approveOnboarding(row: Row, version: number) {
  if (row.status !== "WAITING") throw new HttpError(409, "NOT_WAITING", row.status === "OTP_PENDING" ? "First the OTP: their number isn't confirmed yet" : "They aren't waiting for approval");
  if (row.version !== version) throw changed();
  const details = read(row);
  if (details.placement !== "RIGHT") throw new HttpError(422, "PLACE_OPEN", "First settle their level and who they work under");
  const parentId = (await placeUnder(null, row.kind, row.parentId)) ?? null;
  const needed = PARENT_KIND[row.kind];
  if (needed && !parentId) throw new HttpError(422, "PARENT_REQUIRED", `Choose the ${LEVEL_NAME[needed]} they work under first`);
  if (hasFirm(row.kind) && !details.firm) throw new HttpError(422, "FIRM_MISSING", `${aLevel(row.kind).replace(/^a/, "A")} needs a firm name first`);
  const wrong = (await checksOf(row)).filter((check) => !check.ok).length;
  const name = calledAs(row.kind, details);
  // First this version is taken, so nobody else decides at the same moment. If something fails after the partner is saved,
  // approving again finds the same partner.
  const { count } = await production.partnerOnboarding.updateMany({ where: { id: row.id, version, status: "WAITING" }, data: { version: { increment: 1 } } });
  if (!count) throw changed();
  const partner = await savePartner(null, { name, mobile: decrypt(row.mobileEncrypted), kind: row.kind, parentId });
  await decide({ ...row, version: version + 1 }, version + 1, ["WAITING"], { status: "APPROVED", approvedAt: new Date(), agentId: partner.id }, wrong ? `Approved, with ${wrong} thing${wrong === 1 ? "" : "s"} marked to look at` : "Approved");
  await production.partnerOnboardingSession.deleteMany({ where: { onboardingId: row.id } });
  return { agentId: partner.id, name, email: details.email };
}
