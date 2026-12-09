import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { distanceKm, normalized } from "./places";
import { nominatimSearch, NOMINATIM_USER_AGENT } from "./nominatim";
import { validateCoordinateForProvince } from "./province-bounds";

/**
 * Locates a duty pharmacy whose source lists only an address or lacks verified coordinates.
 * Primary: OpenStreetMap Nominatim (strict 1 req/s queue).
 * Secondary fallback: Photon (Komoot OSM geocoder), strictly validated against Turkey + province bounds.
 * Results are cached both in memory and on disk so server restarts do not re-geocode known addresses.
 */
export type EstimatedPoint = {
  lat: number;
  lng: number;
  precision: "pharmacy" | "neighbourhood" | "district";
  provider?: "nominatim" | "photon";
};

export type PharmacyAddress = {
  name: string;
  address: string;
  province: string;
  district?: string;
  center: [number, number];
  urgentUntil?: number;
};

type Hit = { lat: number; lng: number; kind: string; text: string; area: string };
const okNumber = (value: unknown) => typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value);

function hits(raw: unknown[], province: string): Hit[] {
  const wanted = normalized(province).trim();
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const address = (row.address && typeof row.address === "object" ? row.address : {}) as Record<string, unknown>;
    const text = typeof row.display_name === "string" ? row.display_name : "";
    if (!okNumber(row.lat) || !okNumber(row.lon)) return [];
    const lat = Number(row.lat);
    const lng = Number(row.lon);
    if (!validateCoordinateForProvince(lat, lng, province).valid) return [];
    const region = normalized(String(address.province ?? address.state ?? "")).trim();
    if (region !== wanted && !normalized(text).includes(wanted)) return [];
    const area = [address.town, address.county, address.city_district, address.district, address.city]
      .filter(Boolean)
      .map(String)
      .join(" ");
    return [{ lat, lng, kind: `${row.class}/${row.type}`, text, area }];
  });
}

const words = (value: string) =>
  normalized(value).replace(/[^\p{L}\d ]/gu, " ").replace(/\s+/g, " ").trim();
const directions = new Set([
  "karsisi", "karsi", "yani", "arkasi", "civari", "uzeri", "ilerisi", "alti", "bitisigi",
  "hastanesi", "acil", "devlet", "girisi", "sitesi", "no", "ve",
]);
const kinds: [RegExp, string][] = [
  [/^(?:cad(?:desi)?|cd)$/, "Caddesi"],
  [/^(?:sok(?:ak|agi)?|sk)$/, "Sokak"],
  [/^(?:bulv(?:ari)?|blv)$/, "Bulvarı"],
];

export function addressParts(address: string) {
  const tokens = words(address.replace(/[.,/:]/g, " ")).split(" ").filter(Boolean);
  let neighbourhood: string | undefined;
  const streets: string[] = [];
  const isMah = (token: string) => /^(?:mah(?:allesi)?|mh)$/.test(token);
  const kindOf = (token: string) => kinds.find(([pattern]) => pattern.test(token))?.[1];
  const nameBefore = (index: number) => {
    const name: string[] = [];
    for (let i = index - 1; i >= 0 && name.length < 3; i--) {
      const word = tokens[i];
      if (directions.has(word) || /\d/.test(word) || isMah(word) || kindOf(word)) break;
      name.unshift(word);
    }
    return name.join(" ");
  };
  tokens.forEach((token, index) => {
    if (isMah(token) && !neighbourhood) neighbourhood = nameBefore(index) || undefined;
    const kind = kindOf(token), name = kind ? nameBefore(index) : "";
    if (kind && name.length > 2) streets.push(`${name} ${kind.toLocaleLowerCase("tr-TR")}`);
  });
  return { neighbourhood, streets };
}

const nearCentre = (hit: Hit, request: PharmacyAddress) =>
  request.district && normalized(request.district) !== "merkez"
    ? words(`${hit.area} ${hit.text}`).includes(words(request.district))
    : distanceKm(request.center[0], request.center[1], hit.lat, hit.lng) <= 25;

async function photonFallback(request: PharmacyAddress): Promise<EstimatedPoint | undefined> {
  if (process.env.PHOTON_DISABLED === "1" || process.env.NODE_ENV === "test") return undefined;
  const { neighbourhood, streets } = addressParts(request.address);
  const title = request.name
    .toLocaleLowerCase("tr-TR")
    .replace(/(^|\s)\p{L}/gu, (c) => c.toLocaleUpperCase("tr-TR"));
  const area = request.district && normalized(request.district) !== "merkez" ? `${request.district}, ` : "";
  const queries = [
    `${title}, ${area}${request.province}`,
    ...(streets[0] ? [`${streets[0]}, ${area}${request.province}`] : []),
    ...(neighbourhood ? [`${neighbourhood} Mahallesi, ${area}${request.province}`] : []),
  ];

  for (const q of queries) {
    try {
      const url = new URL("https://photon.komoot.io/api/");
      url.searchParams.set("q", q);
      url.searchParams.set("limit", "5");
      url.searchParams.set("lat", String(request.center[0]));
      url.searchParams.set("lon", String(request.center[1]));
      const res = await fetch(url, {
        headers: { "User-Agent": NOMINATIM_USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(3_500),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const body = (await res.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: Record<string, unknown>;
        }>;
      };
      if (!Array.isArray(body?.features)) continue;
      const wantedProvince = normalized(request.province).trim();
      for (const f of body.features) {
        const coords = f.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const [lng, lat] = coords;
        if (!validateCoordinateForProvince(lat, lng, request.province).valid) continue;
        const props = f.properties ?? {};
        const state = normalized(String(props.state ?? props.county ?? props.city ?? "")).trim();
        const combined = words([props.name, props.street, props.district, props.city, props.county, props.state].filter(Boolean).map(String).join(" "));
        if (state !== wantedProvince && !combined.includes(wantedProvince)) continue;
        if (request.district && normalized(request.district) !== "merkez") {
          if (!combined.includes(words(request.district))) continue;
        }
        const osmVal = String(props.osm_value ?? "");
        const osmKey = String(props.osm_key ?? "");
        if (osmVal === "pharmacy" && combined.includes(words(title.replace(/\s+eczanesi$/i, "")))) {
          return { lat, lng, precision: "pharmacy", provider: "photon" };
        }
        if ((osmKey === "highway" || osmKey === "place") && (neighbourhood ? combined.includes(neighbourhood) : true)) {
          return { lat, lng, precision: "neighbourhood", provider: "photon" };
        }
      }
    } catch {
      // Photon fallback is best-effort; never breaks primary flow.
    }
  }
  return undefined;
}

export async function estimatePharmacyPoint(request: PharmacyAddress): Promise<EstimatedPoint | undefined> {
  const { neighbourhood, streets } = addressParts(request.address);
  const title = request.name
    .toLocaleLowerCase("tr-TR")
    .replace(/(^|\s)\p{L}/gu, (c) => c.toLocaleUpperCase("tr-TR"));
  const inDistrict =
    request.district && normalized(request.district) !== "merkez" ? `${request.district}, ` : "";
  const named = hits(
    await nominatimSearch({ q: `${title}, ${inDistrict}${request.province}`, limit: "5" }, request.urgentUntil),
    request.province,
  );
  const streetNames = streets
    .map((street) => street.split(" ").at(-2)!)
    .filter((word) => word.length > 2);
  const agrees = (hit: Hit) => {
    const place = words(hit.text);
    return (
      (neighbourhood !== undefined && place.includes(neighbourhood)) ||
      streetNames.some((street) => place.includes(street))
    );
  };
  const pharmacies = named.filter((hit) => hit.kind === "amenity/pharmacy" && nearCentre(hit, request));
  const pharmacy =
    pharmacies.find(agrees) ??
    (!neighbourhood && !streets.length && pharmacies.length === 1 && words(pharmacies[0].text).startsWith(words(title))
      ? pharmacies[0]
      : undefined);
  if (pharmacy) return { lat: pharmacy.lat, lng: pharmacy.lng, precision: "pharmacy" };

  if (!neighbourhood) {
    if (!streets[0]) {
      const town = await districtCentre(request);
      return town ?? photonFallback(request);
    }
    const road = hits(
      await nominatimSearch({ q: `${streets[0]}, ${request.province}`, limit: "3" }, request.urgentUntil),
      request.province,
    ).filter((hit) => hit.kind.startsWith("highway/") && nearCentre(hit, request));
    if (road.length === 1) return { lat: road[0].lat, lng: road[0].lng, precision: "neighbourhood" };
    return photonFallback(request);
  }

  const area = request.district && normalized(request.district) !== "merkez" ? request.district + ", " : "";
  const lookup = async (suffix: string) =>
    hits(
      await nominatimSearch({ q: `${neighbourhood} ${suffix}, ${area}${request.province}`, limit: "5" }, request.urgentUntil),
      request.province,
    ).filter((hit) => words(hit.text).includes(`${neighbourhood} mahalle`) && nearCentre(hit, request));

  let places = await lookup("Mahallesi");
  if (!places.length) places = await lookup("Mahalle");
  if (!places.length || places.some((hit) => distanceKm(hit.lat, hit.lng, places[0].lat, places[0].lng) > 1.5)) {
    return photonFallback(request);
  }
  return { lat: places[0].lat, lng: places[0].lng, precision: "neighbourhood" };
}

/** A district town's own point, only for a source that names nothing finer than the district. */
async function districtCentre(request: PharmacyAddress): Promise<EstimatedPoint | undefined> {
  if (!request.district || normalized(request.district) === "merkez") return undefined;
  const town = hits(
    await nominatimSearch({ q: `${request.district}, ${request.province}`, limit: "3" }, request.urgentUntil),
    request.province,
  ).find((hit) => hit.kind === "boundary/administrative" && words(hit.text).startsWith(words(request.district!)));
  return town ? { lat: town.lat, lng: town.lng, precision: "district" } : undefined;
}

const foundTtlMs = 7 * 86_400_000;
const missedTtlMs = 86_400_000;
const cache = new Map<string, { point?: EstimatedPoint; expires: number }>();
const pending = new Map<string, Promise<EstimatedPoint | undefined>>();

const geocodeStats = { attempts: 0, cacheHits: 0, hits: 0, misses: 0 };
export function getGeocodeStats() {
  return {
    ...geocodeStats,
    cacheEntries: cache.size,
    successRate: geocodeStats.attempts > 0 ? Number((geocodeStats.hits / geocodeStats.attempts).toFixed(4)) : null,
  };
}

const geocodeCacheDir = () => process.env.GEOCODE_CACHE_DIR || join(process.cwd(), ".cache", "geocode");
const geocodeCacheFile = () => join(geocodeCacheDir(), "points.json");
let diskLoaded = false;
let flushTimer: ReturnType<typeof setTimeout> | undefined;

async function ensureDiskLoaded() {
  if (diskLoaded || process.env.NODE_ENV === "test") {
    diskLoaded = true;
    return;
  }
  diskLoaded = true;
  try {
    const raw = JSON.parse(await readFile(geocodeCacheFile(), "utf8")) as Record<
      string,
      { point?: EstimatedPoint; expires: number }
    >;
    const now = Date.now();
    for (const [k, v] of Object.entries(raw)) {
      if (v && typeof v.expires === "number" && v.expires > now && cache.size < 4000) {
        cache.set(k, v);
      }
    }
  } catch {
    // No disk cache yet.
  }
}

function scheduleDiskFlush() {
  if (process.env.NODE_ENV === "test" || flushTimer) return;
  flushTimer = setTimeout(async () => {
    flushTimer = undefined;
    try {
      await mkdir(geocodeCacheDir(), { recursive: true, mode: 0o700 });
      const entries = Object.fromEntries([...cache.entries()].slice(-4000));
      const file = geocodeCacheFile();
      const tmp = `${file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(entries), { mode: 0o600 });
      await rename(tmp, file);
    } catch {
      // Cache persistence is best-effort.
    }
  }, 1500);
  flushTimer.unref?.();
}

export function geocodeCacheKey(request: Pick<PharmacyAddress, "province" | "district" | "name" | "address">) {
  return [request.province, request.district ?? "", request.name, request.address]
    .map((v) => normalized(v))
    .join("|");
}

export function getCachedPharmacyPointSync(
  request: Pick<PharmacyAddress, "province" | "district" | "name" | "address">,
): EstimatedPoint | undefined {
  const hit = cache.get(geocodeCacheKey(request));
  return hit && hit.expires > Date.now() ? hit.point : undefined;
}

export async function cachedPharmacyPoint(request: PharmacyAddress) {
  await ensureDiskLoaded();
  const key = geocodeCacheKey(request);
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) {
    geocodeStats.cacheHits += 1;
    return hit.point;
  }
  const running = pending.get(key);
  if (running) return running;
  geocodeStats.attempts += 1;
  const lookup = estimatePharmacyPoint(request)
    .then((point) => {
      if (point) geocodeStats.hits += 1;
      else geocodeStats.misses += 1;
      if (cache.size >= 4000) cache.delete(cache.keys().next().value!);
      cache.set(key, { point, expires: Date.now() + (point ? foundTtlMs : missedTtlMs) });
      scheduleDiskFlush();
      return point;
    })
    .catch((err) => {
      geocodeStats.misses += 1;
      throw err;
    })
    .finally(() => pending.delete(key));
  pending.set(key, lookup);
  return lookup;
}
