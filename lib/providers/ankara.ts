import {
  distanceKm,
  normalized,
  type DataIntegrityReport,
  type Place,
  type PlacesProvider,
  type PlacesResult,
  type SearchParams,
} from "../places";
import { readJsonResponse, requestSource } from "../source-request";
import { validateCoordinateForProvince } from "../province-bounds";
import { turkeyDay, verifiedShiftStatus } from "../duty-day";

export const ANKARA_SOURCE_URL = "https://www.aeo.org.tr/nobetci-eczaneler";
const source = "Ankara Eczacı Odası";
const dayMs = 86_400_000;

const kirikkaleDistricts = new Set([
  "bahsili",
  "baliseyh",
  "celebi",
  "delice",
  "karakecili",
  "keskin",
  "kirikkale",
  "sulakyurt",
  "yahsihan",
]);

export function ankaraSourceProvince(district: string, address: string): "Ankara" | "Kırıkkale" {
  if (kirikkaleDistricts.has(normalized(district).trim())) return "Kırıkkale";
  return /\/\s*kirikkale\b/.test(normalized(address)) ? "Kırıkkale" : "Ankara";
}

const unknownDistrict = (district: string) =>
  normalized(district).replace(/\s+/g, " ").trim() === "ilcesi belirlenmemis";

function dottedDate(date: string) {
  return date.split("-").reverse().join(".");
}

function decodeHtml(value: string) {
  const entities: Record<string, string> = {
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">",
    nbsp: " ",
    ndash: "–",
    mdash: "—",
  };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith("#")) {
      const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : "";
    }
    return entities[entity.toLowerCase()] ?? whole;
  });
}

function plainText(value: string) {
  return decodeHtml(
    value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]*>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function attribute(tag: string, name: string) {
  const match = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i"));
  return match ? decodeHtml(match[2]) : undefined;
}

function pharmacyCards(html: string) {
  const cards: string[] = [];
  let start = -1;
  let depth = 0;
  for (const match of html.matchAll(/<div\b[^>]*>|<\/div\s*>/gi)) {
    const tag = match[0];
    if (/^<\/div/i.test(tag)) {
      if (start >= 0 && --depth === 0) {
        cards.push(html.slice(start, match.index! + tag.length));
        start = -1;
      }
    } else if (start >= 0) {
      depth++;
    } else if (attribute(tag, "class")?.split(/\s+/).includes("inline-box")) {
      start = match.index!;
      depth = 1;
    }
  }
  if (start >= 0) throw new Error("Ankara nöbet listesinin kart biçimi değişmiş.");
  return cards;
}

function phoneNumber(value?: string) {
  if (!value || !/^\+?[\d\s()-]+$/.test(value)) return undefined;
  const digits = value.replace(/\D/g, "");
  if (/^0[2-5]\d{9}$/.test(digits)) return digits;
  if (/^[2-5]\d{9}$/.test(digits)) return "0" + digits;
  if (/^90[2-5]\d{9}$/.test(digits)) return "+" + digits;
  if (/^0090[2-5]\d{9}$/.test(digits)) return "+" + digits.slice(2);
  return undefined;
}

function coordinates(card: string, province: "Ankara" | "Kırıkkale") {
  for (const match of card.matchAll(/<a\b[^>]*>/gi)) {
    const href = attribute(match[0], "href");
    if (!href) continue;
    try {
      const url = new URL(href);
      if (url.protocol !== "https:" || url.hostname !== "www.google.com" || !/^\/maps\/search\/?$/.test(url.pathname))
        continue;
      const query = url.searchParams.get("query") ?? "";
      if (!/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(query)) continue;
      const [lat, lng] = query.split(",").map(Number);
      if (validateCoordinateForProvince(lat, lng, province).valid) return { lat, lng };
    } catch {
      /* A malformed external link is not a usable location. */
    }
  }
  return undefined;
}

export function parseAnkaraPharmacies(payload: unknown, params: SearchParams, now = new Date()): PlacesResult {
  if (
    !Number.isFinite(now.getTime()) ||
    !Number.isFinite(params.lat) ||
    !Number.isFinite(params.lng) ||
    !Number.isFinite(params.radius) ||
    params.radius <= 0
  ) {
    throw new Error("Ankara arama konumu geçersiz.");
  }
  if (!payload || typeof payload !== "object") throw new Error("Ankara nöbet listesi doğrulanamadı.");
  const data = payload as Record<string, unknown>;
  if (
    data.status !== "success" ||
    typeof data.html !== "string" ||
    data.html.length > 2_000_000 ||
    typeof data.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(data.date) ||
    !Number.isInteger(data.hour) ||
    Number(data.hour) < 0 ||
    Number(data.hour) > 23 ||
    !Number.isInteger(data.minute) ||
    Number(data.minute) < 0 ||
    Number(data.minute) > 59
  ) {
    throw new Error("Ankara nöbet kaynağının veri biçimi değişmiş.");
  }

  const today = turkeyDay(now);
  const yesterday = turkeyDay(new Date(now.getTime() - dayMs));
  const cutoff = new Date(`${today}T08:30:00+03:00`);
  const tomorrowMidnight = new Date(new Date(`${today}T00:00:00+03:00`).getTime() + dayMs);
  let dutyEnd: Date | undefined;
  if (data.date !== today) {
    const notice = plainText(data.html).match(
      /(\d{2}\.\d{2}\.\d{4})\s+saat\s+08:30['’]a\s+kadar\s+(\d{2}\.\d{2}\.\d{4})\s+tarihli\s+nöbet\s+listesi\s+geçerlidir\./i,
    );
    if (
      data.date !== yesterday ||
      now >= cutoff ||
      notice?.[1] !== dottedDate(today) ||
      notice?.[2] !== dottedDate(yesterday)
    ) {
      throw new Error("Ankara kaynağının nöbet tarihi güncel değil. Eski kayıtlar gösterilmedi.");
    }
    dutyEnd = cutoff;
  }

  const fetchedAt = now.toISOString();
  const verifiedUntil = new Date(
    Math.min(now.getTime() + 5 * 60_000, (dutyEnd ?? tomorrowMidnight).getTime()),
  ).toISOString();
  const cards = pharmacyCards(data.html);
  const officialEmpty = !cards.length && plainText(data.html).includes("Nöbetçi Eczane Bulunamadı");
  if (!cards.length && !officialEmpty) throw new Error("Ankara nöbet kaynağının kart biçimi değişmiş.");

  const province: "Ankara" | "Kırıkkale" =
    normalized(params.city ?? "Ankara").trim() === "kirikkale" ? "Kırıkkale" : "Ankara";
  const places: Place[] = [];
  let provinceRows = 0,
    schemaSkipped = 0,
    unlocatedCount = 0,
    missingPhone = 0,
    duplicateCount = 0;
  const ids = new Set<string>();

  for (const card of cards) {
    const openingTag = card.slice(0, card.indexOf(">") + 1);
    const name = plainText(card.match(/<h4\b[^>]*>([\s\S]*?)<\/h4\s*>/i)?.[1] ?? "");
    const addressHtml = card.match(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/i)?.[1] ?? "";
    const address = plainText(addressHtml.replace(/<span\b[^>]*>[\s\S]*?<\/span\s*>/gi, " "));
    const districtRaw = attribute(openingTag, "data-district")?.trim();
    if (!name || name.length > 200 || !address || address.length > 1000 || !districtRaw || districtRaw.length > 100) {
      schemaSkipped++;
      continue;
    }
    if (ankaraSourceProvince(districtRaw, address) !== province) continue;
    provinceRows++;

    const point = coordinates(card, province);
    if (!point) unlocatedCount++;

    const phoneHref = Array.from(card.matchAll(/<a\b[^>]*>/gi))
      .map((match) => attribute(match[0], "href"))
      .find((href) => href?.startsWith("tel:"));
    const phone = phoneNumber(phoneHref?.slice(4));
    if (!phone) missingPhone++;

    const id = point
      ? `aeo-${point.lat}-${point.lng}-${normalized(name)}`
      : `aeo-unlocated-${normalized(province)}-${normalized(name)}-${normalized(districtRaw)}`;
    if (ids.has(id)) {
      duplicateCount++;
      continue;
    }
    ids.add(id);

    const coordinatesVerified = Boolean(point);
    let distance: number | undefined;
    if (point) {
      distance = distanceKm(params.lat, params.lng, point.lat, point.lng);
      if (distance > params.radius) continue;
    }

    const district = unknownDistrict(districtRaw) ? undefined : districtRaw;
    const dutyEndsAt = dutyEnd?.toISOString();
    const status = verifiedShiftStatus(undefined, dutyEndsAt, now.getTime());

    places.push({
      id,
      name,
      category: "Eczane",
      ...(point ? { lat: point.lat, lng: point.lng, distance, distanceKind: "straight-line" as const } : { distanceKind: "unknown" as const }),
      coordinatesVerified,
      address:
        unknownDistrict(districtRaw) || normalized(address).includes(normalized(districtRaw))
          ? address
          : `${address} · ${districtRaw}`,
      province,
      ...(district ? { district } : {}),
      phone,
      status,
      allDay: false,
      duty: true,
      dutyDate: data.date,
      ...(dutyEndsAt ? { dutyEndsAt, closes: dutyEndsAt } : {}),
      verification: "official-duty",
      verifiedUntil,
      verifiedAt: fetchedAt,
      expiresAt: verifiedUntil,
      hours: dutyEnd
        ? `Resmî listeye göre nöbet ${dottedDate(today)} 08:30'a kadar geçerli. Gitmeden önce telefonla teyit et.`
        : `Resmî nöbet tarihi: ${dottedDate(data.date)}. Gitmeden önce telefonla teyit et.`,
      source,
      sourceKind: "official",
      sourceUrl: ANKARA_SOURCE_URL,
      officialSourceUrl: ANKARA_SOURCE_URL,
      fetchedAt,
    });
  }

  const warnings: string[] = [];
  if (unlocatedCount) {
    warnings.push(
      `${unlocatedCount} ${province} nöbet kaydının harita konumu doğrulanamadığı için haritada gösterilmiyor ancak listede yer alıyor.`,
    );
  }
  if (schemaSkipped) warnings.push(`${schemaSkipped} ${province} kaydı eksik alan nedeniyle işlenemedi.`);
  if (missingPhone) warnings.push(`${missingPhone} ${province} nöbet kaydının telefon bilgisi doğrulanamadı.`);

  const integrity: DataIntegrityReport = {
    sourceCount: provinceRows,
    ingestedCount: provinceRows - duplicateCount,
    displayedCount: places.length,
    unlocatedCount,
    geocodedCount: 0,
    invalidCoordCount: unlocatedCount,
    missingAddressCount: 0,
    missingPhoneCount: missingPhone,
    duplicateCount,
    expiredCount: 0,
    lossCount: schemaSkipped,
    lossRate: provinceRows > 0 ? Number((schemaSkipped / (provinceRows + schemaSkipped)).toFixed(4)) : 0,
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
    officialSourceUrl: ANKARA_SOURCE_URL,
    fetchedAt,
    verifiedAt: fetchedAt,
    expiresAt: verifiedUntil,
    ...(officialEmpty ? { coverageStatus: "official-empty" as const } : {}),
    coverage: `${source} güncel resmî nöbet listesi`,
    integrity,
    ...(warnings.length ? { partial: true, warnings } : {}),
  };
}

export async function searchAnkaraPharmacies(params: SearchParams): Promise<PlacesResult> {
  const requestedAt = new Date();
  const response = await requestSource(
    `https://www.aeo.org.tr/getPharmacies/${turkeyDay(requestedAt)}`,
    { headers: { Accept: "application/json" } },
    { provider: source, province: params.city ?? "Ankara", retries: 1 },
  );
  return parseAnkaraPharmacies(await readJsonResponse(response), params, new Date());
}

export const ankaraPharmacyProvider: PlacesProvider = { search: searchAnkaraPharmacies };
