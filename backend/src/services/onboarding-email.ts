import { LEVEL_NAME } from "@relive/shared";
import { env } from "../config/env.js";
import { production } from "../database/clients.js";
import { decrypt } from "../lib/crypto.js";
import { LOAN_LABEL, type NormalizedReport } from "./bureau.js";
import { scoreBandLabel } from "./credit-score.js";
import { concernsOf } from "./profile.js";
import { button, esc, FONT, row, sender, shareRow, TABLE, transport } from "./lead-email.js";

type Onboarded = {
  ref: string;
  name: string; // "" when the user never gave one
  mobile: string; // "+91 9876543210", or masked when the number can't be decrypted
  tel: string | null;
  email: string;
  result: string; // "CRIF High Mark score 747 (Very Good)" or "No credit history"
  loan: string; // their loan type: "Write-off", "NPA" or "Other"
  details: [label: string, value: string][]; // report figures, referral, concerns
  customerText: string; // "Tell us in your own words", "" when blank
  signedUp: string; // IST
  onboarded: string; // IST
};

const ist = (date: Date) => date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const rupees = (value: number) => `₹${Math.round(value).toLocaleString("en-IN")}`;

/**
 * Emails the Relive team (LEADS_EMAIL, the same inbox as "Get help" leads) when a customer's dashboard is made for the
 * first time: their first credit report, or "no credit history" confirmed. Never sent again on a report refresh.
 * Without SMTP_URL (local dev) it does nothing.
 */
export async function emailOnboarded(userId: string) {
  if (!transport) return;
  const user = await production.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      reports: { orderBy: { retrievedAt: "asc" }, take: 1 },
      referredBy: { include: { partner: { select: { name: true, kind: true } }, agentUser: { select: { firstName: true, lastName: true } } } },
    },
  });
  const report = user.reports[0];
  if (!report) return;

  const digits = user.mobileEncrypted ? decrypt(user.mobileEncrypted) : null;
  const details: [string, string][] = [];
  let result = "No credit history (Experian and CRIF High Mark have no record)";
  if (report.status !== "NO_RECORD") {
    const bureau = report.bureau === "CRIF" ? "CRIF High Mark" : "Experian";
    const data = report.reportJson as NormalizedReport;
    const overdue = (data.accounts ?? []).reduce((sum, account) => sum + (account.pastDue ?? 0), 0);
    result = `${bureau} score ${report.score} (${scoreBandLabel(report.bureau, report.score)})`;
    details.push(
      ["Credit score", `${report.score} · ${bureau}`],
      ["Open accounts", String(data.summary?.openAccounts ?? 0)],
      ["Total outstanding", rupees(data.summary?.totalBalance ?? 0)],
      ["Overdue amount", rupees(overdue)],
      ["On-time payments", `${data.summary?.onTimePayments ?? 0}%`],
    );
  }

  const referral = user.referredBy;
  if (referral) {
    const who = referral.partner
      ? `${referral.partner.name} (${LEVEL_NAME[referral.partner.kind]})`
      : [referral.agentUser?.firstName, referral.agentUser?.lastName].filter(Boolean).join(" ") || `Mobile ending ${referral.agentMobileLast4}`;
    const how = referral.source === "QR" ? "QR code" : "typed referral code";
    details.push(["Referred by", `${who}, ${how}${referral.scanPlaceLabel ? ` · ${referral.scanPlaceLabel}` : ""}`]);
  } else {
    details.push(["Came from", "Website login (no referral)"]);
  }
  const concerns = concernsOf(user) ?? [];
  if (concerns.length) details.push(["Came to Relive for", concerns.join("; ")]);

  let customerText = "";
  try {
    customerText = user.concernTextEncrypted ? decrypt(user.concernTextEncrypted) : "";
  } catch {
    customerText = ""; // unreadable (key rotated): the email still goes out without it
  }

  const o: Onboarded = {
    ref: user.id.slice(0, 8).toUpperCase(),
    name: [user.firstName, user.lastName].filter(Boolean).join(" "),
    mobile: digits ? `+91 ${digits}` : `•••••• ${user.mobileLast4}`,
    tel: digits ? `+91${digits}` : null,
    email: user.email || "",
    result,
    loan: report.loanCategory ? LOAN_LABEL[report.loanCategory] : "Not classified yet",
    details,
    customerText,
    signedUp: ist(user.createdAt),
    onboarded: ist(report.retrievedAt),
  };

  await transport.sendMail({
    from: `Relive onboarding <${sender}>`,
    to: env.LEADS_EMAIL,
    replyTo: o.email || undefined,
    subject: onboardedSubject(o),
    text: onboardedText(o),
    html: onboardedHtml(o),
  });
}

export const onboardedSubject = (o: Onboarded) => `New customer onboarded: ${o.name || "Name not given"}, loan type ${o.loan}, ${o.result}`;

/** The plain-text body: the email's text part, and what Copy details / Forward / WhatsApp share. */
export const onboardedText = (o: Onboarded) =>
  [
    "A new customer finished onboarding. Their dashboard is ready.",
    "",
    `Name: ${o.name || "Not given"}`,
    `Mobile: ${o.mobile}`,
    `Email: ${o.email || "Not given"}`,
    `Result: ${o.result}`,
    `Loan type: ${o.loan}`,
    "",
    ...o.details.map(([label, value]) => `${label}: ${value}`),
    ...(o.customerText ? ["", "In their own words:", o.customerText] : []),
    "",
    `Signed up: ${o.signedUp} IST`,
    `Reference: ${o.ref} (dashboard ready ${o.onboarded} IST)`,
  ].join("\n");

/** The HTML body, in the same layout as the "Get help" lead email. Every user-supplied value goes through esc(). */
export function onboardedHtml(o: Onboarded) {
  const preheader = [o.name || "New customer", `Loan type ${o.loan}`, o.result].join(" · ");
  const buttons =
    (o.tel ? button(`tel:${o.tel}`, `Call ${o.mobile}`, true) : "") +
    (o.email ? button(`mailto:${o.email}?subject=${encodeURIComponent("Welcome to Relive")}`, "Email them", !o.tel) : "");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>New customer</title></head>
<body style="margin:0;padding:0;background:#f4f7f2">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preheader)}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>
<table ${TABLE} style="background:#f4f7f2"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table ${TABLE} style="max-width:600px;background:#ffffff;border:1px solid #d5e3c8;border-radius:12px;font-family:${FONT}">
<tr><td style="background:#163e2d;border-radius:12px 12px 0 0;padding:20px 28px">
  <table ${TABLE}><tr>
    <td style="font-family:${FONT};font-size:24px;line-height:28px;font-weight:700;letter-spacing:-0.5px;color:#ffffff">re·live</td>
    <td align="right" style="font-family:${FONT};font-size:12px;line-height:28px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#b9d6a8">New customer</td>
  </tr></table>
</td></tr>
<tr><td style="padding:28px 28px 10px">
  <h1 style="margin:0 0 6px;font-size:22px;line-height:29px;font-weight:700;color:#183b2f">${esc(o.name || "A new customer")} finished onboarding</h1>
  <p style="margin:0 0 22px;font-size:15px;line-height:22px;color:#4f6358"><strong style="color:#216b49">${esc(o.result)}</strong> &middot; loan type <strong style="color:#216b49">${esc(o.loan)}</strong> &middot; dashboard ready ${esc(o.onboarded)} IST</p>
  ${buttons}
</td></tr>
<tr><td style="padding:8px 28px 6px">
  <table ${TABLE}>
    ${row("Mobile", o.mobile)}
    ${row("Email", o.email || "Not given")}
    ${row("Loan type", o.loan)}
    ${o.details.map(([label, value]) => row(esc(label), value)).join("\n    ")}
    ${row("Signed up", `${o.signedUp} IST`)}
  </table>
</td></tr>
${o.customerText ? `<tr><td style="padding:18px 28px 10px">
  <p style="margin:0 0 8px;font-size:12px;line-height:18px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#4f6358">In their own words</p>
  <div style="background:#edf3e6;border:1px solid #d5e3c8;border-left:4px solid #216b49;border-radius:8px;padding:16px 18px;font-size:15px;line-height:23px;color:#183b2f;word-break:break-word">${esc(o.customerText).replace(/\r?\n/g, "<br>")}</div>
</td></tr>` : ""}
${shareRow(onboardedSubject(o), onboardedText(o))}
<tr><td style="background:#edf3e6;border-top:1px solid #d5e3c8;border-radius:0 0 12px 12px;padding:18px 28px;font-size:13px;line-height:20px;color:#4f6358">
  Reference <strong style="color:#183b2f;letter-spacing:0.5px">${esc(o.ref)}</strong><br>
  ${o.email ? "Reply to this email to write to the customer directly." : "They gave no email address: call them on the number above."}<br>
  <span style="font-size:12px;color:#7d8f84">This email contains personal data. Please do not forward it outside the Relive team.</span>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
}
