// Writes tables to a file people download: an Excel workbook (.xlsx, one tab per table) or one table as CSV.
import { strToU8, zipSync } from "fflate";

export type Cell = string | number | Date | { rupees: number } | null;
/** filter: Excel's filter buttons on the first row. */
export type Table = { name: string; columns: { title: string; width: number }[]; rows: Cell[][]; filter?: boolean };

/** One CSV value: quoted, and a leading = + - @ is neutralised so Excel never runs a typed-in value as a formula. */
export const csvCell = (value: unknown) => {
  const text = value == null ? "" : String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};

const IST_MS = 5.5 * 3_600_000;
const DAY_MS = 24 * 3_600_000;
/** 2026-12-28 */
export const indianDay = (date: Date) => new Date(date.getTime() + IST_MS).toISOString().slice(0, 10);

export function toCsv({ columns, rows }: Table) {
  const cell = (value: Cell) => {
    if (typeof value === "number") return String(value);
    if (value instanceof Date) return indianDay(value);
    return value && typeof value === "object" ? String(value.rupees) : csvCell(value);
  };
  // The BOM makes Excel read the file as UTF-8.
  return Buffer.from(`\uFEFF${[columns.map(({ title }) => csvCell(title)), ...rows.map((row) => row.map(cell))].map((row) => row.join(",")).join("\r\n")}\r\n`, "utf8");
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const SHEET_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
/** Safe inside XML. Control characters aren't allowed there at all: Excel would call the whole file damaged. */
const xml = (text: string) => text
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF\p{Surrogate}]/gu, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 0 -> A, 26 -> AA. */
const letters = (index: number): string => (index >= 26 ? letters(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + (index % 26));

// Cell looks, by their place in <cellXfs>. Rupees are grouped the Indian way: ₹1,85,000.00.
const LOOK = { header: 1, date: 2, rupees: 3, count: 4 };
const RUPEES = String.raw`[>=10000000]"₹"##\,##\,##\,##0.00;[>=100000]"₹"##\,##\,##0.00;"₹"##,##0.00`;
const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd mmm yyyy"/><numFmt numFmtId="165" formatCode="${xml(RUPEES)}"/></numFmts>`
  + `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>`
  + `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9F2E6"/></patternFill></fill></fills>`
  + `<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">`
  + [[0, 0, 0], [0, 1, 2], [164, 0, 0], [165, 0, 0], [3, 0, 0]].map(([format, font, fill]) => `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="${format === 164 ? "left" : "general"}"/></xf>`).join("")
  + "</cellXfs></styleSheet>";

function sheetXml({ columns, rows, filter }: Table) {
  const cell = (value: Cell, at: string, look?: number) => {
    const style = (n: number) => ` s="${look ?? n}"`;
    if (value === null || value === "") return "";
    if (typeof value === "number") return `<c r="${at}"${style(LOOK.count)}><v>${value}</v></c>`;
    if (value instanceof Date) return `<c r="${at}"${style(LOOK.date)}><v>${Math.floor((value.getTime() + IST_MS) / DAY_MS) + 25_569}</v></c>`; // days since 30 Dec 1899
    if (typeof value === "object") return `<c r="${at}"${style(LOOK.rupees)}><v>${value.rupees}</v></c>`;
    return `<c r="${at}"${look ? style(look) : ""} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  };
  const line = (cells: Cell[], n: number, look?: number) => `<row r="${n}">${cells.map((value, index) => cell(value, `${letters(index)}${n}`, look)).join("")}</row>`;
  return `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${columns.map(({ width }, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>`
    + `<sheetData>${line(columns.map(({ title }) => title), 1, LOOK.header)}${rows.map((row, index) => line(row, index + 2)).join("")}</sheetData>`
    + `${filter ? `<autoFilter ref="A1:${letters(columns.length - 1)}${rows.length + 1}"/>` : ""}</worksheet>`;
}

// ponytail: built in memory in one go; fine for tens of thousands of rows, a stream if a report ever gets bigger
export function toXlsx(tables: Table[]) {
  const files: Record<string, string> = {
    "[Content_Types].xml": `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${SHEET_TYPE}.styles+xml"/>`
      + `${tables.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets>${tables.map(({ name }, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships">${tables.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELATIONS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}`
      + `<Relationship Id="rId${tables.length + 1}" Type="${RELATIONS}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STYLES,
    ...Object.fromEntries(tables.map((table, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(table)])),
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [path, strToU8(content)]))));
}
