// Makes the two directories behind the onboarding form's auto-fill, backend/data/pincodes.txt.gz and ifsc.txt.gz, from public
// lists. Run it now and then (new PIN codes, new branches), look at the numbers it prints, and commit the two files:
//   npm run build -w shared && node backend/scripts/build-directories.mjs [folder with the downloaded lists]
// In that folder a list that is already there isn't downloaded again.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { nameKey, readable, stateName, STATES } from "@relive/shared";

const LISTS = {
  // India Post's own list (data.gov.in), 2026: today's districts and coordinates, no talukas.
  "pins-new.csv": "https://raw.githubusercontent.com/sathishkvn1/AllIndiaPincodeDirectory/main/all-india-pincode-html-csv-Ver-2026.csv",
  // An older copy: has the talukas, and places that the newest leaves out.
  "pins-old.csv": "https://raw.githubusercontent.com/saravanakumargn/All-India-Pincode-Directory/master/all-india-pincode-html-csv.csv",
  // Every bank branch, from RBI and NPCI, by Razorpay (MIT licence).
  "IFSC.csv": "https://github.com/razorpay/ifsc/releases/latest/download/IFSC.csv",
  "banknames.json": "https://raw.githubusercontent.com/razorpay/ifsc/master/src/banknames.json",
};
const folder = process.argv[2] ?? join(tmpdir(), "relive-directories");
await mkdir(folder, { recursive: true });
const [newest, older, branches, bankNames] = await Promise.all(Object.entries(LISTS).map(async ([name, url]) => {
  const file = join(folder, name);
  if (!existsSync(file)) {
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
  }
  return readFile(file, "utf8");
}));

/** The cells of a CSV line, with quotes. */
function cells(line) {
  if (!line.includes('"')) return line.split(",");
  const out = [];
  let cell = "";
  let quoted = false;
  for (const sign of line) {
    if (sign === '"') quoted = !quoted;
    else if (sign === "," && !quoted) { out.push(cell); cell = ""; } else cell += sign;
  }
  return [...out, cell];
}
const rowsOf = (text, columns) => text.split(/\r?\n/).slice(1).map(cells).filter((row) => row.length === columns);
const known = (text) => (text && !/^(NA|NULL)$/i.test(text.trim()) ? text.trim() : "");
const clean = (text) => text.replace(/[|;~\t\n]+/g, " ").replace(/\s+/g, " ").trim();
const PIN = /^[1-9]\d{5}$/;

// ─── PIN codes: one line each, "pin|state|district|lat|lng|place~taluka;place~taluka" ───

const officeName = (name) => clean(name.replace(/\s+[BSHG]\.?\s?P?\.?O\.?$/i, "")); // without "B.O", "S.O", "H.O"
const districtName = (name) => (/^raigarh ?\(mh\)$/i.test(name.trim()) ? "Raigad" : readable(clean(name)));
const pins = new Map(); // pin -> { area, spots, places: Map(key -> { name, taluka }) }
const pinOf = (pin) => pins.get(pin) ?? pins.set(pin, { area: null, spots: [], places: new Map() }).get(pin);
for (const row of rowsOf(newest, 11)) {
  if (!PIN.test(row[4])) continue;
  const one = pinOf(row[4]);
  if (known(row[8]) && known(row[7])) one.area ??= { state: stateName(row[8]), district: districtName(row[7]) };
  const [lat, lng] = [Number(row[9]), Number(row[10])];
  if (lat > 6 && lat < 38 && lng > 67 && lng < 98) one.spots.push([lat, lng]);
  const name = readable(officeName(row[3]));
  if (name) one.places.set(nameKey(name), { name, taluka: "" });
}
for (const row of rowsOf(older, 13)) {
  if (!PIN.test(row[1])) continue;
  const one = pinOf(row[1]);
  if (known(row[9]) && known(row[8])) one.area ??= { state: stateName(row[9]), district: districtName(row[8]) };
  const name = officeName(row[0]);
  if (!name) continue;
  const place = one.places.get(nameKey(name)) ?? one.places.set(nameKey(name), { name, taluka: "" }).get(nameKey(name));
  place.taluka ||= clean(known(row[7]));
}
/** State and district of a PIN code from the ones that differ only in the last digit. The district only when two or more agree. */
function around(pin) {
  const areas = [..."0123456789"].filter((last) => last !== pin[5]).flatMap((last) => pins.get(pin.slice(0, 5) + last)?.area ?? []);
  if (!areas.length || areas.some((one) => one.state !== areas[0].state)) return null;
  return { state: areas[0].state, district: areas.length > 1 && areas.every((one) => one.district === areas[0].district) ? areas[0].district : "" };
}
// PIN codes without a post office that three or more banks still write in their branches' addresses (400062 in Mumbai).
const inUse = new Map();
for (const row of rowsOf(branches, 16)) {
  const pin = row[6].replace(/(\d{3})[ -](\d{3})(?!\d)/g, "$1$2").match(/(?<!\d)[1-9]\d{5}(?!\d)/g)?.at(-1);
  if (pin) (inUse.get(pin) ?? inUse.set(pin, new Set()).get(pin)).add(row[1].slice(0, 4));
}
const added = [...inUse].filter(([pin, banks]) => banks.size >= 3 && !pins.has(pin)).map(([pin]) => [pin, around(pin)]).filter(([, area]) => area?.district);
for (const [pin, area] of added) pinOf(pin).area = area;

const middle = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
let byHand = 0;
const pinLines = [...pins].sort(([a], [b]) => a.localeCompare(b)).flatMap(([pin, one]) => {
  const area = one.area ?? around(pin);
  if (!area?.district) { byHand++; return []; } // the form asks the partner, and marks it for the Super Admin
  const talukas = [...one.places.values()].map((place) => place.taluka).filter(Boolean);
  const usual = [...new Set(talukas)].sort((a, b) => talukas.filter((x) => x === b).length - talukas.filter((x) => x === a).length)[0] ?? "";
  const spot = one.spots.length ? [middle(one.spots.map(([lat]) => lat)).toFixed(4), middle(one.spots.map(([, lng]) => lng)).toFixed(4)] : ["", ""];
  const places = [...one.places.values()].sort((a, b) => a.name.localeCompare(b.name)).map(({ name, taluka }) => `${name}~${taluka || usual}`);
  return [[pin, area.state, area.district, ...spot, places.join(";")].join("|")];
});

// ─── Bank branches: one line each, "IFSC|bank|branch|city|state code", sorted by IFSC ───

const names = JSON.parse(bankNames);
const ifscLines = rowsOf(branches, 16).filter((row) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(row[1]))
  .map((row) => [row[1], clean(row[0] || names[row[1].slice(0, 4)] || row[1].slice(0, 4)), readable(clean(row[2])), readable(clean(known(row[10]) || known(row[3]))), STATES[stateName(row[5])] ?? ""].join("|"))
  .sort((a, b) => (a < b ? -1 : 1));

const oddStates = new Set(pinLines.map((line) => line.split("|")[1]).filter((state) => !STATES[state]));
if (oddStates.size) throw new Error(`Unknown states: ${[...oddStates].join(", ")}`);
if (pinLines.length < 19_500 || ifscLines.length < 180_000) throw new Error(`Too few: ${pinLines.length} PIN codes, ${ifscLines.length} branches. A list has changed`);
const save = async (name, lines) => {
  const packed = gzipSync(lines.join("\n"), { level: 9 });
  await writeFile(new URL(`../data/${name}`, import.meta.url), packed);
  return `${(packed.length / 1e6).toFixed(1)} MB`;
};
console.log(`pincodes.txt.gz: ${pinLines.length} PIN codes, ${added.length} of them only from bank addresses, ${byHand} left out without a district, ${await save("pincodes.txt.gz", pinLines)}`);
console.log(`ifsc.txt.gz: ${ifscLines.length} branches, ${ifscLines.filter((line) => line.endsWith("|")).length} without a state, ${await save("ifsc.txt.gz", ifscLines)}`);
