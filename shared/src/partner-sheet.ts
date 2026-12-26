// Reads a sheet of new partners (Excel or CSV), as text cells, into rows. What each row means and whether it is right is
// checked afterwards, by the page and again by the server (checkSheetRow in index.ts). docs/partner-hierarchy.md.

/** The commission columns of the company's sheet, with how they are written on screen. The sheet works them out. */
export const COMMISSION_LABELS = {
  enquiries: "No. of enquiries", perEnquiry: "Commission per enquiry", enquiryCommission: "Enquiry commission", amountSettled: "Amount settled",
  settledCommission: "Settled amount commission", total: "Total commission", paid: "Commission paid", pending: "Commission pending",
} as const;
export type CommissionColumn = keyof typeof COMMISSION_LABELS;
export const COMMISSION_COLUMNS = Object.keys(COMMISSION_LABELS) as CommissionColumn[];

/** One row as typed. row: its number in the spreadsheet. details: every column not known here, kept as it is. */
export type SheetRow = {
  row: number; name: string; mobile: string; level?: string; under?: string; commission?: Partial<Record<CommissionColumn, string>>; details?: { label: string; value: string }[];
};
type Column = "name" | "mobile" | "level" | "under" | CommissionColumn;

/** A CSV file's text as cells. A quoted cell may hold commas, "" for a quote, and line breaks. */
export function csvCells(text: string) {
  const rows: string[][] = [[]];
  for (const [, quoted, plain, end] of text.replace(/^\uFEFF/, "").matchAll(/(?:[ \t]*"((?:[^"]|"")*)"[ \t]*|([^,\r\n]*))(,|\r?\n|\r|$)/g)) {
    rows.at(-1)!.push((quoted?.replace(/""/g, '"') ?? plain ?? "").trim());
    if (!end) break;
    if (end !== ",") rows.push([]);
  }
  return rows;
}

const plain = (header: string) => header.toLowerCase().replace(/[^a-z]/g, "");
const NOT_THEIRS = /father|mother|husband|spouse|nominee|relative|bank|account|branch|file|city|state|alternat|other|secondary|emergency|distributor|under|upline|parent/;
const DISTRIBUTOR = "distributor(s)?(mobile|phone|contact)?(number|no|name)?$";
// Headers that name a column, the clearest first. A header is used once, for the first column here that matches it.
const HEADERS: [Column, (header: string) => boolean][] = [
  // The company's sheet writes "Enquiry Commission Genrated" and "Settelled Amount Commission": both spellings are fine.
  ["enquiries", (h) => /^(no|number)of(enquiry|enquiries)$/.test(h)],
  ["perEnquiry", (h) => /commission.*perenquiry/.test(h)],
  ["enquiryCommission", (h) => /^(enquiry|enquiries)commission/.test(h)],
  ["settledCommission", (h) => /^sett(el)?ledamountcommission/.test(h)],
  ["amountSettled", (h) => /^(amountsett(el)?led|sett(el)?ledamount)$/.test(h)],
  ["total", (h) => h === "totalcommission"],
  ["paid", (h) => /^(commissionpaid|paidcommission)$/.test(h)],
  ["pending", (h) => /^(commissionpending|pendingcommission)$/.test(h)],
  ["level", (h) => /^(partner|user)?(level|role|type|kind|category)$|^(designation|position|post)$/.test(h)],
  ["under", (h) => /^under|(works|working)under|upline|reportsto|^parent/.test(h)],
  ["mobile", (h) => /^(user|partner)?mobile(number|no)?$/.test(h)],
  ["mobile", (h) => /mobile/.test(h) && !NOT_THEIRS.test(h)],
  ["mobile", (h) => /phone|whatsapp|contact/.test(h) && !/person|name/.test(h) && !NOT_THEIRS.test(h)],
  ["mobile", (h) => h === "number"],
  ["name", (h) => /^(partner|full|csp|shop|agent|merchant)?name$/.test(h)],
  ["name", (h) => h === "username"],
  ["name", (h) => /name/.test(h) && !NOT_THEIRS.test(h)],
  // "Distributor", next to a name column of their own; their number if there is one, as two can share a name.
  ["under", (h) => /^distributor(s)?(mobile|phone|contact)/.test(h)],
  ["under", (h) => new RegExp(`^${DISTRIBUTOR}`).test(h)],
  ["under", (h) => new RegExp(`^super${DISTRIBUTOR}`).test(h)],
  ["name", (h) => /^(super)?distributors?name$/.test(h)], // a sheet of distributors only: "Distributor name"
];
/** The most other columns a sheet may have, and the most characters in one of their cells. */
export const DETAIL_LIMITS = { columns: 40, characters: 500 };
/** The company's sheet has a row of letters, "(a)", "(b)", under the header. */
const LETTER = /^\([a-z]\)$/i;
const SERIAL = /^(s|sr|sl|serial)(no|number)?$/;

function readHeader(cells: string[]) {
  const headers = cells.map(plain);
  const named = (list: typeof HEADERS) => {
    const at: Partial<Record<Column, number>> = {};
    for (const [column, matches] of list) {
      if (at[column] !== undefined) continue;
      const found = headers.findIndex((header, index) => header && !Object.values(at).includes(index) && matches(header));
      if (found >= 0) at[column] = found;
    }
    return at;
  };
  const at = named(HEADERS);
  if (at.name !== undefined) return at;
  // Their name is in the "Distributor name" column, so that isn't who they work under.
  return named(HEADERS.filter(([column, matches]) => column !== "under" || !matches("distributorname")));
}

/**
 * The partners in a sheet. The header row is the first one naming a name and a mobile column (a title may stand above
 * it), with the columns in any order. Without a header: name, then mobile. `kept`: the headers of the columns kept as
 * details. `headed`: it has the header row, so with no rows it is only not filled in yet. `problem`: why it can't be read.
 */
export function readPartnerSheet(cells: string[][]): { rows: SheetRow[]; kept: string[]; headed: boolean; problem?: string } {
  const headerAt = cells.slice(0, 20).findIndex((row) => { const at = readHeader(row); return at.name !== undefined && at.mobile !== undefined; });
  const header = (headerAt < 0 ? [] : cells[headerAt]!).map((cell) => cell.replace(/\s+/g, " ").trim().slice(0, 90));
  const at = headerAt < 0 ? { name: 0, mobile: 1 } : readHeader(header);
  const rest = header.map((label, index) => ({ label, index })).filter(({ label, index }) => label && !Object.values(at).includes(index) && !SERIAL.test(plain(label)));
  if (rest.length > DETAIL_LIMITS.columns) {
    return { rows: [], kept: [], headed: true, problem: `This sheet has ${rest.length} other columns, and at most ${DETAIL_LIMITS.columns} can be kept. Delete the ones you don't need, then choose the file again.` };
  }
  // Two columns with the same header are both kept: "Address", "Address (2)".
  const labels = new Map<string, number>();
  const details = rest.map(({ label, index }) => {
    const times = (labels.get(label) ?? 0) + 1;
    labels.set(label, times);
    return { label: times > 1 ? `${label} (${times})` : label, index };
  });
  const rows = cells.map((row, index) => {
    const cell = (column: number | undefined) => (column === undefined ? "" : (row[column] ?? "").trim());
    const kept = details.map(({ label, index: column }) => ({ label, value: cell(column) })).filter(({ value }) => value);
    const read: SheetRow = { row: index + 1, name: cell(at.name), mobile: cell(at.mobile) };
    for (const column of ["level", "under"] as const) {
      const value = cell((at as Partial<Record<Column, number>>)[column]);
      if (value) read[column] = value;
    }
    for (const column of COMMISSION_COLUMNS) {
      const value = cell((at as Partial<Record<Column, number>>)[column]);
      if (value) read.commission = { ...read.commission, [column]: value };
    }
    if (kept.length) read.details = kept;
    return read;
  }).slice(headerAt + 1).filter((row) => (row.name || row.mobile) && !(LETTER.test(row.name) && LETTER.test(row.mobile)));
  return { rows, kept: details.map(({ label }) => label), headed: headerAt >= 0 };
}
