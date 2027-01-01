import {
  aLevel, checkSheetRow, COMMISSION_COLUMNS, findAbove, isManager, LEVEL_NAME, MANAGED_KINDS, PARENT_KIND, PARTNER_KINDS, refersCustomers,
  type agentImportSchema, type CheckedRow, type Commission, type ManagerKind, type PartnerKind,
} from "@relive/shared";
import type { z } from "zod";
import { production } from "../database/clients.js";
import { among, rowsOf } from "../database/sql.js";
import { Prisma } from "../generated/relive/client.js";
import { decrypt, encrypt, hashMobile } from "../lib/crypto.js";
import { HttpError, SUPPORT_EMAIL } from "../lib/errors.js";

// The partner hierarchy: Super Admin (the admin page) > super distributor > distributor > CSP (kind MERCHANT). Everyone
// manages the partners under them; what only the Super Admin may do (move, delete) is decided by the routes in app.ts.
// Design: docs/partner-hierarchy.md.

/** Who is managing partners: a super distributor or distributor (their own network only), or null: the Super Admin. */
export type Manager = { id: string; kind: ManagerKind } | null;

/**
 * The partners someone manages, as a filter: everyone under them, both levels down. The Super Admin: everyone. Every
 * query made for a distributor goes through this, so it is what keeps one network's numbers away from another's.
 */
export const networkOf = (manager: Manager): Prisma.AgentWhereInput =>
  manager ? { OR: [{ parentId: manager.id }, { parent: { parentId: manager.id } }] } : {};

/**
 * Checks where a new or moved partner goes and returns who they work under. Someone added by the level right above works
 * under them; a super distributor adding a CSP says which of their distributors it is for. null: directly under the
 * Super Admin. undefined (Super Admin only): not asked for, so an existing partner stays where they are.
 */
export async function placeUnder(manager: Manager, kind: PartnerKind | undefined, parentId: string | null | undefined) {
  if (manager) {
    if (!kind || !(MANAGED_KINDS[manager.kind] as readonly PartnerKind[]).includes(kind)) {
      throw new HttpError(403, "PARTNER_LEVEL_NOT_ALLOWED", "You can only add partners below your own level");
    }
    if (PARENT_KIND[kind] === manager.kind) return manager.id;
    if (!parentId) throw new HttpError(422, "PARENT_REQUIRED", `Choose the ${LEVEL_NAME[PARENT_KIND[kind]!]} they work under`);
  }
  if (!parentId) return parentId;
  const parentKind = kind && PARENT_KIND[kind];
  const parent = parentKind && await production.agent.findFirst({
    where: { id: parentId, kind: parentKind, archivedAt: null, AND: [networkOf(manager)] }, select: { id: true },
  });
  if (!parent) {
    throw new HttpError(422, "PARENT_INVALID", parentKind
      ? `Choose a ${LEVEL_NAME[parentKind]} for them to work under. The one you chose isn't available`
      : `${kind ? aLevel(kind).replace(/^a/, "A") : "This partner"} can't work under another partner`);
  }
  return parent.id;
}

type Detail = CheckedRow["details"][number];
/** fromSheet: someone switched off stays off, as the same sheet is uploaded again and again with new figures. */
export type PartnerInput = {
  name: string; mobile: string; kind?: PartnerKind; publicPhone?: string; parentId?: string | null; details?: Detail[]; fromSheet?: boolean;
};
const existingSelect = {
  detailsEncrypted: true, id: true, name: true, mobileHash: true, kind: true, archivedAt: true, parentId: true,
  parent: { select: { archivedAt: true, parentId: true } }, qrCodes: { where: { isDefault: true }, select: { id: true } }, _count: { select: { children: true } },
} satisfies Prisma.AgentSelect;
type Existing = Prisma.AgentGetPayload<{ select: typeof existingSelect }>;

/** Why a number that is already registered can't be added (again), or null. */
function refusal(manager: Manager, existing: Existing, kind: PartnerKind | undefined) {
  if (manager) {
    // A distributor only adds new numbers: they can't rename or take over someone else's partner, or undo a deletion.
    return !existing.archivedAt && (existing.parentId === manager.id || existing.parent?.parentId === manager.id)
      ? "This number is already in your network"
      : `This number is already registered with Relive, so it can't be added here. Email ${SUPPORT_EMAIL} for help`;
  }
  // An agent's number is shown to customers as their referral code; a CSP's never is, so that isn't changed in passing either.
  const changesLevel = kind && kind !== existing.kind && (isManager(kind) || isManager(existing.kind) || kind === "AGENT");
  if (!changesLevel) return null;
  // On purpose in two steps, so a CSV or a typo never turns a CSP into a distributor.
  if (!existing.archivedAt) return `This number is already ${aLevel(existing.kind)} (${existing.name}). To change their level, delete them first, then add them again`;
  return existing._count.children ? `This number was ${aLevel(existing.kind)} (${existing.name}) and still has partners recorded under them, so their level can't change` : null;
}

/** What the sheet they were added from says about a partner, besides what Relive uses itself. */
export const readDetails = (sealed: string | null): Detail[] => (sealed ? JSON.parse(decrypt(sealed)) as Detail[] : []);

/** Details of a later sheet replace the ones with the same header; the others stay. */
function sealDetails(existing: string | null, details: Detail[]) {
  const all = new Map([...readDetails(existing), ...details].map((detail) => [detail.label.toLowerCase(), detail]));
  return encrypt(JSON.stringify([...all.values()]));
}

/**
 * Adds a partner (agents and CSPs with their default QR code), or renames, reactivates and unarchives the one with that
 * number: same row and id, so their history reconnects. Not asked for: the level and place stay (new: an agent).
 */
function write({ name, mobile, kind, publicPhone, parentId, details, fromSheet }: PartnerInput, existing: Existing | undefined) {
  const mobileHash = hashMobile(mobile);
  const level = kind ?? existing?.kind ?? "AGENT";
  const stays = existing?.kind === level && !existing.parent?.archivedAt ? existing.parentId : null;
  const under = parentId === undefined ? stays : parentId;
  const qrCodes = refersCustomers(level) && !existing?.qrCodes.length ? { create: { label: "Default", isDefault: true } } : undefined;
  const detailsEncrypted = details?.length ? sealDetails(existing?.detailsEncrypted ?? null, details) : undefined;
  const switchOn = fromSheet && existing && !existing.archivedAt ? {} : { active: true, archivedAt: null, deactivatedById: null };
  return production.agent.upsert({
    where: { mobileHash },
    create: { name, kind: level, parentId: under, mobileHash, mobileLast4: mobile.slice(-4), mobileEncrypted: encrypt(mobile), publicPhone, qrCodes, detailsEncrypted },
    update: { name, kind: level, parentId: under, ...switchOn, ...(publicPhone && { publicPhone }), qrCodes, detailsEncrypted },
  });
}

/** A brand new partner. Unlike write(), it never touches an existing one, even if two people add a number at once. */
const create = ({ name, mobile, kind, publicPhone, parentId }: PartnerInput) => production.agent.create({
  data: {
    name, kind, parentId, publicPhone, mobileHash: hashMobile(mobile), mobileLast4: mobile.slice(-4), mobileEncrypted: encrypt(mobile),
    qrCodes: kind && refersCustomers(kind) ? { create: { label: "Default", isDefault: true } } : undefined,
  },
});

/**
 * Saves partners for a manager, all or none, after placeUnder has checked where they go. Numbers that can't be added are
 * returned as refused, by mobile number, without stopping the rest.
 */
export async function savePartners(manager: Manager, partners: PartnerInput[]) {
  const found = await production.agent.findMany({ where: { mobileHash: { in: partners.map((partner) => hashMobile(partner.mobile)) } }, select: existingSelect });
  const byHash = new Map(found.map((existing) => [existing.mobileHash, existing]));
  const refused = new Map<string, string>();
  const accepted = partners.filter(({ mobile, kind }) => {
    const existing = byHash.get(hashMobile(mobile));
    const reason = existing ? refusal(manager, existing, kind) : null;
    if (reason) refused.set(mobile, reason);
    return !reason;
  });
  try {
    const saved = await production.$transaction(accepted.map((partner) => (manager ? create(partner) : write(partner, byHash.get(hashMobile(partner.mobile))))));
    return { saved, refused, updated: accepted.filter((partner) => byHash.has(hashMobile(partner.mobile))).length };
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error; // P2002: someone else added one of these numbers just now
    throw new HttpError(409, "PARTNER_EXISTS", "One of these numbers was just added by someone else. Please try again", true);
  }
}

/** One partner, or the reason they can't be added. */
export async function savePartner(manager: Manager, partner: PartnerInput) {
  const { saved, refused } = await savePartners(manager, [partner]);
  if (!saved[0]) throw new HttpError(409, "PARTNER_EXISTS", refused.get(partner.mobile) ?? "This number can't be added");
  return saved[0];
}

const figures = (commission: { [column in keyof Commission]?: unknown } | null | undefined) =>
  Object.fromEntries(COMMISSION_COLUMNS.map((column) => [column, commission?.[column] == null ? null : Number(commission[column])])) as Record<keyof Commission, number | null>;

/** Keeps the commission figures of a sheet for the partners whose figures changed. All zero counts as none yet. */
async function saveCommissions(given: { partnerId: string; commission: Commission }[]) {
  const latest = await commissionsOf(given.map(({ partnerId }) => partnerId));
  const changed = given.filter(({ partnerId, commission }) => {
    const [before, now] = [figures(latest.get(partnerId)), figures(commission)];
    return COMMISSION_COLUMNS.some((column) => (before[column] ?? 0) !== (now[column] ?? 0));
  });
  await production.partnerCommission.createMany({ data: changed.map(({ partnerId, commission }) => ({ partnerId, ...commission })) });
}

/** The latest commission figures of these partners, by partner id. For the partner, the distributors above them and the Super Admin. */
export async function commissionsOf(partnerIds: string[]) {
  const rows = await rowsOf<{ partnerId: string; uploadedAt: Date } & Record<keyof Commission, unknown>>(Prisma.sql`
    SELECT partner_id AS partnerId, uploaded_at AS uploadedAt, enquiries, per_enquiry AS perEnquiry,
           enquiry_commission AS enquiryCommission, amount_settled AS amountSettled, settled_commission AS settledCommission, total, paid, pending
    FROM (
      SELECT c.*, row_number() OVER (PARTITION BY partner_id ORDER BY uploaded_at DESC) AS nth FROM partner_commissions c WHERE partner_id ${among(partnerIds)}
    ) uploads WHERE nth = 1`);
  return new Map(rows.map((row) => [row.partnerId, { uploadedAt: row.uploadedAt.toISOString(), ...figures(row) }]));
}
export const commissionOf = async (partnerId: string) => (await commissionsOf([partnerId])).get(partnerId) ?? null;

/** The other columns of every partner's sheet, by partner id, for the Super Admin only. */
export async function allSheetDetails() {
  const partners = await production.agent.findMany({ where: { detailsEncrypted: { not: null } }, select: { id: true, detailsEncrypted: true } });
  return new Map(partners.map(({ id, detailsEncrypted }) => [id, readDetails(detailsEncrypted)]));
}

/** The other columns of a partner's sheet, for the Super Admin only. */
export async function sheetDetails(id: string) {
  const partner = await production.agent.findUnique({ where: { id }, select: { detailsEncrypted: true } });
  return readDetails(partner?.detailsEncrypted ?? null);
}

/**
 * Partners from a sheet. Rows are checked one by one: one that can't be saved is reported by its spreadsheet row number
 * without stopping the rest, and uploading the same sheet again is safe. `kind` and `parentId` are for the rows that
 * don't say. Level by level from the top, so a row can name someone added by the same sheet as who they work under.
 * A distributor's sheet only gives names and numbers; levels, commission and details are the Super Admin's.
 */
export async function importPartners(manager: Manager, { rows, kind, parentId }: z.infer<typeof agentImportSchema>) {
  const place = await placeUnder(manager, kind, parentId);
  const errors: { row: number; message: string }[] = [];
  const valid = new Map<string, CheckedRow>(); // by number: listed twice, the last row wins
  for (const { row, name, mobile, ...more } of rows) {
    const checked = checkSheetRow({ row, name, mobile, ...(manager ? {} : more) }, kind);
    if ("error" in checked) errors.push({ row, message: checked.error });
    else valid.set(checked.mobile, checked);
  }
  const total = { added: 0, updated: 0 };
  for (const level of [...PARTNER_KINDS, undefined]) {
    const wanted = [...valid.values()].filter((row) => row.kind === level);
    const aboveKind = level && PARENT_KIND[level];
    const above = aboveKind && wanted.some((row) => row.under)
      ? (await production.agent.findMany({ where: { kind: aboveKind, archivedAt: null }, select: { id: true, name: true, mobileHash: true } }))
        .map(({ id, name, mobileHash }) => ({ id, name, mobile: mobileHash }))
      : [];
    const partners = wanted.flatMap((row): PartnerInput[] => {
      const found = row.under && aboveKind ? findAbove(row.under, aboveKind, above, hashMobile) : undefined;
      if (typeof found === "string") { errors.push({ row: row.row, message: found }); return []; }
      return [{ name: row.name, mobile: row.mobile, kind: level, parentId: found?.id ?? (level === kind ? place : undefined), details: row.details, fromSheet: true }];
    });
    if (!partners.length) continue;
    const { saved, refused, updated } = await savePartners(manager, partners);
    for (const [mobile, message] of refused) errors.push({ row: valid.get(mobile)!.row, message });
    const byHash = new Map(wanted.map((row) => [hashMobile(row.mobile), row.commission]));
    await saveCommissions(saved.flatMap(({ id, mobileHash }) => { const commission = byHash.get(mobileHash); return commission ? [{ partnerId: id, commission }] : []; }));
    total.added += saved.length - updated;
    total.updated += updated;
  }
  return { ...total, errors: errors.sort((a, b) => a.row - b.row) };
}

/**
 * Switches a partner on or off. A distributor can't switch on someone the Super Admin (or a level above them) switched
 * off, nor claim that switch-off as their own by switching them off again.
 */
export async function setPartnerActive(manager: Manager, id: string, active: boolean) {
  const { count } = await production.agent.updateMany({
    where: { id, archivedAt: null, ...(manager && (active ? { deactivatedBy: { OR: [{ id: manager.id }, networkOf(manager)] } } : { active: true })) },
    data: { active, deactivatedById: active ? null : manager?.id ?? null },
  });
  if (count) return;
  const partner = await production.agent.findFirst({ where: { id, archivedAt: null }, select: { active: true } });
  if (!partner) throw new HttpError(404, "AGENT_NOT_FOUND", "This partner no longer exists");
  if (partner.active !== active) throw new HttpError(403, "DEACTIVATED_ABOVE", `They were switched off above your level, so you can't switch them back on. Email ${SUPPORT_EMAIL} for help`);
}

/** Moves a partner under someone else, with everyone under them. null: directly under the Super Admin. */
export async function movePartner(id: string, parentId: string | null) {
  const partner = await production.agent.findFirst({ where: { id, archivedAt: null }, select: { kind: true } });
  if (!partner) throw new HttpError(404, "AGENT_NOT_FOUND", "This partner no longer exists");
  await production.agent.update({ where: { id }, data: { parentId: await placeUnder(null, partner.kind, parentId) } });
}
