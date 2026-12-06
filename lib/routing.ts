import { hasVerifiedCoordinates, sortPharmaciesByProximity, type Place, type PlacesResult } from "./places";
import { logEvent, recordProviderCall } from "./logger";

export type RoutingStatus = "osrm" | "google" | "fallback-straight-line" | "skipped";

type RouteMatrixEntry = { distanceKm: number; durationMin: number };

const CACHE_TTL_MS = 10 * 60_000;
const MAX_CACHE_ENTRIES = 400;
const MAX_CANDIDATES = 8;
const TIMEOUT_MS = 2_500;
const COOLDOWN_MS = 120_000;

const cache = new Map<string, { rows: RouteMatrixEntry[]; provider: "osrm" | "google"; expires: number }>();
let circuitOpenUntil = 0;
let consecutiveFailures = 0;

let routingStats = {
  requests: 0,
  successes: 0,
  failures: 0,
  cacheHits: 0,
  totalLatencyMs: 0,
  lastProvider: "none" as string,
  lastError: undefined as string | undefined,
};

export function getRoutingHealth() {
  return {
    ...routingStats,
    avgLatencyMs: routingStats.requests > 0 ? Math.round(routingStats.totalLatencyMs / routingStats.requests) : 0,
    circuitOpen: Date.now() < circuitOpenUntil,
    enabled: process.env.ROUTING_DISABLED !== "1",
  };
}

export function resetRoutingForTests() {
  cache.clear();
  circuitOpenUntil = 0;
  consecutiveFailures = 0;
  routingStats = {
    requests: 0,
    successes: 0,
    failures: 0,
    cacheHits: 0,
    totalLatencyMs: 0,
    lastProvider: "none",
    lastError: undefined,
  };
}

async function queryOsrmTable(
  origin: [number, number],
  destinations: [number, number][],
): Promise<RouteMatrixEntry[]> {
  const base = (process.env.OSRM_BASE_URL || "https://router.project-osrm.org").replace(/\/$/, "");
  const coords = [
    `${origin[1].toFixed(5)},${origin[0].toFixed(5)}`,
    ...destinations.map(([lat, lng]) => `${lng.toFixed(5)},${lat.toFixed(5)}`),
  ].join(";");
  const url = `${base}/table/v1/driving/${coords}?sources=0&annotations=distance,duration`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "SimdiAcik/1.0 (+https://simdiacik.com)" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
  const body = (await res.json()) as {
    code?: string;
    distances?: (number | null)[][];
    durations?: (number | null)[][];
  };
  if (body?.code !== "Ok" || !Array.isArray(body.distances?.[0]) || !Array.isArray(body.durations?.[0])) {
    throw new Error("OSRM invalid table response");
  }
  const dists = body.distances[0];
  const durs = body.durations[0];
  // Index 0 is origin->origin; destinations start at index 1.
  return destinations.map((_, idx) => {
    const m = dists[idx + 1];
    const s = durs[idx + 1];
    if (typeof m !== "number" || !Number.isFinite(m) || typeof s !== "number" || !Number.isFinite(s)) {
      return { distanceKm: NaN, durationMin: NaN };
    }
    return {
      distanceKm: Number((m / 1000).toFixed(2)),
      durationMin: Math.max(1, Math.round(s / 60)),
    };
  });
}

async function queryGoogleRoutesMatrix(
  origin: [number, number],
  destinations: [number, number][],
  apiKey: string,
): Promise<RouteMatrixEntry[]> {
  const res = await fetch("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": "originIndex,destinationIndex,duration,distanceMeters,condition",
    },
    body: JSON.stringify({
      origins: [{ waypoint: { location: { latLng: { latitude: origin[0], longitude: origin[1] } } } }],
      destinations: destinations.map(([latitude, longitude]) => ({
        waypoint: { location: { latLng: { latitude, longitude } } },
      })),
      travelMode: "DRIVE",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Google Routes HTTP ${res.status}`);
  const rows = (await res.json()) as Array<{
    destinationIndex?: number;
    distanceMeters?: number;
    duration?: string;
    condition?: string;
  }>;
  if (!Array.isArray(rows)) throw new Error("Google Routes invalid response");
  const out: RouteMatrixEntry[] = destinations.map(() => ({ distanceKm: NaN, durationMin: NaN }));
  for (const row of rows) {
    const i = row.destinationIndex;
    if (typeof i !== "number" || i < 0 || i >= out.length || row.condition !== "ROUTE_EXISTS") continue;
    const distM = row.distanceMeters ?? NaN;
    const sec = Number(String(row.duration ?? "").replace(/s$/i, ""));
    if (Number.isFinite(distM) && Number.isFinite(sec)) {
      out[i] = {
        distanceKm: Number((distM / 1000).toFixed(2)),
        durationMin: Math.max(1, Math.round(sec / 60)),
      };
    }
  }
  return out;
}

/**
 * Enriches the top N straight-line candidates with real road distance and travel duration.
 * Never invents driving distance when the routing backend is disabled or fails; labels straight-line explicitly.
 */
export async function enrichWithRoadRouting(
  places: Place[],
  origin: [number, number],
  options: { skip?: boolean; forceInTest?: boolean } = {},
): Promise<{ places: Place[]; routingStatus: RoutingStatus }> {
  const located = places.filter(hasVerifiedCoordinates);
  if (
    options.skip ||
    !located.length ||
    process.env.ROUTING_DISABLED === "1" ||
    (process.env.NODE_ENV === "test" && !options.forceInTest)
  ) {
    return {
      places: places.map((p) => ({
        ...p,
        distanceKind: hasVerifiedCoordinates(p) ? "straight-line" : "unknown",
      })),
      routingStatus: options.skip || !located.length ? "skipped" : "fallback-straight-line",
    };
  }

  const candidates = ([...located] as (Place & { lat: number; lng: number })[])
    .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity))
    .slice(0, MAX_CANDIDATES);

  const key = `${origin[0].toFixed(3)},${origin[1].toFixed(3)}|${candidates
    .map((c) => `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`)
    .join(";")}`;

  const now = Date.now();
  const cached = cache.get(key);
  if (cached && cached.expires > now) {
    routingStats.cacheHits += 1;
    return applyMatrix(places, candidates, cached.rows, cached.provider);
  }

  if (now < circuitOpenUntil) {
    return {
      places: places.map((p) => ({
        ...p,
        distanceKind: hasVerifiedCoordinates(p) ? "straight-line" : "unknown",
      })),
      routingStatus: "fallback-straight-line",
    };
  }

  const googleKey = process.env.GOOGLE_ROUTES_API_KEY?.trim();
  const dests = candidates.map((c) => [c.lat, c.lng] as [number, number]);
  const t0 = Date.now();
  routingStats.requests += 1;

  try {
    const provider: "osrm" | "google" = googleKey ? "google" : "osrm";
    const rows = googleKey
      ? await queryGoogleRoutesMatrix(origin, dests, googleKey)
      : await queryOsrmTable(origin, dests);
    const elapsed = Date.now() - t0;
    routingStats.successes += 1;
    routingStats.totalLatencyMs += elapsed;
    routingStats.lastProvider = provider;
    routingStats.lastError = undefined;
    consecutiveFailures = 0;
    recordProviderCall(`routing:${provider}`, { ok: true, durationMs: elapsed });

    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, { rows, provider, expires: Date.now() + CACHE_TTL_MS });

    return applyMatrix(places, candidates, rows, provider);
  } catch (error) {
    const elapsed = Date.now() - t0;
    routingStats.failures += 1;
    routingStats.totalLatencyMs += elapsed;
    routingStats.lastError = error instanceof Error ? error.message : String(error);
    consecutiveFailures += 1;
    if (consecutiveFailures >= 2) {
      circuitOpenUntil = Date.now() + COOLDOWN_MS;
    }
    recordProviderCall("routing", {
      ok: false,
      durationMs: elapsed,
      errorKind: "upstream",
      circuitState: Date.now() < circuitOpenUntil ? "open" : "closed",
    });
    logEvent("warn", "routing_fallback_straight_line", {
      provider: googleKey ? "google-routes" : "osrm",
      durationMs: elapsed,
      detail: routingStats.lastError,
    });
    return {
      places: places.map((p) => ({
        ...p,
        distanceKind: hasVerifiedCoordinates(p) ? "straight-line" : "unknown",
      })),
      routingStatus: "fallback-straight-line",
    };
  }
}

function applyMatrix(
  allPlaces: Place[],
  candidates: Place[],
  rows: RouteMatrixEntry[],
  provider: PlacesResult["routingStatus"],
): { places: Place[]; routingStatus: RoutingStatus } {
  const byId = new Map<string, RouteMatrixEntry>();
  candidates.forEach((c, idx) => {
    const r = rows[idx];
    if (r && Number.isFinite(r.distanceKm) && Number.isFinite(r.durationMin)) {
      byId.set(c.id, r);
    }
  });

  const updated = allPlaces
    .map((p) => {
      if (!hasVerifiedCoordinates(p)) {
        return { ...p, distanceKind: "unknown" as const };
      }
      const route = byId.get(p.id);
      if (route) {
        return {
          ...p,
          routeDistanceKm: route.distanceKm,
          routeDurationMin: route.durationMin,
          distanceKind: "road" as const,
        };
      }
      return { ...p, distanceKind: "straight-line" as const };
    })
    .sort(sortPharmaciesByProximity);

  return { places: updated, routingStatus: byId.size > 0 ? provider ?? "osrm" : "fallback-straight-line" };
}
