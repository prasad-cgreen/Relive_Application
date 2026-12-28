import { afterEach, describe, expect, it, vi } from "vitest";

// No database and no network: placeholder URLs for env.ts, and fetch is stubbed.
process.env.DATABASE_URL ??= "postgresql://test@localhost/test";
process.env.DATABASE_URL_UNPOOLED ??= "postgresql://test@localhost/test";
process.env.GEOCODE_ENABLED = "true";
const { cityAndState, placeName, scansByCity } = await import("./geocode.js");

afterEach(() => vi.unstubAllGlobals());

describe("place names", () => {
  it("city and state, or the town or district where there is no city", () => {
    expect(cityAndState({ city: "Navi Mumbai", state_district: "Thane", state: "Maharashtra" })).toBe("Navi Mumbai, Maharashtra");
    expect(cityAndState({ town: "Murbad", county: "Murbad Subdistrict", state: "Maharashtra" })).toBe("Murbad, Maharashtra");
    expect(cityAndState({ county: "Badnapur", state_district: "Jalna District", state: "Maharashtra" })).toBe("Jalna, Maharashtra");
    expect(cityAndState({ county: "Murbad Subdistrict", state: "Maharashtra" })).toBe("Murbad, Maharashtra");
    expect(cityAndState({ city: "Delhi", state: "Delhi" })).toBe("Delhi");
    expect(cityAndState({ state: "Goa" })).toBe("Goa");
    expect(cityAndState({})).toBeNull();
    expect(cityAndState(undefined)).toBeNull();
  });

  it("adds up the scans of one city, and counts the unnamed and left-out ones as other", () => {
    const spots = [
      { lat: 25.42, lng: 86.13, scans: 4, name: "Begusarai, Bihar" }, { lat: 19.11, lng: 73.02, scans: 3, name: "Navi Mumbai, Maharashtra" },
      { lat: 19.26, lng: 73.39, scans: 2, name: null }, { lat: 19.03, lng: 73.03, scans: 2, name: "Navi Mumbai, Maharashtra" },
    ];
    expect(scansByCity(spots, 14)).toEqual({
      places: [{ name: "Navi Mumbai, Maharashtra", lat: 19.11, lng: 73.02, scans: 5 }, { name: "Begusarai, Bihar", lat: 25.42, lng: 86.13, scans: 4 }], other: 5,
    });
    expect(scansByCity(spots.map((spot) => ({ ...spot, name: null })), 11)).toEqual({ places: [], other: 11 });
    expect(scansByCity([], 0)).toEqual({ places: [], other: 0 });
  });

  it("looks a spot up once, to about 1 km, and asks again after a failure", async () => {
    const answers = [() => Promise.reject(new Error("offline")), () => Promise.resolve(Response.json({ address: { city: "Navi Mumbai", state: "Maharashtra" } }))];
    const fetch = vi.fn((_url: URL) => answers.shift()!());
    vi.stubGlobal("fetch", fetch);
    expect(await placeName(19.11, 73.018)).toBeNull();
    // Two spots 100 m apart, at the same time: one lookup, sending only the rounded coordinates.
    expect(await Promise.all([placeName(19.11, 73.018), placeName(19.111, 73.018)])).toEqual(["Navi Mumbai, Maharashtra", "Navi Mumbai, Maharashtra"]);
    expect(await placeName(19.109, 73.021)).toBe("Navi Mumbai, Maharashtra");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(Object.fromEntries(fetch.mock.calls[1]![0].searchParams)).toMatchObject({ lat: "19.11", lon: "73.02", "accept-language": "en" });
  });
});
