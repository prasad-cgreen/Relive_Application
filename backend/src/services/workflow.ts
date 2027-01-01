import { production } from "../database/clients.js";
import { profileFields, profileOf } from "./profile.js";

const DAY_MS = 24 * 60 * 60_000;

/**
 * Why the last report fetch (within a day) ended without a report: both bureaus said "no record" (NO_CREDIT_RECORD),
 * or the report was refused as not this customer's (its code, kept on the billed call by POST /credit/report).
 * null after an outage, a success, or nothing recent: then the customer may simply fetch again.
 */
export async function lastReportRefusal(userId: string): Promise<string | null> {
  const since = new Date(Date.now() - DAY_MS);
  const [experian, crif] = await Promise.all(["CREDIT_REPORT_EXPERIAN", "CREDIT_REPORT_CRIF"].map((operation) =>
    // Not raw_response: it holds the provider's whole answer, which this does not need.
    production.apiTransaction.findFirst({
      where: { userId, operation, createdAt: { gt: since } }, orderBy: { createdAt: "desc" }, select: { status: true, errorCode: true, createdAt: true },
    })));
  const latest = experian && crif ? (experian.createdAt > crif.createdAt ? experian : crif) : (experian ?? crif);
  if (latest?.status === "SUCCESS" && latest.errorCode) return latest.errorCode;
  if (experian?.status === "BUSINESS_FAILURE" && crif?.status === "BUSINESS_FAILURE") return "NO_CREDIT_RECORD";
  return null;
}

/**
 * PROFILE: needs PAN (or name as on PAN) -> REPORT: profile known, no report yet -> DASHBOARD.
 * Any saved report (current or expired) means an existing user: the dashboard handles refresh.
 */
export async function getWorkflow(userId: string) {
  const [user, kyc, panOnFile, report] = await Promise.all([
    production.user.findUnique({ where: { id: userId }, select: { mobileLast4: true, bureauMobileLast4: true, ...profileFields } }),
    production.kycVerification.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } }),
    // The PAN the bureaus get (typed or verified): its last 4 digits let the form say it's kept when left blank.
    production.kycVerification.findFirst({
      where: { userId, status: { in: ["VERIFIED", "UNVERIFIED"] }, panEncrypted: { not: null } }, orderBy: { createdAt: "desc" }, select: { panLast4: true },
    }),
    production.creditReport.findFirst({ where: { userId }, orderBy: { retrievedAt: "desc" }, select: { status: true, expiresAt: true } }),
  ]);
  const profile = profileOf(user);
  const stage = report ? "DASHBOARD" : !profile ? "PROFILE" : "REPORT";
  const current = report && report.status === "CURRENT" && report.expiresAt > new Date();
  const reportStatus = !report ? null : report.status === "NO_RECORD" ? "NO_RECORD" : current ? "CURRENT" : "EXPIRED";
  // A customer coming back after a failed fetch gets the same ways out (another number, edit details, no history)
  // without paying for another pull to find out why. Same shape as the API's error, for the same message.
  const refusal = profile && !current ? await lastReportRefusal(userId) : null;
  const lastReportError = refusal && {
    code: refusal,
    ...(refusal === "NO_CREDIT_RECORD" && {
      details: { mobileLast4: user?.bureauMobileLast4 ?? user?.mobileLast4 ?? "", triedAlternate: Boolean(user?.bureauMobileLast4) },
    }),
  };
  return {
    stage,
    mobileLast4: user?.mobileLast4 ?? null, // lets the UI show who is signed in
    profile: profile && { ...profile, dateOfBirth: profile.dateOfBirth?.toISOString().slice(0, 10) ?? null },
    kycStatus: kyc?.status ?? null,
    // Verified PAN usable for bureau pulls. False for PANs verified before it was stored: they re-verify once.
    panOnFile: kyc?.status === "VERIFIED" && Boolean(kyc.panEncrypted),
    reportStatus,
    panLast4: panOnFile?.panLast4 ?? null,
    lastReportError,
  };
}
