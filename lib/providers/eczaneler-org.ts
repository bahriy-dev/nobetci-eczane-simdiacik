import { z } from "zod";
import { readJsonResponse, requestSource, SourceFailure } from "../source-request";
import {
  distanceKm,
  normalized,
  type DataIntegrityReport,
  type Place,
  type PlacesResult,
  type SearchParams,
} from "../places";
import { getPharmacySource } from "../pharmacy-sources";
import { activeDutyDates, dutyListEnds, parseExplicitShiftRange, verifiedShiftStatus } from "../duty-day";
import { resolveProvince, validateCoordinateForProvince } from "../province-bounds";
import { cachedPharmacyPoint, getCachedPharmacyPointSync, type EstimatedPoint } from "../geocode";

export { activeDutyDates };

// Licensed Eczaneler.org v2 API. The key stays server-side (X-Api-Key) as the provider's terms require.
export const ECZANELER_API_URL = "https://api.eczaneler.org/api/v2";
export const ECZANELER_SOURCE = "Eczaneler.org";
const pageLimit = 50,
  maxPages = 40,
  cacheMs = 10 * 60_000;

const text = (maximum: number) => z.string().trim().max(maximum);
const pharmacyRow = z.object({
  id: z.number().int().positive(),
  city_id: z.number().int().optional(),
  name: text(200).min(1),
  phone: z.string().max(40).nullable().optional(),
  city: text(100).min(1),
  district: text(100).nullable().optional(),
  locality: text(200).nullable().optional(),
  address: text(1000).min(1),
  address_description: text(1000).nullable().optional(),
  sentry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  is_sentry: z.union([z.boolean(), z.literal(1), z.literal(0)]),
  workingHours: text(200).nullable().optional(),
  note: text(1000).nullable().optional(),
  coordinates: z.object({ lat: z.coerce.number(), lng: z.coerce.number() }).nullable().optional(),
});
const pageSchema = z.object({
  data: z.array(z.unknown()).max(pageLimit),
  pagination: z.object({ total_pages: z.number().int().nonnegative(), total: z.number().int().nonnegative() }).partial().optional(),
});

export function eczanelerApiKey() {
  return process.env.ECZANELER_API_KEY?.trim() || "";
}

function phoneNumber(value: unknown) {
  if (typeof value !== "string") return undefined;
  const digits = value.replace(/\D/g, "");
  if (/^0[2-5]\d{9}$/.test(digits)) return digits;
  if (/^[2-5]\d{9}$/.test(digits)) return "0" + digits;
  if (/^90[2-5]\d{9}$/.test(digits)) return "+" + digits;
  return undefined;
}

const dotted = (iso: string) => iso.split("-").reverse().join(".");

export function plateForCity(city: string) {
  return resolveProvince(city)?.id;
}

/** Validates one city's on-duty rows and converts them; unlocated rows remain in the list without map pins. */
export function parseEczanelerPharmacies(
  rows: unknown[],
  params: SearchParams,
  now = new Date(),
  estimates = new Map<string, EstimatedPoint>(),
): PlacesResult {
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(params.radius) || params.radius <= 0)
    throw new Error("Eczane arama konumu geçersiz.");

  const resolvedProv = resolveProvince(params.city);
  const provinceName = resolvedProv?.name ?? (params.city ?? "");
  const city = normalized(provinceName).trim();
  const dates = activeDutyDates(now);
  const fetchedAt = now.toISOString();
  const defaultDeadline = Math.min(now.getTime() + 300_000, dutyListEnds(dates.at(-1)!));
  const verifiedUntil = new Date(defaultDeadline).toISOString();
  const official = getPharmacySource(provinceName);

  const places: Place[] = [];
  const ids = new Set<number>();
  let cityRows = 0,
    currentRows = 0,
    schemaSkipped = 0,
    skippedDates = 0,
    missingPhone = 0,
    unlocatedCount = 0,
    geocodedCount = 0,
    invalidCoordCount = 0,
    duplicateCount = 0;

  for (const raw of rows) {
    const record = pharmacyRow.safeParse(raw);
    if (!record.success) {
      schemaSkipped++;
      continue;
    }
    const row = record.data;
    if (normalized(row.city).trim() !== city) {
      schemaSkipped++;
      continue;
    }
    cityRows++;
    if (row.is_sentry === false || row.is_sentry === 0 || !row.sentry_date || !dates.includes(row.sentry_date)) {
      skippedDates++;
      continue;
    }
    currentRows++;
    if (ids.has(row.id)) {
      duplicateCount++;
      continue;
    }
    ids.add(row.id);

    const id = "eo-" + row.id;
    const district = row.district?.trim() || undefined;
    const phone = phoneNumber(row.phone);
    if (!phone) missingPhone++;

    const { dutyStartsAt, dutyEndsAt } = parseExplicitShiftRange(row.workingHours, row.sentry_date);
    const status = verifiedShiftStatus(dutyStartsAt, dutyEndsAt, now.getTime());
    if (status === "closed") {
      skippedDates++;
      continue;
    }

    const rawLat = row.coordinates?.lat ?? NaN;
    const rawLng = row.coordinates?.lng ?? NaN;
    const coordCheck = validateCoordinateForProvince(rawLat, rawLng, provinceName);
    let finalLat: number | undefined;
    let finalLng: number | undefined;
    let locationEstimate: Place["locationEstimate"] | undefined;

    if (coordCheck.valid) {
      finalLat = rawLat;
      finalLng = rawLng;
    } else {
      if (row.coordinates) invalidCoordCount++;
      const estimate =
        estimates.get(id) ??
        getCachedPharmacyPointSync({
          name: row.name,
          address: row.address,
          province: provinceName,
          district,
        });
      if (estimate && validateCoordinateForProvince(estimate.lat, estimate.lng, provinceName).valid) {
        finalLat = estimate.lat;
        finalLng = estimate.lng;
        locationEstimate = estimate.precision;
        geocodedCount++;
      } else {
        unlocatedCount++;
      }
    }

    const coordinatesVerified = finalLat !== undefined && finalLng !== undefined;
    let distance: number | undefined;
    if (coordinatesVerified) {
      distance = distanceKm(params.lat, params.lng, finalLat!, finalLng!);
      if (distance > params.radius) continue;
    }

    const shiftCap = dutyEndsAt ? Date.parse(dutyEndsAt) : dutyListEnds(row.sentry_date);
    const rowVerifiedUntil = new Date(Math.min(now.getTime() + 300_000, shiftCap)).toISOString();

    const hours = [
      `Nöbet tarihi: ${dotted(row.sentry_date)}.`,
      row.workingHours ? `Kaynağın bildirdiği çalışma: ${row.workingHours}.` : "",
      row.address_description ? `Tarif: ${row.address_description}.` : "",
      "Gitmeden önce telefonla teyit et.",
    ]
      .filter(Boolean)
      .join(" ");

    places.push({
      id,
      name: row.name,
      category: "Eczane",
      ...(coordinatesVerified ? { lat: finalLat, lng: finalLng, distance, distanceKind: "straight-line" as const } : { distanceKind: "unknown" as const }),
      coordinatesVerified,
      ...(locationEstimate ? { locationEstimate } : {}),
      address: [
        row.address,
        district && !normalized(row.address).includes(normalized(district)) ? district : "",
        row.city,
      ]
        .filter(Boolean)
        .join(" · "),
      province: provinceName,
      ...(district ? { district } : {}),
      phone,
      status,
      allDay: false,
      duty: true,
      dutyDate: row.sentry_date,
      ...(dutyStartsAt ? { dutyStartsAt, ...(Date.parse(dutyStartsAt) > now.getTime() ? { opens: dutyStartsAt } : {}) } : {}),
      ...(dutyEndsAt ? { dutyEndsAt, closes: dutyEndsAt } : {}),
      verification: "provider-duty",
      verifiedUntil: rowVerifiedUntil,
      verifiedAt: fetchedAt,
      expiresAt: rowVerifiedUntil,
      distance: distance,
      hours,
      source: ECZANELER_SOURCE,
      sourceKind: "licensed-api",
      sourceUrl: official.url,
      officialSourceUrl: official.url,
      fetchedAt,
    });
  }

  if (cityRows && !currentRows) throw new Error("Nöbet verisinin tarihi güncel değil. Eski kayıtlar gösterilmedi.");
  const warnings: string[] = [];
  if (unlocatedCount) {
    warnings.push(
      `${unlocatedCount} nöbet kaydının harita konumu doğrulanamadığı için haritada gösterilmiyor ancak listede yer alıyor.`,
    );
  }
  if (schemaSkipped) warnings.push(`${schemaSkipped} bozuk kayıt işlenemedi.`);
  if (skippedDates) warnings.push(`${skippedDates} kayıt güncel nöbet tarihine ait olmadığı için gösterilmedi.`);
  if (missingPhone) warnings.push(`${missingPhone} nöbet kaydının telefon bilgisi doğrulanamadı.`);

  const integrity: DataIntegrityReport = {
    sourceCount: currentRows,
    ingestedCount: currentRows - duplicateCount,
    displayedCount: places.length,
    unlocatedCount,
    geocodedCount,
    invalidCoordCount,
    missingAddressCount: 0,
    missingPhoneCount: missingPhone,
    duplicateCount,
    expiredCount: skippedDates,
    lossCount: schemaSkipped,
    lossRate: currentRows > 0 ? Number((schemaSkipped / (currentRows + schemaSkipped)).toFixed(4)) : 0,
  };

  return {
    places: places.sort((a, b) => {
      if (a.coordinatesVerified !== false && b.coordinatesVerified === false) return -1;
      if (a.coordinatesVerified === false && b.coordinatesVerified !== false) return 1;
      if (a.distance !== undefined && b.distance !== undefined) return a.distance - b.distance;
      return a.name.localeCompare(b.name, "tr");
    }),
    source: ECZANELER_SOURCE,
    sourceKind: "licensed-api",
    officialSourceUrl: official.url,
    fetchedAt,
    verifiedAt: fetchedAt,
    expiresAt: verifiedUntil,
    coverage: `${ECZANELER_SOURCE} lisanslı nöbet verisi · Resmî liste: ${official.name}`,
    integrity,
    ...(warnings.length ? { partial: true, warnings } : {}),
  };
}

async function fetchPage(plate: number, page: number, key: string) {
  let response: Response;
  try {
    response = await requestSource(
      `${ECZANELER_API_URL}/pharmacies/sentry-city-list/${plate}/${page}?limit=${pageLimit}`,
      { headers: { Accept: "application/json", "X-Api-Key": key } },
      { provider: ECZANELER_SOURCE, province: String(plate), retries: 1 },
    );
  } catch (error) {
    if (error instanceof SourceFailure && error.status === 404) return { data: [] };
    throw error;
  }
  const parsed = pageSchema.safeParse(await readJsonResponse(response));
  if (!parsed.success) throw new SourceFailure("invalid-response");
  return parsed.data;
}

const cityCache = new Map<number, { rows: unknown[]; expires: number }>();
const inFlight = new Map<number, Promise<unknown[]>>();
async function cityRows(plate: number, key: string) {
  const cached = cityCache.get(plate);
  if (cached && cached.expires > Date.now()) return cached.rows;
  const pending = inFlight.get(plate);
  if (pending) return pending;
  const request = (async () => {
    const first = await fetchPage(plate, 1, key);
    const pages = Math.min(first.pagination?.total_pages ?? 1, maxPages);
    const rest = await Promise.all(
      Array.from({ length: Math.max(pages - 1, 0) }, (_, i) => fetchPage(plate, i + 2, key)),
    );
    const rows = [first, ...rest].flatMap((page) => page.data);
    cityCache.set(plate, { rows, expires: Date.now() + cacheMs });
    return rows;
  })().finally(() => inFlight.delete(plate));
  inFlight.set(plate, request);
  return request;
}

export async function searchEczanelerPharmacies(params: SearchParams): Promise<PlacesResult> {
  const key = eczanelerApiKey();
  if (!key) throw new Error("ECZANELER_API_KEY tanımlı değil.");
  const plate = plateForCity(params.city ?? "");
  if (!plate) throw new Error("İl tanınmadı.");
  const rows = await cityRows(plate, key);
  const resolved = resolveProvince(params.city);
  const initial = parseEczanelerPharmacies(rows, { ...params, radius: 2000 }, new Date());
  const estimates = new Map<string, EstimatedPoint>();
  const unlocated = initial.places.filter((p) => p.coordinatesVerified === false);
  if (unlocated.length && resolved) {
    const urgentUntil = Date.now() + 3_500;
    const lookups = unlocated.slice(0, 12).map((p) =>
      cachedPharmacyPoint({
        name: p.name,
        address: p.address,
        province: resolved.name,
        district: p.district,
        center: [resolved.center[0], resolved.center[1]],
        urgentUntil,
      })
        .then((point) => {
          if (point) estimates.set(p.id, point);
        })
        .catch(() => undefined),
    );
    await Promise.race([Promise.all(lookups), new Promise((resolve) => setTimeout(resolve, 3_500))]);
  }
  return parseEczanelerPharmacies(rows, params, new Date(), estimates);
}
