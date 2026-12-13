import { cache } from "react";
import { listRegions, type ProvinceDTO } from "@/lib/regions";
import { normalized, type PlacesResult } from "@/lib/places";
import { pharmacyProvider } from "@/lib/providers/pharmacies";
import { resolveProvince } from "@/lib/province-bounds";

type DutyCacheOptions = {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
};

export function createDutyCache(
  loader: (name: string) => Promise<PlacesResult | null>,
  { ttlMs = 60_000, maxEntries = 81, now = Date.now }: DutyCacheOptions = {},
) {
  const entries = new Map<string, { value: PlacesResult; expires: number }>();
  const pending = new Map<string, Promise<PlacesResult | null>>();

  return async (name: string): Promise<PlacesResult | null> => {
    const key = normalized(name).trim();
    const timestamp = now();
    const cached = entries.get(key);
    if (cached && cached.expires > timestamp) return cached.value;

    const inFlight = pending.get(key);
    if (inFlight) return inFlight;

    const request = loader(name)
      .then((value) => {
        // Never cache transient empty or unsupported provider responses.
        if (
          !value ||
          value.places.length === 0 ||
          value.coverageStatus === "unsupported"
        ) return value;
        const at = now();
        const until = value.places
          .map((place) => Date.parse(place.verifiedUntil ?? ""))
          .filter(Number.isFinite);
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
  const resolved = resolveProvince(name);
  const provinces = (await listRegions()).regions as ProvinceDTO[];
  const province =
    provinces.find((row) => normalized(row.name) === normalized(resolved?.name ?? name)) ??
    (resolved ? { id: resolved.id, name: resolved.name, lat: resolved.center[0], lng: resolved.center[1] } : undefined);
  if (!province) return null;
  return pharmacyProvider.search({
    city: province.name,
    lat: province.lat,
    lng: province.lng,
    radius: 2000,
    category: "Eczane",
    query: "",
    demo: false,
    scope: "province",
  });
}

const sharedDuty = createDutyCache(readDuty);

/**
 * Today's official duty list for a province, or null when no source answers (pages still render).
 * Shared across requests for up to a minute and deduplicated within a request.
 */
export const todaysDuty = cache(sharedDuty);

/** "29 Kasım" in Türkiye time: the day a duty list belongs to, for titles. */
export function turkeyDateLabel(now = new Date()) {
  return now.toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/Istanbul",
  });
}
