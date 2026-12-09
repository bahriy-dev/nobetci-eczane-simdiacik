import { PHARMACY_CHAMBERS, getPharmacySource } from "./pharmacy-sources";
import { normalized } from "./places";

/**
 * One guide page per province. `live` is false where the official source is closed to server data access
 * unless an external API key (ECZANEAPI_KEY or ECZANELER_API_KEY) is active at runtime.
 */
const officialOnly = new Set([5, 34, 77]); // Amasya, İstanbul, Yalova

export const cityGuides = [...PHARMACY_CHAMBERS]
  .sort((a, b) => a.province.localeCompare(b.province, "tr"))
  .map((chamber) =>
    Object.freeze({
      id: chamber.provinceId,
      slug: normalized(chamber.province).replace(/[^a-z]/g, ""),
      name: chamber.province,
      live: !officialOnly.has(chamber.provinceId),
      source: getPharmacySource(chamber.province),
    }),
  );

export type CityGuide = (typeof cityGuides)[number];

export function getCityGuide(slug: string) {
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    decoded = slug;
  }
  const clean = normalized(decoded).replace(/[^a-z]/g, "");
  return cityGuides.find((city) => city.slug === slug || city.slug === clean);
}
