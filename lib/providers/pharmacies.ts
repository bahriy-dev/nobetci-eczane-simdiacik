import { readJsonResponse, requestSource, SourceFailure } from "../source-request";
import { z } from "zod";
import {
  distanceKm,
  normalized,
  type DataIntegrityReport,
  type Place,
  type PlacesProvider,
  type PlacesResult,
  type SearchParams,
} from "../places";
import { searchAnkaraPharmacies } from "./ankara";
import { kayseriPharmacyProvider } from "./kayseri";
import { samsunPharmacyProvider } from "./samsun";
import { searchGaziantepChamber } from "./gaziantep-chamber";
import { eczanelerApiKey, plateForCity, searchEczanelerPharmacies } from "./eczaneler-org";
import { chamberPageFor, searchChamberPage } from "./chamber-pages";
import { eczaneApiKey, searchEczaneApi } from "./eczaneapi";
import { getPharmacySource } from "../pharmacy-sources";
import { activeDutyDates, dutyListEnds } from "../duty-day";
import { resolveProvince, validateCoordinateForProvince } from "../province-bounds";
import { recordProvinceFailure, recordProvinceSuccess } from "../integrity-monitor";
import { logEvent } from "../logger";

export const ISTANBUL_SOURCE_URL = "https://www.istanbuleczaciodasi.org.tr/nobetci-eczane/";
export const IZMIR_SOURCE_URL = "https://www.izmir.bel.tr/tr/NobetciEczane/27";
const izmirEndpoint = "https://openapi.izmir.bel.tr/api/ibb/nobetcieczaneler";

const text = (maximum: number, required = true) =>
  z
    .string()
    .trim()
    .min(required ? 1 : 0)
    .max(maximum)
    .refine((value) => !/^(?:undefined|null)$/i.test(value));
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const istanbulEnvelope = z.object({ error: z.literal(0), eczaneler: z.array(z.unknown()).max(2000) });
const istanbulRow = z
  .object({
    sicil: z.number().int().positive(),
    eczane_ad: text(200),
    il: text(100),
    ilce: text(100),
    mahalle: text(300, false),
    cadde_sokak: text(400, false),
    bina_kapi: text(100, false),
    eczane_tel: z.unknown().optional(),
    lat: z.unknown().optional(),
    lng: z.unknown().optional(),
    nobet_bitis: text(100, false).nullable().optional(),
  })
  .refine((row) => Boolean(row.mahalle || row.cadde_sokak));

const sourceDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,7})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/)
  .refine((value) => {
    const date = new Date(value.slice(0, 10) + "T00:00:00Z");
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.slice(0, 10);
  });
const izmirRow = z.object({
  Tarih: sourceDate,
  Adi: text(200),
  Adres: text(1000),
  Bolge: text(100),
  EczaneId: z.number().int(),
  BolgeId: z.number().int().nonnegative(),
  Telefon: z.unknown().optional(),
  LokasyonX: z.unknown().optional(),
  LokasyonY: z.unknown().optional(),
  BolgeAciklama: text(1000, false).nullable().optional(),
});

function numericPoint(latitude: unknown, longitude: unknown, province?: string) {
  const number = (value: unknown) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    if (typeof value !== "string" || !value.trim() || !/^-?\d+(?:\.\d+)?$/.test(value.trim())) return NaN;
    return Number(value.trim());
  };
  const lat = number(latitude),
    lng = number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  return validateCoordinateForProvince(lat, lng, province).valid ? { lat, lng } : undefined;
}

function phoneNumber(value: unknown) {
  if (typeof value !== "string" || !/^\+?[\d\s()-]+$/.test(value.trim())) return undefined;
  const digits = value.replace(/\D/g, "");
  if (/^0[2-5]\d{9}$/.test(digits)) return digits;
  if (/^[2-5]\d{9}$/.test(digits)) return "0" + digits;
  if (/^90[2-5]\d{9}$/.test(digits)) return "+" + digits;
  return undefined;
}

function metadata(params: SearchParams, now: Date) {
  if (
    !Number.isFinite(now.getTime()) ||
    !numericPoint(params.lat, params.lng) ||
    !Number.isFinite(params.radius) ||
    params.radius <= 0
  )
    throw new Error("Eczane arama konumu geçersiz.");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(now);
  const midnight = new Date(today + "T00:00:00+03:00").getTime() + 86400000;
  return {
    today,
    fetchedAt: now.toISOString(),
    verifiedUntil: new Date(Math.min(now.getTime() + 300000, midnight)).toISOString(),
  };
}

function result(
  places: Place[],
  source: string,
  officialSourceUrl: string,
  fetchedAt: string,
  unlocatedCount: number,
  schemaSkipped: number,
  missingPhone: number,
  skippedDates = 0,
  totalSourceRows = places.length,
  duplicateCount = 0,
  sourceUpdatedAt?: string,
): PlacesResult {
  const warnings: string[] = [];
  if (unlocatedCount) {
    warnings.push(
      `${unlocatedCount} nöbet kaydının harita konumu doğrulanamadığı için haritada gösterilmiyor ancak listede yer alıyor.`,
    );
  }
  if (schemaSkipped) warnings.push(`${schemaSkipped} kayıt eksik alan nedeniyle işlenemedi.`);
  if (missingPhone) warnings.push(`${missingPhone} nöbet kaydının telefon bilgisi doğrulanamadı.`);
  if (skippedDates) warnings.push(`${skippedDates} kayıt güncel nöbet tarihine ait olmadığı için gösterilmedi.`);

  const integrity: DataIntegrityReport = {
    sourceCount: totalSourceRows,
    ingestedCount: totalSourceRows - schemaSkipped - duplicateCount,
    displayedCount: places.length,
    unlocatedCount,
    geocodedCount: 0,
    invalidCoordCount: unlocatedCount,
    missingAddressCount: schemaSkipped,
    missingPhoneCount: missingPhone,
    duplicateCount,
    expiredCount: skippedDates,
    lossCount: schemaSkipped,
    lossRate: totalSourceRows > 0 ? Number((schemaSkipped / totalSourceRows).toFixed(4)) : 0,
  };

  return {
    places: places.sort((a, b) => {
      if (a.coordinatesVerified !== false && b.coordinatesVerified === false) return -1;
      if (a.coordinatesVerified === false && b.coordinatesVerified !== false) return 1;
      if (a.distance !== undefined && b.distance !== undefined) return a.distance - b.distance;
      return a.name.localeCompare(b.name, "tr");
    }),
    source,
    sourceKind: "official",
    officialSourceUrl,
    fetchedAt,
    ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
    verifiedAt: fetchedAt,
    expiresAt: places[0]?.expiresAt,
    coverage: source + " güncel resmî nöbet listesi",
    integrity,
    ...(warnings.length ? { partial: true, warnings } : {}),
  };
}

/** The official public IEO page explicitly covers İstanbul and Yalova "bugün itibariyle". */
export function parseIstanbulPharmacies(payload: unknown, params: SearchParams, now = new Date()): PlacesResult {
  const { fetchedAt, verifiedUntil } = metadata(params, now);
  const city = normalized(params.city ?? "İstanbul").trim();
  if (city !== "istanbul" && city !== "yalova")
    throw new Error("İstanbul Eczacı Odası kaynağı bu il için doğrulanmadı.");
  const parsed = istanbulEnvelope.safeParse(payload);
  if (!parsed.success) throw new Error("İstanbul Eczacı Odası nöbet listesi doğrulanamadı.");

  const places: Place[] = [],
    ids = new Set<number>();
  let selectedRows = 0,
    schemaSkipped = 0,
    unlocatedCount = 0,
    missingPhone = 0,
    supportedRows = 0,
    duplicateCount = 0;

  for (const raw of parsed.data.eczaneler) {
    const province = object(raw) && typeof raw.il === "string" ? normalized(raw.il.trim()) : "";
    if (province !== "istanbul" && province !== "yalova") {
      schemaSkipped++;
      continue;
    }
    supportedRows++;
    if (province !== city) continue;
    selectedRows++;
    const record = istanbulRow.safeParse(raw);
    if (!record.success) {
      schemaSkipped++;
      continue;
    }
    const row = record.data;
    if (ids.has(row.sicil)) {
      duplicateCount++;
      continue;
    }
    ids.add(row.sicil);

    const provinceName = province === "yalova" ? "Yalova" : "İstanbul";
    const point = numericPoint(row.lat, row.lng, provinceName);
    if (!point) unlocatedCount++;

    const phone = phoneNumber(row.eczane_tel);
    if (!phone) missingPhone++;

    let distance: number | undefined;
    if (point) {
      distance = distanceKm(params.lat, params.lng, point.lat, point.lng);
      if (distance > params.radius) continue;
    }

    places.push({
      id: "ieo-" + row.sicil,
      name: row.eczane_ad,
      category: "Eczane",
      ...(point ? { ...point, distance, distanceKind: "straight-line" as const } : { distanceKind: "unknown" as const }),
      coordinatesVerified: Boolean(point),
      address: [row.mahalle, row.cadde_sokak, row.bina_kapi, row.ilce, provinceName].filter(Boolean).join(", "),
      province: provinceName,
      district: row.ilce,
      phone,
      status: "unknown",
      allDay: false,
      duty: true,
      verification: "official-duty",
      verifiedUntil,
      verifiedAt: fetchedAt,
      expiresAt: verifiedUntil,
      hours: row.nobet_bitis
        ? "Kaynağın bildirdiği nöbet bitişi: " + row.nobet_bitis + ". Gitmeden önce telefonla teyit et."
        : "Güncel resmî nöbet listesinde. Başlangıç ve bitiş aralığı doğrulanmamış; telefonla teyit et.",
      source: "İstanbul Eczacı Odası",
      sourceKind: "official",
      sourceUrl: ISTANBUL_SOURCE_URL,
      officialSourceUrl: ISTANBUL_SOURCE_URL,
      fetchedAt,
    });
  }

  if ((parsed.data.eczaneler.length && !supportedRows) || (selectedRows && !places.length && schemaSkipped > 0))
    throw new Error("İstanbul Eczacı Odası nöbet kayıtlarının adres ve konumları doğrulanamadı.");
  return result(
    places,
    "İstanbul Eczacı Odası",
    ISTANBUL_SOURCE_URL,
    fetchedAt,
    unlocatedCount,
    schemaSkipped,
    missingPhone,
    0,
    selectedRows,
    duplicateCount,
  );
}

/** Tarih is a source calendar date; no overnight interval is inferred from its 08:00 value. */
export function parseIzmirPharmacies(payload: unknown, params: SearchParams, now = new Date()): PlacesResult {
  const { fetchedAt } = metadata(params, now),
    active = activeDutyDates(now);
  if (normalized(params.city ?? "İzmir").trim() !== "izmir")
    throw new Error("İzmir Belediyesi kaynağı bu il için doğrulanmadı.");
  const parsed = z.array(z.unknown()).max(2000).safeParse(payload);
  if (!parsed.success) throw new Error("İzmir nöbet listesi doğrulanamadı.");
  if (!parsed.data.length) throw new Error("İzmir kaynağı şu an nöbet listesi yayımlamıyor.");

  const places: Place[] = [],
    ids = new Set<string>();
  let currentRows = 0,
    schemaSkipped = 0,
    unlocatedCount = 0,
    missingPhone = 0,
    skippedDates = 0,
    duplicateCount = 0;

  for (const raw of parsed.data) {
    const date = sourceDate.safeParse(object(raw) ? raw.Tarih : undefined);
    if (!date.success) {
      schemaSkipped++;
      continue;
    }
    const today = date.data.slice(0, 10);
    if (!active.includes(today)) {
      skippedDates++;
      continue;
    }
    const verifiedUntil = new Date(Math.min(now.getTime() + 300000, dutyListEnds(today))).toISOString();
    currentRows++;
    const record = izmirRow.safeParse(raw);
    if (!record.success) {
      schemaSkipped++;
      continue;
    }
    const row = record.data;
    const id = "izmir-" + row.EczaneId + "-" + row.Adi + "-" + row.BolgeId;
    if (ids.has(id)) {
      duplicateCount++;
      continue;
    }
    ids.add(id);

    const point = numericPoint(row.LokasyonX, row.LokasyonY, "İzmir");
    if (!point) unlocatedCount++;

    const phone = phoneNumber(row.Telefon);
    if (!phone) missingPhone++;

    let distance: number | undefined;
    if (point) {
      distance = distanceKm(params.lat, params.lng, point.lat, point.lng);
      if (distance > params.radius) continue;
    }

    places.push({
      id,
      name: row.Adi,
      category: "Eczane",
      ...(point ? { ...point, distance, distanceKind: "straight-line" as const } : { distanceKind: "unknown" as const }),
      coordinatesVerified: Boolean(point),
      address: row.Adres + " · " + row.Bolge + ", İzmir",
      province: "İzmir",
      district: row.Bolge,
      phone,
      status: "unknown",
      allDay: false,
      duty: true,
      dutyDate: today,
      verification: "official-duty",
      verifiedUntil,
      verifiedAt: fetchedAt,
      expiresAt: verifiedUntil,
      hours:
        "Resmî nöbet tarihi: " +
        today +
        ". " +
        (row.BolgeAciklama ? row.BolgeAciklama + ". " : "") +
        "Başlangıç ve bitiş aralığı doğrulanmamış; telefonla teyit et.",
      source: "İzmir Büyükşehir Belediyesi",
      sourceKind: "official",
      sourceUrl: IZMIR_SOURCE_URL,
      officialSourceUrl: IZMIR_SOURCE_URL,
      fetchedAt,
    });
  }

  if (parsed.data.length && !currentRows) {
    if (skippedDates) throw new Error("İzmir kaynağının nöbet tarihi güncel değil. Eski kayıtlar gösterilmedi.");
    throw new Error("İzmir nöbet kayıtlarının veri biçimi doğrulanamadı.");
  }
  if (currentRows && !places.length && schemaSkipped > 0) {
    throw new Error("İzmir nöbet kayıtlarının veri biçimi doğrulanamadı.");
  }
  return result(
    places,
    "İzmir Büyükşehir Belediyesi",
    IZMIR_SOURCE_URL,
    fetchedAt,
    unlocatedCount,
    schemaSkipped,
    missingPhone,
    skippedDates,
    currentRows,
    duplicateCount,
  );
}

function officialAdapter(citySlug: string): ((params: SearchParams) => Promise<PlacesResult>) | undefined {
  if (citySlug === "ankara" || citySlug === "kirikkale") return searchAnkaraPharmacies;
  if (citySlug === "kayseri") return (params) => kayseriPharmacyProvider.search(params);
  if (citySlug === "samsun" || citySlug === "sinop") return (params) => samsunPharmacyProvider.search(params);
  if (citySlug === "gaziantep" || citySlug === "kilis") return searchGaziantepChamber;
  if (citySlug === "izmir")
    return async (params) => {
      try {
        const res = await requestSource(
          izmirEndpoint,
          { headers: { Accept: "application/json" } },
          { provider: "İzmir Büyükşehir Belediyesi", province: "İzmir", retries: 1 },
        );
        return parseIzmirPharmacies(await readJsonResponse(res), params, new Date());
      } catch (error) {
        logEvent("warn", "izmir_feed_failed_using_chamber", {
          provider: "İzmir Büyükşehir Belediyesi",
          province: "İzmir",
          detail: error instanceof Error ? error.message : String(error),
        });
        return searchChamberPage(params);
      }
    };
  if (chamberPageFor(citySlug)) return searchChamberPage;
}

function eczaneApiServes(citySlug: string) {
  if (!eczaneApiKey()) return false;
  const raw = process.env.ECZANEAPI_PROVINCES?.trim();
  if (raw === "*") return true;
  const configured = raw?.split(",").map((item) => resolveProvince(item)?.slug ?? normalized(item).trim()).filter(Boolean);
  return (configured?.length ? configured : ["istanbul", "yalova", "amasya", "ordu"]).includes(citySlug);
}

export const pharmacyProvider: PlacesProvider = {
  async search(params) {
    const resolved = resolveProvince(params.city);
    const cityName = resolved?.name ?? (params.city || "");
    const citySlug = resolved?.slug ?? normalized(params.city || "").trim();
    const canonicalParams = cityName ? { ...params, city: cityName } : params;
    const fallback = officialAdapter(citySlug);
    const thirdParty = eczaneApiServes(citySlug);
    const t0 = Date.now();

    if (eczanelerApiKey() && plateForCity(cityName)) {
      try {
        const res = await searchEczanelerPharmacies(canonicalParams);
        recordProvinceSuccess(cityName, res, Date.now() - t0);
        return res;
      } catch (error) {
        if (!fallback && !thirdParty) {
          const failure = error instanceof SourceFailure ? error.kind : "upstream";
          recordProvinceFailure(cityName, failure, Date.now() - t0);
          throw error;
        }
        logEvent("warn", "eczaneler_org_failed_using_fallback", {
          provider: "Eczaneler.org",
          province: cityName,
          errorKind: error instanceof SourceFailure ? error.kind : "upstream",
        });
      }
    }

    if (fallback) {
      try {
        const res = await fallback(canonicalParams);
        recordProvinceSuccess(cityName, res, Date.now() - t0);
        return res;
      } catch (error) {
        if (!thirdParty) {
          const failure = error instanceof SourceFailure ? error.kind : "upstream";
          recordProvinceFailure(cityName, failure, Date.now() - t0);
          throw error;
        }
        logEvent(error instanceof SourceFailure && error.skipped ? "info" : "warn", "official_failed_using_eczaneapi", {
          province: cityName,
          errorKind: error instanceof SourceFailure ? error.kind : "upstream",
        });
        try {
          const res = await searchEczaneApi(canonicalParams);
          recordProvinceSuccess(cityName, res, Date.now() - t0);
          return res;
        } catch (fallbackError) {
          // A pause this server keeps sends nothing; it is counted but not printed on every page view.
          const skippedHere = fallbackError instanceof SourceFailure && fallbackError.skipped;
          logEvent(skippedHere ? "info" : "warn", "eczaneapi_failed", {
            provider: "EczaneAPI",
            province: cityName,
            errorKind: fallbackError instanceof SourceFailure ? fallbackError.kind : "upstream",
            ...(fallbackError instanceof SourceFailure && fallbackError.status ? { status: fallbackError.status } : {}),
            ...(fallbackError instanceof Error && !(fallbackError instanceof SourceFailure)
              ? { detail: fallbackError.message.slice(0, 160) }
              : {}),
          });
          const failure = error instanceof SourceFailure ? error.kind : "upstream";
          recordProvinceFailure(cityName, failure, Date.now() - t0);
          throw error;
        }
      }
    }

    let fallbackNote = "";
    if (thirdParty) {
      try {
        const res = await searchEczaneApi(canonicalParams);
        recordProvinceSuccess(cityName, res, Date.now() - t0);
        return res;
      } catch (error) {
        const reason =
          error instanceof SourceFailure
            ? `${error.kind}${error.status ? " " + error.status : ""}`
            : error instanceof Error
              ? error.message
              : String(error);
        logEvent(error instanceof SourceFailure && error.skipped ? "info" : "warn", "eczaneapi_failed", {
          provider: "EczaneAPI",
          province: cityName,
          errorKind: error instanceof SourceFailure ? error.kind : "upstream",
        });
        fallbackNote = `Yedek nöbet kaynağı (EczaneAPI) şu an yanıt vermedi: ${reason.slice(0, 120)}`;
      }
    }

    const official = getPharmacySource(cityName);
    const unsupportedResult: PlacesResult = {
      places: [],
      coverageStatus: "unsupported",
      source: official.name,
      sourceKind: "official",
      officialSourceUrl: official.url,
      fetchedAt: new Date().toISOString(),
      coverage:
        "Bu ilde otomatik nöbet bağlantısı henüz yok. " +
        (official.kind === "duty-list"
          ? "Resmî nöbet listesini"
          : official.kind === "chamber"
            ? "İlgili eczacı odasının sitesini"
            : "Türk Eczacıları Birliği kaynak rehberini") +
        " aşağıdaki bağlantıdan açabilirsin.",
      warnings: [
        "Genel eczane kayıtları nöbetçi eczane olarak gösterilmez.",
        ...(fallbackNote ? [fallbackNote] : []),
      ],
    };
    recordProvinceSuccess(cityName, unsupportedResult, Date.now() - t0);
    return unsupportedResult;
  },
};
