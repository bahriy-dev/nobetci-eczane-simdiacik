import {
  isFreshDuty,
  deduplicatePharmacies,
  hasVerifiedCoordinates,
  distanceKm,
  sortPharmaciesByProximity,
  type SearchParams,
  type PlacesResult,
} from "../places";
import { pharmacyProvider } from "./pharmacies";
import { neighborProvincesForPoint, resolveProvince } from "../province-bounds";
import { enrichWithRoadRouting } from "../routing";

const cache = new Map<string, { value: PlacesResult; expires: number }>();

const copyResult = (value: PlacesResult): PlacesResult => ({
  ...value,
  places: value.places.map((place) => ({ ...place })),
  ...(value.warnings ? { warnings: [...value.warnings] } : {}),
  ...(value.neighborProvinces ? { neighborProvinces: [...value.neighborProvinces] } : {}),
});

export async function searchPlaces(params: SearchParams): Promise<PlacesResult> {
  const scope = params.scope ?? (params.radius > 100 ? "province" : "nearby");
  const resolved = resolveProvince(params.city);
  const canonicalCity = resolved?.name ?? params.city;
  const key = JSON.stringify([
    params.lat.toFixed(4),
    params.lng.toFixed(4),
    params.radius,
    canonicalCity,
    scope,
  ]);
  const cached = cache.get(key);
  const now = Date.now();
  if (cached && cached.expires > now) {
    return { ...copyResult(cached.value), cached: true };
  }

  const primary = await pharmacyProvider.search({
    ...params,
    city: canonicalCity,
    category: "Eczane",
  });

  const mergedPlaces = [...primary.places];
  const neighborProvinces: string[] = [];
  const warnings = [...(primary.warnings ?? [])];

  // Cross-boundary proximity support (Requirement 7):
  // In "nearby" mode, check adjacent provinces whose borders may fall within the search radius (e.g. Tuzla <-> Gebze).
  if (
    scope === "nearby" &&
    canonicalCity &&
    primary.coverageStatus !== "unsupported" &&
    params.radius <= 50
  ) {
    const neighbors = neighborProvincesForPoint(params.lat, params.lng, canonicalCity, params.radius).slice(0, 3);
    if (neighbors.length) {
      const settled = await Promise.allSettled(
        neighbors.map((neighbor) =>
          pharmacyProvider.search({
            ...params,
            city: neighbor.name,
            category: "Eczane",
          }),
        ),
      );
      for (let i = 0; i < settled.length; i++) {
        const res = settled[i];
        if (res.status === "fulfilled" && res.value.places.length) {
          // Only include verified-coordinate neighbor records strictly within the search radius.
          const nearbyFromNeighbor = res.value.places.filter(
            (p) =>
              hasVerifiedCoordinates(p) &&
              distanceKm(params.lat, params.lng, p.lat, p.lng) <= params.radius,
          );
          if (nearbyFromNeighbor.length) {
            neighborProvinces.push(neighbors[i].name);
            mergedPlaces.push(...nearbyFromNeighbor);
          }
        }
      }
    }
  }

  const completedAt = Date.now();
  const freshPlaces = deduplicatePharmacies(
    mergedPlaces.filter((place) => isFreshDuty(place, completedAt)),
  );
  const omitted = mergedPlaces.length - freshPlaces.length;
  if (omitted > 0) {
    warnings.push(`${omitted} kaydın nöbet geçerliliği doğrulanamadığı için gösterilmedi.`);
  }

  // Second-stage real road routing for top candidates in nearby searches.
  const { places: routedPlaces, routingStatus } = await enrichWithRoadRouting(
    freshPlaces,
    [params.lat, params.lng],
    { skip: scope === "province" },
  );

  const sortedPlaces = routedPlaces.sort(sortPharmaciesByProximity);

  const value: PlacesResult = {
    ...primary,
    places: sortedPlaces,
    routingStatus,
    ...(neighborProvinces.length ? { neighborProvinces } : {}),
    ...(omitted || primary.partial ? { partial: true } : {}),
    ...(warnings.length ? { warnings } : {}),
  };

  const expires = Math.min(
    completedAt + 60000,
    ...sortedPlaces.map((place) => Date.parse(place.verifiedUntil!)),
  );
  if (cache.size >= 80) cache.delete(cache.keys().next().value!);
  cache.set(key, { value: copyResult(value), expires });
  return copyResult(value);
}
