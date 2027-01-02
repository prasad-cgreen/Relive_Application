// Writes tables to a file people download: an Excel workbook (.xlsx, one tab per table, also with pictures) or one table as CSV.
import { strToU8, Zip, ZipDeflate, zipSync } from "fflate";

/** look "amount": whole rupees, minus in red; "alarm": the same, red on pink; "active": on yellow; "missing": a 0 that stands for nothing, on the left like text and dates. */
type Look = "amount" | "alarm" | "active" | "missing";
export type Cell = string | number | Date | { rupees: number } | { value: string | number; look: Look } | null;
/** filter: Excel's filter buttons on the first row. keepFirst: the first column stays while scrolling sideways. rowHeight: of every row under the headings, in points. */
export type Table = { name: string; columns: { title: string; width: number }[]; rows: Cell[][]; filter?: boolean; keepFirst?: boolean; rowHeight?: number };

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
  const cell = (value: Cell): string => {
    if (typeof value === "number") return String(value);
    if (value instanceof Date) return indianDay(value);
    if (value && typeof value === "object") return "rupees" in value ? String(value.rupees) : cell(value.value);
    return csvCell(value);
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
const LOOK = { header: 1, date: 2, rupees: 3, count: 4, top: 5, amount: 6, alarm: 7, active: 8, missing: 9 };
const RUPEES = String.raw`[>=10000000]"₹"##\,##\,##\,##0.00;[>=100000]"₹"##\,##\,##0.00;"₹"##,##0.00`;
const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd mmm yyyy"/><numFmt numFmtId="165" formatCode="${xml(RUPEES)}"/><numFmt numFmtId="166" formatCode="#,##0;[Red]-#,##0"/></numFmts>`
  + `<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF9C0006"/><name val="Calibri"/></font></fonts>`
  + `<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9F2E6"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFCE8E6"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/></patternFill></fill></fills>`
  + `<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10">`
  + [[0, 0, 0], [0, 1, 2], [164, 0, 0], [165, 0, 0], [3, 0, 0]].map(([format, font, fill]) => `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="${format === 164 ? "left" : "general"}"/></xf>`).join("")
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>`
  + [[166, 0, 0, "right"], [166, 2, 3, "right"], [0, 0, 4, "left"], [0, 0, 0, "left"]].map(([format, font, fill, side]) => `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="${side}"/></xf>`).join("") + `</cellXfs></styleSheet>`;

function sheetXml({ columns, rows, filter, keepFirst, rowHeight }: Table, pictures = false) {
  const cell = (value: Cell, at: string, look?: number): string => {
    const style = (n: number) => ` s="${look ?? n}"`;
    if (value === null || value === "") return "";
    if (typeof value === "number") return `<c r="${at}"${style(LOOK.count)}><v>${value}</v></c>`;
    if (value instanceof Date) return `<c r="${at}"${style(LOOK.date)}><v>${Math.floor((value.getTime() + IST_MS) / DAY_MS) + 25_569}</v></c>`; // days since 30 Dec 1899
    if (typeof value === "object") return "rupees" in value ? `<c r="${at}"${style(LOOK.rupees)}><v>${value.rupees}</v></c>` : cell(value.value, at, LOOK[value.look]);
    return `<c r="${at}"${look ? style(look) : ""} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  };
  const line = (cells: Cell[], n: number, look?: number, height?: number) => `<row r="${n}"${height ? ` ht="${height}" customHeight="1"` : ""}>${cells.map((value, index) => cell(value, `${letters(index)}${n}`, look)).join("")}</row>`;
  const pane = keepFirst ? 'xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight"' : 'ySplit="1" topLeftCell="A2" activePane="bottomLeft"';
  return `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheetViews><sheetView workbookViewId="0"><pane ${pane} state="frozen"/></sheetView></sheetViews>`
    + `<cols>${columns.map(({ width }, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols>`
    + `<sheetData>${line(columns.map(({ title }) => title), 1, LOOK.header)}${rows.map((row, index) => line(row, index + 2, rowHeight ? LOOK.top : undefined, rowHeight)).join("")}</sheetData>`
    + `${filter ? `<autoFilter ref="A1:${letters(columns.length - 1)}${rows.length + 1}"/>` : ""}${pictures ? '<drawing r:id="rId1"/>' : ""}</worksheet>`;
}

/** Every file of the workbook but the pictures. `drawing`: the tab that has them. */
function workbook(tables: Table[], drawing?: { on: number; files: Record<string, string> }): Record<string, string> {
  return {
    "[Content_Types].xml": `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `${drawing ? `<Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` : ""}`
      + `<Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${SHEET_TYPE}.styles+xml"/>`
      + `${tables.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets>${tables.map(({ name }, i) => `<sheet name="${xml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships">${tables.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELATIONS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}`
      + `<Relationship Id="rId${tables.length + 1}" Type="${RELATIONS}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STYLES,
    ...Object.fromEntries(tables.map((table, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(table, drawing?.on === i)])),
    ...drawing?.files,
  };
}

// ponytail: built in memory in one go; fine for tens of thousands of rows, a stream (as below) if a report ever gets bigger
export const toXlsx = (tables: Table[]) => Buffer.from(zipSync(Object.fromEntries(Object.entries(workbook(tables)).map(([path, content]) => [path, strToU8(content)]))));

// ─── With pictures ───────────────────────────────────────────────────────────

/** In which cell of the tab a picture goes, both counted from 0 and without the headings, and its size in pixels. */
export type Picture = { row: number; column: number; jpeg: Uint8Array; width: number; height: number };
/** Every picture is made to fit this, in pixels, with its own proportions. It stays as sharp as it is: zooming in shows more. */
export const PICTURE_BOX = { width: 320, height: 240, gap: 6 };
/** A column and a row with just enough room for it. */
export const PICTURE_CELL = { width: Math.ceil((PICTURE_BOX.width + 2 * PICTURE_BOX.gap) / 7), rowHeight: (PICTURE_BOX.height + 2 * PICTURE_BOX.gap) * 0.75 };

/** Width and height, as the JPEG itself says. Null: it isn't a picture. */
export function jpegSize(jpeg: Buffer) {
  for (let at = 2; at + 9 <= jpeg.length && jpeg[at] === 0xff;) {
    const marker = jpeg[at + 1]!;
    // C0 to CF start the picture, apart from three that are tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const [height, width] = [jpeg.readUInt16BE(at + 5), jpeg.readUInt16BE(at + 7)];
      return width && height ? { width, height } : null;
    }
    at += 2 + jpeg.readUInt16BE(at + 2);
  }
  return null;
}

const EMU = 9525; // Excel's own measure: this many to a pixel
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";
function pictureXml({ row, column, width, height }: Picture, n: number) {
  const scale = Math.min(PICTURE_BOX.width / width, PICTURE_BOX.height / height);
  const size = `cx="${Math.round(width * scale * EMU)}" cy="${Math.round(height * scale * EMU)}"`;
  const gap = PICTURE_BOX.gap * EMU;
  return `<xdr:oneCellAnchor><xdr:from><xdr:col>${column}</xdr:col><xdr:colOff>${gap}</xdr:colOff><xdr:row>${row + 1}</xdr:row><xdr:rowOff>${gap}</xdr:rowOff></xdr:from><xdr:ext ${size}/>`
    + `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${n + 1}" name="Picture ${n}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>`
    + `<xdr:blipFill><a:blip r:embed="rId${n}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
    + `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`;
}

/**
 * The workbook, piece by piece, with pictures on the tab `on`. Only one picture is in memory at a time, as together they can
 * be far more than fits. The tabs are written after them, so a cell that is filled in while the pictures are read still counts.
 */
export async function* xlsxWithPictures(tables: Table[], on: Table, pictures: AsyncIterable<Picture>): AsyncGenerator<Uint8Array> {
  const ready: Uint8Array[] = [];
  const zip = new Zip((error, piece) => { if (error) throw error; ready.push(piece); });
  const put = (path: string, content: Uint8Array, level: 0 | 6) => { const file = new ZipDeflate(path, { level }); zip.add(file); file.push(content, true); return ready.splice(0); };
  const anchors: string[] = [];
  for await (const picture of pictures) {
    anchors.push(pictureXml(picture, anchors.length + 1));
    yield* put(`xl/media/image${anchors.length}.jpg`, picture.jpeg, 0); // as it is: a JPEG hardly gets smaller, and trying takes the server ten times as long
  }
  const files = {
    "xl/drawings/drawing1.xml": `${XML}<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main" xmlns:r="${RELATIONS}">${anchors.join("")}</xdr:wsDr>`,
    "xl/drawings/_rels/drawing1.xml.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships">${anchors.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELATIONS}/image" Target="../media/image${i + 1}.jpg"/>`).join("")}</Relationships>`,
    [`xl/worksheets/_rels/sheet${tables.indexOf(on) + 1}.xml.rels`]: `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELATIONS}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`,
  };
  for (const [path, content] of Object.entries(workbook(tables, { on: tables.indexOf(on), files }))) yield* put(path, strToU8(content), 6);
  zip.end();
  yield* ready;
}
