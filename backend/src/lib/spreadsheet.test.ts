import { strFromU8, unzipSync } from "fflate";
import readXlsxFile from "read-excel-file/node";
import { describe, expect, it } from "vitest";
import { jpegSize, toCsv, toXlsx, xlsxWithPictures, type Picture, type Table } from "./spreadsheet.js";

const late = new Date("2026-12-27T19:30:00Z"); // 28 Dec, 1:00 am in India
const table: Table = {
  name: "Partners & co", filter: true, columns: [{ title: "Name", width: 20 }, { title: "Scans", width: 10 }, { title: "Paid", width: 10 }, { title: "Added", width: 12 }],
  rows: [
    ['=HYPERLINK("http://x") <b>&', 1200, { rupees: 185000.5 }, late],
    ["शर्मा मेडिकल\u0007", 0, null, null],
  ],
};

describe("downloaded files", () => {
  it("Excel: every tab reads back with its numbers, dates and awkward characters", async () => {
    const wide: Table = { name: "Wide", columns: Array.from({ length: 28 }, (_, i) => ({ title: `c${i}`, width: 5 })), rows: [Array.from({ length: 28 }, (_, i) => i)] };
    const sheets = await readXlsxFile(toXlsx([table, wide, { ...table, name: "Empty", rows: [] }]));
    expect(sheets.map(({ sheet }) => sheet)).toEqual(["Partners & co", "Wide", "Empty"]);
    expect(sheets[0]!.data).toEqual([
      ["Name", "Scans", "Paid", "Added"],
      ['=HYPERLINK("http://x") <b>&', 1200, 185000.5, new Date("2026-12-28T00:00:00Z")], // the Indian day
      ["शर्मा मेडिकल", 0, null, null],
    ]);
    expect(sheets[1]!.data[1]![27]).toBe(27); // column AB
    expect(sheets[2]!.data).toHaveLength(1);
  });

  it("Excel: a cell with its own look keeps its value, also in a CSV", async () => {
    const marked: Table = { name: "Loans", columns: ["a", "b", "c", "d"].map((title) => ({ title, width: 9 })), rows: [[{ value: "ACTIVE", look: "active" }, { value: -1200, look: "amount" }, { value: 700, look: "alarm" }, { value: 0, look: "missing" }]] };
    const made = toXlsx([marked]);
    expect((await readXlsxFile(made))[0]!.data[1]).toEqual(["ACTIVE", -1200, 700, 0]);
    const parts = unzipSync(made);
    const looks = [...strFromU8(parts["xl/worksheets/sheet1.xml"]!).matchAll(/<c r="[A-D]2" s="(\d+)"/g)].map((found) => Number(found[1]));
    const styles = strFromU8(parts["xl/styles.xml"]!).split("<cellXfs")[1]!.match(/<xf .*?<\/xf>/g)!;
    expect(new Set(looks).size).toBe(4);
    expect(looks.every((look) => look < styles.length)).toBe(true); // else Excel calls the file damaged
    expect(toCsv(marked).toString("utf8")).toContain('"ACTIVE",-1200,700,0');
  });

  it("Excel with pictures: each is whole, in its own cell, in its own proportions, and the cells can be filled in meanwhile", async () => {
    const photos: Table = { name: "Photos", keepFirst: true, rowHeight: 190, columns: [{ title: "Who", width: 20 }, { title: "A", width: 46 }, { title: "B", width: 46 }], rows: [["Asha", null, null], ["Ravi", null, null]] };
    const [tall, wide] = [Buffer.from("tall picture"), Buffer.from("wide picture")];
    const file = async (pictures: () => AsyncIterable<Picture>) => { const parts: Uint8Array[] = []; for await (const part of xlsxWithPictures([table, photos], photos, pictures())) parts.push(part); return Buffer.concat(parts); };
    const made = await file(async function* () {
      yield { row: 0, column: 1, jpeg: tall, width: 1200, height: 1600 };
      photos.rows[1]![1] = "Can't be opened";
      yield { row: 1, column: 2, jpeg: wide, width: 1600, height: 900 };
    });
    expect((await readXlsxFile(made)).map(({ sheet, data }) => [sheet, data.length])).toEqual([["Partners & co", 3], ["Photos", 3]]);
    expect((await readXlsxFile(made))[1]!.data.slice(1)).toEqual([["Asha", null, null], ["Ravi", "Can't be opened", null]]);
    const parts = unzipSync(made);
    expect([parts["xl/media/image1.jpg"], parts["xl/media/image2.jpg"]].map((one) => Buffer.from(one!).toString())).toEqual(["tall picture", "wide picture"]);
    const drawing = strFromU8(parts["xl/drawings/drawing1.xml"]!);
    const places = [...drawing.matchAll(/<xdr:col>(\d+)<.*?<xdr:row>(\d+)<.*?<xdr:ext cx="(\d+)" cy="(\d+)"/g)].map((found) => found.slice(1).map(Number));
    expect(places).toEqual([[1, 1, 180 * 9525, 240 * 9525], [2, 2, 320 * 9525, 180 * 9525]]); // row 0 is the headings
    expect((await readXlsxFile(await file(async function* () { /* nobody has photos */ })))).toHaveLength(2);
  });

  it("a JPEG's size comes from the file itself, also behind a thumbnail", () => {
    const part = (marker: number, body: Buffer) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
    const size = (marker: number, width: number, height: number) => part(marker, Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 3]));
    const start = Buffer.from([0xff, 0xd8]);
    const rest = Buffer.alloc(20);
    expect(jpegSize(Buffer.concat([start, part(0xe1, size(0xc0, 160, 120)), part(0xc4, Buffer.alloc(30)), size(0xc2, 1200, 1600), rest]))).toEqual({ width: 1200, height: 1600 });
    for (const broken of [start, Buffer.concat([start, part(0xe0, Buffer.alloc(14))]), Buffer.alloc(50), Buffer.concat([start, size(0xc0, 0, 100), rest])]) expect(jpegSize(broken)).toBeNull();
  });

  it("CSV: opens as UTF-8, and nothing typed in runs as a formula", () => {
    expect(toCsv(table).toString("utf8")).toBe('\uFEFF"Name","Scans","Paid","Added"\r\n"\'=HYPERLINK(""http://x"") <b>&",1200,185000.5,2026-12-28\r\n"शर्मा मेडिकल\u0007",0,"",""\r\n');
  });
});
