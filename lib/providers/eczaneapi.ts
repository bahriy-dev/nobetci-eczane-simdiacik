import { z } from "zod";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
import { activeDutyDates, dutyListEnds, parseExplicitShiftRange, turkeyDay, verifiedShiftStatus } from "../duty-day";
import { resolveProvince, validateCoordinateForProvince } from "../province-bounds";
import { cachedPharmacyPoint, getCachedPharmacyPointSync, type EstimatedPoint } from "../geocode";

/**
 * EczaneAPI (eczaneapi.com), a third-party on-duty pharmacy API with a free plan. Used only where no
 * official source can be read (closed or refusing this server). The key stays on the server
 * (X-API-Key). One request returns yesterday, today and tomorrow for a province, so each province is
 * asked at most once per day: the provider refreshes its data at 00:00, the cache turns over at 00:30.
 */
export const ECZANEAPI_URL = "https://eczaneapi.com/api/v1/pharmacies/on-duty";
export const ECZANEAPI_SOURCE = "EczaneAPI";
export function eczaneApiKey() {
  return process.env.ECZANEAPI_KEY?.trim() || "";
}

const text = (max: number) => z.string().trim().max(max);
const coordinate = z.unknown().transform((value) => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  return Number.isFinite(n) ? n : null;
});
const pharmacyRow = z.object({
  id: z.union([z.string().max(80), z.number()]),
  name: text(200).min(1),
  address: text(1000).nullable().optional(),
  phone: text(40).nullable().optional(),
  phone2: text(40).nullable().optional(),
  location: z.object({ latitude: coordinate, longitude: coordinate }).nullable().optional(),
  city: z.object({ name: text(100).optional(), slug: text(100).optional() }).nullable().optional(),
  district: z.object({ name: text(100).optional() }).nullable().optional(),
  duty: z.object({
    date: z.string().max(40),
    startTime: text(40).nullable().optional(),
    endTime: text(40).nullable().optional(),
    hours: text(120).nullable().optional(),
  }),
});
const day = z.object({
  date: z.string().optional(),
  updatedAt: z.string().optional(),
  pharmacies: z.array(z.unknown()).max(3000),
});
const payload = z.object({
  success: z.literal(true),
  data: z.union([day, z.array(day).max(7)]),
  meta: z.object({ timestamp: z.string().optional(), updatedAt: z.string().optional() }).partial().optional(),
});

function phoneNumber(value?: string | null) {
  const digits = (value ?? "").replace(/\D/g, "");
  if (/^0[2-5]\d{9}$/.test(digits)) return digits;
  if (/^[2-5]\d{9}$/.test(digits)) return "0" + digits;
  if (/^90[2-5]\d{9}$/.test(digits)) return "+" + digits;
  return undefined;
}

function isoIfValid(value?: string): string | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

/** Keeps only the running duty day (yesterday's list until the 09:00 handover) of the requested province. */
export function parseEczaneApi(
  raw: unknown,
  params: SearchParams,
  now = new Date(),
  estimates = new Map<string, EstimatedPoint>(),
): PlacesResult {
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(params.radius) || params.radius <= 0)
    throw new Error("Eczane arama konumu geçersiz.");
  const parsed = payload.safeParse(raw);
  if (!parsed.success) throw new SourceFailure("invalid-response");

  const resolvedProv = resolveProvince(params.city);
  const provinceName = resolvedProv?.name ?? (params.city ?? "");
  const city = normalized(provinceName).trim();
  const running = activeDutyDates(now).at(-1)!;
  const official = getPharmacySource(provinceName);
  const fetchedAt = now.toISOString();
  const expiresAtMs = Math.min(now.getTime() + 300_000, dutyListEnds(running));
  const verifiedUntil = new Date(expiresAtMs).toISOString();
  const days = Array.isArray(parsed.data.data) ? parsed.data.data : [parsed.data.data];
  const sourceUpdatedAt =
    isoIfValid(parsed.data.meta?.updatedAt) ??
    isoIfValid(days.find((d) => d.date?.slice(0, 10) === running)?.updatedAt);

  const places: Place[] = [];
  const ids = new Set<string>();
  let cityRows = 0,
    currentRows = 0,
    schemaSkipped = 0,
    unlocatedCount = 0,
    geocodedCount = 0,
    invalidCoordCount = 0,
    missingAddress = 0,
    missingPhone = 0,
    duplicateCount = 0,
    expiredCount = 0;

  for (const item of days.flatMap((entry) => entry.pharmacies)) {
    const record = pharmacyRow.safeParse(item);
    if (!record.success) {
      schemaSkipped++;
      continue;
    }
    const row = record.data;
    const rowCity = normalized(row.city?.slug ?? row.city?.name ?? "").replace(/[^a-z]/g, "");
    if (rowCity && rowCity !== city.replace(/[^a-z]/g, "")) continue;
    cityRows++;
    if (row.duty.date.slice(0, 10) !== running) {
      expiredCount++;
      continue;
    }
    currentRows++;

    const id = "eapi-" + row.id;
    if (ids.has(id)) {
      duplicateCount++;
      continue;
    }
    ids.add(id);

    const district = row.district?.name?.trim() || undefined;
    const rawAddress = row.address?.trim();
    if (!rawAddress) missingAddress++;
    const fullAddress = rawAddress
      ? district && !normalized(rawAddress).includes(normalized(district))
        ? `${rawAddress} · ${district}`
        : rawAddress
      : `${district ? district + " · " : ""}adres paylaşılmamış, telefonla sor`;
    const phone = phoneNumber(row.phone) ?? phoneNumber(row.phone2);
    if (!phone) missingPhone++;

    const rawHours =
      row.duty.hours ??
      (row.duty.startTime && row.duty.endTime ? `${row.duty.startTime} - ${row.duty.endTime}` : undefined);
    const { dutyStartsAt, dutyEndsAt } = parseExplicitShiftRange(rawHours, running);
    const status = verifiedShiftStatus(dutyStartsAt, dutyEndsAt, now.getTime());
    if (status === "closed") {
      expiredCount++;
      continue;
    }

    const rawLat = row.location?.latitude ?? NaN;
    const rawLng = row.location?.longitude ?? NaN;
    const sourceCoordCheck = validateCoordinateForProvince(rawLat, rawLng, provinceName);
    let finalLat: number | undefined;
    let finalLng: number | undefined;
    let locationEstimate: Place["locationEstimate"] | undefined;

    if (sourceCoordCheck.valid) {
      finalLat = rawLat;
      finalLng = rawLng;
    } else {
      if (row.location?.latitude !== null && row.location?.latitude !== undefined) {
        invalidCoordCount++;
      }
      const estimate =
        estimates.get(id) ??
        (rawAddress && resolvedProv
          ? getCachedPharmacyPointSync({
              name: row.name,
              address: rawAddress,
              province: provinceName,
              district,
            })
          : undefined);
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

    const rowVerifiedUntil = dutyEndsAt
      ? new Date(Math.min(expiresAtMs, Date.parse(dutyEndsAt))).toISOString()
      : verifiedUntil;

    places.push({
      id,
      name: row.name,
      category: "Eczane",
      ...(coordinatesVerified ? { lat: finalLat, lng: finalLng, distance, distanceKind: "straight-line" as const } : { distanceKind: "unknown" as const }),
      coordinatesVerified,
      ...(locationEstimate ? { locationEstimate } : {}),
      address: fullAddress,
      province: provinceName,
      ...(district ? { district } : {}),
      phone,
      status,
      allDay: false,
      duty: true,
      dutyDate: running,
      ...(dutyStartsAt ? { dutyStartsAt, ...(Date.parse(dutyStartsAt) > now.getTime() ? { opens: dutyStartsAt } : {}) } : {}),
      ...(dutyEndsAt ? { dutyEndsAt, closes: dutyEndsAt } : {}),
      verification: "provider-duty",
      verifiedUntil: rowVerifiedUntil,
      verifiedAt: fetchedAt,
      expiresAt: rowVerifiedUntil,
      ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
      hours: rawHours
        ? `Kaynağın bildirdiği nöbet saati: ${rawHours}. Gitmeden önce telefonla teyit et.`
        : "Nöbet günü kaynakta belirtilmiştir; başlangıç ve bitiş saati verilmiyor. Gitmeden önce telefonla teyit et.",
      source: ECZANEAPI_SOURCE,
      sourceKind: "third-party-api",
      sourceUrl: official.url,
      officialSourceUrl: official.url,
      fetchedAt,
    });
  }

  if (cityRows && !currentRows) throw new Error("EczaneAPI listesinin tarihi güncel değil. Eski kayıtlar gösterilmedi.");
  if (!currentRows) throw new Error("EczaneAPI bu il için nöbet kaydı döndürmedi.");

  const warnings: string[] = [];
  if (unlocatedCount) {
    warnings.push(
      `${unlocatedCount} nöbet kaydının harita konumu doğrulanamadığı için haritada gösterilmiyor ancak listede yer alıyor.`,
    );
  }
  if (geocodedCount) {
    warnings.push(`${geocodedCount} kaydın harita konumu adresinden doğrulandı.`);
  }
  if (schemaSkipped) warnings.push(`${schemaSkipped} bozuk kayıt işlenemedi.`);
  if (missingAddress) warnings.push(`${missingAddress} kaydın adresi kaynakta paylaşılmamış; gitmeden önce telefonla sor.`);
  if (missingPhone) warnings.push(`${missingPhone} nöbet kaydının telefon bilgisi doğrulanamadı.`);

  const integrity: DataIntegrityReport = {
    sourceCount: currentRows,
    ingestedCount: currentRows - duplicateCount,
    displayedCount: places.length,
    unlocatedCount,
    geocodedCount,
    invalidCoordCount,
    missingAddressCount: missingAddress,
    missingPhoneCount: missingPhone,
    duplicateCount,
    expiredCount,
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
    source: ECZANEAPI_SOURCE,
    sourceKind: "third-party-api",
    officialSourceUrl: official.url,
    fetchedAt,
    ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
    verifiedAt: fetchedAt,
    expiresAt: verifiedUntil,
    coverage: `${ECZANEAPI_SOURCE} üçüncü taraf nöbet verisi · Resmî liste: ${official.name}`,
    integrity,
    ...(warnings.length ? { partial: true, warnings } : {}),
  };
}

const turnover = (time: number) => turkeyDay(time - 30 * 60_000);
const cacheDir = () => process.env.ECZANEAPI_CACHE_DIR || join(process.cwd(), ".cache", "eczaneapi");
const cache = new Map<string, { rows: unknown; day: string }>();
const pending = new Map<string, Promise<unknown>>();
const failedUntil = new Map<string, number>();
const retryAfterFailureMs = 30 * 60_000;
const cacheFile = (slug: string) => join(cacheDir(), `${slug}.json`);

async function readStored(slug: string, day: string) {
  try {
    const stored = JSON.parse(await readFile(cacheFile(slug), "utf8")) as { rows?: unknown; day?: string };
    return stored.day === day && stored.rows !== undefined ? stored.rows : undefined;
  } catch {
    return undefined;
  }
}

async function storeRows(slug: string, day: string, rows: unknown) {
  const file = cacheFile(slug),
    temporary = `${file}.${process.pid}.tmp`;
  try {
    await mkdir(cacheDir(), { recursive: true, mode: 0o700 });
    await writeFile(temporary, JSON.stringify({ day, rows }), { mode: 0o600, flag: "wx" });
    await rename(temporary, file);
  } catch {
    /* The cache only saves quota; the answer is still served without it. */
  }
}

async function provinceRows(slug: string, key: string) {
  const day = turnover(Date.now()),
    hit = cache.get(slug);
  if (hit && hit.day === day) return hit.rows;
  const running = pending.get(slug);
  if (running) return running;
  const request = (async () => {
    const stored = await readStored(slug, day);
    if (stored !== undefined) {
      cache.set(slug, { rows: stored, day });
      return stored;
    }
    if ((failedUntil.get(slug) ?? 0) > Date.now()) throw new SourceFailure("rate-limited");
    try {
      const res = await requestSource(
        `${ECZANEAPI_URL}?${new URLSearchParams({ city: slug })}`,
        { headers: { Accept: "application/json", "X-API-Key": key } },
        { provider: ECZANEAPI_SOURCE, province: slug, retries: 1 },
      );
      const rows = await readJsonResponse(res);
      cache.set(slug, { rows, day });
      await storeRows(slug, day, rows);
      return rows;
    } catch (error) {
      // A 429 is a short burst limit: wait what the provider asks (or 90 s), not the full 30 minutes.
      const pause =
        error instanceof SourceFailure && error.kind === "rate-limited"
          ? Math.min(retryAfterFailureMs, Math.max(90_000, (error.retryAfter ?? 0) * 1000))
          : retryAfterFailureMs;
      failedUntil.set(slug, Date.now() + pause);
      throw error;
    }
  })().finally(() => pending.delete(slug));
  pending.set(slug, request);
  return request;
}

const staleRetryMs = 60 * 60_000;

/**
 * The provider sometimes publishes a province late. A stored answer without today's list must not be
 * kept for the whole day: drop it (memory and disk) and ask again at most once an hour.
 */
async function dropUnusableRows(slug: string) {
  cache.delete(slug);
  failedUntil.set(slug, Date.now() + staleRetryMs);
  await unlink(cacheFile(slug)).catch(() => undefined);
}

export async function searchEczaneApi(params: SearchParams): Promise<PlacesResult> {
  const key = eczaneApiKey();
  if (!key) throw new Error("ECZANEAPI_KEY tanımlı değil.");
  const resolved = resolveProvince(params.city);
  const slug = resolved?.slug ?? normalized(params.city ?? "").replace(/[^a-z]/g, "");
  if (!slug) throw new Error("İl tanınmadı.");
  const raw = await provinceRows(slug, key);

  // Run fast cached/bounded geocoding for rows missing coordinates (or invalid coords) without blocking.
  let initial: PlacesResult;
  try {
    initial = parseEczaneApi(raw, { ...params, radius: 2000 }, new Date());
  } catch (error) {
    await dropUnusableRows(slug);
    throw error;
  }
  const estimates = new Map<string, EstimatedPoint>();
  const unlocated = initial.places.filter((p) => p.coordinatesVerified === false && !p.address.includes("adres paylaşılmamış"));
  if (unlocated.length && resolved) {
    const urgentUntil = Date.now() + 3_500;
    const lookups = unlocated.slice(0, 15).map((p) =>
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
    // Warm remaining unlocated pharmacies in background so subsequent requests have them cached.
    for (const p of unlocated.slice(15, 40)) {
      void cachedPharmacyPoint({
        name: p.name,
        address: p.address,
        province: resolved.name,
        district: p.district,
        center: [resolved.center[0], resolved.center[1]],
      }).catch(() => undefined);
    }
  }

  return parseEczaneApi(raw, params, new Date(), estimates);
}
