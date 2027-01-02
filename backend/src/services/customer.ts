// Customers, for the Super Admin only. The list of all of them (GET /api/v1/admin/customers), and one in full (.../:id): who
// brought them, what they need, where they opened the QR link, what happened until their credit report was ready, and what is
// in it. Everything is read from what is already saved: no bureau is asked.
import { production } from "../database/clients.js";
import { rowsOf } from "../database/sql.js";
import { Prisma } from "../generated/relive/client.js";
import { decrypt } from "../lib/crypto.js";
import { enquiriesOf, parseStored, type Enquiry, type LoanCategory, type LoanMark, type NormalizedAccount, type NormalizedReport } from "./bureau.js";
import { scoreBandLabel } from "./credit-score.js";
import { placeName } from "./geocode.js";
import { TOPIC_LABEL } from "./lead-email.js";
import { concernsOf, profileFields, profileOf } from "./profile.js";
import { fetchOutcome, type NoReportReason } from "./referral.js";

/** READY: the report was saved. Otherwise why it wasn't, as on the partner's page. */
type Fetch = { at: Date; outcome: "READY" | NoReportReason };

/** Encrypted with a key this server doesn't have: null, so the rest of the page still opens. */
const readable = (sealed: string | null) => {
  try { return sealed && decrypt(sealed); } catch { return null; }
};
const fullName = (...parts: (string | null | undefined)[]) => parts.join(" ").trim().replace(/\s+/g, " ") || null;

/**
 * Every customer, newest first, also those who came without a partner. Only people who confirmed their mobile number with an
 * OTP: a number that was only typed may be someone else's.
 */
// ponytail: all of them at once, searched in the browser, like the partner list; search in the database once there are thousands
export async function allCustomers() {
  const rows = await rowsOf<{
    id: string; first_name: string | null; last_name: string | null; mobile: string | null; mobile_encrypted: string | null; mobile_last4: string; created_at: Date;
    registered_at: Date | null; onboarded: 0 | 1; category: LoanCategory | null; partner_id: string | null; partner: string | null; source: string | null; qr_label: string | null; asked_for_help: 0 | 1;
    enquiries: number | null;
  }>(Prisma.sql`
    SELECT u.id, u.first_name, u.last_name, u.mobile, CASE WHEN u.mobile IS NULL THEN u.mobile_encrypted END AS mobile_encrypted, u.mobile_last4, u.created_at,
           -- A partner's customer: as on the partner's page, also when their name is no longer saved.
           coalesce(CASE WHEN r.partner_id IS NOT NULL THEN r.created_at END, u.profile_saved_at) AS registered_at,
           c.user_id IS NOT NULL AS onboarded, c.category, c.enquiries, a.id AS partner_id, a.name AS partner, r.source, q.label AS qr_label,
           EXISTS (SELECT 1 FROM support_requests s WHERE s.user_id = u.id) AS asked_for_help
    FROM users u
    LEFT JOIN referrals r ON r.referred_user_id = u.id
    LEFT JOIN agents a ON a.id = r.partner_id
    LEFT JOIN qr_codes q ON q.id = r.qr_code_id
    LEFT JOIN LATERAL (
      SELECT cr.user_id, cr.loan_category AS category, JSON_VALUE(cr.report_json, '$.summary.enquiriesLast6Months' RETURNING SIGNED) AS enquiries FROM credit_reports cr WHERE cr.user_id = u.id ORDER BY cr.retrieved_at DESC LIMIT 1
    ) c ON true
    WHERE u.profile_saved_at IS NOT NULL OR r.partner_id IS NOT NULL OR EXISTS (SELECT 1 FROM otp_transactions o WHERE o.user_id = u.id AND o.purpose = 'LOGIN' AND o.verified_at IS NOT NULL)
    ORDER BY u.created_at DESC`);
  return rows.map((row) => ({
    id: row.id, name: fullName(row.first_name, row.last_name), mobile: row.mobile ?? readable(row.mobile_encrypted), mobileLast4: row.mobile_last4,
    signedUpAt: row.created_at, registeredAt: row.registered_at,
    // As on a partner's page. SIGNED_IN: confirmed their number, then stopped before giving their name.
    status: row.onboarded ? "COMPLETED" as const : row.registered_at ? "REGISTERED" as const : "SIGNED_IN" as const,
    category: row.category, partnerId: row.partner_id, partner: row.partner, source: row.source, qrLabel: row.qr_label, askedForHelp: Boolean(row.asked_for_help),
    // How many lenders looked at their credit in the 6 months before their latest report. Null: no report, or the bureau didn't say.
    enquiriesLast6Months: row.enquiries === null ? null : Number(row.enquiries),
  }));
}

/** Every "Get help" request customers sent from their dashboard, newest first, as on their page. */
export async function allHelpRequests() {
  const requests = await production.supportRequest.findMany({
    orderBy: { createdAt: "desc" }, select: { userId: true, topic: true, accountLabel: true, question: true, preferredTime: true, preferredLanguage: true, createdAt: true },
  });
  return requests.map(({ userId, topic, accountLabel, question, preferredTime, preferredLanguage, createdAt }) => ({
    userId, at: createdAt, topic: TOPIC_LABEL[topic] ?? topic, account: accountLabel, question, time: preferredTime, language: preferredLanguage,
  }));
}

/** Each customer's credit enquiries, as on their page, by customer. recent: in the 6 months before their latest report. */
export async function allEnquiries() {
  // Of the bureau's answer (up to 0.5 MB each) only the part with the enquiries.
  const rows = await rowsOf<{ user_id: string; bureau: string; retrieved_at: Date; saved: unknown; experian: unknown; crif: unknown }>(Prisma.sql`
    SELECT c.user_id, c.bureau, c.retrieved_at, JSON_EXTRACT(c.report_json, '$.enquiries') AS saved,
           JSON_EXTRACT(c.raw_response, '$.inprofileResponse.CAPS') AS experian, JSON_EXTRACT(c.raw_response, '$.bureauData.credit_report."INQUIRY-HISTORY"') AS crif
    FROM users u
    JOIN LATERAL (SELECT cr.id FROM credit_reports cr WHERE cr.user_id = u.id ORDER BY cr.retrieved_at DESC LIMIT 1) latest ON true
    JOIN credit_reports c ON c.id = latest.id`);
  return new Map(rows.map((row) => {
    const since = new Date(row.retrieved_at);
    since.setMonth(since.getMonth() - 6);
    const from = since.toISOString().slice(0, 10);
    const list = enquiriesOf({
      bureau: row.bureau, reportJson: { enquiries: row.saved ?? undefined },
      rawResponse: { inprofileResponse: { CAPS: row.experian }, bureauData: { credit_report: { "INQUIRY-HISTORY": row.crif } } },
    }) ?? [];
    return [row.user_id, list.map((one): Enquiry & { recent: boolean } => ({ ...one, recent: one.date !== null && one.date >= from }))] as const;
  }));
}

const loan = ({ type, lender, accountNumber, status, openDate, balance, pastDue, sanctionedAmount, creditLimit, history }: NormalizedAccount, mark: LoanMark | undefined) => ({
  type, lender, accountNumber, open: status === "Active", openDate: openDate ?? null, amount: sanctionedAmount ?? creditLimit ?? null, balance, overdue: pastDue,
  // In the latest month the lender reported.
  daysLate: history[0]?.daysPastDue ?? 0,
  // The category this loan alone gives the customer, unless it is a normal one.
  mark: mark && mark.category !== "OTHER" ? mark : null,
});

/** Null: no such customer. */
export async function customerDetails(userId: string) {
  const [user, fetches] = await Promise.all([
    production.user.findUnique({
      where: { id: userId },
      select: {
        mobile: true, mobileEncrypted: true, mobileLast4: true, createdAt: true,
        ...profileFields, concerns: true, concernTextEncrypted: true,
        kycs: { orderBy: { createdAt: "desc" }, take: 1, select: { panLast4: true, status: true, panEncrypted: true } },
        referredBy: {
          select: {
            source: true, createdAt: true, scanLat: true, scanLng: true, scanAccuracyM: true, scanAddress: true,
            partner: { select: { id: true, name: true } }, qrCode: { select: { label: true, isDefault: true } },
          },
        },
        supportRequests: { orderBy: { createdAt: "desc" }, select: { id: true, topic: true, accountLabel: true, question: true, preferredTime: true, preferredLanguage: true, createdAt: true } },
        referralVisits: { orderBy: { landedAt: "desc" }, take: 50, select: { id: true, landedAt: true, scanLat: true, scanLng: true, partner: { select: { name: true } } } },
        reports: {
          orderBy: { retrievedAt: "desc" }, take: 1,
          select: { bureau: true, score: true, status: true, loanCategory: true, reportJson: true, rawResponse: true, retrievedAt: true, expiresAt: true, pdfSavedAt: true }, // not the file itself
        },
      },
    }),
    // Each fetch once: its Experian and CRIF calls share an idempotency key.
    rowsOf<Fetch>(Prisma.sql`
      SELECT max(c.created_at) AS at,
             CASE WHEN EXISTS (SELECT 1 FROM credit_reports cr WHERE cr.user_id = ${userId} AND cr.idempotency_key = c.idempotency_key) THEN 'READY' ELSE ${fetchOutcome} END AS outcome
      FROM api_transactions c
      WHERE c.user_id = ${userId} AND c.operation IN ('CREDIT_REPORT_EXPERIAN', 'CREDIT_REPORT_CRIF')
      GROUP BY c.idempotency_key ORDER BY 1 DESC LIMIT 50`),
  ]);
  if (!user) return null;
  const { kycs: [pan], referredBy: referral, reports: [report] } = user;
  const profile = profileOf(user);
  const answers = concernsOf(user);
  const noHistory = report?.status === "NO_RECORD"; // both bureaus know nothing about them, and they confirmed it
  const data = report && !noHistory ? (report.reportJson as unknown as NormalizedReport) : null;
  // Which loan is written off or an NPA isn't saved with the report: read from the bureau's answer again. Same loans, same order.
  const marks = data ? parseStored(report!.bureau, report!.rawResponse)?.loanMarks : undefined;
  const loans = data?.accounts.map((account, index) => loan(account, marks?.length === data.accounts.length ? marks[index] : undefined)) ?? [];
  const told = answers && { answers, words: readable(user.concernTextEncrypted) || null };
  return {
    id: userId,
    name: fullName(profile?.firstName, profile?.lastName),
    mobile: user.mobile ?? readable(user.mobileEncrypted), mobileLast4: user.mobileLast4,
    // As in the list: a partner's customer registered, also when their name is no longer saved.
    signedUpAt: user.createdAt, registeredAt: profile?.createdAt ?? (referral?.partner ? referral.createdAt : null),
    // removed: they typed a PAN, then went on without one, so the bureaus no longer get it.
    pan: pan ? { last4: pan.panLast4, verified: pan.status === "VERIFIED", removed: pan.status === "UNVERIFIED" && !pan.panEncrypted } : null,
    referral: referral && {
      source: referral.source, partner: referral.partner, qrLabel: referral.qrCode && !referral.qrCode.isDefault ? referral.qrCode.label : null,
      place: referral.scanLat === null || referral.scanLng === null ? null
        : { lat: referral.scanLat, lng: referral.scanLng, accuracyM: referral.scanAccuracyM, address: referral.scanAddress },
    },
    // Their answers to "What brings you to Relive today?" (null: skipped or left empty), and their "Get help" requests.
    needs: told && (told.answers.length || told.words) ? told : null,
    helpRequests: user.supportRequests.map(({ id, topic, accountLabel, question, preferredTime, preferredLanguage, createdAt }) => ({
      id, at: createdAt, topic: TOPIC_LABEL[topic], account: accountLabel, question, time: preferredTime, language: preferredLanguage,
    })),
    visits: user.referralVisits.map(({ id, landedAt, scanLat, scanLng, partner }) => ({
      id, at: landedAt, partner: partner.name, place: scanLat === null || scanLng === null ? null : { lat: scanLat, lng: scanLng },
    })),
    fetches,
    report: report ? {
      noHistory, category: report.loanCategory, retrievedAt: report.retrievedAt, old: report.expiresAt <= new Date(), pdf: Boolean(report.pdfSavedAt),
      ...(data ? {
        bureau: report.bureau, score: report.score, band: scoreBandLabel(report.bureau, report.score),
        totalBalance: data.summary.totalBalance,
        enquiriesLast6Months: data.summary.enquiriesLast6Months ?? null, enquiries: enquiriesOf(report),
        // Open ones first, most overdue on top. Of the closed ones, those that were written off or settled first.
        loans: loans.sort((a, b) => Number(b.open) - Number(a.open) || (a.open ? 0 : Number(Boolean(b.mark)) - Number(Boolean(a.mark))) || b.overdue - a.overdue || b.balance - a.balance),
      } : { bureau: null, score: null, band: null, totalBalance: 0, enquiriesLast6Months: null, enquiries: null, loans: [] }),
    } : null,
  };
}

/** The bureau's own PDF of the report on their page. Null: not saved (only copied since 18 November 2026, while the bureau's link still worked). */
export async function customerReportPdf(userId: string) {
  const report = await production.creditReport.findFirst({ where: { userId }, orderBy: { retrievedAt: "desc" }, select: { id: true, bureau: true, pdf: true } });
  return report?.pdf ? { reportId: report.id, bureau: report.bureau, content: Buffer.from(report.pdf) } : null;
}

/** City and state of each of their visits that has a location, by visit id. On its own: a new place takes about a second (geocode.ts). */
export async function customerPlaces(userId: string) {
  const visits = await production.referralVisit.findMany({
    where: { userId, scanLat: { not: null }, scanLng: { not: null } }, orderBy: { landedAt: "desc" }, take: 50, select: { id: true, scanLat: true, scanLng: true },
  });
  return Object.fromEntries(await Promise.all(visits.map(async ({ id, scanLat, scanLng }) => [id, await placeName(scanLat!, scanLng!)] as const)));
}
