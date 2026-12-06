export const categoryNames = ["Eczane"] as const;
export type Category = (typeof categoryNames)[number];

export type SourceKind = "official" | "licensed-api" | "third-party-api";

export type DataIntegrityReport = {
  sourceCount: number;
  ingestedCount: number;
  displayedCount: number;
  unlocatedCount: number;
  geocodedCount: number;
  invalidCoordCount: number;
  missingAddressCount: number;
  missingPhoneCount: number;
  duplicateCount: number;
  expiredCount: number;
  lossCount: number;
  lossRate: number;
};

export type Place = {
  id: string;
  name: string;
  category: Category;
  /** Verified latitude inside Turkey, or undefined if source/geocoder could not verify coordinates. */
  lat?: number;
  /** Verified longitude inside Turkey, or undefined if source/geocoder could not verify coordinates. */
  lng?: number;
  /** Explicit flag indicating whether map coordinates were verified (never show unverified pins). */
  coordinatesVerified?: boolean;
  address: string;
  province?: string;
  district?: string;
  phone?: string;
  website?: string;
  hours?: string;
  status: "open" | "closed" | "unknown";
  /** Confirmed duty ending time (ISO), only when the source explicitly supplies it. */
  closes?: string;
  /** Confirmed duty start (ISO), set only while that start is still ahead or explicitly provided. */
  opens?: string;
  /** Explicit shift boundaries when provided by source (never fabricated). */
  dutyStartsAt?: string;
  dutyEndsAt?: string;
  /** Set when the source gave no map point and the location was placed from the address. */
  locationEstimate?: "pharmacy" | "neighbourhood" | "district";
  allDay: boolean;
  /** Straight-line distance in km (only when coordinates are verified). */
  distance?: number;
  /** Real road distance in km from routing engine when available. */
  routeDistanceKm?: number;
  /** Estimated driving duration in minutes from routing engine when available. */
  routeDurationMin?: number;
  /** Clarifies whether distance is real road distance, straight-line fallback, or unknown. */
  distanceKind?: "road" | "straight-line" | "unknown";
  rating?: number;
  reviewCount?: number;
  price?: number;
  photo?: string;
  reviews?: { author: string; rating: number; text: string; date: string }[];
  source: string;
  sourceKind?: SourceKind;
  sourceUrl?: string;
  officialSourceUrl?: string;
  /** When our server fetched this record from upstream. */
  fetchedAt: string;
  /** When the upstream source says it updated this data (only if source provides it). */
  sourceUpdatedAt?: string;
  /** Last time this record passed freshness & schema validation. */
  verifiedAt?: string;
  /** Hard validity expiry timestamp (duty handover / shift end / cache deadline). */
  expiresAt?: string;
  freshnessUnconfirmed?: boolean;
  demo?: boolean;
  duty?: boolean;
  dutyDate?: string;
  /** Validation deadline for this record; never displayed as the pharmacy's opening hours. */
  verifiedUntil?: string;
  verification?:
    "official-duty" | "provider-duty" | "provider-hours" | "listed-only";
};

export type SearchParams = {
  lat: number;
  lng: number;
  radius: number;
  query: string;
  category: string;
  demo: boolean;
  city?: string;
  district?: string;
  scope?: "nearby" | "province";
};

export type PlacesResult = {
  places: Place[];
  fetchedAt: string;
  sourceUpdatedAt?: string;
  verifiedAt?: string;
  expiresAt?: string;
  freshnessUnconfirmed?: boolean;
  source: string;
  sourceKind?: SourceKind;
  officialSourceUrl?: string;
  cached?: boolean;
  partial?: boolean;
  warnings?: string[];
  coverage?: string;
  coverageStatus?: "supported" | "unsupported" | "official-empty";
  routingStatus?: "osrm" | "google" | "fallback-straight-line" | "skipped";
  neighborProvinces?: string[];
  integrity?: DataIntegrityReport;
};

export interface PlacesProvider {
  search(params: SearchParams): Promise<PlacesResult>;
}

export function hasVerifiedCoordinates<T extends Pick<Place, "lat" | "lng" | "coordinatesVerified">>(
  p: T,
): p is T & { lat: number; lng: number } {
  return (
    p.coordinatesVerified !== false &&
    typeof p.lat === "number" &&
    Number.isFinite(p.lat) &&
    p.lat >= 35 &&
    p.lat <= 43 &&
    typeof p.lng === "number" &&
    Number.isFinite(p.lng) &&
    p.lng >= 25 &&
    p.lng <= 45
  );
}

export function distanceKm(a: number, b: number, c: number, d: number) {
  const r = Math.PI / 180;
  const h =
    Math.sin(((c - a) * r) / 2) ** 2 +
    Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export const normalized = (x: string) =>
  x
    .toLocaleLowerCase("tr")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i");

const genericPharmacyTerms = new Set([
  "eczane",
  "eczanesi",
  "eczaneler",
  "eczaneleri",
  "eczanesini",
  "eczanesine",
  "eczanesinde",
  "eczanesinden",
  "eczaci",
  "nobetci",
  "nobet",
  "acik",
  "simdi",
  "bugun",
  "gece",
  "yakinimdaki",
  "yakinimda",
]);

export function parseQuery(query: string) {
  const text = normalized(query).replace(
    /\b(?:24\s*saat|7\s*\/\s*24|24\s*\/\s*7|su\s+an(?:da)?|en\s+yakin)\b/g,
    " ",
  );
  const terms = (text.match(/[\p{L}\p{N}]+/gu) || []).filter(
    (term) => !genericPharmacyTerms.has(term),
  );
  return { category: "Eczane" as const, allDay: false, terms };
}

export function isFreshDuty(place: Place, now: number) {
  if (place.category !== "Eczane" || place.duty !== true || !Number.isFinite(now)) {
    return false;
  }
  const deadline = place.verifiedUntil ? Date.parse(place.verifiedUntil) : NaN;
  if (!Number.isFinite(deadline) || deadline <= now) return false;
  if (place.expiresAt) {
    const exp = Date.parse(place.expiresAt);
    if (!Number.isFinite(exp) || exp <= now) return false;
  }
  if (place.dutyEndsAt) {
    const end = Date.parse(place.dutyEndsAt);
    if (Number.isFinite(end) && end <= now) return false;
  }
  return true;
}

/** Conflicting identities fail closed; exact duplicates never create repeated cards or pins. */
export function deduplicatePharmacies(places: Place[]): Place[] {
  const groups = new Map<string, Place[]>();
  const idGroups = new Map<string, Place[]>();
  const identity = (p: Place) =>
    normalized(p.name + "|" + p.address).replace(/[^\p{L}\p{N}|]/gu, "");
  for (const p of places) {
    const key = identity(p);
    groups.set(key, [...(groups.get(key) || []), p]);
    idGroups.set(p.id, [...(idGroups.get(p.id) || []), p]);
  }
  const conflictedIds = new Set(
    [...idGroups]
      .filter(([, rows]) => rows.some((p) => identity(p) !== identity(rows[0])))
      .map(([id]) => id),
  );
  const result: Place[] = [];
  for (const rows of groups.values()) {
    const located = rows.find((r) => hasVerifiedCoordinates(r));
    const first = located ?? rows[0];
    if (
      new Set(rows.map((p) => p.phone).filter(Boolean)).size > 1 ||
      rows.some(
        (p) =>
          conflictedIds.has(p.id) ||
          (hasVerifiedCoordinates(first) &&
            hasVerifiedCoordinates(p) &&
            distanceKm(first.lat, first.lng, p.lat, p.lng) > 0.1) ||
          first.dutyDate !== p.dutyDate,
      )
    ) {
      continue;
    }
    const verifiedUntil = rows
      .map((p) => p.verifiedUntil)
      .filter((value): value is string => Boolean(value))
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    const phone = first.phone ?? rows.find((p) => Boolean(p.phone))?.phone;
    result.push({ ...first, verifiedUntil, ...(phone ? { phone } : {}) });
  }
  return result;
}

export function parsePlacesResult(
  value: unknown,
  now = Date.now(),
): PlacesResult {
  if (!value || typeof value !== "object")
    throw new Error("Güncel listeye ulaşılamadı.");
  const data = value as PlacesResult;
  if (
    !Array.isArray(data.places) ||
    data.places.length > 1000 ||
    typeof data.source !== "string" ||
    typeof data.fetchedAt !== "string" ||
    !Number.isFinite(Date.parse(data.fetchedAt)) ||
    Date.parse(data.fetchedAt) > now + 60_000 ||
    data.places.some((p) => {
      if (
        !p ||
        typeof p.id !== "string" ||
        !p.id ||
        typeof p.name !== "string" ||
        !p.name.trim() ||
        typeof p.address !== "string" ||
        !p.address.trim() ||
        p.category !== "Eczane" ||
        p.duty !== true ||
        typeof p.source !== "string" ||
        typeof p.fetchedAt !== "string" ||
        !Number.isFinite(Date.parse(p.fetchedAt)) ||
        Date.parse(p.fetchedAt) > now + 60_000 ||
        !p.verifiedUntil ||
        !Number.isFinite(Date.parse(p.verifiedUntil))
      )
        return true;

      const unlocated = p.coordinatesVerified === false;
      if (unlocated) {
        if (p.lat !== undefined || p.lng !== undefined || p.distance !== undefined) return true;
      } else {
        if (
          typeof p.lat !== "number" ||
          !Number.isFinite(p.lat) ||
          p.lat < 35 ||
          p.lat > 43 ||
          typeof p.lng !== "number" ||
          !Number.isFinite(p.lng) ||
          p.lng < 25 ||
          p.lng > 45 ||
          typeof p.distance !== "number" ||
          !Number.isFinite(p.distance) ||
          p.distance < 0
        )
          return true;
      }

      if (
        p.phone !== undefined &&
        (typeof p.phone !== "string" ||
          !/^\+?[\d\s()-]{7,25}$/.test(p.phone) ||
          p.phone.replace(/\D/g, "").length < 7)
      )
        return true;
      if (p.hours !== undefined && typeof p.hours !== "string") return true;
      if (p.sourceUrl !== undefined && typeof p.sourceUrl !== "string") return true;
      return false;
    })
  )
    throw new Error("Güncel listeye ulaşılamadı.");
  const places = deduplicatePharmacies(data.places);
  return {
    ...data,
    places,
    ...(places.length < data.places.length ? { partial: true } : {}),
  };
}

type PlaceFilters = {
  category: Category;
  radius: number;
  onlyOpen: boolean;
  hasPhone: boolean;
  favoritesOnly: boolean;
  favorites: string[];
  query: string;
  now: number;
  district?: string;
  provinceOverview?: boolean;
};

export function sortPharmaciesByProximity(a: Place, b: Place): number {
  const aVerified = hasVerifiedCoordinates(a) && typeof a.distance === "number" && Number.isFinite(a.distance);
  const bVerified = hasVerifiedCoordinates(b) && typeof b.distance === "number" && Number.isFinite(b.distance);
  if (aVerified && !bVerified) return -1;
  if (!aVerified && bVerified) return 1;
  if (aVerified && bVerified) {
    // Prefer real road duration when available for both, else road distance, else straight-line distance.
    if (
      typeof a.routeDurationMin === "number" &&
      typeof b.routeDurationMin === "number" &&
      a.routeDurationMin !== b.routeDurationMin
    ) {
      return a.routeDurationMin - b.routeDurationMin;
    }
    const distDiff = (a.routeDistanceKm ?? a.distance!) - (b.routeDistanceKm ?? b.distance!);
    if (distDiff !== 0) return distDiff;
  }
  return a.name.localeCompare(b.name, "tr") || a.id.localeCompare(b.id);
}

export function filterPlaces(places: Place[], filters: PlaceFilters) {
  const parsed = parseQuery(filters.query);
  const targetDistrict = filters.district ? normalized(filters.district).trim() : "";

  let list = places.filter((p) => {
    if (p.category !== filters.category || !isFreshDuty(p, filters.now)) return false;
    if (filters.hasPhone && !p.phone) return false;
    if (filters.favoritesOnly && !filters.favorites.includes(p.id)) return false;

    if (p.coordinatesVerified === false) {
      if (filters.provinceOverview || !targetDistrict || targetDistrict === "merkez") return true;
      const pDist = p.district ? normalized(p.district).trim() : "";
      if (!pDist) return normalized(p.address).includes(targetDistrict);
      return pDist === targetDistrict || pDist.includes(targetDistrict) || targetDistrict.includes(pDist);
    }

    return (
      typeof p.distance === "number" &&
      Number.isFinite(p.distance) &&
      p.distance >= 0 &&
      p.distance <= filters.radius
    );
  });

  if (parsed.terms.length) {
    list = list.filter((p) => {
      const text = normalized([p.name, p.address, p.district ?? "", p.province ?? ""].join(" "));
      return parsed.terms.every((term) => text.includes(term));
    });
  }

  return deduplicatePharmacies(list).sort(sortPharmaciesByProximity);
}

export const safeUrl = (url?: string) => {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return ["https:", "http:"].includes(u.protocol) ? u.href : undefined;
  } catch {
    return undefined;
  }
};
