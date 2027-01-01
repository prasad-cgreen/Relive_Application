import { z } from "zod";
import { COMMISSION_COLUMNS, COMMISSION_LABELS, DETAIL_LIMITS, type CommissionColumn, type SheetRow } from "./partner-sheet.js";

/** Digits of an Indian mobile as typed or pasted: "+91 98765 43210" and "09876543210" -> "9876543210". */
export function mobileDigits(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits.length === 11 && digits.startsWith("0") ? digits.slice(1) : digits;
}

export const mobileSchema = z
  .string()
  .transform(mobileDigits)
  .refine((value) => /^[6-9]\d{9}$/.test(value), "Enter a valid mobile number");

export const requestOtpSchema = z.object({
  mobile: mobileSchema,
  // One checkbox covers: terms/privacy + OTP, credit-bureau report fetch, and marketing communication.
  consent: z.literal(true, { error: "Consent is required" }),
  consentVersion: z.string().min(1).default("relive-consent-v4"),
  // Cloudflare Turnstile token; required by the backend when TURNSTILE_SECRET_KEY is set.
  turnstileToken: z.string().max(2048).optional(),
});

export const bureauMobileSchema = z.object({ mobile: mobileSchema });

export const verifyOtpSchema = z.object({
  transactionId: z.string().uuid(),
  otp: z.string().regex(/^\d{6}$/, "Enter the 6-digit OTP"),
});

// Where a QR code was scanned. `lat`/`lng` come from the customer's phone (optional: they can deny the browser's
// location prompt). `label` is the place baked into the printed QR (?loc=…), i.e. where we meant to put it: comparing
// it with the scanned coordinates flags a QR that was copied and moved. All parts are optional and never block signup.
export const scanLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().max(1_000_000).optional(), // metres, as reported by the browser
  label: z.string().trim().max(120).optional(),
}).partial().refine((value) => (value.lat === undefined) === (value.lng === undefined), "lat and lng go together");

// Optional referral, sent with the PAN or the name-as-on-PAN form. Typed: the referrer's mobile number, a partner's
// (agent or merchant: benefit) or another Relive user's (no benefit). From a partner's QR code: the partner's id, so the
// link never shows their number (QR codes printed before that carry the number, sent as { mobile, source: "QR" }), plus
// the QR code (&qr=) and the scan (visitId). Once a customer has signed in on a QR visit, the server credits that visit's
// partner (first touch) whatever is sent here.
export const referralSchema = z.union([
  z.object({
    agentId: z.string().uuid(), qrCodeId: z.string().uuid().optional(), visitId: z.string().uuid().optional(),
    source: z.literal("QR").default("QR"), location: scanLocationSchema.optional(),
  }),
  z.object({ mobile: mobileSchema, source: z.enum(["QR", "MANUAL"]).default("MANUAL"), location: scanLocationSchema.optional() }),
]);

// Partner levels, top down: super distributor > distributor > CSP (kind MERCHANT, a shop). They sign in at
// /merchant/login: CSPs and agents to /merchant, distributors to /network.
export const LEVEL_KINDS = ["SUPER_DISTRIBUTOR", "DISTRIBUTOR", "MERCHANT"] as const;
export type LevelKind = (typeof LEVEL_KINDS)[number];
// Agents (AGENT) are Relive's own people: hired by the Relive team, added only by the Super Admin, and directly under
// Relive, beside the three levels. They bring in customers like a CSP, but have no shop.
export const PARTNER_KINDS = [...LEVEL_KINDS, "AGENT"] as const;
export const partnerKindSchema = z.enum(PARTNER_KINDS);
export type PartnerKind = (typeof PARTNER_KINDS)[number];
/** The level a partner can work under. None for super distributors and agents: they are directly under the Super Admin. */
export const PARENT_KIND: Partial<Record<PartnerKind, PartnerKind>> = { DISTRIBUTOR: "SUPER_DISTRIBUTOR", MERCHANT: "DISTRIBUTOR" };
/** Bring in customers themselves (QR code, referral code). Distributors only manage the partners under them. */
export const REFERRING_KINDS = ["MERCHANT", "AGENT"] as const satisfies readonly PartnerKind[];
export const refersCustomers = (kind: PartnerKind) => (REFERRING_KINDS as readonly PartnerKind[]).includes(kind);
/** The levels a super distributor or distributor manages, their own network only. The Super Admin manages every level. */
export const MANAGED_KINDS = { SUPER_DISTRIBUTOR: ["DISTRIBUTOR", "MERCHANT"], DISTRIBUTOR: ["MERCHANT"] } as const satisfies Partial<Record<PartnerKind, readonly PartnerKind[]>>;
export type ManagerKind = keyof typeof MANAGED_KINDS;
export const isManager = (kind: PartnerKind): kind is ManagerKind => kind in MANAGED_KINDS;

// Who a partner works under. null: directly under the Super Admin. Not sent: stays where they are.
const parentIdSchema = z.string().uuid("Choose who they work under").nullable();
export const parentSchema = z.object({ parentId: parentIdSchema });

// A partner, added on the admin page (/admin/agents) or by a distributor above them (/network). The mobile number is the
// one they sign in with, and an agent's referral code; only an agent's is ever shown to customers. No kind keeps the
// current one (new partners: AGENT). publicPhone: the contact number a CSP prints on their pamphlets, if they want one.
export const agentSchema = z.object({
  name: z.string().trim().min(2, "Enter a name").max(80),
  mobile: mobileSchema,
  kind: partnerKindSchema.optional(),
  parentId: parentIdSchema.optional(),
  publicPhone: mobileSchema.optional(),
});

// A merchant's pamphlet contact number, set by the admin or the merchant; null removes it.
export const contactSchema = z.object({ publicPhone: mobileSchema.nullable() });

// Partner sign-in (/merchant/login): the number they were added with, then an OTP (verifyOtpSchema).
export const merchantLoginSchema = z.object({ mobile: mobileSchema, turnstileToken: z.string().max(2048).optional() });

// A merchant's QR pamphlet: a label for where it goes ("Counter", "Flyer").
export const PAMPHLET_LIMIT = 50;
export const pamphletSchema = z.object({ label: z.string().trim().min(1, "Enter a label").max(40, "Use at most 40 characters") });

// Super Admin sign-in: the alias and password from CGreen's own staff table.
export const adminLoginSchema = z.object({
  alias: z.string({ error: "Enter your alias" }).trim().min(1, "Enter your alias").max(255, "That alias is too long"),
  password: z.string({ error: "Enter your password" }).min(1, "Enter your password").max(200, "That password is too long"),
});

// Several partners from a sheet, sent in batches: `kind` and `parentId` are for the rows that don't say. Each row is checked
// on its own, with checkSheetRow. A distributor's sheet only gives names and numbers; the rest is the Super Admin's.
export const AGENT_IMPORT_BATCH = 200;
const cellSchema = z.string().max(200);
export const agentImportSchema = z.object({
  rows: z.array(z.object({
    row: z.number().int().positive(), name: cellSchema, mobile: cellSchema, level: cellSchema.optional(), under: cellSchema.optional(),
    commission: z.partialRecord(z.enum(COMMISSION_COLUMNS), cellSchema).optional(),
    details: z.array(z.object({ label: z.string().trim().min(1).max(100), value: z.string().trim().min(1).max(DETAIL_LIMITS.characters) })).max(DETAIL_LIMITS.columns).optional(),
  })).min(1).max(AGENT_IMPORT_BATCH),
  kind: partnerKindSchema.optional(),
  parentId: parentIdSchema.optional(),
});

/** How a level is written inside a sentence. aLevel: with "a" or "an" before it. */
export const LEVEL_NAME: Record<PartnerKind, string> = { SUPER_DISTRIBUTOR: "super distributor", DISTRIBUTOR: "distributor", MERCHANT: "CSP", AGENT: "agent" };
export const aLevel = (kind: PartnerKind) => `${kind === "AGENT" ? "an" : "a"} ${LEVEL_NAME[kind]}`;
const LEVELS: Record<string, PartnerKind> = {
  superdistributor: "SUPER_DISTRIBUTOR", sd: "SUPER_DISTRIBUTOR", distributor: "DISTRIBUTOR", dt: "DISTRIBUTOR", csp: "MERCHANT", merchant: "MERCHANT", shop: "MERCHANT", agent: "AGENT",
};

// Aadhaar numbers aren't kept, only their last 4 digits. The page does this before sending, the server again before saving.
const AADHAAR = /aad+h?a+r|adh+a+r|\buid(ai)?\b/i;
const safeDetail = ({ label, value }: { label: string; value: string }) => {
  const digits = value.replace(/\D/g, "");
  return AADHAAR.test(label) && digits.length > 4 ? { label, value: `XXXX XXXX ${digits.slice(-4)}` } : { label, value };
};

/** Commission figures from the sheet, in rupees but for the number of enquiries. Left out: blank there. */
export type Commission = Partial<Record<CommissionColumn, number>>;
/** The figures of one row, as numbers, or what is wrong with one. Only what is still to be paid may be below zero (paid too much). */
function readCommission(cells: NonNullable<SheetRow["commission"]>): Commission | string {
  const commission: Commission = {};
  for (const column of COMMISSION_COLUMNS) {
    const text = (cells[column] ?? "").replace(/^rs\.?|[₹,\s]|\/-$/gi, "");
    if (/^(-*|n\/?a)$/i.test(text)) continue; // blank, "-", "NA"
    const value = Math.round(Number(text) * 100) / 100 + 0; // to the paisa, as spreadsheets add up to 0.30000000000000004
    const wrong = !Number.isFinite(value) || Math.abs(value) > 99_999_999_999 || (value < 0 && column !== "pending");
    if (wrong || (column === "enquiries" && (!Number.isInteger(Number(text)) || value > 1_000_000_000))) {
      return `“${COMMISSION_LABELS[column]}” must be ${column === "enquiries" ? "a whole number, like 12" : "an amount in rupees, like 500"}. It says ${cells[column]}`;
    }
    commission[column] = value;
  }
  return commission;
}

export type CheckedRow = { row: number; name: string; mobile: string; kind?: PartnerKind; under?: string; commission?: Commission; details: { label: string; value: string }[] };
/** One row of a sheet, understood, or what is wrong with it. `kind`: the level of rows that don't name one. */
export function checkSheetRow(cells: SheetRow, kind: PartnerKind | undefined): CheckedRow | { row: number; error: string } {
  const wrong = (error: string) => ({ row: cells.row, error });
  const partner = agentSchema.pick({ name: true, mobile: true }).safeParse(cells);
  if (!partner.success) return wrong(partner.error.issues[0]?.message ?? "Check this row");
  const long = cells.details?.find(({ value }) => value.length > DETAIL_LIMITS.characters);
  if (long) return wrong(`The text under “${long.label}” is too long: at most ${DETAIL_LIMITS.characters} characters`);
  const level = cells.level ? LEVELS[cells.level.toLowerCase().replace(/[^a-z]/g, "")] : kind;
  if (cells.level && !level) return wrong(`User type “${cells.level}” isn't known. Write Super distributor, Distributor, CSP or Agent`);
  const under = cells.under?.trim();
  if (under && !(level && PARENT_KIND[level])) return wrong(`${level ? aLevel(level).replace(/^a/, "A") : "This partner"} can't work under another partner. Leave “Works under” blank`);
  const commission = cells.commission && readCommission(cells.commission);
  if (typeof commission === "string") return wrong(commission);
  return { row: cells.row, ...partner.data, ...(level && { kind: level }), ...(under && { under }), ...(commission && { commission }), details: (cells.details ?? []).map(safeDetail) };
}

/** Who a "works under" cell means, by mobile number or full name, or why nobody. `as`: how these candidates' numbers are kept. */
export function findAbove<T extends { name: string; mobile: string }>(under: string, kind: PartnerKind, candidates: T[], as = (mobile: string) => mobile): T | string {
  const level = LEVEL_NAME[kind];
  const mobile = mobileSchema.safeParse(under);
  if (mobile.success) return candidates.find((one) => one.mobile === as(mobile.data)) ?? `No ${level} has the number ${under}. Add them first, or in this sheet`;
  const simple = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();
  const [found, another] = candidates.filter((one) => simple(one.name) === simple(under));
  if (another) return `More than one ${level} is called “${under}”. Write their mobile number instead`;
  return found ?? `No ${level} is called “${under}”. Check the name, or write their mobile number`;
}

// Bureaus match names in English letters only: a name typed on a Hindi keyboard would never be found.
const ENGLISH_NAME = /^[A-Za-z][A-Za-z .'-]*$/;
const englishLetters = "Enter your name in English letters (A-Z), as on your PAN";

export const manualProfileSchema = z.object({
  referral: referralSchema.optional(),
  // Bureaus match on the full name as on PAN; single-name PANs have no last name.
  firstName: z.string().trim().min(1, "Enter your first name").max(80).regex(ENGLISH_NAME, englishLetters),
  lastName: z.string().trim().max(120).regex(ENGLISH_NAME, englishLetters).or(z.literal("")).default(""),
  email: z.string().trim().max(190).email().or(z.literal("")).default(""),
  // Optional: blank -> null. When given, it's used to check the bureau report is this user's.
  dateOfBirth: z.string().date().or(z.literal("")).optional().transform((value) => value || null),
});

export const panSchema = z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "Enter a valid PAN");

export const kycSchema = z.object({ pan: panSchema, referral: referralSchema.optional() });

/**
 * Signup step 2: first name, last name (blank for a single-name PAN) and PAN (optional), sent to the bureaus as typed
 * (no NSDL lookup). A blank or missing PAN becomes undefined: a PAN typed earlier is then kept, unless removePan
 * (the form's "continue without a PAN" box, "true"); with none the bureaus are asked on name + mobile only.
 */
export const panProfileSchema = manualProfileSchema.pick({ referral: true, firstName: true, lastName: true }).extend({
  pan: z.preprocess((value) => (typeof value === "string" && value.trim() === "" ? undefined : value), panSchema.optional()),
  removePan: z.union([z.boolean(), z.literal("true")]).optional().transform((value) => value === true || value === "true"),
});

export const reportRequestSchema = z.object({ idempotencyKey: z.string().uuid() });

// "What brings you to Relive today?" on the landing page. Feeds the personalised dashboard summary.
export const CONCERN_OPTIONS = [
  "I am struggling with overdue payments",
  "I want to explore closing my debts",
  "My monthly repayments are too high",
  "Something in my report looks wrong",
  "I need help speaking to my lenders",
  "I am not sure where to start",
] as const;
export const CUSTOMER_TEXT_MAX = 800;
export const concernSchema = z.object({
  // Radio today, checkboxes later: always a list, only the fixed options (never free text).
  selected_concern: z.array(z.enum(CONCERN_OPTIONS)).max(CONCERN_OPTIONS.length).default([])
    .transform((list) => [...new Set(list)]),
  customer_text: z.string().trim().max(CUSTOMER_TEXT_MAX).default(""),
});

// "Get help" request from the dashboard (a lead for the Relive team).
export const SUPPORT_TOPICS = ["OPTIONS", "LENDER_DISCUSSION", "NOTICE"] as const;
export const CONTACT_TIMES = ["Morning", "Afternoon", "Evening", "No preference"] as const;
export const CONTACT_LANGUAGES = ["English", "Hindi", "Marathi", "Other"] as const;
export const supportRequestSchema = z.object({
  topic: z.enum(SUPPORT_TOPICS),
  account: z.string().trim().max(120).nullable().default(null), // lender + masked number; null = overall situation
  question: z.string().trim().min(1, "Tell us what you need help with").max(1500),
  preferredTime: z.enum(CONTACT_TIMES),
  preferredLanguage: z.enum(CONTACT_LANGUAGES),
});

/** What a partner's help ticket is about. PARTNERS is for super distributors and distributors only. */
export const TICKET_TOPICS = {
  COMMISSION: "Commission or payment", QR_CODE: "QR code or pamphlets", CUSTOMER: "A customer's problem", PARTNERS: "Partners under me", ACCOUNT: "My account or sign-in", OTHER: "Something else",
} as const;
export type TicketTopic = keyof typeof TICKET_TOPICS;
export const TICKET_MESSAGE_MAX = 2000;
export const ticketMessageSchema = z.object({ message: z.string().trim().min(1, "Write your message first").max(TICKET_MESSAGE_MAX) });
export const ticketSchema = z.object({ topic: z.enum(Object.keys(TICKET_TOPICS) as [TicketTopic, ...TicketTopic[]], "Choose what it is about"), ...ticketMessageSchema.shape });

export type WorkflowStage = "PROFILE" | "REPORT" | "DASHBOARD";

export type ApiErrorShape = {
  error: { code: string; message: string; retryable?: boolean; details?: unknown };
};

export type WorkflowResponse = {
  stage: WorkflowStage;
  mobileLast4?: string | null;
  profile?: { firstName: string; lastName: string; email: string; dateOfBirth: string | null; source: string; verified: boolean } | null;
  kycStatus?: string | null;
  reportStatus?: string | null;
};
export { lenderNameFor, lenderNameHi } from "./lender-name.js";
export { accountTypeFor, accountTypeHi } from "./lender-name.js";
export { COMMISSION_OFFER, COMMISSION_POLICY, commissionMismatches, type CommissionMismatch, type EligibleCustomers } from "./commission-policy.js";
export { COMMISSION_COLUMNS, COMMISSION_LABELS, csvCells, readPartnerSheet, type CommissionColumn, type SheetRow } from "./partner-sheet.js";
export * from "./onboarding.js";
export { BANKS, knownBank, nameKey, readable, stateName, STATES } from "./banks.js";
export { isDevanagariName, nameToHindi } from "./name-hindi.js";
