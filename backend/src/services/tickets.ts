// Help tickets: a super distributor, distributor or CSP asks Relive something, and the Super Admin answers. Only the
// partner who asked and the Super Admin see a ticket, not the distributors above them (it may be about them).
import { LEVEL_NAME, TICKET_TOPICS, type TicketTopic } from "@relive/shared";
import { env } from "../config/env.js";
import { production } from "../database/clients.js";
import { decrypt } from "../lib/crypto.js";
import { HttpError } from "../lib/errors.js";
import { button, esc, FONT, row, sender, TABLE, transport } from "./lead-email.js";

const messages = { orderBy: { createdAt: "asc" }, select: { id: true, fromRelive: true, body: true, createdAt: true } } as const;
const shown = { id: true, number: true, topic: true, status: true, unread: true, createdAt: true, lastMessageAt: true, messages } as const;

/** A partner's own tickets, the latest first. */
export const ticketsOf = (partnerId: string) => production.partnerTicket.findMany({ where: { partnerId }, orderBy: { lastMessageAt: "desc" }, take: 100, select: shown });

/** Everyone's, for the Super Admin: the ones waiting for an answer first. */
// ponytail: the latest 300, all at once; pages if there are ever more
export async function allTickets() {
  const tickets = await production.partnerTicket.findMany({
    orderBy: [{ status: "asc" }, { lastMessageAt: "desc" }], take: 300,
    select: { ...shown, partner: { select: { id: true, name: true, kind: true, mobileEncrypted: true, parent: { select: { name: true } } } } },
  });
  return tickets.map(({ partner: { mobileEncrypted, parent, ...partner }, ...ticket }) => ({ ...ticket, partner: { ...partner, mobile: decrypt(mobileEncrypted), under: parent?.name ?? null } }));
}

export const openTicket = (partnerId: string, topic: TicketTopic, message: string) =>
  production.partnerTicket.create({ data: { partnerId, topic, messages: { create: { fromRelive: false, body: message } } }, select: shown });

const gone = (error: unknown) => {
  if ((error as { code?: string }).code === "P2025") throw new HttpError(404, "TICKET_NOT_FOUND", "This ticket no longer exists");
  throw error;
};

/** Adds a message. partnerId: the partner writes, on their own ticket only; null: Relive answers. Either way a closed ticket is open again. */
export const writeMessage = (id: string, partnerId: string | null, body: string) => production.partnerTicket.update({
  where: { id, ...(partnerId && { partnerId }) },
  data: { status: partnerId ? "OPEN" : "ANSWERED", unread: !partnerId, lastMessageAt: new Date(), messages: { create: { fromRelive: !partnerId, body } } },
  select: { ...shown, partnerId: true },
}).catch(gone);

/** The partner opened the ticket, so its answer is no longer new to them. */
export const markRead = (id: string, partnerId: string) => production.partnerTicket.updateMany({ where: { id, partnerId }, data: { unread: false } });

export const closeTicket = (id: string) => production.partnerTicket.update({ where: { id }, data: { status: "CLOSED" }, select: { partnerId: true } }).catch(gone);

// ---- The email to Relive ----

export type TicketEmail = { id: string; number: number; isNew: boolean; topic: TicketTopic; name: string; level: string; under: string | null; mobile: string; message: string; at: Date };

// Opens the ticket on the Super Admin's page, after signing in. That page is "/" on the admin address (frontend/proxy.ts).
const origins = env.FRONTEND_ORIGIN.split(",").map((origin) => origin.trim().replace(/\/+$/, ""));
const adminAddress = origins.find((origin) => origin.includes("://admin."));
const adminPage = adminAddress ? `${adminAddress}/` : `${origins[0]}/admin/agents`;

/** Every value from the partner goes through esc(). */
export function ticketEmail(t: TicketEmail) {
  const topic = TICKET_TOPICS[t.topic];
  const title = t.isNew ? `${t.name} raised a ticket` : `${t.name} wrote on ticket #${t.number}`;
  const link = `${adminPage}#ticket=${t.id}`;
  const when = `${t.at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} IST`;
  const details: [string, string][] = [["Ticket", `#${t.number}`], ["About", topic], ["Level", t.level], ...(t.under ? [["Works under", t.under] as [string, string]] : []), ["Mobile", `+91 ${t.mobile}`]];
  return {
    subject: t.isNew ? `New ticket #${t.number}: ${topic}, ${t.name}` : `Ticket #${t.number}: new message from ${t.name}`,
    text: [`${title} (${when}).`, "", ...details.map(([label, value]) => `${label}: ${value}`), "", "Message:", t.message, "", `Answer it here: ${link}`, "They don't see a reply to this email."].join("\n"),
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ticket</title></head>
<body style="margin:0;padding:0;background:#f4f7f2">
<table ${TABLE} style="background:#f4f7f2"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table ${TABLE} style="max-width:600px;background:#ffffff;border:1px solid #d5e3c8;border-radius:12px;font-family:${FONT}">
<tr><td style="background:#163e2d;border-radius:12px 12px 0 0;padding:20px 28px">
  <table ${TABLE}><tr>
    <td style="font-family:${FONT};font-size:24px;line-height:28px;font-weight:700;letter-spacing:-0.5px;color:#ffffff">re·live</td>
    <td align="right" style="font-family:${FONT};font-size:12px;line-height:28px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#b9d6a8">${t.isNew ? "New ticket" : "Ticket"}</td>
  </tr></table>
</td></tr>
<tr><td style="padding:28px 28px 10px">
  <h1 style="margin:0 0 6px;font-size:22px;line-height:29px;font-weight:700;color:#183b2f">${esc(title)}</h1>
  <p style="margin:0 0 18px;font-size:15px;line-height:22px;color:#4f6358"><strong style="color:#216b49">${esc(topic)}</strong> &middot; ${esc(when)}</p>
  <div style="margin:0 0 20px;background:#edf3e6;border:1px solid #d5e3c8;border-left:4px solid #216b49;border-radius:8px;padding:16px 18px;font-size:15px;line-height:23px;color:#183b2f;word-break:break-word">${esc(t.message).replace(/\r?\n/g, "<br>")}</div>
  ${button(link, "Answer this ticket", true)}${button(`tel:+91${t.mobile}`, `Call +91 ${t.mobile}`, false)}
</td></tr>
<tr><td style="padding:8px 28px 18px">
  <table ${TABLE}>${details.map(([label, value]) => row(label, value)).join("")}</table>
</td></tr>
<tr><td style="background:#edf3e6;border-top:1px solid #d5e3c8;border-radius:0 0 12px 12px;padding:18px 28px;font-size:13px;line-height:20px;color:#4f6358">
  Answer on the Tickets page. They don&#39;t see a reply to this email.
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`,
  };
}

/** Tells the Relive team (LEADS_EMAIL) that a partner raised a ticket or wrote on one. Without SMTP_URL (local dev) it does nothing. */
export async function emailTicket(id: string) {
  if (!transport) return;
  const { number, topic, partner, messages: [last], _count } = await production.partnerTicket.findUniqueOrThrow({
    where: { id },
    select: {
      number: true, topic: true, _count: { select: { messages: true } }, messages: { where: { fromRelive: false }, orderBy: { createdAt: "desc" }, take: 1 },
      partner: { select: { name: true, kind: true, mobileEncrypted: true, parent: { select: { name: true } } } },
    },
  });
  if (!last) return;
  await transport.sendMail({
    from: `Relive partners <${sender}>`, to: env.LEADS_EMAIL,
    ...ticketEmail({ id, number, isNew: _count.messages === 1, topic, name: partner.name, level: LEVEL_NAME[partner.kind], under: partner.parent?.name ?? null, mobile: decrypt(partner.mobileEncrypted), message: last.body, at: last.createdAt }),
  });
}
