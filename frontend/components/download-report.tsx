"use client";

// "Download report" on every partner dashboard and on the Super Admin's Customers page: Excel with everything, or one list
// as CSV. The server decides whose data it is and what they may see (backend/src/services/report.ts). The Super Admin also gets
// what partners filled in when they joined, with their photos (backend/src/services/onboarding-report.ts), and every customer's
// loans (backend/src/services/loan-report.ts).

import { ChevronDown, Download, FileSpreadsheet, Loader2, Table2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useState } from "react";
import { toast } from "sonner";
import { downloadFile } from "../lib/api";
import { ui, type Fail } from "./agent-admin-dialogs";
import { onDark } from "./dashboard-ui";

type File = "excel" | "partners" | "customers" | "onboarding" | "loans";
const CHOICES: Record<File, { title: string; hint: string }> = {
  excel: { title: "Excel: full report", hint: "" }, // the hint depends on whose it is
  partners: { title: "CSV: partners", hint: "Their numbers and commission" },
  customers: { title: "CSV: customers", hint: "Who registered and how far they are" },
  onboarding: { title: "Excel: onboarding with photos", hint: "Every partner's details, Aadhaar, PAN and bank photos. Keep this file safe" },
  loans: { title: "Excel: loans of all customers", hint: "Every loan in their CRIF or Experian report, and one summary line each. Keep this file safe" },
};

/** `path`: the API path the report is at. `csp`: a CSP's own, who has no partners. `everyone`: the Super Admin's, with every customer. `onboarding`: where the Super Admin's file with the onboarding forms is. */
export function DownloadReport({ path, csp, everyone, onboarding, fail }: { path: string; csp?: boolean; everyone?: boolean; onboarding?: string; fail: Fail }) {
  const [busy, setBusy] = useState(false);
  const download = async (file: File) => {
    setBusy(true);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // 2026-12-28
    try {
      if (file === "onboarding") await downloadFile(onboarding!, `Relive onboarding ${today}.xlsx`, 15 * 60_000); // about 2 MB of photos for each partner
      else if (file === "loans") await downloadFile("/admin/customers/loans-report", `Relive loans ${today}.xlsx`, 5 * 60_000);
      else await downloadFile(`${path}?file=${file}`, file === "excel" ? `Relive report ${today}.xlsx` : `Relive ${file} ${today}.csv`);
      toast.success("Your report is downloaded");
    } catch (error) { toast.error(fail(error)); }
    finally { setBusy(false); }
  };
  const hint = (file: File) => {
    if (file === "excel") return `Summary, ${csp ? "customers, QR codes" : everyone ? "partners, all customers, who asked for help, credit enquiries" : "partners, customers"} and the last 30 days`;
    return file === "customers" && everyone ? "Everyone, with or without a partner" : CHOICES[file].hint;
  };
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger disabled={busy} className={onDark.secondary}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Download className="size-4" aria-hidden="true" />}
        {busy ? "Preparing…" : "Download report"} <ChevronDown className="-mr-1 size-4 text-white/60" aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} collisionPadding={16} className="z-50 w-72 rounded-xl border border-[#e1e9e4] bg-white p-1 text-[#0c1a13] shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95">
          {(csp ? ["excel", "customers"] as const : ["excel", ...(everyone ? ["loans"] as const : []), ...(onboarding ? ["onboarding"] as const : []), "partners", "customers"] as const).map((file) => {
            const Icon = file === "partners" || file === "customers" ? Table2 : FileSpreadsheet;
            return (
              <DropdownMenu.Item
                key={file} onSelect={() => void download(file)}
                className="flex cursor-pointer select-none items-start gap-3 rounded-lg px-3 py-2.5 text-sm outline-none data-[highlighted]:bg-[#f0f5f2]"
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-emerald-700" aria-hidden="true" />
                <span>
                  <span className="block font-medium">{CHOICES[file].title}</span>
                  <span className={`block text-xs ${ui.muted}`}>{hint(file)}</span>
                </span>
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
