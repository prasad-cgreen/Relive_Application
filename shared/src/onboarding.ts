// Partner onboarding: what a new partner fills in, and what each step still needs. The same rules run in the form and again
// on the server when it is submitted. Design: docs/partner-onboarding.md.
import { z } from "zod";
import type { PartnerKind } from "./index.js";

/** OTP_PENDING: submitted and saved, but the code from their phone is still missing. */
export const ONBOARDING_STATUSES = ["DRAFT", "OTP_PENDING", "WAITING", "SENT_BACK", "APPROVED"] as const;
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number];
export const ONBOARDING_STEPS = ["Basic information", "Area of operations", "User KYC", "Bank details", "Check"] as const;
export type OnboardingStep = 0 | 1 | 2 | 3 | 4;

export const PHOTO_KINDS = ["shop", "aadhaarFront", "aadhaarBack", "panFront", "panBack", "other1", "other2", "bankProof"] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];
export const PHOTO_LABEL: Record<PhotoKind, string> = {
  shop: "Shop selfie", aadhaarFront: "Aadhaar front", aadhaarBack: "Aadhaar back", panFront: "PAN front", panBack: "PAN back",
  other1: "Other document 1", other2: "Other document 2", bankProof: "Passbook or cancelled cheque",
};
/** An agent has no shop: their selfie is taken where they work. */
export const photoLabel = (photo: PhotoKind, kind: PartnerKind) => (photo === "shop" && kind === "AGENT" ? "Selfie" : PHOTO_LABEL[photo]);
/** What has to be there, by step. The other documents are optional. */
export const NEEDED_PHOTOS: Record<OnboardingStep, readonly PhotoKind[]> = { 0: [], 1: ["shop"], 2: ["aadhaarFront", "aadhaarBack", "panFront", "panBack"], 3: ["bankProof"], 4: [] };
/** After the browser made it smaller. A photo of 1600 pixels is about 300 KB. */
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;

export const ONBOARDING_CONSENT_VERSION = "partner-onboarding-v1";

/** Always in capitals, however it was typed, so that the same name is never written in two ways. */
const text = (most: number) => z.string().trim().toUpperCase().max(most, `Use at most ${most} characters`);
const typed = (pattern: RegExp) => z.string().regex(pattern, "Check what you typed");
/** Saved as it is typed, so anything can still be unfinished here. Only the last 4 digits of an Aadhaar number are ever sent. */
export const onboardingDetailsSchema = z.object({
  placement: z.enum(["RIGHT", "WRONG"]).nullable(), placementNote: text(120), // is their level right, and who they work under?
  name: text(80), firm: text(80), whatsapp: typed(/^\d{0,10}$/), email: text(120),
  pin: typed(/^\d{0,6}$/), state: text(60), district: text(80), taluka: text(80), city: text(80), address: text(200), shopAddress: text(200),
  // accuracy: in metres, as the phone reports it
  place: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().nonnegative().max(1_000_000), at: z.iso.datetime() }).nullable(),
  aadhaarLast4: typed(/^(\d{4})?$/), pan: typed(/^[A-Z0-9]{0,10}$/), otherDoc: text(80),
  ifsc: typed(/^[A-Z0-9]{0,11}$/), bankType: text(60), bank: text(120), bankState: text(60), branch: text(160), account: typed(/^\d{0,18}$/), accountAgain: typed(/^\d{0,18}$/),
});
export type OnboardingDetails = z.infer<typeof onboardingDetailsSchema>;
export const BLANK_DETAILS: OnboardingDetails = {
  placement: null, placementNote: "", name: "", firm: "", whatsapp: "", email: "",
  pin: "", state: "", district: "", taluka: "", city: "", address: "", shopAddress: "", place: null,
  aadhaarLast4: "", pan: "", otherDoc: "", ifsc: "", bankType: "", bank: "", bankState: "", branch: "", account: "", accountAgain: "",
};

/** What our lists say about a code. MISSING: it isn't in them. OFFLINE: it couldn't be looked up, so the rest is filled in by hand. */
export type Lookup = "FOUND" | "MISSING" | "OFFLINE" | null;
/** Everything the rules look at. */
export type OnboardingAnswers = OnboardingDetails & { kind: PartnerKind; pinLookup: Lookup; ifscLookup: Lookup; photos: Partial<Record<PhotoKind, unknown>>; consent: boolean };

/** An agent works for Relive under their own name. Everyone else has a firm, and is called by its name. */
export const hasFirm = (kind: PartnerKind) => kind !== "AGENT";
/** What they are called on the dashboards: "" while it isn't filled in. */
export const calledAs = (kind: PartnerKind, { firm, name }: { firm: string; name: string }) => (hasFirm(kind) && firm) || name;

// ─── The codes ───────────────────────────────────────────────────────────────

export const PIN_CODE = /^[1-9]\d{5}$/;
export const PAN_CODE = /^[A-Z]{5}\d{4}[A-Z]$/;
export const IFSC_CODE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const MOBILE = /^[6-9]\d{9}$/;
/** So far it can still become a PAN: letters where letters go, digits where digits go. */
export const panSoFar = (pan: string) => [...pan].every((sign, index) => (index < 5 || index === 9 ? /[A-Z]/ : /\d/).test(sign));
/** What the letters of a PAN say by themselves: the 4th is P for a person, the 5th is the first letter of their surname. */
export function panOdd(pan: string, name: string): string | null {
  if (!PAN_CODE.test(pan)) return null;
  if (pan[3] !== "P") return `The 4th letter of a person's PAN is P, and this one has ${pan[3]}`;
  const words = name.toUpperCase().split(/[\s.]+/).filter(Boolean);
  return words.length && !words.some((word) => word.startsWith(pan[4]!)) ? `The 5th letter of a PAN is the first letter of the surname. This one has ${pan[4]}, which doesn't fit ${name.trim()}` : null;
}
// Aadhaar's own check digit (Verhoeff): one wrong digit, or two neighbours swapped, is always noticed.
const TIMES = ["0123456789", "1234067895", "2340178956", "3401289567", "4012395678", "5987604321", "6598710432", "7659821043", "8765932104", "9876543210"];
const SWAP = ["0123456789", "1576283094", "5803796142", "8916043527", "9453126870", "4286573901", "2793806415", "7046913258"];
export const isAadhaar = (digits: string) =>
  /^[2-9]\d{11}$/.test(digits) && [...digits].reverse().reduce((sum, digit, index) => Number(TIMES[sum]![Number(SWAP[index % 8]![Number(digit)])]), 0) === 0;

// ─── Where the shop is ───────────────────────────────────────────────────────

/** Metres: a location rougher than this doesn't show which shop it is. */
export const COARSE_LOCATION = 100;
/** Km from the middle of a PIN code. */
export function kmBetween([lat, lng]: readonly [number, number], place: { lat: number; lng: number }) {
  return Math.round(Math.hypot((place.lat - lat) * 111.2, (place.lng - lng) * 111.2 * Math.cos((lat * Math.PI) / 180)));
}
export const metres = (accuracy: number) => (accuracy >= 1000 ? `${(accuracy / 1000).toFixed(1)} km` : `${Math.max(1, Math.round(accuracy))} m`);
export const aboutKm = (km: number) => (km < 1 ? "Less than 1 km" : `About ${km} km`);

// ─── What each step still needs. Empty: go on ────────────────────────────────

export type OnboardingProblems = Record<string, string>;
export function problemsIn(step: OnboardingStep, form: OnboardingAnswers): OnboardingProblems {
  const found: OnboardingProblems = {};
  const need = (ok: unknown, key: string, message: string) => { if (!ok) found[key] = message; };
  if (step === 0) {
    need(form.placement, "placement", "Tell us if this is right");
    if (form.placement === "WRONG") need(form.placementNote.trim(), "placementNote", "Write what it should be");
    need(/^[\p{L}][\p{L}\p{M} .']{2,}$/u.test(form.name.trim()), "name", "Enter the full name, letters only");
    if (hasFirm(form.kind)) need(form.firm.trim().length > 1, "firm", "Enter the firm name");
    need(MOBILE.test(form.whatsapp), "whatsapp", "Enter a 10-digit WhatsApp number");
    need(/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(form.email), "email", "Enter an email address, like name@example.com");
  }
  if (step === 1) {
    if (!PIN_CODE.test(form.pin)) found.pin = "Enter the 6-digit PIN code";
    else if (!form.pinLookup) found.pin = "Still looking up this PIN code. Try again in a moment";
    if (!found.pin) {
      need(form.state, "state", "Choose the state");
      need(form.district.trim(), "district", "Enter the district");
      need(form.taluka.trim(), "taluka", "Enter the taluka");
      need(form.city.trim(), "city", "Choose the city or village");
    }
    need(form.address.trim().length > 7, "address", "Enter the full address");
    need(form.shopAddress.trim().length > 7, "shopAddress", hasFirm(form.kind) ? "Enter the shop address" : "Enter the work address");
    need(form.place, "place", "Save the location");
  }
  if (step === 2) {
    need(/^\d{4}$/.test(form.aadhaarLast4), "aadhaar", "Enter all 12 digits");
    need(PAN_CODE.test(form.pan), "pan", "A PAN has 5 letters, 4 digits and 1 letter, like ABCDE1234F");
  }
  if (step === 3) {
    if (!IFSC_CODE.test(form.ifsc)) found.ifsc = "An IFSC has 4 letters, a zero, then 6 letters or digits";
    else if (form.ifscLookup === "MISSING") found.ifsc = "There is no such IFSC. Check it against the passbook";
    else if (!form.ifscLookup) found.ifsc = "Still looking up this IFSC. Try again in a moment";
    if (!found.ifsc) {
      need(form.bankType, "bankType", "Choose the bank type");
      need(form.bank.trim(), "bank", "Choose the bank");
      need(form.bankState, "bankState", "Choose the state of the branch");
      need(form.branch.trim(), "branch", "Enter the branch");
    }
    need(/^\d{9,18}$/.test(form.account), "account", "Enter the account number, 9 to 18 digits");
    if (!found.account) need(form.account === form.accountAgain, "accountAgain", "The two account numbers are different. Check them against the passbook");
  }
  for (const kind of NEEDED_PHOTOS[step]) need(form.photos[kind], kind, "Add this photo");
  if (step === 4) need(form.consent, "consent", "Tick this to go on");
  return found;
}
/** The first step that isn't finished, for whoever carries on later. 4: only the last look is left. */
export const firstOpenStep = (form: OnboardingAnswers): OnboardingStep => (([0, 1, 2, 3] as const).find((step) => Object.keys(problemsIn(step, form)).length > 0) ?? 4);

// ─── Adding someone, and what the Super Admin decides ────────────────────────

const levels = ["SUPER_DISTRIBUTOR", "DISTRIBUTOR", "MERCHANT", "AGENT"] as const satisfies readonly PartnerKind[]; // an agent only by the Super Admin
const parentId = z.uuid("Choose who they work under").nullable();
/** together: whoever adds them fills in the form with them. */
export const addOnboardingSchema = z.object({ kind: z.enum(levels), parentId: parentId.default(null), mobile: z.string().max(20), together: z.boolean().default(false) });
const version = z.number().int().nonnegative(); // of the onboarding as it was on their screen
export const approveOnboardingSchema = z.object({ version });
export const sendBackSchema = z.object({ version, step: z.literal([0, 1, 2, 3], "Choose the part to fix"), reason: z.string().trim().min(5, "Write what they should do").max(300) });
export const placementSchema = z.object({ version, kind: z.enum(levels), parentId });

// ─── What the API answers ────────────────────────────────────────────────────

/** Someone above the new partner. person and city: known when they were onboarded with this form themselves. */
export type OnboardingAbove = { kind: PartnerKind; name: string; person: string; city: string; mobileLast4: string };
export type OnboardingView = {
  id: string; kind: PartnerKind; status: OnboardingStatus; mobile: string; mobileConfirmed: boolean; createdAt: string; version: number;
  details: OnboardingDetails; pinLookup: Lookup; pinSpot: [number, number] | null; ifscLookup: Lookup;
  photos: Partial<Record<PhotoKind, { bytes: number; at: string }>>;
  above: OnboardingAbove[]; // from just below Relive down to who they work under
  sentBack: { step: OnboardingStep; reason: string } | null; filledBy: string | null;
  panUsed: boolean; accountUsed: boolean; // by another partner
};
export type OnboardingCheck = { ok: boolean; title: string; text: string };
export type OnboardingReview = OnboardingView & {
  checks: OnboardingCheck[]; history: { at: string; by: string; what: string }[]; consentAt: string | null; agentId: string | null; parentId: string | null;
};
/** One line in the list of new partners. mobile: for the Super Admin, to call them; for others only the last 4 digits. */
export type OnboardingRow = {
  id: string; kind: PartnerKind; parentId: string | null; status: Exclude<OnboardingStatus, "APPROVED">; name: string; firm: string; city: string; under: string | null;
  mobile: string | null; mobileLast4: string; started: boolean; step: OnboardingStep; toLookAt: number; sentBack: string | null; last: { what: string; at: string } | null;
};
