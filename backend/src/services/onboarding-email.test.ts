import { describe, expect, it } from "vitest";

// Pure template: no database needed, so give env.ts placeholder URLs before importing.
process.env.DATABASE_URL ??= "postgresql://test@localhost/test";
process.env.DATABASE_URL_UNPOOLED ??= "postgresql://test@localhost/test";
const { onboardedHtml } = await import("./onboarding-email.js");

const base = {
  ref: "AB12CD34", name: "Prasad Nikam", mobile: "+91 9604451908", tel: "+919604451908", email: "",
  result: "CRIF High Mark score 747 (Very Good)", details: [["Referred by", "Ravi Stores (merchant), QR code"]] as [string, string][],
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

  it("escapes everything the customer typed", () => {
    const html = onboardedHtml({ ...base, name: "<b>x</b>", customerText: "<script>alert(1)</script>" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("In their own words");
  });
});
