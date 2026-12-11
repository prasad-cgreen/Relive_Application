/**
 * Does a bureau report belong to the signed-in user?
 * The pull is keyed on name + OTP-verified mobile only, so a shared phone, a recycled number or a SIM swap
 * could return someone else's report. Before showing it, the PAN / date of birth the lenders reported must
 * match what we know about the user.
 */

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
// Echo of our own request (name, mobile, PAN we sent): never evidence of identity.
// Experian: Current_Application. CRIF: credit_report.REQUEST (PHONE-1 is the mobile we sent).
const SKIP_KEYS = /^(current_?application.*|request)$/i;
const PHONE_KEY = /phone|mobile|telephone/i;

export type ReportIdentity = { pans: Set<string>; dobs: Set<string>; phones: Set<string> };

/**
 * The bureau's own report inside IndiConnect's answer. The wrapper around it (e.g. CRIF's bureauData.mobile)
 * repeats what we sent, so identity is read from the report alone.
 */
function reportRoot(raw: unknown): unknown {
  const node = raw as { inprofileResponse?: unknown; bureauData?: { credit_report?: unknown } } | null;
  return node?.inprofileResponse ?? node?.bureauData?.credit_report ?? raw;
}

/** Last 10 digits of an Indian number ("+91 98765 43210", "09876543210" -> "9876543210"), or null. */
function tenDigits(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}

/** "19920614" | "14-06-1992" | "1992-06-14" | "14/06/1992" -> "1992-06-14" */
export function normalizeReportDob(value: string): string | null {
  const v = value.trim();
  let m = v.match(/^(\d{4})-?(\d{2})-?(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = v.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

/**
 * Collects every PAN, date of birth and phone number in the report, whatever the bureau's layout. A value is
 * named by its key (Experian: CAIS_Holder_Details.Income_TAX_PAN, CAIS_Holder_Phone_Details[].Mobile_Telephone_Number)
 * or, when the key is just VALUE, by the keys above it (CRIF: PERSONAL-INFO-VARIATION.PAN-VARIATIONS.VARIATION[].VALUE).
 */
export function extractReportIdentity(raw: unknown): ReportIdentity {
  const identity: ReportIdentity = { pans: new Set(), dobs: new Set(), phones: new Set() };
  const walk = (node: unknown, path: string[]) => {
    if (path.length > 20 || node == null) return;
    if (Array.isArray(node)) return node.forEach((item) => walk(item, path));
    if (typeof node === "object") {
      for (const [k, v] of Object.entries(node)) if (!SKIP_KEYS.test(k)) walk(v, [...path, k]);
      return;
    }
    if (typeof node !== "string" && typeof node !== "number") return;
    const key = path.at(-1) ?? "";
    const label = /^value$/i.test(key) ? path.join("/") : key;
    const value = String(node).trim().toUpperCase();
    if (/pan/i.test(label) && PAN_RE.test(value)) identity.pans.add(value);
    if (/birth|dob/i.test(label)) {
      const dob = normalizeReportDob(value);
      if (dob) identity.dobs.add(dob);
    }
    if (PHONE_KEY.test(label)) {
      const phone = tenDigits(value);
      if (phone) identity.phones.add(phone);
    }
  };
  walk(reportRoot(raw), []);
  return identity;
}

/** Does the report list this (OTP-verified) mobile among the customer's own numbers? */
export const reportListsMobile = (identity: ReportIdentity, mobile: string) => identity.phones.has(tenDigits(mobile) ?? "");

/**
 * Did the bureau actually receive the PAN / DOB we sent? Experian echoes our request under Current_Application,
 * so this tells us (per pull, in the journey log) whether IndiConnect forwards those fields.
 */
export function echoedRequestIdentity(raw: unknown): { pan: boolean; dob: boolean } {
  const echo = { pan: false, dob: false };
  const walk = (node: unknown, key: string, inEcho: boolean, depth: number) => {
    if (depth > 20 || node == null) return;
    if (Array.isArray(node)) return node.forEach((item) => walk(item, key, inEcho, depth + 1));
    if (typeof node === "object") {
      for (const [k, v] of Object.entries(node)) walk(v, k, inEcho || SKIP_KEYS.test(k), depth + 1);
      return;
    }
    if (!inEcho) return;
    const value = String(node).trim().toUpperCase();
    if (/pan/i.test(key) && PAN_RE.test(value)) echo.pan = true;
    if (/birth|dob/i.test(key) && normalizeReportDob(value)) echo.dob = true;
  };
  walk(raw, "", false, 0);
  return echo;
}

export type IdentityVerdict = "MATCH" | "MISMATCH" | "UNVERIFIABLE";

/**
 * PAN wins when both sides have one (strong). Otherwise date of birth.
 * ponytail: DOB is a weak check against someone who knows the person (family); verified PAN closes that.
 */
export function matchReportIdentity(
  identity: ReportIdentity,
  user: { verifiedPanHash: string | null; dateOfBirth: string | null },
  hashPan: (pan: string) => string,
): IdentityVerdict {
  if (user.verifiedPanHash && identity.pans.size) {
    return [...identity.pans].some((pan) => hashPan(pan) === user.verifiedPanHash) ? "MATCH" : "MISMATCH";
  }
  if (user.dateOfBirth && identity.dobs.size) return identity.dobs.has(user.dateOfBirth) ? "MATCH" : "MISMATCH";
  return "UNVERIFIABLE";
}
