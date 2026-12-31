// The form's auto-fill, from Relive's own lists (backend/src/services/directories.ts). Only the code or the place that was
// typed is sent, never a name or a document.
import { nameKey, type Lookup } from "@relive/shared";
import { api } from "../../lib/api";

export type Place = { name: string; taluka: string; pin: string };
export type PinAnswer = { lookup: Lookup; state: string; district: string; places: Place[]; spot: [number, number] | null };
export type Branch = { ifsc: string; bank: string; bankType: string; branch: string; state: string; city: string };

/** Each question is asked once. A failed one can be tried again. */
const kept = new Map<string, Promise<unknown>>();
function get<T>(path: string, params?: Record<string, string>): Promise<T> {
  const key = `${path} ${JSON.stringify(params ?? {})}`;
  const known = kept.get(key) as Promise<T> | undefined;
  if (known) return known;
  const asked = api.get<T>(`/public/directories/${path}`, { params, timeout: 15_000 }).then(({ data }) => data);
  kept.set(key, asked);
  asked.catch(() => kept.delete(key));
  return asked;
}

export const findPin = (pin: string) => get<PinAnswer>(`pincode/${pin}`);
export const districtsOf = async (state: string) => (await get<{ districts: string[] }>("districts", { state })).districts;
export const placesOf = async (state: string, district: string) => (await get<{ places: Place[] }>("places", { state, district })).places;
export async function findIfsc(ifsc: string) {
  const answer = await get<{ lookup: Lookup; branch: Branch | null }>(`ifsc/${ifsc}`);
  if (answer.lookup === "OFFLINE") kept.delete(`ifsc/${ifsc} {}`);
  return answer;
}
export const branchesOf = (bank: string, state: string, q: string) => get<{ total: number; list: Branch[] }>("branches", { bank, state, q });

/** Places whose name has these letters, the nearest first: in the same taluka, then in the rest of the district. */
export function placesLike(places: Place[], { taluka, city }: { taluka: string; city: string }): Place[] {
  const words = nameKey(city);
  if (words.length < 2) return [];
  const rank = (one: Place) => (one.taluka === taluka ? 0 : 2) + (nameKey(one.name).startsWith(words) ? 0 : 1);
  return places.filter((one) => nameKey(one.name).includes(words)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, 8);
}
