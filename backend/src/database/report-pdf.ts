// Saves a customer's credit report PDF to a file.
//   npm run report-pdf -w backend -- 831ea234-c8d6-47a5-8daf-a628e90aef32    by credit_reports.id (= credit_report_pdfs.report_id)
//   npm run report-pdf -w backend -- a7b1fa93-7d0d-4ec7-8cb7-06e8b68fc893    or by users.id: that customer's newest report
//   npm run report-pdf -w backend -- all                                     every PDF stored in credit_report_pdfs
// The bureau's own PDF (credit_report_pdfs.content) when it was copied; otherwise (single report only) one built from the
// stored report data (report-pdf-build.ts), whose name ends _built-by-relive and whose page says so.
// Files are named after the customer, and every run rewrites credit-reports-index.csv (report-pdf-files.ts).
// The files hold personal data: they land in backend/exports/, which Git ignores. Every download is written to the audit log.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { audit, production } from "./clients.js";
import { buildReportPdf } from "./report-pdf-build.js";
import { exportsFolder, named, namedReportSelect, pdfFileName, writeIndex } from "./report-pdf-files.js";

const id = process.argv[2]?.trim() ?? "";
const select = { ...namedReportSelect, status: true, reportJson: true, user: { select: { mobileLast4: true, profile: true } } } as const;

/** Writes the file and its audit log entry; returns the file's name. */
async function save(report: ReturnType<typeof named>, content: Uint8Array, built: boolean) {
  const name = pdfFileName(report, built);
  mkdirSync(exportsFolder, { recursive: true });
  writeFileSync(join(exportsFolder, name), content);
  await audit.auditLog.create({
    data: { eventType: "REPORT_PDF_EXPORTED", userRef: report.userId, status: "SUCCESS", metadata: { reportId: report.id, via: "report-pdf script", builtFromData: built } },
  });
  return name;
}

const kb = (content: Uint8Array) => `${Math.round(content.length / 1024)} KB`;

if (id.toLowerCase() === "all") {
  // Report details first, then one PDF at a time, so the files are never all in memory together.
  const rows = await production.creditReport.findMany({ where: { pdf: { isNot: null } }, orderBy: { retrievedAt: "asc" }, select: namedReportSelect });
  console.log(`${rows.length} stored PDFs: saving to ${exportsFolder}`);
  let saved = 0;
  for (const [index, row] of rows.entries()) {
    try {
      const { content } = await production.creditReportPdf.findUniqueOrThrow({ where: { reportId: row.id }, select: { content: true } });
      const name = await save(named(row), content, false);
      saved += 1;
      console.log(`${index + 1}/${rows.length}  ${name} (${kb(content)})`);
    } catch (error) {
      console.log(`${index + 1}/${rows.length}  FAILED report ${row.id}: ${error instanceof Error ? error.message : error}`);
    }
  }
  const missing = await production.creditReport.count({ where: { status: { not: "NO_RECORD" }, pdf: null } });
  console.log(`Done: ${saved} of ${rows.length} saved.`);
  if (missing) console.log(`${missing} reports have no stored PDF: run this command with a report id to build one from its data.`);
} else if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
  console.log("Give a report id (credit_reports.id), a user id (users.id), like 831ea234-c8d6-47a5-8daf-a628e90aef32, or all.");
} else {
  // The report itself, else the user's newest report with data (a "no credit history" result has nothing to show).
  const report =
    (await production.creditReport.findUnique({ where: { id }, select: { ...select, pdf: true } })) ??
    (await production.creditReport.findFirst({ where: { userId: id, status: { not: "NO_RECORD" } }, orderBy: { retrievedAt: "desc" }, select: { ...select, pdf: true } }));
  if (!report) {
    console.log(`No credit report for report or user ${id}.`);
  } else if (report.pdf) {
    const name = await save(named(report), report.pdf.content, false);
    console.log(`Bureau PDF (${kb(report.pdf.content)}) saved to ${exportsFolder}:\n${name}`);
  } else if (report.status === "NO_RECORD") {
    console.log(`Report ${report.id} is a "no credit history" result: there is nothing to put in a PDF.`);
  } else {
    console.log("The bureau's PDF was never stored: building one from the stored report data.");
    const customer = named(report);
    const content = await buildReportPdf(
      { name: customer.customerName, dateOfBirth: report.user.profile?.dateOfBirth ?? null, mobileLast4: customer.mobileLast4 },
      report,
    );
    const name = await save(customer, content, true);
    console.log(`PDF built from its data (${kb(content)}) saved to ${exportsFolder}:\n${name}`);
  }
}

if (id) console.log(`Index of every report: ${await writeIndex()}`);
await Promise.all([production.$disconnect(), audit.$disconnect()]);
