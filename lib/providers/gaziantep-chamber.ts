import {
  distanceKm,
  normalized,
  type DataIntegrityReport,
  type Place,
  type PlacesResult,
  type SearchParams,
} from "../places";
import { readJsonResponse, requestSource } from "../source-request";
import { validTurkeyCoordinates } from "../location-validation";
import { activeDutyDates, dutyListEnds, turkeyDay } from "../duty-day";
import { cachedPharmacyPoint, type EstimatedPoint } from "../geocode";
import { validateCoordinateForProvince } from "../province-bounds";

export const GAZIANTEP_CHAMBER_URL = "https://www.gaziantepeo.org.tr/nobetci-eczaneler/";
const endpoint = "https://www.gaziantepeo.org.tr/api/nobetci-eczaneler.JSON";
const fields = ["tarih", "unvan", "enlem", "boylam", "telefon", "adres", "ilce", "il", "id"] as const;
const served = new Map([
  ["gaziantep", "Gaziantep"],
  ["kilis", "Kilis"],
]);
const kilisCentre: [number, number] = [36.7184, 37.1212];
const kilisReachKm = 40;
const misplaced = (province: string, lat: number, lng: number) =>
  province === "kilis" && distanceKm(kilisCentre[0], kilisCentre[1], lat, lng) > kilisReachKm;

/** Official documented parallel-array contract. Never zip arrays with mismatched lengths. */
export function parseGaziantepChamber(
  payload: unknown,
  params: SearchParams,
  now = new Date(),
  estimates = new Map<number, EstimatedPoint>(),
): PlacesResult {
  const province = normalized(params.city || "").trim(),
    provinceName = served.get(province);
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !Number.isFinite(now.getTime()) ||
    !validTurkeyCoordinates(params.lat, params.lng) ||
    !Number.isFinite(params.radius) ||
    params.radius <= 0 ||
    !provinceName
  ) {
    throw new Error("Gaziantep oda yanıtı doğrulanamadı.");
  }

  const data = payload as Record<string, unknown>;
  const values: Record<string, string[]> = {};
  let length: number | undefined;
  for (const key of fields) {
    const rows = data[key];
    if (
      !Array.isArray(rows) ||
      rows.length > 500 ||
      rows.some((v) => typeof v !== "string" || v.length > 1200) ||
      (length !== undefined && rows.length !== length)
    ) {
      throw new Error("Gaziantep oda kayıtlarının biçimi doğrulanamadı.");
    }
    length = rows.length;
    values[key] = rows;
  }

  const day = values.tarih[0] ?? "",
    active = activeDutyDates(now);
  const fetchedAt = now.toISOString(),
    verifiedUntil = new Date(Math.min(now.getTime() + 300000, dutyListEnds(day))).toISOString();
  const places: Place[] = [],
    seen = new Set<string>();
  let schemaSkipped = 0,
    unlocatedCount = 0,
    geocodedCount = 0,
    provinceRows = 0,
    missingPhone = 0,
    wrongPoint = 0,
    duplicateCount = 0;

  for (let i = 0; i < (length || 0); i++) {
    if (values.tarih[i] !== day || !active.includes(day))
      throw new Error("Gaziantep oda kaynağının tarihi güncel değil.");
    if (normalized(values.il[i].trim()) !== province) continue;
    provinceRows++;

    const name = values.unvan[i]
      .replace(/\s*\((?:K[İI]L[İI]S|GAZ[İI]ANTEP)\)\s*$/iu, "")
      .replace(/(?<!\p{L})ECZAES([İI])(?!\p{L})/u, "ECZANES$1")
      .trim();
    const address = values.adres[i].trim();
    const district = values.ilce[i].trim();
    const sourceId = values.id[i].trim();
    if (!name || name.length > 200 || !address || address.length > 1000 || !district || district.length > 100 || !sourceId) {
      schemaSkipped++;
      continue;
    }

    const id = "geo-" + sourceId;
    if (seen.has(id)) {
      duplicateCount++;
      continue;
    }
    seen.add(id);

    const estimate = estimates.get(i);
    const rawLat = Number(values.enlem[i]);
    const rawLng = Number(values.boylam[i]);
    const lat = estimate ? estimate.lat : rawLat;
    const lng = estimate ? estimate.lng : rawLng;
    const rawValid =
      Boolean(values.enlem[i].trim() && values.boylam[i].trim()) &&
      validateCoordinateForProvince(lat, lng, provinceName).valid &&
      lat >= 36.5 &&
      lat <= 38 &&
      lng >= 36.2 &&
      lng <= 38.6 &&
      !misplaced(province, lat, lng);

    if (estimate && rawValid) geocodedCount++;
    else if (!rawValid) {
      if (misplaced(province, rawLat, rawLng)) wrongPoint++;
      unlocatedCount++;
    }

    const raw = values.telefon[i].trim(),
      digits = raw.replace(/\D/g, "");
    const phone = /^\+?[\d\s()-]+$/.test(raw)
      ? /^0[2-5]\d{9}$/.test(digits)
        ? digits
        : /^[2-5]\d{9}$/.test(digits)
          ? "0" + digits
          : /^90[2-5]\d{9}$/.test(digits)
            ? "+" + digits
            : undefined
      : undefined;
    if (!phone) missingPhone++;

    let distance: number | undefined;
    if (rawValid) {
      distance = distanceKm(params.lat, params.lng, lat, lng);
      if (distance > params.radius) continue;
    }

    places.push({
      id,
      name,
      address: address + " · " + district + ", " + provinceName,
      province: provinceName,
      district,
      ...(rawValid ? { lat, lng, distance, distanceKind: "straight-line" as const } : { distanceKind: "unknown" as const }),
      coordinatesVerified: rawValid,
      phone,
      category: "Eczane",
      duty: true,
      dutyDate: day,
      ...(estimate && rawValid ? { locationEstimate: estimate.precision } : {}),
      verification: "official-duty",
      status: "unknown",
      allDay: false,
      verifiedUntil,
      verifiedAt: fetchedAt,
      expiresAt: verifiedUntil,
      fetchedAt,
      source: "Gaziantep Eczacı Odası",
      sourceKind: "official",
      sourceUrl: GAZIANTEP_CHAMBER_URL,
      officialSourceUrl: GAZIANTEP_CHAMBER_URL,
      hours: "Güncel resmî nöbet listesinde. Başlangıç ve bitiş aralığı doğrulanmamış; telefonla teyit et.",
    });
  }

  if (length && !provinceRows) throw new Error("Gaziantep oda kayıtları doğrulanamadı.");
  if (provinceRows && schemaSkipped === provinceRows) throw new Error("Gaziantep oda kayıtları doğrulanamadı.");

  const warnings = [
    ...(wrongPoint
      ? [`${wrongPoint} nöbet kaydının harita konumu kaynakta hatalı olduğu için haritada gösterilmiyor ancak listede yer alıyor.`]
      : []),
    ...(unlocatedCount > wrongPoint
      ? [`${unlocatedCount - wrongPoint} kaydın konumu doğrulanamadığı için haritada gösterilmiyor ancak listede yer alıyor.`]
      : []),
    ...(schemaSkipped ? [`${schemaSkipped} kaydın adresi veya kimliği doğrulanamadı.`] : []),
    ...(missingPhone ? [`${missingPhone} kaydın telefonu doğrulanamadı.`] : []),
  ];

  const integrity: DataIntegrityReport = {
    sourceCount: provinceRows,
    ingestedCount: provinceRows - schemaSkipped - duplicateCount,
    displayedCount: places.length,
    unlocatedCount,
    geocodedCount,
    invalidCoordCount: unlocatedCount,
    missingAddressCount: 0,
    missingPhoneCount: missingPhone,
    duplicateCount,
    expiredCount: 0,
    lossCount: schemaSkipped,
    lossRate: provinceRows > 0 ? Number((schemaSkipped / provinceRows).toFixed(4)) : 0,
  };

  return {
    places: places.sort((a, b) => {
      if (a.coordinatesVerified !== false && b.coordinatesVerified === false) return -1;
      if (a.coordinatesVerified === false && b.coordinatesVerified !== false) return 1;
      if (a.distance !== undefined && b.distance !== undefined) return a.distance - b.distance;
      return a.name.localeCompare(b.name, "tr");
    }),
    source: "Gaziantep Eczacı Odası",
    sourceKind: "official",
    officialSourceUrl: GAZIANTEP_CHAMBER_URL,
    fetchedAt,
    verifiedAt: fetchedAt,
    expiresAt: verifiedUntil,
    coverage: "Gaziantep Eczacı Odası güncel resmî nöbet listesi",
    integrity,
    ...(warnings.length ? { partial: true, warnings } : {}),
  };
}

export async function searchGaziantepChamber(params: SearchParams) {
  const day = turkeyDay(new Date());
  const response = await requestSource(
    endpoint + "?tarih=" + day,
    { headers: { Accept: "application/json" } },
    { provider: "Gaziantep Eczacı Odası", province: params.city ?? "Gaziantep", retries: 1 },
  );
  const payload = await readJsonResponse(response);
  const estimates = new Map<number, EstimatedPoint>(),
    province = normalized(params.city || "").trim();
  const data = payload as Record<string, unknown>;
  if (
    province === "kilis" &&
    payload &&
    typeof payload === "object" &&
    ["il", "unvan", "adres", "ilce", "enlem", "boylam"].every((key) => Array.isArray(data[key]))
  ) {
    const column = (key: string) => data[key] as unknown[];
    const lookups = column("il").flatMap((il, i) => {
      const [name, address, district] = [column("unvan")[i], column("adres")[i], column("ilce")[i]];
      if (
        typeof il !== "string" ||
        normalized(il.trim()) !== "kilis" ||
        typeof name !== "string" ||
        typeof address !== "string" ||
        !misplaced("kilis", Number(column("enlem")[i]), Number(column("boylam")[i]))
      )
        return [];
      const area = typeof district === "string" ? district.replace(/K[İI]L[İI]S/iu, "").trim() : "";
      return [
        cachedPharmacyPoint({
          name: name.replace(/\s*\([^)]*\)\s*$/g, "").trim(),
          address,
          province: "Kilis",
          district: area || "Merkez",
          center: kilisCentre,
          urgentUntil: Date.now() + 7_000,
        })
          .then((point) => {
            if (point) estimates.set(i, point);
          })
          .catch(() => undefined),
      ];
    });
    await Promise.race([Promise.all(lookups), new Promise((resolve) => setTimeout(resolve, 7_000))]);
  }
  return parseGaziantepChamber(payload, params, new Date(), estimates);
}
