// File names and the index for credit report PDFs saved by `npm run report-pdf` (backend/exports/, which Git ignores).
// A file is named after its customer so it can be found in File Explorer:
//   Makrand Yeshwant Manjrekar_8099_EXPERIAN_2026-11-18_4bd489c4.pdf   (_built-by-relive before .pdf when built from data)
// and credit-reports-index.csv lists every report with data, whether or not it has a file yet (opens in Excel).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { production } from "./clients.js";

export const exportsFolder = join(process.cwd(), "exports");

type Named = { id: string; bureau: string; retrievedAt: Date; customerName: string; mobileLast4: string };

const day = (date: Date) => date.toISOString().slice(0, 10);
// Windows forbids \ / : * ? " < > | in file names; also drop control characters and squeeze spaces.
const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim();

export const pdfFileName = (r: Named, built: boolean) =>
  `${safe(r.customerName) || "Name not given"}_${r.mobileLast4}_${r.bureau}_${day(r.retrievedAt)}_${r.id.slice(0, 8)}${built ? "_built-by-relive" : ""}.pdf`;

/** The fields pdfFileName needs, for one report or many. */
export const namedReportSelect = {
  id: true, userId: true, bureau: true, score: true, retrievedAt: true,
  user: { select: { mobileLast4: true, profile: { select: { firstName: true, lastName: true } } } },
} as const;

type NamedRow = { id: string; userId: string; bureau: string; score: number; retrievedAt: Date; user: { mobileLast4: string; profile: { firstName: string; lastName: string } | null } };

export const named = (row: NamedRow): Named & { userId: string; score: number } => ({
  id: row.id, userId: row.userId, bureau: row.bureau, score: row.score, retrievedAt: row.retrievedAt, mobileLast4: row.user.mobileLast4,
  customerName: [row.user.profile?.firstName, row.user.profile?.lastName].filter(Boolean).join(" "),
});

const csv = (value: string | number) => {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Rewrites credit-reports-index.csv: every report with data, newest first, and the file saved for it (if any). */
export async function writeIndex() {
  const rows = await production.creditReport.findMany({
    where: { status: { not: "NO_RECORD" } },
    orderBy: { retrievedAt: "desc" },
    select: { ...namedReportSelect, pdf: { select: { reportId: true } } },
  });
  const lines = [["Customer name", "Mobile (last 4)", "Bureau", "Score", "Pulled on", "Bureau PDF stored", "File", "Report id", "User id"].join(",")];
  for (const row of rows) {
    const r = named(row);
    const file = [pdfFileName(r, false), pdfFileName(r, true)].find((name) => existsSync(join(exportsFolder, name))) ?? "";
    lines.push([r.customerName || "Name not given", r.mobileLast4, r.bureau, r.score, day(r.retrievedAt), row.pdf ? "Yes" : "No", file, r.id, r.userId].map(csv).join(","));
  }
  mkdirSync(exportsFolder, { recursive: true });
  const path = join(exportsFolder, "credit-reports-index.csv");
  writeFileSync(path, "﻿" + lines.join("\r\n") + "\r\n"); // BOM: Excel reads it as UTF-8 (₹, Hindi names)
  return path;
}
