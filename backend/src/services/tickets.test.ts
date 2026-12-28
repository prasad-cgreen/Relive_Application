import { describe, expect, it } from "vitest";

// Pure template: no database needed, so give env.ts placeholder URLs before importing.
process.env.DATABASE_URL ??= "postgresql://test@localhost/test";
process.env.DATABASE_URL_UNPOOLED ??= "postgresql://test@localhost/test";
process.env.FRONTEND_ORIGIN = "https://relive.co.in, https://admin.relive.co.in";
const { ticketEmail } = await import("./tickets.js");

const ticket = {
  id: "7f1c0c1e-0000-4000-8000-000000000001", number: 12, isNew: true, topic: "COMMISSION" as const, name: "Sharma & Sons", level: "CSP", under: "Joshi Agencies",
  mobile: "9000000021", message: "Paid only 3 of 5.\n<b>Please check</b>", at: new Date("2026-12-28T06:47:00Z"),
};

describe("ticket email", () => {
  it("says who asked what, with a button that opens the ticket on the admin address", () => {
    const { subject, text, html } = ticketEmail(ticket);
    expect(subject).toBe("New ticket #12: Commission or payment, Sharma & Sons");
    for (const part of ["Sharma & Sons raised a ticket (28 Dec 2026, 12:17 pm IST)", "Works under: Joshi Agencies", "Mobile: +91 9000000021", "Paid only 3 of 5.\n<b>Please check</b>", `https://admin.relive.co.in/#ticket=${ticket.id}`]) expect(text).toContain(part);
    expect(html).toContain(`href="https://admin.relive.co.in/#ticket=${ticket.id}"`);
    // What the partner typed is shown as text, never as part of the page.
    expect(html).toContain("Paid only 3 of 5.<br>&#60;b&#62;Please check&#60;/b&#62;");
    expect(html).not.toContain("<b>Please");
  });

  it("tells a later message from a new ticket, and leaves out who they work under when it's nobody", () => {
    const { subject, text } = ticketEmail({ ...ticket, isNew: false, under: null });
    expect(subject).toBe("Ticket #12: new message from Sharma & Sons");
    expect(text).not.toContain("Works under");
  });
});
