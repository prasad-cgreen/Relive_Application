import QRCode from "qrcode";
import { COMMISSION_OFFER, isManager, PAMPHLET_LIMIT, REFERRING_KINDS, type referralSchema } from "@relive/shared";
import type { z } from "zod";
import { onboardingOn } from "../config/env.js";
import { production } from "../database/clients.js";
import { Prisma, type PartnerKind } from "../generated/production/client.js";
import { decrypt, encrypt, hashMobile } from "../lib/crypto.js";
import { HttpError } from "../lib/errors.js";
import { writeAudit } from "./audit.js";
import type { LoanCategory } from "./bureau.js";
import { reverseGeocode } from "./geocode.js";
import { commissionsOf, networkOf, savePartner, type Manager } from "./hierarchy.js";
import { onboardedAs } from "./onboarding.js";

// Partners live in the agents table. Design: docs/referral-database-design.md. Who works under whom: hierarchy.ts.

/** Only agents and CSPs bring in customers: a distributor's number or an old QR code of theirs earns nothing. */
const referring = { kind: { in: [...REFERRING_KINDS] } };
/** The partner behind a QR code or referral code, while it still counts. */
export const activeReferrer = { active: true, ...referring };

/**
 * A partner's QR code link: the landing page opens the login with the partner locked in as the referrer. It carries the
 * partner's id (and a pamphlet's, &qr=), never their mobile number. The default QR code's link has no &qr=, like every
 * code printed before pamphlets existed; those count against the default QR code.
 */
export const referralLink = (site: string, agentId: string, qrCodeId?: string) =>
  `${site.replace(/\/+$/, "")}/?login=1&ref=${agentId}${qrCodeId ? `&qr=${qrCodeId}` : ""}`;
export const QR_OPTIONS = { width: 800, margin: 2 };
/** A QR code as a PNG data URL (shown and downloaded on the admin and merchant pages). */
export const agentQr = (site: string, agentId: string, qrCodeId?: string) => QRCode.toDataURL(referralLink(site, agentId, qrCodeId), QR_OPTIONS);

/** Adds or updates a partner as the Super Admin, without moving them (hierarchy.ts, savePartner). */
export const saveAgent = (name: string, mobile: string, kind?: PartnerKind, publicPhone?: string) => savePartner(null, { name, mobile, kind, publicPhone });

/**
 * What a customer may see of the partner whose QR code they scanned. An agent's number is their referral code, printed
 * on their card, so it is shown. A merchant's is the number they sign in with: private, so only their name.
 */
export const publicPartner = (partner: { kind: PartnerKind; name: string; mobileEncrypted: string }) =>
  partner.kind === "AGENT" ? { name: partner.name, mobile: decrypt(partner.mobileEncrypted) } : { name: partner.name };

/** Sets (or, with null, removes) the contact number a merchant prints on their pamphlets. False: no such merchant. */
export async function setPublicPhone(partnerId: string, publicPhone: string | null) {
  const { count } = await production.agent.updateMany({ where: { id: partnerId, kind: "MERCHANT", archivedAt: null }, data: { publicPhone } });
  return count > 0;
}

/**
 * Removes a partner. One with no scans or referrals is deleted, with its unused QR codes. One with history (or archived
 * partners under them) is archived instead (the database refuses that delete), so its analytics stay; adding the number
 * again brings it back. Refused while others still work under them. Null: no such partner, or already archived.
 */
export async function removeAgent(id: string) {
  const found = await production.agent.findFirst({
    where: { id, archivedAt: null }, select: { mobileLast4: true, kind: true, _count: { select: { children: { where: { archivedAt: null } } } } },
  });
  if (!found) return null;
  const { _count: { children }, ...agent } = found;
  if (children) {
    throw new HttpError(409, "PARTNER_HAS_NETWORK", `${children} ${children === 1 ? "partner works" : "partners work"} under them. Move or delete ${children === 1 ? "that one" : "those"} first`);
  }
  try {
    await production.agent.delete({ where: { id } });
    return { ...agent, archived: false };
  } catch (error) {
    if ((error as { code?: string }).code !== "P2003") throw error; // P2003: a scan, a referral or an archived partner refers to it
    await production.agent.update({ where: { id }, data: { archivedAt: new Date(), active: false } });
    return { ...agent, archived: true };
  }
}

const status = (agent: { active: boolean; archivedAt: Date | null }) => (agent.archivedAt ? "ARCHIVED" : agent.active ? "ACTIVE" : "INACTIVE");

/**
 * Every partner a manager has under them (the Super Admin: all), newest first, archived ones too, with scans and the
 * customers credited to them (referrals.partner_id): how many came via a QR code and how many completed onboarding.
 * Their own numbers and commission only: the page adds up a distributor's network. locked: switched off above this manager's level.
 */
export async function listAgents(manager: Manager = null) {
  const eligible = manager ? undefined : await eligibleCustomers();
  const agents = await production.agent.findMany({ where: networkOf(manager), orderBy: { createdAt: "desc" } });
  const ids = new Set(agents.map((agent) => agent.id));
  const mine = manager ? Prisma.sql`AND partner_id = ANY(${[...ids]}::uuid[])` : Prisma.empty;
  const counts = await production.$queryRaw<{ id: string; scans: number; unique_scans: number; referrals: number; via_qr: number; onboarded: number }[]>`
    WITH s AS (
      SELECT partner_id, count(*)::int AS scans, count(DISTINCT coalesce(device_id, user_id, id))::int AS unique_scans
      FROM referral_visits WHERE true ${mine} GROUP BY partner_id
    ), r AS (
      SELECT partner_id, count(*)::int AS referrals, (count(*) FILTER (WHERE source = 'QR'))::int AS via_qr,
             (count(*) FILTER (WHERE onboarding_completed_at IS NOT NULL))::int AS onboarded
      FROM referral_journeys WHERE referral_id IS NOT NULL AND partner_id IS NOT NULL ${mine} GROUP BY partner_id
    )
    SELECT coalesce(s.partner_id, r.partner_id)::text AS id, coalesce(s.scans, 0) AS scans, coalesce(s.unique_scans, 0) AS unique_scans,
           coalesce(r.referrals, 0) AS referrals, coalesce(r.via_qr, 0) AS via_qr, coalesce(r.onboarded, 0) AS onboarded
    FROM s FULL JOIN r ON r.partner_id = s.partner_id`;
  const byAgent = new Map(counts.map((row) => [row.id, row]));
  const [commissions, onboarded] = await Promise.all([commissionsOf([...ids]), onboardingOn ? onboardedAs([...ids]) : new Map<string, never>()]);
  return agents.map((agent) => {
    const row = byAgent.get(agent.id);
    return {
      id: agent.id, name: agent.name, kind: agent.kind, parentId: agent.parentId, mobile: decrypt(agent.mobileEncrypted), publicPhone: agent.publicPhone,
      active: agent.active, status: status(agent),
      locked: Boolean(manager) && !agent.active && agent.deactivatedById !== manager!.id && !ids.has(agent.deactivatedById ?? ""),
      scans: row?.scans ?? 0, uniqueScans: row?.unique_scans ?? 0, referrals: row?.referrals ?? 0, viaQr: row?.via_qr ?? 0,
      onboarded: row?.onboarded ?? 0, commission: commissions.get(agent.id) ?? null,
      // For checking a sheet against the commission policy: the Super Admin only, as only they upload commission.
      ...(eligible && { eligible: eligible.get(agent.id) ?? { offer: 0, other: 0 } }),
      // Who and where they are, from their onboarding form. Its id opens the form and the documents, for the Super Admin only.
      person: onboarded.get(agent.id)?.person ?? null, city: onboarded.get(agent.id)?.city ?? null, ...(!manager && { onboardingId: onboarded.get(agent.id)?.id ?? null }),
      createdAt: agent.createdAt.toISOString(), archivedAt: agent.archivedAt?.toISOString() ?? null,
    };
  });
}

/**
 * Each partner's own customers who count for commission: at least one NPA or written-off loan in any of their reports, as a
 * loan that has since been settled still counted. By whether they registered during the offer (shared/commission-policy.ts).
 */
async function eligibleCustomers() {
  const rows = await production.$queryRaw<{ id: string; offer: number; other: number }[]>`
    WITH eligible AS (
      SELECT m.partner_id, m.pan_completed_at >= ${COMMISSION_OFFER.from}::timestamptz AND m.pan_completed_at < ${COMMISSION_OFFER.until}::timestamptz AS in_offer
      FROM partner_referrals_masked m JOIN referrals r ON r.id = m.referral_id
      WHERE EXISTS (SELECT 1 FROM credit_reports cr WHERE cr.user_id = r.referred_user_id AND cr.loan_category IN ('NPA', 'WRITE_OFF'))
    )
    SELECT partner_id::text AS id, (count(*) FILTER (WHERE in_offer))::int AS offer, (count(*) FILTER (WHERE NOT in_offer))::int AS other
    FROM eligible WHERE partner_id IS NOT NULL GROUP BY partner_id`;
  return new Map(rows.map(({ id, ...counts }) => [id, counts]));
}

/**
 * Why a registered customer has no credit report yet, from their latest fetch (its Experian and CRIF calls in
 * api_transactions share an idempotency key). The REPORT_* codes are POST /credit/report's refusals.
 */
export type NoReportReason =
  | "NO_CREDIT_RECORD" // both bureaus answered: nothing for these details
  | "REPORT_PAN_MISMATCH" | "REPORT_MOBILE_NOT_LISTED" | "REPORT_IDENTITY_MISMATCH" // a report came, but not this customer's
  | "TECHNICAL_ERROR" // a bureau failed or timed out, or the fetch was cut short
  | "NOT_REQUESTED" // no bureau was ever asked
  | "UNKNOWN"; // a report came and wasn't saved, without a code (from before refusals were recorded)

/** The reason, in a query grouped by fetch, from its calls `c` to the bureaus. */
export const fetchOutcome = Prisma.sql`CASE
                WHEN bool_or(c.status::text = 'SUCCESS') THEN coalesce(max(c.error_code) FILTER (WHERE c.status::text = 'SUCCESS'), 'UNKNOWN')
                WHEN bool_or(c.status::text <> 'BUSINESS_FAILURE') OR count(DISTINCT c.operation) < 2 THEN 'TECHNICAL_ERROR'
                ELSE 'NO_CREDIT_RECORD' END`;

/** These partners' registered customers without a report, by referral id. */
export const noReportReasons = (partnerIds: string[]) =>
  reasonsOf(Prisma.sql`SELECT r.id, r.referred_user_id AS user_id FROM referrals r WHERE r.partner_id = ANY(${partnerIds}::uuid[])`);

/** Everyone without a report, also those who came without a partner, by user id. For the Super Admin's report. */
export const everyNoReportReason = () => reasonsOf(Prisma.sql`SELECT u.id, u.id AS user_id FROM users u`);

/** `customers`: a query for the user_id of each, and the id to list their reason under. */
async function reasonsOf(customers: Prisma.Sql) {
  const rows = await production.$queryRaw<{ id: string; reason: NoReportReason; last_tried_at: Date | null }[]>`
    WITH customers AS (${customers}), pending AS (
      SELECT * FROM customers WHERE NOT EXISTS (SELECT 1 FROM credit_reports cr WHERE cr.user_id = customers.user_id)
    ), calls AS (
      SELECT t.user_id, t.operation, t.status::text AS status, t.error_code, t.created_at, t.idempotency_key,
             first_value(t.idempotency_key) OVER (PARTITION BY t.user_id ORDER BY t.created_at DESC) AS last_key
      FROM api_transactions t JOIN pending ON pending.user_id = t.user_id
      WHERE t.operation IN ('CREDIT_REPORT_EXPERIAN', 'CREDIT_REPORT_CRIF')
    )
    SELECT p.id::text AS id, max(c.created_at) AS last_tried_at,
           CASE WHEN count(c.status) = 0 THEN 'NOT_REQUESTED' ELSE ${fetchOutcome} END AS reason
    FROM pending p LEFT JOIN calls c ON c.user_id = p.user_id AND c.idempotency_key IS NOT DISTINCT FROM c.last_key
    GROUP BY p.id`;
  return new Map(rows.map((row) => [row.id, { reason: row.reason, lastTriedAt: row.last_tried_at?.toISOString() ?? null }]));
}

/**
 * Who is looking at customers. STAFF: the Super Admin, the only one who sees full names and numbers. PARTNER: everyone
 * else, a CSP as well as the distributors above them (decided 28 Dec 2026).
 */
export type Viewer = "PARTNER" | "STAFF";

/**
 * The customers credited to these partners, newest first, each with their loan category once onboarded. PARTNER: the
 * first name, with "####" for the rest, and the last 4 digits of the mobile. STAFF: the full name and mobile, and the
 * customer's id, which opens their page (customer.ts).
 */
export async function customersOf(partnerIds: string[], viewer: Viewer, limit?: number) {
  // For anyone but STAFF the number and the rest of the name stay in the database: only whether there is more comes out.
  // A dot or hyphen ends the first name too: "Neha.Kulkarni" can be typed in one field.
  const names = viewer === "STAFF" ? Prisma.sql`,
           regexp_replace(btrim(concat_ws(' ', p.first_name, p.last_name)), '[[:space:]]+', ' ', 'g') AS full_name, u.mobile, u.id::text AS customer_id` : Prisma.sql`,
           (regexp_split_to_array(btrim(p.first_name), '[[:space:].-]+'))[1] AS first_name,
           btrim(p.first_name) ~ '[[:space:].-]' OR btrim(p.last_name) <> '' AS more_name`;
  const rows = await production.$queryRaw<{
    partner_id: string; referral_id: string; pan_completed_at: Date; customer_initial: string | null; customer_mobile_last4: string; qr_label: string | null; source: string; referral_status: string;
    category: LoanCategory | null; first_name?: string | null; more_name?: boolean | null; full_name?: string; mobile?: string | null; customer_id?: string;
  }[]>`
    SELECT m.partner_id::text AS partner_id, m.referral_id::text AS referral_id, m.pan_completed_at, m.customer_initial, m.customer_mobile_last4, m.qr_label, m.source::text, m.referral_status, c.category${names}
    FROM partner_referrals_masked m
    JOIN referrals r ON r.id = m.referral_id
    JOIN users u ON u.id = r.referred_user_id
    LEFT JOIN user_profiles p ON p.user_id = r.referred_user_id
    LEFT JOIN LATERAL (
      SELECT cr.loan_category::text AS category FROM credit_reports cr WHERE cr.user_id = r.referred_user_id ORDER BY cr.retrieved_at DESC LIMIT 1
    ) c ON true
    WHERE m.partner_id = ANY(${partnerIds}::uuid[])
    ORDER BY m.pan_completed_at DESC ${limit ? Prisma.sql`LIMIT ${limit}` : Prisma.empty}`;
  return rows.map(({ first_name: first, more_name: more, full_name: full, mobile = null, ...row }) => ({
    ...row, mobile, name: viewer === "STAFF" ? full || null : maskedName(first, more),
  }));
}

/**
 * One partner's numbers: totals, each QR code, and the customers credited to them (the latest 2,000: their page shows ten,
 * and searches in the rest), with their loan category, or
 * why they have no report yet (CSPs since 28 Dec 2026: the commission depends on it). Names and numbers are masked for
 * everyone but the Super Admin (customersOf).
 * Signed in (mobileVerified) counts new customers only: people who weren't registered with Relive when they signed in
 * on one of this partner's scans. Customers who were (returningCustomers) are counted apart; they are never credited
 * (firstTouch), so they never show up in registrations either.
 * Onboarded customers are also counted by loan category (their latest credit report: services/bureau.ts).
 */
export async function partnerPerformance(partnerId: string, viewer: Viewer = "PARTNER") {
  const [[totals], qrCodes, recent, categories, noReport] = await Promise.all([
    production.$queryRaw<{ scans: number; unique_scans: number; mobile_verified: number; returning_customers: number; registrations: number; via_qr: number; onboarded: number }[]>`
      WITH signed_in AS (
        SELECT bool_or(p.created_at IS NULL OR p.created_at >= v.mobile_verified_at) AS new_customer
        FROM referral_visits v LEFT JOIN user_profiles p ON p.user_id = v.user_id
        WHERE v.partner_id = ${partnerId}::uuid AND v.mobile_verified_at IS NOT NULL
        GROUP BY coalesce(v.user_id, v.id)
      )
      SELECT
        (SELECT count(*)::int FROM referral_visits WHERE partner_id = ${partnerId}::uuid) AS scans,
        (SELECT count(DISTINCT coalesce(device_id, user_id, id))::int FROM referral_visits WHERE partner_id = ${partnerId}::uuid) AS unique_scans,
        (SELECT (count(*) FILTER (WHERE new_customer))::int FROM signed_in) AS mobile_verified,
        (SELECT (count(*) FILTER (WHERE NOT new_customer))::int FROM signed_in) AS returning_customers,
        (SELECT count(*)::int FROM partner_referrals_masked WHERE partner_id = ${partnerId}::uuid) AS registrations,
        (SELECT count(*)::int FROM partner_referrals_masked WHERE partner_id = ${partnerId}::uuid AND source = 'QR') AS via_qr,
        (SELECT count(*)::int FROM partner_referrals_masked WHERE partner_id = ${partnerId}::uuid AND referral_status = 'COMPLETED') AS onboarded`,
    production.$queryRaw<{ id: string; label: string; is_default: boolean; created_at: Date; scans: number; unique_scans: number; registrations: number; onboarded: number }[]>`
      WITH v AS (
        SELECT qr_code_id, count(*)::int AS scans, count(DISTINCT coalesce(device_id, user_id, id))::int AS unique_scans
        FROM referral_visits WHERE partner_id = ${partnerId}::uuid GROUP BY qr_code_id
      ), r AS (
        SELECT qr_code_id, count(*)::int AS registrations, (count(*) FILTER (WHERE referral_status = 'COMPLETED'))::int AS onboarded
        FROM partner_referrals_masked WHERE partner_id = ${partnerId}::uuid GROUP BY qr_code_id
      )
      SELECT q.id::text AS id, q.label, q.is_default, q.created_at, coalesce(v.scans, 0) AS scans, coalesce(v.unique_scans, 0) AS unique_scans,
             coalesce(r.registrations, 0) AS registrations, coalesce(r.onboarded, 0) AS onboarded
      FROM qr_codes q LEFT JOIN v ON v.qr_code_id = q.id LEFT JOIN r ON r.qr_code_id = q.id
      WHERE q.partner_id = ${partnerId}::uuid AND q.archived_at IS NULL
      ORDER BY q.is_default DESC, q.created_at`,
    customersOf([partnerId], viewer, 2000),
    // Onboarded = has a credit report (as in partner_referrals_masked); the latest one decides.
    production.$queryRaw<{ category: LoanCategory | null; customers: number }[]>`
      SELECT c.category, count(*)::int AS customers
      FROM referrals r
      JOIN LATERAL (
        SELECT cr.loan_category::text AS category FROM credit_reports cr WHERE cr.user_id = r.referred_user_id ORDER BY cr.retrieved_at DESC LIMIT 1
      ) c ON true
      WHERE r.partner_id = ${partnerId}::uuid
      GROUP BY c.category`,
    noReportReasons([partnerId]),
  ]);
  const onboardedAs = (category: LoanCategory | null) => categories.find((row) => row.category === category)?.customers ?? 0;
  return {
    totals: {
      scans: totals!.scans, uniqueScans: totals!.unique_scans, mobileVerified: totals!.mobile_verified,
      returningCustomers: totals!.returning_customers, registrations: totals!.registrations, viaQr: totals!.via_qr, onboarded: totals!.onboarded,
      // unclassified: reports from before categories existed (npm run backfill-loan-category fills them)
      onboardedBy: { writeOff: onboardedAs("WRITE_OFF"), npa: onboardedAs("NPA"), other: onboardedAs("OTHER"), unclassified: onboardedAs(null) },
    },
    qrCodes: qrCodes.map((q) => ({
      id: q.id, label: q.label, isDefault: q.is_default, createdAt: q.created_at.toISOString(),
      scans: q.scans, uniqueScans: q.unique_scans, registrations: q.registrations, onboarded: q.onboarded,
    })),
    recent: recent.map((r) => ({
      registeredAt: r.pan_completed_at.toISOString(), initial: r.customer_initial ?? "", mobileLast4: r.customer_mobile_last4,
      qrLabel: r.qr_label, source: r.source, status: r.referral_status,
      category: r.category, noReport: noReport.get(r.referral_id) ?? null, name: r.name,
      ...(viewer === "STAFF" && { mobile: r.mobile, id: r.customer_id }),
    })),
  };
}

/** "Neha ####": always four, so not even the length of the rest shows. Null: no name saved. */
const maskedName = (first?: string | null, more?: boolean | null) =>
  (first ? `${first[0]!.toUpperCase()}${first.slice(1).toLowerCase()}${more ? " ####" : ""}` : null);

/** A merchant's new QR pamphlet. Labels are unique per partner among undeleted ones, ignoring case (the database checks). */
export async function createPamphlet(partnerId: string, label: string) {
  if ((await production.qrCode.count({ where: { partnerId, archivedAt: null } })) >= PAMPHLET_LIMIT) {
    throw new HttpError(409, "PAMPHLET_LIMIT", `You can have up to ${PAMPHLET_LIMIT} QR codes`);
  }
  try {
    return await production.qrCode.create({ data: { partnerId, label }, select: { id: true, label: true } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") throw new HttpError(409, "PAMPHLET_LABEL_TAKEN", "You already have a QR code with this label");
    throw error;
  }
}

/**
 * Deletes one of a merchant's pamphlets. An unused one goes for good; one with scans or referrals is archived (the
 * database refuses that delete), so its past numbers stay in the totals. Either way its label is free again, and copies
 * already printed still work: their scans count on the main QR code. Null: no such pamphlet of this partner.
 */
export async function deletePamphlet(partnerId: string, id: string) {
  const qr = await production.qrCode.findFirst({ where: { id, partnerId, archivedAt: null }, select: { isDefault: true } });
  if (!qr) return null;
  if (qr.isDefault) throw new HttpError(409, "QR_DEFAULT", "Your main QR code can't be deleted");
  try {
    await production.qrCode.delete({ where: { id } });
    return { archived: false };
  } catch (error) {
    if ((error as { code?: string }).code !== "P2003") throw error; // P2003: a scan or referral refers to it
    await production.qrCode.update({ where: { id }, data: { archivedAt: new Date() } });
    return { archived: true };
  }
}

// ---- QR scans (referral_visits): recorded in the background; nothing here may ever block a customer ----

export type Visit = { visitId: string; deviceId?: string; partnerId: string; qrCodeId?: string };

/**
 * Records a QR scan once per visit id (the browser makes one per tab, so a refresh isn't a second scan). Not for
 * archived partners. A QR code that isn't this partner's, or was deleted, counts against their default one. `userId`: the visitor is
 * already signed in, so the scan is linked to them straight away. False: unknown or archived partner.
 */
export async function recordVisit(visit: Visit, userId?: string) {
  const qr = await production.qrCode.findFirst({
    where: { partnerId: visit.partnerId, partner: { archivedAt: null, ...referring }, OR: [{ isDefault: true }, ...(visit.qrCodeId ? [{ id: visit.qrCodeId, archivedAt: null }] : [])] },
    orderBy: { isDefault: "asc" }, // the pamphlet asked for, if it is this partner's
    select: { id: true },
  });
  if (!qr) return false;
  await production.referralVisit.createMany({
    data: [{ id: visit.visitId, deviceId: visit.deviceId ?? null, partnerId: visit.partnerId, qrCodeId: qr.id, landedAt: new Date() }],
    skipDuplicates: true,
  });
  if (userId) await linkVisit(visit.visitId, userId);
  return true;
}

// Stage times use the API's clock, like every other timestamp Prisma writes (profiles, OTPs), so firstTouch can compare
// them; greatest() keeps them from preceding the scan (a check in the database).

/** "Login started" on a scan: the first OTP request only. */
/**
 * A scan's location, once the customer's phone gives it (they can refuse). Rounded to 3 decimals, about 100 m: enough
 * to tell shops and areas apart, not to pinpoint anyone. The first reading stays.
 */
export async function setVisitLocation(visitId: string, lat: number, lng: number) {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  await production.referralVisit.updateMany({ where: { id: visitId, scanLat: null }, data: { scanLat: round(lat), scanLng: round(lng) } });
}

/** Staff only: where a partner's QR codes were scanned, as scans per ~1 km area (the top 10), and how many scans had a location. */
export async function scanAreas(partnerId: string) {
  const rows = await production.$queryRaw<{ lat: number; lng: number; scans: number; located: number }[]>`
    SELECT round(scan_lat::numeric, 2)::float8 AS lat, round(scan_lng::numeric, 2)::float8 AS lng, count(*)::int AS scans, (sum(count(*)) OVER ())::int AS located
    FROM referral_visits WHERE partner_id = ${partnerId}::uuid AND scan_lat IS NOT NULL
    GROUP BY 1, 2 ORDER BY scans DESC, lat, lng LIMIT 10`;
  return { located: rows[0]?.located ?? 0, top: rows.map(({ lat, lng, scans }) => ({ lat, lng, scans })) };
}

/** Scans and registrations per day (Indian time) for the last 30 days, oldest first, of these partners added up. null: every partner. */
async function activityDays(partnerIds: string[] | null) {
  const theirs = partnerIds ? Prisma.sql`partner_id = ANY(${partnerIds}::uuid[])` : Prisma.sql`partner_id IS NOT NULL`;
  return production.$queryRaw<{ day: string; scans: number; registrations: number }[]>`
    WITH d AS (
      SELECT generate_series(today - interval '29 days', today, interval '1 day') AS day
      FROM (SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AS today) t
    ), v AS (
      SELECT date_trunc('day', landed_at AT TIME ZONE 'Asia/Kolkata') AS day, count(*)::int AS scans
      FROM referral_visits WHERE ${theirs} AND landed_at >= now() - interval '31 days' GROUP BY 1
    ), r AS (
      SELECT date_trunc('day', created_at AT TIME ZONE 'Asia/Kolkata') AS day, count(*)::int AS registrations
      FROM referrals WHERE ${theirs} AND created_at >= now() - interval '31 days' GROUP BY 1
    )
    SELECT to_char(d.day, 'YYYY-MM-DD') AS day, coalesce(v.scans, 0) AS scans, coalesce(r.registrations, 0) AS registrations
    FROM d LEFT JOIN v ON v.day = d.day LEFT JOIN r ON r.day = d.day ORDER BY d.day`;
}

/** The same for everyone a manager has under them. */
export async function networkDays(manager: Manager) {
  if (!manager) return activityDays(null);
  return activityDays((await production.agent.findMany({ where: networkOf(manager), select: { id: true } })).map(({ id }) => id));
}

/**
 * One partner's last 30 days (a distributor's: their network's), with when their QR codes were last scanned and when they
 * last signed in (null = never).
 */
export async function partnerActivity(partnerId: string, kind: PartnerKind) {
  const [days, scan, signIn] = await Promise.all([
    isManager(kind) ? networkDays({ id: partnerId, kind }) : activityDays([partnerId]),
    production.referralVisit.findFirst({ where: { partnerId }, orderBy: { landedAt: "desc" }, select: { landedAt: true } }),
    production.partnerSession.findFirst({ where: { partnerId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
  ]);
  return { days, lastScanAt: scan?.landedAt.toISOString() ?? null, lastSignInAt: signIn?.createdAt.toISOString() ?? null };
}

export async function markOtpRequested(visitId: string) {
  await production.$executeRaw`
    UPDATE referral_visits SET otp_requested_at = greatest(${new Date()}::timestamptz, landed_at) WHERE id = ${visitId}::uuid AND otp_requested_at IS NULL`;
}

/**
 * Mobile verification: links a scan to the signed-in customer, once. A scan already linked (or once linked to a
 * customer since erased or anonymised) stays as it is, so nobody can take over someone else's. The scan keeps its
 * anonymous device id, so signing in doesn't make the same browser count as a second unique visitor.
 */
export async function linkVisit(visitId: string, userId: string) {
  await production.$executeRaw`
    UPDATE referral_visits SET user_id = ${userId}::uuid, mobile_verified_at = greatest(${new Date()}::timestamptz, landed_at)
    WHERE id = ${visitId}::uuid AND user_id IS NULL AND mobile_verified_at IS NULL`;
}

/**
 * First touch (design 7.1): the partner of the first QR visit on which the customer signed in. touched false: no such
 * visit, so today's rules apply (a typed code, or the partner in the link). credit null: nobody is credited, and nobody
 * else can be: the partner is no longer active, it is the customer's own number, or they had registered before that visit.
 */
export async function firstTouch(userId: string) {
  const visit = await production.referralVisit.findFirst({
    where: { userId },
    orderBy: [{ mobileVerifiedAt: "asc" }, { landedAt: "asc" }, { id: "asc" }],
    select: {
      id: true, qrCodeId: true, mobileVerifiedAt: true,
      partner: { select: { id: true, kind: true, name: true, active: true, mobileHash: true, mobileEncrypted: true } },
    },
  });
  if (!visit) return { touched: false, credit: null };
  const [self, profile] = await Promise.all([
    production.user.findUnique({ where: { id: userId }, select: { mobileHash: true } }),
    production.userProfile.findUnique({ where: { userId }, select: { createdAt: true } }),
  ]);
  const { partner } = visit;
  const returning = Boolean(profile && visit.mobileVerifiedAt && profile.createdAt < visit.mobileVerifiedAt);
  if (!partner.active || self?.mobileHash === partner.mobileHash || returning) return { touched: true, credit: null };
  return { touched: true, credit: { partner, visitId: visit.id, qrCodeId: visit.qrCodeId } };
}

export type ScanLocation = z.infer<typeof referralSchema>["location"];
export type ResolvedReferral = {
  mobile: string; agentUserId: string | null; partner: { id: string; kind: PartnerKind } | null;
  qrCodeId: string | null; visitId: string | null; source: "QR" | "MANUAL"; location?: ScanLocation;
};

/**
 * Decides the referral before the step that saves it (so a typo is caught before a billed PAN lookup).
 * - Signed in on a QR visit: the first touch is credited, whatever was typed or sent (or nobody, see firstTouch).
 * - Otherwise, as before: a referral code (the referrer's mobile number) or the partner in the QR link. An active
 *   partner's number earns them a benefit; any other Relive user's number is recorded without one. A number that is
 *   neither, or the user's own, is rejected.
 */
export async function resolveReferral(userId: string, input: z.infer<typeof referralSchema> | undefined): Promise<ResolvedReferral | null> {
  // A scan the website couldn't link at sign-in is linked now (only if nobody has it yet).
  if (input && "visitId" in input && input.visitId) await linkVisit(input.visitId, userId);
  const touch = await firstTouch(userId);
  if (touch.touched) {
    if (!touch.credit) return null;
    const { partner, visitId, qrCodeId } = touch.credit;
    const referrer = await production.user.findUnique({ where: { mobileHash: partner.mobileHash }, select: { id: true } });
    return {
      mobile: decrypt(partner.mobileEncrypted), agentUserId: referrer?.id ?? null, partner: { id: partner.id, kind: partner.kind },
      qrCodeId, visitId, source: "QR", location: input && "agentId" in input && input.agentId === partner.id ? input.location : undefined,
    };
  }
  if (!input) return null;
  let mobile: string;
  if ("agentId" in input) {
    const qrAgent = await production.agent.findFirst({ where: { id: input.agentId, ...activeReferrer }, select: { mobileEncrypted: true } });
    if (!qrAgent) throw new HttpError(422, "REFERRAL_QR_INACTIVE", "This QR code is no longer active. Enter a referrer's number, or leave the field blank");
    mobile = decrypt(qrAgent.mobileEncrypted);
  } else {
    mobile = input.mobile;
  }
  const mobileHash = hashMobile(mobile);
  const [self, agent, referrer] = await Promise.all([
    production.user.findUnique({ where: { id: userId }, select: { mobileHash: true } }),
    production.agent.findFirst({ where: { mobileHash, ...activeReferrer }, select: { id: true, kind: true } }),
    production.user.findUnique({ where: { mobileHash }, select: { id: true } }),
  ]);
  if (self?.mobileHash === mobileHash) throw new HttpError(422, "REFERRAL_SELF", "You can't use your own mobile number as a referral code");
  if (!agent && !referrer) throw new HttpError(422, "REFERRAL_NOT_FOUND", "We couldn't find this referral number. Check it, or leave the field blank");
  // Via a QR code: the pamphlet in the link if it is this partner's and not deleted, else their default QR code. Typed: none.
  const wanted = "agentId" in input ? input.qrCodeId : undefined;
  const qr = agent && input.source === "QR"
    ? await production.qrCode.findFirst({
      where: { partnerId: agent.id, OR: [{ isDefault: true }, ...(wanted ? [{ id: wanted, archivedAt: null }] : [])] }, orderBy: { isDefault: "asc" }, select: { id: true },
    })
    : null;
  return { mobile, agentUserId: referrer?.id ?? null, partner: agent, qrCodeId: qr?.id ?? null, visitId: null, source: input.source, location: input.location };
}

/**
 * Records a user's referral once: the first accepted one stays, later ones are ignored. The referrer's number is stored
 * like a user's (hash, last 4, encrypted); the partner credited, the QR code and the scan are stored by id.
 */
export async function saveReferral(userId: string, referral: ResolvedReferral | null, requestId?: string) {
  if (!referral) return;
  const { mobile, agentUserId, partner, qrCodeId, visitId, source, location } = referral;
  // Scan location (best-effort): coordinates from the customer's phone, the place printed into the QR (label), and the
  // coordinates reverse-geocoded to a readable address. Geocoding is tolerant — a failure just leaves scanAddress null.
  const hasCoords = location?.lat !== undefined && location?.lng !== undefined;
  const scanAddress = hasCoords ? await reverseGeocode(location!.lat!, location!.lng!) : null;
  const { count } = await production.referral.createMany({
    data: [{
      referredUserId: userId, agentUserId, source, partnerId: partner?.id ?? null, qrCodeId, visitId,
      agentMobileHash: hashMobile(mobile), agentMobileLast4: mobile.slice(-4), agentMobileEncrypted: encrypt(mobile),
      scanLat: location?.lat ?? null, scanLng: location?.lng ?? null,
      scanAccuracyM: location?.accuracy !== undefined ? Math.round(location.accuracy) : null,
      scanAddress, scanPlaceLabel: location?.label ?? null,
    }],
    skipDuplicates: true,
  });
  if (count) {
    await writeAudit({
      eventType: "REFERRAL_SAVED", userRef: userId, status: "SUCCESS", requestId,
      metadata: {
        source, agent: Boolean(partner), partnerId: partner?.id ?? null, partnerKind: partner?.kind ?? null, firstTouch: Boolean(visitId),
        referrerLast4: mobile.slice(-4), scanned: hasCoords, scanLabel: location?.label ?? null,
      },
    });
  }
}
