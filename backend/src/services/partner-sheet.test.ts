import { checkSheetRow, csvCells, findAbove, readPartnerSheet } from "@relive/shared";
import { describe, expect, it } from "vitest";

const read = (csv: string) => readPartnerSheet(csvCells(csv));
const row = (cells: object, kind: Parameters<typeof checkSheetRow>[1] = "MERCHANT") => checkSheetRow({ row: 2, name: "Sharma Medical", mobile: "9876500001", ...cells }, kind);
const errorOf = (cells: object, kind?: Parameters<typeof checkSheetRow>[1]) => (row(cells, kind) as { error?: string }).error;

describe("readPartnerSheet", () => {
  it("finds the columns by header, in any order, and keeps the others as details", () => {
    expect(read('\uFEFFCity,Mobile Number,Agent Name\r\nPune,+91 98765 00001,Priya Nair\r\nMumbai,098765-00002,"Rao, Asha"\r\n\r\n,,\r\n')).toEqual({
      headed: true, kept: ["City"],
      rows: [
        { row: 2, name: "Priya Nair", mobile: "+91 98765 00001", details: [{ label: "City", value: "Pune" }] },
        { row: 3, name: "Rao, Asha", mobile: "098765-00002", details: [{ label: "City", value: "Mumbai" }] },
      ],
    });
  });

  it("without a header: name, then mobile", () => {
    expect(read('Priya Nair,9876500001\nNo Number\n,9876500003\n"Say ""Hi"", Co",9876500004\n').rows).toEqual([
      { row: 1, name: "Priya Nair", mobile: "9876500001" },
      { row: 2, name: "No Number", mobile: "" },
      { row: 3, name: "", mobile: "9876500003" }, // kept, so the missing name is reported
      { row: 4, name: 'Say "Hi", Co', mobile: "9876500004" },
    ]);
  });

  it("the full onboarding sheet, with a title above the header and row numbers as in the spreadsheet", () => {
    const { rows, kept } = read([
      "New onboarding December 2026,,,,,,,,", ",,,,,,,,",
      "Sr. No.,Name,Mobile,Level,Works under,Commission per registration (Rs),Settlement commission (%),Firm name,Address",
      '1,Asha Joshi,9876500011,Distributor,9876500001,12,1.5%,Joshi Agencies,"Shop 4,\nThane"',
      "2,Sharma Medical,9876500021,CSP,Asha Joshi,,,,",
    ].join("\n"));
    expect(kept).toEqual(["Commission per registration (Rs)", "Settlement commission (%)", "Firm name", "Address"]);
    expect(rows).toEqual([
      { row: 4, name: "Asha Joshi", mobile: "9876500011", level: "Distributor", under: "9876500001",
        details: [{ label: "Commission per registration (Rs)", value: "12" }, { label: "Settlement commission (%)", value: "1.5%" }, { label: "Firm name", value: "Joshi Agencies" }, { label: "Address", value: "Shop 4,\nThane" }] },
      { row: 5, name: "Sharma Medical", mobile: "9876500021", level: "CSP", under: "Asha Joshi" },
    ]);
  });

  it("isn't confused by other people's names and numbers, or by a distributor column", () => {
    expect(read("Father Name,Alternate Mobile,Bank Account Name,CSP Name,Mobile No,Distributor Name,Distributor Mobile\nA,9000000001,B,Sharma Medical,9876500021,Joshi Agencies,9876500011").rows[0])
      .toMatchObject({ name: "Sharma Medical", mobile: "9876500021", under: "9876500011", details: [
        { label: "Father Name", value: "A" }, { label: "Alternate Mobile", value: "9000000001" }, { label: "Bank Account Name", value: "B" }, { label: "Distributor Name", value: "Joshi Agencies" },
      ] });
    // A sheet of distributors: that column is their own name.
    expect(read("Distributor Name,Contact Number\nJoshi Agencies,9876500011").rows[0]).toEqual({ row: 2, name: "Joshi Agencies", mobile: "9876500011" });
    // Two columns with one header are both kept.
    expect(read("Name,Mobile,Address,Address\nA Shop,9876500011,Home,Work").rows[0]!.details).toEqual([{ label: "Address", value: "Home" }, { label: "Address (2)", value: "Work" }]);
  });

  it("keeps commission columns exactly as written, whatever they are called", () => {
    expect(read("Name,Mobile,Commission,CSP Commission Type,Incentive\nSharma Medical,9876500021,4%,Per loan,Rs 40/-").rows[0]!.details)
      .toEqual([{ label: "Commission", value: "4%" }, { label: "CSP Commission Type", value: "Per loan" }, { label: "Incentive", value: "Rs 40/-" }]);
  });
});

describe("the company's sheet (Relive Import Format.xlsx)", () => {
  // Headers and the row of letters exactly as in the file, spelling included.
  const HEADER = "Sr No,User Type,User Name,User Mobile No,User Whats App No,Email ID,No of Enquiry,Commission of Per Enquiry,Enquiry Commission Genrated,Amount Settelled,Settelled Amount Commission,Total Commission,Commission Paid,Commission Pending";
  const LETTERS = "(a),(b),(c),(d),(e),(f),(g),(h),(i) = (g)*(h),(j),(k),(l) = (i)+(k),(m),(n) = (l)-(m)";

  it("reads every column, and skips the row of letters and the rows with only formulas", () => {
    const { rows, kept, problem } = read([HEADER, LETTERS, "1,CSP,Sharma Medical,9876500021,9876500022,shop@example.com,5,40,200,50000,2000,2200,1000,1200", ",,,,,,,0,0,,,0,,0", ",,,,,,,0,0,,,0,,0"].join("\n"));
    expect(problem).toBeUndefined();
    expect(kept).toEqual(["User Whats App No", "Email ID"]);
    expect(rows).toEqual([{
      row: 3, name: "Sharma Medical", mobile: "9876500021", level: "CSP",
      commission: { enquiries: "5", perEnquiry: "40", enquiryCommission: "200", amountSettled: "50000", settledCommission: "2000", total: "2200", paid: "1000", pending: "1200" },
      details: [{ label: "User Whats App No", value: "9876500022" }, { label: "Email ID", value: "shop@example.com" }],
    }]);
    expect(checkSheetRow(rows[0]!, undefined)).toMatchObject({
      kind: "MERCHANT", commission: { enquiries: 5, perEnquiry: 40, enquiryCommission: 200, amountSettled: 50_000, settledCommission: 2_000, total: 2_200, paid: 1_000, pending: 1_200 },
    });
    expect(read(`${HEADER}\n${LETTERS}\n,,,,,,,0,0,,,0,,0`)).toMatchObject({ rows: [], headed: true }); // the empty format
  });

  it("accepts the corrected spellings, and a “Works Under” column", () => {
    const { rows, kept } = read("User Type,User Name,User Mobile No,Enquiry Commission Generated,Amount Settled,Settled Amount Commission,Works Under\nCSP,Sharma Medical,9876500021,1,2,3,Joshi Agencies");
    expect(kept).toEqual([]);
    expect(rows[0]).toMatchObject({ under: "Joshi Agencies", commission: { enquiryCommission: "1", amountSettled: "2", settledCommission: "3" } });
  });

  it("reads amounts as people write them, and refuses what isn't one", () => {
    expect(row({ commission: { enquiries: "1,200", total: "₹ 1,00,000.50", paid: "Rs. 40/-", pending: "-250", amountSettled: "-", perEnquiry: "0" } }))
      .toMatchObject({ commission: { enquiries: 1200, total: 100_000.5, paid: 40, pending: -250, perEnquiry: 0 } });
    expect((row({ commission: { total: "0.30000000000000004", pending: "-2.77555756156289e-17" } }) as { commission: object }).commission).toEqual({ total: 0.3, pending: 0 });
    expect(errorOf({ commission: { settledCommission: "4%" } })).toContain("“Settled amount commission” must be an amount in rupees, like 500. It says 4%");
    expect(errorOf({ commission: { enquiries: "2.5" } })).toContain("“No. of enquiries” must be a whole number");
    expect(errorOf({ commission: { paid: "-5" } })).toContain("“Commission paid”");
    expect(errorOf({ commission: { total: "#VALUE!" } })).toContain("It says #VALUE!");
  });
});

describe("too much in a sheet", () => {
  it("says so, by column or by row", () => {
    const columns = Array.from({ length: 41 }, (_, i) => `Extra ${i}`).join(",");
    expect(read(`Name,Mobile,${columns}\nSharma Medical,9876500021`)).toMatchObject({ rows: [], problem: expect.stringContaining("41 other columns") });
    expect(errorOf({ details: [{ label: "Notes", value: "x".repeat(501) }] })).toContain("“Notes” is too long");
  });
});

describe("checkSheetRow", () => {
  it("reads levels and mobile numbers as people write them", () => {
    expect(row({ mobile: "+91 98765-00001", level: "Super Distributor" })).toEqual({ row: 2, name: "Sharma Medical", mobile: "9876500001", kind: "SUPER_DISTRIBUTOR", details: [] });
    expect(row({ level: "csp" })).toMatchObject({ kind: "MERCHANT" });
    expect(row({ level: "Agent" })).toMatchObject({ kind: "AGENT" });
    expect(row({}, "DISTRIBUTOR")).toMatchObject({ kind: "DISTRIBUTOR" }); // blank: the one picked on the page
  });

  it("refuses what it can't be sure of", () => {
    expect(errorOf({ mobile: "12345" })).toBe("Enter a valid mobile number");
    expect(errorOf({ level: "Manager" })).toContain("User type “Manager” isn't known");
    expect(errorOf({ level: "Agent", under: "Someone" })).toContain("An agent can't work under another partner");
    expect(errorOf({ level: "Super distributor", under: "Someone" })).toContain("can't work under another partner");
  });

  it("keeps only the last 4 digits of an Aadhaar number", () => {
    const details = ["Aadhaar No", "AADHAR", "Aadhar Card Number", "UID"].map((label) => ({ label, value: "1234 5678 9012" }));
    expect((row({ details }) as { details: { value: string }[] }).details.map(({ value }) => value)).toEqual(Array(4).fill("XXXX XXXX 9012"));
    expect(row({ details: [{ label: "Bank account", value: "123456789012" }, { label: "PAN", value: "ABCDE1234F" }] })).toMatchObject({ details: [{ value: "123456789012" }, { value: "ABCDE1234F" }] });
  });
});

describe("findAbove (the “Works under” column)", () => {
  const joshi = { id: "1", name: "Joshi  Agencies", mobile: "9876500011" };
  const others = [joshi, { id: "2", name: "Patil Traders", mobile: "9876500012" }, { id: "3", name: "patil traders", mobile: "9876500013" }];
  it("by mobile number or full name, never by a guess", () => {
    expect(findAbove("+91 98765 00011", "DISTRIBUTOR", others)).toBe(joshi);
    expect(findAbove(" joshi agencies ", "DISTRIBUTOR", others)).toBe(joshi);
    expect(findAbove("Joshi", "DISTRIBUTOR", others)).toContain("No distributor is called “Joshi”");
    expect(findAbove("Patil Traders", "DISTRIBUTOR", others)).toContain("More than one distributor");
    expect(findAbove("9876500099", "DISTRIBUTOR", others)).toContain("No distributor has the number 9876500099");
  });
});
