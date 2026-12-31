// The form's auto-fill: PIN codes, places, IFSC codes and bank branches, from our own copies of the public lists
// (backend/data, made by scripts/build-directories.mjs), so it doesn't depend on other people's websites. Read on first use.
import { knownBank, nameKey, stateName, STATES, type Lookup } from "@relive/shared";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

// Like prompts/: from the working directory, which is backend/. In capitals, like everything in the form.
const read = async (name: string) => (await promisify(gunzip)(await readFile(resolve(process.cwd(), "data", name)))).toString("utf8").toUpperCase().split("\n");
function once<T>(load: () => Promise<T>) {
  let loading: Promise<T> | undefined;
  return () => (loading ??= load().catch((error: unknown) => { loading = undefined; throw error; }));
}

// ─── PIN codes: "pin|state|district|lat|lng|place~taluka;place~taluka" ───────

export type Place = { name: string; taluka: string; pin: string };
type Pin = { state: string; district: string; spot: [number, number] | null; places: string };
const pins = once(async () => new Map((await read("pincodes.txt.gz")).map((line): [string, Pin] => {
  const [pin, state, district, lat, lng, places] = line.split("|") as [string, string, string, string, string, string];
  return [pin, { state, district, spot: lat ? [Number(lat), Number(lng)] : null, places }];
})));
const placesIn = (pin: string, { places }: Pin): Place[] => (places ? places.split(";").map((one) => { const [name = "", taluka = ""] = one.split("~"); return { name, taluka, pin }; }) : []);

/**
 * What is at a PIN code. MISSING doesn't prove that it doesn't exist: then the state, and the district when they agree on it,
 * come from the PIN codes that differ only in the last digit, for the partner to check.
 */
export async function findPin(pin: string): Promise<{ lookup: Lookup; state: string; district: string; places: Place[]; spot: [number, number] | null }> {
  const all = await pins();
  const found = all.get(pin);
  if (found) return { lookup: "FOUND", state: found.state, district: found.district, places: placesIn(pin, found), spot: found.spot };
  const beside = [..."0123456789"].flatMap((last) => all.get(pin.slice(0, 5) + last) ?? []);
  const [first] = beside;
  const sameState = first && beside.every((one) => one.state === first.state);
  const sameDistrict = sameState && beside.length > 1 && beside.every((one) => one.district === first.district);
  return { lookup: "MISSING", state: sameState ? first.state : "", district: sameDistrict ? first.district : "", places: [], spot: null };
}
export const districtsOf = async (state: string) =>
  [...new Set([...(await pins()).values()].filter((one) => one.state === state).map((one) => one.district))].sort((a, b) => a.localeCompare(b));
/** The other way round: every place in a district, with its PIN code. */
export const placesOf = async (state: string, district: string) =>
  [...(await pins())].filter(([, one]) => one.state === state && one.district === district).flatMap(([pin, one]) => placesIn(pin, one));

// ─── Bank branches: "IFSC|bank|branch|city|state code", sorted by IFSC ───────

export type Branch = { ifsc: string; bank: string; bankType: string; branch: string; state: string; city: string };
const branches = once(() => read("ifsc.txt.gz"));
const STATE_BY_CODE = Object.fromEntries(Object.entries(STATES).map(([name, code]) => [code, name]));
const branchOf = (line: string): Branch => {
  const [ifsc, bank, branch, city, code] = line.split("|") as [string, string, string, string, string];
  return { ifsc, ...knownBank(bank), branch, city, state: STATE_BY_CODE[code] ?? "" };
};
/** Where a code is in the sorted list, or would be. */
function indexOf(lines: string[], start: string) {
  let [low, high] = [0, lines.length];
  while (low < high) { const middle = (low + high) >> 1; if (lines[middle]! < start) low = middle + 1; else high = middle; }
  return low;
}
const listed = async (ifsc: string) => { const lines = await branches(); const line = lines[indexOf(lines, ifsc)]; return line?.startsWith(`${ifsc}|`) ? branchOf(line) : null; };

// New branches open all the time, so a code that isn't in our copy is asked for at the website that keeps the list. Only the
// code is sent. Answers are kept for an hour, so that typing on doesn't ask again.
const asked = new Map<string, { until: number; answer: Promise<Branch | null> }>();
async function ask(ifsc: string): Promise<Branch | null> {
  const response = await fetch(`https://ifsc.razorpay.com/${ifsc}`, { signal: AbortSignal.timeout(4000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`IFSC lookup: ${response.status}`);
  const one = await response.json() as Partial<Record<"BANK" | "BRANCH" | "STATE" | "CITY", string>>;
  return { ifsc, ...knownBank(one.BANK ?? ""), branch: (one.BRANCH ?? "").toUpperCase(), state: stateName(one.STATE ?? ""), city: (one.CITY ?? "").toUpperCase() };
}
/** MISSING: there is no such IFSC. OFFLINE: it isn't in our list, and the website didn't answer. */
export async function findIfsc(ifsc: string): Promise<{ lookup: Exclude<Lookup, null>; branch: Branch | null }> {
  const found = await listed(ifsc);
  if (found) return { lookup: "FOUND", branch: found };
  const before = asked.get(ifsc);
  const answer = before && before.until > Date.now() ? before.answer : ask(ifsc);
  if (asked.size > 5000) asked.clear();
  asked.set(ifsc, { until: Date.now() + 3_600_000, answer });
  try {
    const branch = await answer;
    return { lookup: branch ? "FOUND" : "MISSING", branch };
  } catch {
    asked.delete(ifsc);
    return { lookup: "OFFLINE", branch: null };
  }
}
/** Whether our own list has it, without asking anyone. */
export const isListedIfsc = async (ifsc: string) => Boolean(await listed(ifsc));

const MOST = 50;
let bankCodes: Map<string, Set<string>> | undefined; // the first four letters a bank's branches use; a small bank can use a bigger one's
/** The branches of a bank in a state with these words in their name, city or code. */
export async function branchesOf(bank: string, state: string, words: string) {
  const lines = await branches();
  if (!bankCodes) {
    bankCodes = new Map();
    for (const line of lines) {
      const key = nameKey(line.slice(12, line.indexOf("|", 12)));
      if (!bankCodes.has(key)) bankCodes.set(key, new Set());
      bankCodes.get(key)!.add(line.slice(0, 4));
    }
  }
  const [wanted, wordKeys, end] = [nameKey(bank), nameKey(words).split(" ").filter(Boolean), `|${STATES[state] ?? "?"}`];
  const list: Branch[] = [];
  let total = 0;
  for (const code of bankCodes.get(wanted) ?? []) {
    for (let index = indexOf(lines, code); lines[index]?.startsWith(code); index += 1) {
      const line = lines[index]!;
      if (!line.endsWith(end)) continue;
      const [ifsc, name, branch, city] = line.split("|") as [string, string, string, string];
      if (nameKey(name) !== wanted) continue;
      const text = `${ifsc} ${nameKey(branch)} ${nameKey(city)}`;
      if (!wordKeys.every((word) => text.includes(word))) continue;
      total += 1;
      if (list.length < MOST) list.push(branchOf(line));
    }
  }
  return { total, list };
}
