// Reads the onboarding sheet a person picked, Excel (.xlsx) or CSV, into rows (shared: partner-sheet.ts). In the browser:
// the file itself never leaves the computer, only the rows shown in the preview are sent.

import { csvCells, readPartnerSheet, type SheetRow } from "@relive/shared";

type Read = { rows: SheetRow[]; kept: string[]; tab?: string } | { problem: string };

const WRONG_FILE = "Choose an Excel (.xlsx) or CSV file. An older .xls file: open it, then File › Save as › Excel workbook (.xlsx).";

export async function readPartnerFile(file: File): Promise<Read> {
  if (/\.csv$/i.test(file.name) || file.type === "text/csv") return finish([{ cells: csvCells(await file.text()) }]);
  if (!/\.xlsx$/i.test(file.name)) return { problem: WRONG_FILE };
  try {
    const { default: readExcel } = await import("read-excel-file/universal-single-thread"); // only when needed
    const sheets = await readExcel(file, { detailed: true });
    return finish(sheets.map(({ sheet, cells }) => ({ tab: sheet, cells: cells.map((row) => row.map(cellText)) })));
  } catch {
    return { problem: "This Excel file couldn't be read. If it has a password, remove it. Or save it as CSV and choose that." };
  }
}

/** A cell as Excel shows it, near enough: 4% is stored as 0.04 with a percent format, a mobile number as a number. */
function cellText(cell: { value: string | number | boolean | Date | null; formatId?: number; format?: string } | null | undefined) {
  const value = cell?.value;
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value.trim();
  const percent = cell!.formatId === 9 || cell!.formatId === 10 || cell!.format?.includes("%"); // 9 and 10: Excel's own 0% and 0.00%
  return `${Number((percent ? value * 100 : value).toPrecision(15))}${percent ? "%" : ""}`;
}

/** The first tab with partners in it. If more tabs have some, says which one was read. */
function finish(tabs: { tab?: string; cells: string[][] }[]): Read {
  const all = tabs.map(({ tab, cells }) => ({ tab, ...readPartnerSheet(cells) }));
  const read = all.filter(({ rows, problem }) => rows.length || problem);
  const [first] = read;
  if (!first && all.some(({ headed }) => headed)) return { problem: "This sheet has the headings but no partners yet. Fill in their names and mobile numbers, save it, then choose it again." };
  if (!first) return { problem: "No partners found in this file. It needs a name column and a mobile number column." };
  return first.problem ? { problem: first.problem } : { rows: first.rows, kept: first.kept, tab: read.length > 1 ? first.tab : undefined };
}
