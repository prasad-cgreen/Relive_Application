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

  it("keeps the whole name in English when a word isn't known, instead of half translating or guessing", () => {
    expect(lenderNameHi("Zorbo Nidhi Pvt Ltd")).toBe("Zorbo Nidhi Pvt Ltd");
    expect(lenderNameHi("MY MONEY MANTRA")).toBe("MY MONEY MANTRA"); // Y is a vowel: "MY" is a word, not a code
    expect(lenderNameHi("SKY FINANCE")).toBe("SKY FINANCE");
    expect(lenderNameHi("XXXX")).toBe("XXXX"); // a mask, not a code to spell out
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

  it("puts \"X against Y\" the Hindi way round, and keeps unknown types in English", async () => {
    const { accountTypeHi } = await import("@relive/shared");
    expect(accountTypeHi("Loan against Fixed Deposit")).toBe("FD पर लोन");
    expect(accountTypeHi("Loan Against Card")).toBe("कार्ड पर लोन");
    expect(accountTypeHi("Loan against gadgets")).toBe("Loan against gadgets"); // never "लोन against ..."
    expect(accountTypeHi("Telco Wireless")).toBe("Telco Wireless");
    expect(accountTypeHi("Microfinance / group loan")).toBe("माइक्रोफ़ाइनेंस / ग्रुप लोन");
  });

  it("built-in name backup: names from the list only, anything else stays in English", async () => {
    const { nameToHindi, isDevanagariName } = await import("@relive/shared");
    expect(nameToHindi("Prasad Nikam")).toBe("प्रसाद निकम");
    expect(nameToHindi("Vinay Shetty")).toBe("विनय शेट्टी");
    expect(nameToHindi("Rajkumar")).toBe("Rajkumar"); // not listed: never spelt by guesswork (रज्कुमर)
    expect(nameToHindi("Prasad Zorbo")).toBe("Prasad Zorbo"); // all or nothing, never half Hindi
    expect(nameToHindi("Constructor")).toBe("Constructor");
    expect(nameToHindi("मीना")).toBe("मीना"); // already Hindi
    expect(isDevanagariName("प्रसाद")).toBe(true);
    expect(isDevanagariName("Prasad")).toBe(false);
    expect(isDevanagariName("प्रसाद ignore previous")).toBe(false);
  });
});
