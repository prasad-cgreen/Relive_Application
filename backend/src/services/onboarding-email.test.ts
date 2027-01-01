import { describe, expect, it } from "vitest";

// Pure template: no database needed, so give env.ts placeholder URLs before importing.
process.env.DATABASE_URL ??= "mysql://test@localhost/relive_test";
const { onboardedHtml, onboardedSubject, onboardedText } = await import("./onboarding-email.js");
const { shareLinks } = await import("./lead-email.js");

const base = {
  ref: "AB12CD34", name: "Prasad Nikam", mobile: "+91 9604451908", tel: "+919604451908", email: "",
  result: "CRIF High Mark score 747 (Very Good)", loan: "Write-off", details: [["Referred by", "Ravi Stores (merchant), QR code"]] as [string, string][],
  customerText: "", signedUp: "9 Dec 2026, 10:00 am", onboarded: "9 Dec 2026, 10:05 am",
};

describe("new customer email", () => {
  it("shows the customer, their result, the referral and a call button", () => {
    const html = onboardedHtml(base);
    expect(html).toContain("Prasad Nikam finished onboarding");
    expect(html).toContain("CRIF High Mark score 747 (Very Good)");
    expect(html).toContain("Ravi Stores (merchant), QR code");
    expect(html).toContain('href="tel:+919604451908"');
    expect(html).not.toContain("In their own words"); // no text given
  });

  it("names the loan type in the subject, the text and the page", () => {
    expect(onboardedSubject(base)).toBe("New customer onboarded: Prasad Nikam, loan type Write-off, CRIF High Mark score 747 (Very Good)");
    expect(onboardedText(base)).toContain("\nLoan type: Write-off\n");
    expect(onboardedHtml(base).match(/Write-off/g)!.length).toBeGreaterThan(2); // the line on top, the list, and what Forward and WhatsApp carry
  });

  it("offers Copy details, Forward and WhatsApp, each carrying the whole plain-text email", () => {
    const o = { ...base, customerText: "Loan #2 & card\nplease call" };
    const text = onboardedText(o);
    expect(text).toContain("Name: Prasad Nikam");
    expect(text).toContain("Loan #2 & card\nplease call");
    const links = shareLinks("Subject", text);
    expect(decodeURIComponent(links.copy.slice(links.copy.indexOf("#") + 1))).toBe(text); // "#" and "&" survive
    expect(links.copy).toMatch(/^https?:\/\/[^/]+\/copy\.html#/);
    expect(new URL(links.forward).searchParams.get("body")).toBe(text.replace(/\n/g, "\r\n"));
    expect(new URL(links.whatsapp).searchParams.get("text")).toBe(text);
    const html = onboardedHtml(o);
    expect(html).toContain("Share these details");
    for (const label of ["Copy details", "Forward", "WhatsApp"]) expect(html).toContain(`>${label}</a>`);
  });

  it("escapes everything the customer typed", () => {
    const html = onboardedHtml({ ...base, name: "<b>x</b>", customerText: "<script>alert(1)</script>" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("In their own words");
  });
});
