import { setTimeout as sleep } from "node:timers/promises";
import { env } from "../config/env.js";

type Address = Partial<Record<"city" | "town" | "state_district" | "county" | "state", string>>;

/** One question to the geocoder; null if it is off, fails or takes too long. Higher `zoom` = more exact place. */
async function lookup(lat: number, lng: number, zoom: number, language?: string) {
  if (!env.GEOCODE_ENABLED) return null;
  const url = new URL(env.GEOCODE_URL);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", String(lat));
  url.searchParams.set("lon", String(lng));
  url.searchParams.set("zoom", String(zoom));
  if (language) url.searchParams.set("accept-language", language);
  if (env.GEOCODE_API_KEY) url.searchParams.set("key", env.GEOCODE_API_KEY);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.GEOCODE_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      // Nominatim's usage policy asks for an identifying User-Agent; a generic app name, never any user detail.
      headers: { "User-Agent": "ReliveApp/1.0 (+https://relive.co.in)", Accept: "application/json" },
    });
    if (!response.ok) return null;
    return (await response.json()) as { display_name?: unknown; address?: Address };
  } catch {
    return null; // network error, timeout/abort, or bad JSON: coordinates alone are still useful
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Turns a QR scan's coordinates into a readable address (e.g. "D-Mart, Andheri West, Mumbai"). Best-effort: a failure,
 * a timeout, or geocoding being switched off returns null, and the coordinates are still stored. Only the coordinates
 * are sent to the geocoder — never the customer's name, number or any other detail.
 *
 * Default provider: OpenStreetMap Nominatim. LocationIQ, MapTiler and other Nominatim-compatible services return the
 * same { display_name } shape, so switching is just GEOCODE_URL + GEOCODE_API_KEY.
 */
export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  const name = (await lookup(lat, lng, 18))?.display_name; // 18: building / street level
  return typeof name === "string" && name.trim() ? name.trim().slice(0, 300) : null;
}

/** "Navi Mumbai, Maharashtra". A village has no city, so its district stands in: "Jalna, Maharashtra". */
export function cityAndState(address: Address | undefined): string | null {
  const city = address?.city ?? address?.town ?? (address?.state_district ?? address?.county)?.replace(/ (sub-?)?district$/i, "");
  return [...new Set([city, address?.state])].filter(Boolean).join(", ") || null; // Set: "Delhi", not "Delhi, Delhi"
}

/**
 * Scans per city, most first: `spots` (most scanned first) with the same name are added up, and keep the busiest one's
 * coordinates for the map. other: the rest of the `located` scans, in places without a name or not among the spots.
 */
export function scansByCity(spots: { lat: number; lng: number; scans: number; name: string | null }[], located: number) {
  const cities = new Map<string, { name: string; lat: number; lng: number; scans: number }>();
  for (const { name, ...spot } of spots) {
    if (!name) continue;
    const city = cities.get(name);
    if (city) city.scans += spot.scans;
    else cities.set(name, { name, ...spot });
  }
  const places = [...cities.values()].sort((a, b) => b.scans - a.scans);
  return { places, other: located - places.reduce((sum, { scans }) => sum + scans, 0) };
}

// ponytail: names are kept in memory, so they are looked up again after a restart; a table if that ever gets slow
const places = new Map<string, Promise<string | null>>();
let previous: Promise<unknown> = Promise.resolve();

/**
 * City and state (in English) of a spot, rounded to about 1 km. Each is looked up once, one at a time and a second
 * apart (Nominatim's limit), so a few new ones take a few seconds: never make a page wait for this. null: not found,
 * and asked again next time.
 */
export function placeName(lat: number, lng: number): Promise<string | null> {
  if (!env.GEOCODE_ENABLED) return Promise.resolve(null);
  const [roundLat, roundLng] = [lat.toFixed(2), lng.toFixed(2)];
  const key = `${roundLat},${roundLng}`;
  const known = places.get(key);
  if (known) return known;
  const place = previous.then(async () => {
    const name = cityAndState((await lookup(Number(roundLat), Number(roundLng), 14, "en"))?.address);
    if (!name) places.delete(key);
    return name;
  });
  places.set(key, place);
  previous = place.then(() => sleep(1_100));
  return place;
}
