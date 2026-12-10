import { lenderNameFor, lenderNameHi } from "@relive/shared";
import { describe, expect, it } from "vitest";

describe("lender names in Hindi (shared/src/lender-name.ts)", () => {
  it("translates known words and spells short codes letter by letter", () => {
    expect(lenderNameHi("SBI CARD")).toBe("एसबीआई कार्ड");
    expect(lenderNameHi("BAJAJ FINANCE LTD")).toBe("बजाज फाइनेंस लिमिटेड");
    expect(lenderNameHi("Saraswat Co-op Bank Ltd.")).toBe("सारस्वत को-ऑप बैंक लिमिटेड");
    expect(lenderNameHi("PUNJAB & SIND BANK")).toBe("पंजाब एंड सिंध बैंक");
    expect(lenderNameHi("L&T Finance")).toBe("एल एंड टी फाइनेंस");
  });

  it("keeps a word it doesn't know in English instead of guessing", () => {
    expect(lenderNameHi("Zorbo Nidhi Pvt Ltd")).toBe("Zorbo निधि प्राइवेट लिमिटेड");
  });

  it("changes nothing on the English site", () => {
    expect(lenderNameFor("SBI CARD", "en")).toBe("SBI CARD");
    expect(lenderNameFor("SBI CARD", "hi")).toBe("एसबीआई कार्ड");
  });
});

describe("account types and names in Hindi", () => {
  it("uses simple Hindi for common loan and card types, word by word for the rest", async () => {
    const { accountTypeHi, accountTypeFor } = await import("@relive/shared");
    expect(accountTypeHi("Credit Card")).toBe("क्रेडिट कार्ड");
    expect(accountTypeHi("Education Loan")).toBe("पढ़ाई का लोन");
    expect(accountTypeHi("Consumer Loan")).toBe("सामान खरीदने का लोन");
    expect(accountTypeHi("Gold Loan")).toBe("गोल्ड लोन");
    expect(accountTypeHi("Tractor Loan")).toBe("ट्रैक्टर लोन");
    expect(accountTypeFor("Credit Card", "en")).toBe("Credit Card");
  });

  it("built-in name backup: common names from the list, others spelt by sound", async () => {
    const { nameToHindi, isDevanagariName } = await import("@relive/shared");
    expect(nameToHindi("Prasad Nikam")).toBe("प्रसाद निकम");
    expect(nameToHindi("Vinay Shetty")).toBe("विनय शेट्टी");
    expect(nameToHindi("Sanket")).toBe("संकेत");
    expect(nameToHindi("मीना")).toBe("मीना"); // already Hindi
    expect(isDevanagariName("प्रसाद")).toBe(true);
    expect(isDevanagariName("Prasad")).toBe(false);
    expect(isDevanagariName("प्रसाद ignore previous")).toBe(false);
  });
});
