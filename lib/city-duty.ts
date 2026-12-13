import { cache } from "react";
import { listRegions, type ProvinceDTO } from "@/lib/regions";
import { normalized, type PlacesResult } from "@/lib/places";
import { pharmacyProvider } from "@/lib/providers/pharmacies";

type Entry = { value: PlacesResult; expires: number };

/**
 * One province list shared by every province and district page for up to a minute (never past the
 * list's own verifiedUntil), plus one in-flight read per province. Several official adapters (Ankara,
 * Kayseri, Samsun, Gaziantep, İzmir's feed, Konya) keep no cache of their own, so without this each
 * guide page view, including every crawler hit on the 900+ district pages, refetched the whole
 * province from the official source. Failures are not kept: the next view asks again.
 */
export function createDutyCache(
  load: (name: string) => Promise<PlacesResult | null>,
  { ttlMs = 60_000, maxEntries = 100, now = Date.now }: { ttlMs?: number; maxEntries?: number; now?: () => number } = {},
) {
  const entries = new Map<string, Entry>();
  const pending = new Map<string, Promise<PlacesResult | null>>();
  return async (name: string): Promise<PlacesResult | null> => {
    const key = normalized(name).trim();
    const hit = entries.get(key);
    if (hit && hit.expires > now()) return hit.value;
    const running = pending.get(key);
    if (running) return running;
    const request = load(name)
      .then((value) => {
        // Empty provider responses are transient too; do not hide a recovered source for the TTL.
        if (!value || value.places.length === 0) return value;
        const at = now();
        const until = value.places.map((place) => Date.parse(place.verifiedUntil ?? "")).filter(Number.isFinite);
        const expires = Math.min(at + ttlMs, ...until);
        if (expires > at) {
          entries.delete(key);
          if (entries.size >= maxEntries) entries.delete(entries.keys().next().value!);
          entries.set(key, { value, expires });
        }
        return value;
      })
      .catch(() => null)
      .finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}

async function readDuty(name: string): Promise<PlacesResult | null> {
  const provinces = (await listRegions()).regions as ProvinceDTO[];
  const province = provinces.find((row) => normalized(row.name) === normalized(name));
  if (!province) return null;
  return pharmacyProvider.search({
    city: province.name, lat: province.lat, lng: province.lng, radius: 2000,
    category: "Eczane", query: "", demo: false,
  });
}

const sharedDuty = createDutyCache(readDuty);

/**
 * Today's official duty list for a province, or null when no source answers (pages still render).
 * Shared across requests for up to a minute (see createDutyCache) and deduplicated within a request,
 * so metadata and the page body read it once. Pages only read the result; they never change it.
 */
export const todaysDuty = cache(sharedDuty);

/** "29 Kasım" in Türkiye time: the day a duty list belongs to, for titles. */
export function turkeyDateLabel(now = new Date()) {
  return now.toLocaleDateString("tr-TR", { day: "numeric", month: "long", timeZone: "Europe/Istanbul" });
}
