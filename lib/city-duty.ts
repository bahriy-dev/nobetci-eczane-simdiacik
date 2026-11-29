import { cache } from "react";
import { listRegions, type ProvinceDTO } from "@/lib/regions";
import { normalized, type PlacesResult } from "@/lib/places";
import { pharmacyProvider } from "@/lib/providers/pharmacies";

/**
 * Today's official duty list for a province, or null when no source answers (pages still render).
 * Cached per request so metadata and the page body share one read; the providers keep their own short caches.
 */
export const todaysDuty = cache(async (name: string): Promise<PlacesResult | null> => {
  try {
    const provinces = (await listRegions()).regions as ProvinceDTO[];
    const province = provinces.find((row) => normalized(row.name) === normalized(name));
    if (!province) return null;
    return await pharmacyProvider.search({
      city: province.name, lat: province.lat, lng: province.lng, radius: 2000,
      category: "Eczane", query: "", demo: false,
    });
  } catch {
    return null;
  }
});

/** "29 Kasım" in Türkiye time: the day a duty list belongs to, for titles. */
export function turkeyDateLabel(now = new Date()) {
  return now.toLocaleDateString("tr-TR", { day: "numeric", month: "long", timeZone: "Europe/Istanbul" });
}
