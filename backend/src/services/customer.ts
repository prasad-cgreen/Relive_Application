// One customer in full, for the Super Admin only (GET /api/v1/admin/customers/:id): who brought them, where they opened the
// QR link, what happened until their credit report was ready, and what is in it. Everything is read from what is already
// saved: no bureau is asked, and the bureau's raw answer is never loaded.
import { production } from "../database/clients.js";
import type { NormalizedAccount, NormalizedReport } from "./bureau.js";
import { scoreBandLabel } from "./credit-score.js";
import { placeName } from "./geocode.js";
import { fetchOutcome, type NoReportReason } from "./referral.js";

/** READY: the report was saved. Otherwise why it wasn't, as on the partner's page. */
type Fetch = { at: Date; outcome: "READY" | NoReportReason };

const loan = ({ type, lender, accountNumber, status, openDate, balance, pastDue, sanctionedAmount, creditLimit, history }: NormalizedAccount) => ({
  type, lender, accountNumber, open: status === "Active", openDate: openDate ?? null, amount: sanctionedAmount ?? creditLimit ?? null, balance, overdue: pastDue,
  // In the latest month the lender reported.
  daysLate: history[0]?.daysPastDue ?? 0,
});

/** Null: no such customer. */
export async function customerDetails(userId: string) {
  const [user, fetches] = await Promise.all([
    production.user.findUnique({
      where: { id: userId },
      select: {
        mobile: true, mobileLast4: true, createdAt: true,
        profile: { select: { firstName: true, lastName: true, createdAt: true } },
        kycs: { orderBy: { createdAt: "desc" }, take: 1, select: { panLast4: true, status: true, panEncrypted: true } },
        referredBy: {
          select: {
            source: true, scanLat: true, scanLng: true, scanAccuracyM: true, scanAddress: true,
            partner: { select: { id: true, name: true } }, qrCode: { select: { label: true, isDefault: true } },
          },
        },
        referralVisits: { orderBy: { landedAt: "desc" }, take: 50, select: { id: true, landedAt: true, scanLat: true, scanLng: true, partner: { select: { name: true } } } },
        reports: {
          orderBy: { retrievedAt: "desc" }, take: 1,
          select: { bureau: true, score: true, status: true, loanCategory: true, reportJson: true, retrievedAt: true, pdf: { select: { reportId: true } } }, // not the file itself
        },
      },
    }),
    // Each fetch once: its Experian and CRIF calls share an idempotency key.
    production.$queryRaw<Fetch[]>`
      SELECT max(c.created_at) AS at,
             CASE WHEN EXISTS (SELECT 1 FROM credit_reports cr WHERE cr.user_id = ${userId}::uuid AND cr.idempotency_key::text = c.idempotency_key) THEN 'READY' ELSE ${fetchOutcome} END AS outcome
      FROM api_transactions c
      WHERE c.user_id = ${userId}::uuid AND c.operation IN ('CREDIT_REPORT_EXPERIAN', 'CREDIT_REPORT_CRIF')
      GROUP BY c.idempotency_key ORDER BY 1 DESC LIMIT 50`,
  ]);
  if (!user) return null;
  const { profile, kycs: [pan], referredBy: referral, reports: [report] } = user;
  const noHistory = report?.status === "NO_RECORD"; // both bureaus know nothing about them, and they confirmed it
  const data = report && !noHistory ? (report.reportJson as unknown as NormalizedReport) : null;
  return {
    id: userId,
    name: [profile?.firstName, profile?.lastName].join(" ").trim().replace(/\s+/g, " ") || null,
    mobile: user.mobile, mobileLast4: user.mobileLast4,
    signedUpAt: user.createdAt, registeredAt: profile?.createdAt ?? null,
    // removed: they typed a PAN, then went on without one, so the bureaus no longer get it.
    pan: pan ? { last4: pan.panLast4, verified: pan.status === "VERIFIED", removed: pan.status === "UNVERIFIED" && !pan.panEncrypted } : null,
    referral: referral && {
      source: referral.source, partner: referral.partner, qrLabel: referral.qrCode && !referral.qrCode.isDefault ? referral.qrCode.label : null,
      place: referral.scanLat === null || referral.scanLng === null ? null
        : { lat: referral.scanLat, lng: referral.scanLng, accuracyM: referral.scanAccuracyM, address: referral.scanAddress },
    },
    visits: user.referralVisits.map(({ id, landedAt, scanLat, scanLng, partner }) => ({
      id, at: landedAt, partner: partner.name, place: scanLat === null || scanLng === null ? null : { lat: scanLat, lng: scanLng },
    })),
    fetches,
    report: report ? {
      noHistory, category: report.loanCategory, retrievedAt: report.retrievedAt, pdf: Boolean(report.pdf),
      ...(data ? {
        bureau: report.bureau, score: report.score, band: scoreBandLabel(report.bureau, report.score),
        totalBalance: data.summary.totalBalance,
        loans: data.accounts.map(loan).sort((a, b) => Number(b.open) - Number(a.open) || b.overdue - a.overdue || b.balance - a.balance),
      } : { bureau: null, score: null, band: null, totalBalance: 0, loans: [] }),
    } : null,
  };
}

/** The bureau's own PDF of the report on their page. Null: not saved (only copied since 18 November 2026, while the bureau's link still worked). */
export async function customerReportPdf(userId: string) {
  const report = await production.creditReport.findFirst({ where: { userId }, orderBy: { retrievedAt: "desc" }, select: { id: true, bureau: true, pdf: { select: { content: true } } } });
  return report?.pdf ? { reportId: report.id, bureau: report.bureau, content: Buffer.from(report.pdf.content) } : null;
}

/** City and state of each of their visits that has a location, by visit id. On its own: a new place takes about a second (geocode.ts). */
export async function customerPlaces(userId: string) {
  const visits = await production.referralVisit.findMany({
    where: { userId, scanLat: { not: null }, scanLng: { not: null } }, orderBy: { landedAt: "desc" }, take: 50, select: { id: true, scanLat: true, scanLng: true },
  });
  return Object.fromEntries(await Promise.all(visits.map(async ({ id, scanLat, scanLng }) => [id, await placeName(scanLat!, scanLng!)] as const)));
}
