// Tells a new partner by email that they are approved, or what to fix. There is no SMS text approved for this yet.
import { aLevel, ONBOARDING_STEPS, refersCustomers } from "@relive/shared";
import { env } from "../config/env.js";
import { SUPPORT_EMAIL } from "../lib/errors.js";
import { writeAudit } from "./audit.js";
import { button, esc, FONT, sender, TABLE, transport } from "./lead-email.js";
import { findOnboarding, viewOf } from "./onboarding.js";

const origins = env.FRONTEND_ORIGIN.split(",").map((origin) => origin.trim().replace(/\/+$/, ""));
const signIn = `${origins.find((origin) => origin.includes("://admin.")) ?? origins[0]}/merchant/login`;

export type PartnerEmail = { what: "APPROVED" | "SENT_BACK"; name: string; level: string; bringsCustomers: boolean; step?: string; reason?: string; mobileLast4: string };
export function partnerEmail({ what, name, level, bringsCustomers, step, reason, mobileLast4 }: PartnerEmail) {
  const approved = what === "APPROVED";
  const title = approved ? "You're a Relive partner now" : "One thing to fix in your Relive form";
  const lines = approved
    ? [`Hello ${name},`, `Relive has approved you as ${level}. Sign in with the mobile number ending ${mobileLast4} to open your dashboard.`, bringsCustomers ? "Your QR code is there and works from now on." : "You can add the partners who work under you there."]
    : [`Hello ${name},`, `Please fix this in your form, under “${step}”: ${reason}`, `Sign in with the mobile number ending ${mobileLast4}. Everything else you filled in is still there.`];
  return {
    subject: title,
    text: [...lines, "", signIn, "", `Questions? Write to ${SUPPORT_EMAIL}.`].join("\n"),
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f7f2">
<table ${TABLE} style="background:#f4f7f2"><tr><td align="center" style="padding:24px 12px">
<table ${TABLE} style="max-width:600px;background:#ffffff;border:1px solid #d5e3c8;border-radius:12px;font-family:${FONT}">
<tr><td style="background:#163e2d;border-radius:12px 12px 0 0;padding:20px 28px;font-family:${FONT};font-size:24px;line-height:28px;font-weight:700;letter-spacing:-0.5px;color:#ffffff">re·live</td></tr>
<tr><td style="padding:28px">
  <h1 style="margin:0 0 14px;font-size:22px;line-height:29px;font-weight:700;color:#183b2f">${esc(title)}</h1>
  ${lines.map((line) => `<p style="margin:0 0 14px;font-size:15px;line-height:23px;color:#183b2f;word-break:break-word">${esc(line)}</p>`).join("")}
  ${button(signIn, approved ? "Open your dashboard" : "Open your form", true)}
  <p style="margin:18px 0 0;font-size:13px;line-height:20px;color:#4f6358">Questions? Write to ${SUPPORT_EMAIL}.</p>
</td></tr></table>
</td></tr></table>
</body></html>`,
  };
}

/** Sent in the background: a mail server that is down must not undo an approval. Without SMTP_URL (local dev) it does nothing. */
export function emailPartner(what: PartnerEmail["what"], onboardingId: string, requestId?: string) {
  const mailer = transport;
  if (!mailer) return;
  void (async () => {
    const row = await findOnboarding({ id: onboardingId });
    const { details, sentBack } = await viewOf(row, { as: "STAFF", name: "" });
    await mailer.sendMail({
      from: `Relive partners <${sender}>`, replyTo: SUPPORT_EMAIL,
      to: details.email.toLowerCase(), // kept in capitals, like the whole form
      ...partnerEmail({
        what, name: details.name, level: aLevel(row.kind), bringsCustomers: refersCustomers(row.kind), mobileLast4: row.mobileLast4,
        ...(sentBack && { step: ONBOARDING_STEPS[sentBack.step], reason: sentBack.reason }),
      }),
    });
  })().catch((error: unknown) => writeAudit({
    eventType: "ONBOARDING_EMAIL_FAILED", status: "FAILED", requestId, metadata: { onboardingId, what, reason: (error instanceof Error ? error.message : String(error)).slice(0, 200) },
  }).catch(() => undefined));
}
