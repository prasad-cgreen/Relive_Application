// The Super Admin's Excel file with everything new partners gave when they joined: one tab with what they filled in, and one
// with their photos. Partners who were added without the form are in it too, so it also shows whose documents are missing.
// It is unlocked (full PAN, bank account, Aadhaar photos), so it is for the Super Admin only. Design: docs/partner-onboarding.md.
import { calledAs, LEVEL_NAME, NEEDED_PHOTOS, PHOTO_KINDS, PHOTO_LABEL, type OnboardingStatus, type PartnerKind, type PhotoKind } from "@relive/shared";
import { production } from "../database/clients.js";
import { decrypt } from "../lib/crypto.js";
import { jpegSize, PICTURE_CELL, xlsxWithPictures, type Cell, type Picture, type Table } from "../lib/spreadsheet.js";
import { photosIn, read } from "./onboarding.js";

// The same words as on the page (frontend/components/onboarding/parts.tsx).
const STATUS: Record<OnboardingStatus, string> = { DRAFT: "Not finished", OTP_PENDING: "OTP pending", WAITING: "Waiting for approval", SENT_BACK: "Sent back", APPROVED: "Approved" };
const NEEDED: readonly PhotoKind[] = Object.values(NEEDED_PHOTOS).flat();

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const mobile = (digits: string) => digits && `${digits.slice(0, 5)} ${digits.slice(5)}`; // with a space it stays text, not a number like 9E+09
const under = (parent: { name: string } | null) => parent?.name ?? "Relive directly";

const partner = { name: true, kind: true, mobileEncrypted: true, archivedAt: true, createdAt: true, parent: { select: { name: true } } } as const;

/** Newest first. The photos are read one partner at a time while the file is sent, so it can be far bigger than the memory. */
export async function onboardingReport() {
  const [forms, without] = await Promise.all([
    production.partnerOnboarding.findMany({ orderBy: { createdAt: "desc" }, include: { parent: partner.parent, agent: { select: partner }, photos: { select: { kind: true } } } }),
    production.agent.findMany({ where: { archivedAt: null, onboardings: { none: {} } }, orderBy: { createdAt: "desc" }, select: partner }),
  ]);
  // What may have changed since the approval (their level, number, and who they work under) is as it is now.
  const people = forms.map((form) => {
    const details = read(form);
    const { kind, mobileEncrypted, parent } = form.agent ?? form;
    return { form, details, name: form.agent?.name ?? (calledAs(kind, details) || "No name yet"), level: capital(LEVEL_NAME[kind as PartnerKind]), mobile: mobile(decrypt(mobileEncrypted)), under: under(parent) };
  });

  const details: Table = {
    name: "Onboarding", filter: true, keepFirst: true,
    columns: [
      { title: "Partner", width: 32 }, { title: "Type", width: 17 }, { title: "Onboarding", width: 21 }, { title: "Works under", width: 28 }, { title: "Mobile", width: 14 },
      { title: "Full name", width: 28 }, { title: "Firm name", width: 28 }, { title: "WhatsApp", width: 14 }, { title: "Email", width: 30 },
      { title: "State", width: 18 }, { title: "District", width: 18 }, { title: "Taluka", width: 18 }, { title: "City or village", width: 20 }, { title: "PIN code", width: 10 },
      { title: "Home address", width: 44 }, { title: "Shop or work address", width: 44 }, { title: "Location (coordinates)", width: 23 },
      { title: "Aadhaar, last 4 digits", width: 21 }, { title: "PAN", width: 14 }, { title: "Other document", width: 22 },
      { title: "Bank", width: 26 }, { title: "Bank type", width: 20 }, { title: "Branch", width: 28 }, { title: "State of the branch", width: 20 }, { title: "IFSC", width: 14 }, { title: "Account number", width: 21 },
      { title: "Photos", width: 24 }, { title: "Added on", width: 14 }, { title: "Submitted on", width: 14 }, { title: "Approved on", width: 14 }, { title: "Filled in by", width: 22 },
      { title: "What they said is wrong with their level", width: 40 }, { title: "Why it was sent back", width: 40 },
    ],
    rows: [
      ...people.map(({ form, details: filled, ...one }): Cell[] => {
        const has = new Set(form.photos.map(({ kind }) => kind));
        const missing = NEEDED.filter((kind) => !has.has(kind)).length;
        return [
          one.name, one.level, form.agent?.archivedAt ? "Approved, deleted later" : STATUS[form.status], one.under, one.mobile,
          filled.name, filled.firm, mobile(filled.whatsapp), filled.email,
          filled.state, filled.district, filled.taluka, filled.city, filled.pin,
          filled.address, filled.shopAddress, filled.place && `${filled.place.lat}, ${filled.place.lng}`,
          filled.aadhaarLast4, filled.pan, filled.otherDoc,
          filled.bank, filled.bankType, filled.branch, filled.bankState, filled.ifsc, filled.account,
          missing ? `${has.size} added, ${missing} missing` : `All ${has.size} added`, form.createdAt, form.submittedAt, form.approvedAt, form.filledBy ?? "Themselves",
          filled.placement === "WRONG" ? filled.placementNote || "Didn't say what" : null, form.status === "SENT_BACK" ? form.sentBackReason : null,
        ];
      }),
      // The columns in between are only known from the form.
      ...without.map((one): Cell[] => [
        one.name, capital(LEVEL_NAME[one.kind]), "Added without the form", under(one.parent), mobile(decrypt(one.mobileEncrypted)), ...Array<null>(21).fill(null), "None", one.createdAt,
      ]),
    ],
  };

  const withPhotos = people.filter(({ form }) => form.photos.length);
  const WHO = 3; // the columns before the first photo
  const photos: Table = {
    name: "Photos", keepFirst: true, rowHeight: PICTURE_CELL.rowHeight,
    columns: [{ title: "Partner", width: 28 }, { title: "Type", width: 17 }, { title: "Mobile", width: 14 }, ...PHOTO_KINDS.map((kind) => ({ title: PHOTO_LABEL[kind], width: PICTURE_CELL.width }))],
    rows: withPhotos.map(({ form, ...one }) => [
      one.name, one.level, one.mobile, ...PHOTO_KINDS.map((kind) => (NEEDED.includes(kind) && !form.photos.some((photo) => photo.kind === kind) ? "Not added" : null)),
    ]),
  };
  async function* pictures(): AsyncGenerator<Picture> {
    for (const [row, { form }] of withPhotos.entries()) {
      for (const { kind, jpeg } of await photosIn(form.id)) {
        const column = WHO + PHOTO_KINDS.indexOf(kind);
        const size = jpeg && jpegSize(jpeg);
        if (size) yield { row, column, jpeg, ...size };
        else photos.rows[row]![column] = "This photo can't be opened"; // one bad photo doesn't stop the report
      }
    }
  }
  return {
    file: xlsxWithPictures([details, photos], photos, pictures()),
    partners: people.length + without.length, photos: forms.reduce((sum, form) => sum + form.photos.length, 0),
  };
}
