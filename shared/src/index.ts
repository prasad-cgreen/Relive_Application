import { z } from "zod";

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
  consentVersion: z.string().min(1).default("relive-consent-v3"),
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

// Referral partners: company agents and merchants (shopkeepers). Only merchants sign in (/merchant).
export const PARTNER_KINDS = ["AGENT", "MERCHANT"] as const;
export const partnerKindSchema = z.enum(PARTNER_KINDS);

// An agent or merchant, added on the admin page (/admin/agents). The mobile number is the one they sign in with and
// their referral code; a merchant's is never shown to customers. No kind keeps the current one (new partners: AGENT).
// publicPhone: the contact number a merchant prints on their pamphlets, if they want one.
export const agentSchema = z.object({
  name: z.string().trim().min(2, "Enter the agent's name").max(80),
  mobile: mobileSchema,
  kind: partnerKindSchema.optional(),
  publicPhone: mobileSchema.optional(),
});

// A merchant's pamphlet contact number, set by the admin or the merchant; null removes it.
export const contactSchema = z.object({ publicPhone: mobileSchema.nullable() });

// Merchant sign-in (/merchant/login): the number the admin added them with, then an OTP (verifyOtpSchema).
export const merchantLoginSchema = z.object({ mobile: mobileSchema, turnstileToken: z.string().max(2048).optional() });

// A merchant's QR pamphlet: a label for where it goes ("Counter", "Flyer").
export const PAMPHLET_LIMIT = 50;
export const pamphletSchema = z.object({ label: z.string().trim().min(1, "Enter a label").max(40, "Use at most 40 characters") });

// The agents admin page's shared password (stored hashed in the database). The database is shared with the live
// site, so the rule is the same everywhere.
export const adminPasswordSchema = z.string().min(8, "Use at least 8 characters").max(200, "Use at most 200 characters");
export const changeAdminPasswordSchema = z.object({ current: z.string().max(200), next: adminPasswordSchema });

// Several agents or merchants from a CSV file (admin page), sent in batches, all of one kind. Each row is checked on its
// own with agentSchema.
export const AGENT_IMPORT_BATCH = 200;
export const agentImportSchema = z.object({
  rows: z.array(z.object({ row: z.number().int().positive(), name: z.string().max(200), mobile: z.string().max(40) })).min(1).max(AGENT_IMPORT_BATCH),
  kind: partnerKindSchema.optional(),
});

/**
 * Reads agents from a CSV file's text: a name column and a mobile column. With a header row (one cell says mobile,
 * phone or number) the columns are found by name, in any order; without one, name is column 1 and mobile column 2.
 * `row` is the spreadsheet row number. Mobiles lose spaces, dashes, +91 and a leading 0. Quoted cells are allowed.
 */
export function agentCsvRows(text: string) {
  // Split on commas outside quotes (an even number of quotes follows them).
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).map((line) =>
    line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((cell) => cell.trim().replace(/^"([\s\S]*)"$/, "$1").replace(/""/g, '"').trim()));
  const header = lines[0] ?? [];
  const mobileAt = header.findIndex((cell) => /mobile|phone|number/i.test(cell));
  const nameAt = mobileAt >= 0 ? Math.max(0, header.findIndex((cell) => /name/i.test(cell))) : 0;
  return lines
    .map((cells, index) => ({ row: index + 1, name: cells[nameAt] ?? "", mobile: mobileDigits(cells[mobileAt >= 0 ? mobileAt : 1] ?? "") }))
    .slice(mobileAt >= 0 ? 1 : 0)
    .filter((row) => row.name || row.mobile);
}

// Bureaus match names in English letters only: a name typed on a Hindi keyboard would never be found.
const ENGLISH_NAME = /^[A-Za-z][A-Za-z .'-]*$/;
const englishLetters = "Enter your name in English letters (A-Z), as on your PAN";

export const manualProfileSchema = z.object({
  referral: referralSchema.optional(),
  // Bureaus match on the full name as on PAN; single-name PANs have no last name.
  firstName: z.string().trim().min(1, "Enter your first name").max(80).regex(ENGLISH_NAME, englishLetters),
  lastName: z.string().trim().max(120).regex(ENGLISH_NAME, englishLetters).or(z.literal("")).default(""),
  email: z.string().trim().email().or(z.literal("")).default(""),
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
export { isDevanagariName, nameToHindi } from "./name-hindi.js";
