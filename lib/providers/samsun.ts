import {
  distanceKm,
  normalized,
  type DataIntegrityReport,
  type Place,
  type PlacesProvider,
  type PlacesResult,
  type SearchParams,
} from "../places";
import { activeDutyDates, dutyListEnds, istanbulDateTimeMs } from "../duty-day";
import { requestSource } from "../source-request";
import { validateCoordinateForProvince } from "../province-bounds";

export const SAMSUN_SOURCE_URL = "https://www.samsuneczaciodasi.org.tr/nobetci-eczaneler";
const source = "Samsun Eczacı Odası";
const months = [
  "ocak",
  "subat",
  "mart",
  "nisan",
  "mayis",
  "haziran",
  "temmuz",
  "agustos",
  "eylul",
  "ekim",
  "kasim",
  "aralik",
];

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
    middot: "·",
  };
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (!entity.startsWith("#")) return entities[entity.toLowerCase()] ?? whole;
    const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : "";
  });
}

function text(value: string) {
  return decodeHtml(value.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function attribute(tag: string, name: string) {
  return decodeHtml(tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i"))?.[2] ?? "");
}

function hasClass(tag: string, className: string) {
  return attribute(tag, "class").split(/\s+/).includes(className);
}

function elements(html: string, tagName: string, select: (tag: string) => boolean) {
  const result: string[] = [];
  let start = -1,
    depth = 0;
  for (const match of html.matchAll(new RegExp(`<${tagName}\\b[^>]*>|<\\/${tagName}\\s*>`, "gi"))) {
    const tag = match[0];
    if (/^<\//.test(tag)) {
      if (start >= 0 && --depth === 0) {
        result.push(html.slice(start, match.index! + tag.length));
        start = -1;
      }
    } else if (start >= 0) {
      if (select(tag)) throw new Error("Samsun nöbet kaynağının kart sınırları değişmiş.");
      depth++;
    } else if (select(tag)) {
      start = match.index!;
      depth = 1;
    }
  }
  if (start >= 0) throw new Error("Samsun nöbet kaynağının kart sınırları değişmiş.");
  return result;
}

function classText(html: string, tag: string, className: string) {
  const matches = elements(html, tag, (opening) => hasClass(opening, className));
  if (matches.length !== 1) throw new Error("Samsun nöbet kaynağının kart biçimi değişmiş.");
  return text(matches[0]);
}

function sourceInfo(html: string) {
  const notice = classText(html, "p", "nobet-sync");
  const match = notice.match(
    /^Son güncelleme:\s*(\d{1,2})\s+([\p{L}]+)\s+(\d{4})\s+[\p{L}]+\s*·\s*(\d{2}):(\d{2})$/u,
  );
  if (!match || Number(match[4]) > 23 || Number(match[5]) > 59)
    throw new Error("Samsun kaynağının nöbet tarihi doğrulanamadı.");
  const month = months.indexOf(normalized(match[2])) + 1;
  const iso = `${match[3]}-${String(month).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (!month || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso)
    throw new Error("Samsun kaynağının nöbet tarihi geçersiz.");
  const updatedMs = istanbulDateTimeMs(iso, `${match[4]}:${match[5]}`);
  return {
    day: iso,
    sourceUpdatedAt: Number.isFinite(updatedMs) ? new Date(updatedMs).toISOString() : undefined,
  };
}

function phoneNumber(value: string) {
  if (!/^\+?[\d\s()-]+$/.test(value)) return undefined;
  const digits = value.replace(/\D/g, "");
  if (/^0[2-5]\d{9}$/.test(digits)) return digits;
  if (/^[2-5]\d{9}$/.test(digits)) return "0" + digits;
  if (/^90[2-5]\d{9}$/.test(digits)) return "+" + digits;
  return undefined;
}

function pointFromLinks(hrefs: string[], province: "Samsun" | "Sinop") {
  const points: { lat: number; lng: number }[] = [];
  for (const href of hrefs) {
    try {
      const url = new URL(href);
      if (url.protocol !== "https:" || url.hostname !== "www.google.com" || !/^\/maps\/?$/.test(url.pathname))
        continue;
      const query = url.searchParams.get("q") ?? "";
      if (!/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(query)) return undefined;
      const [lat, lng] = query.split(",").map(Number);
      const inBounds =
        province === "Samsun"
          ? lat >= 40.4 && lat <= 42.2 && lng >= 34.9 && lng <= 37.6
          : lat >= 41.2 && lat <= 42.2 && lng >= 34 && lng <= 35.6;
      if (!validateCoordinateForProvince(lat, lng, province).valid || !inBounds) return undefined;
      points.push({ lat, lng });
    } catch {
      /* A malformed link does not provide a usable location. */
    }
  }
  if (!points.length || points.some((point) => point.lat !== points[0].lat || point.lng !== points[0].lng))
    return undefined;
  return points[0];
}

function stripNonContent(sourceHtml: string) {
  let html = sourceHtml,
    previous;
  do {
    previous = html;
    html = html
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  } while (html !== previous);
  return html;
}

export function parseSamsunPharmacies(payload: unknown, params: SearchParams, now = new Date()): PlacesResult {
  if (
    !Number.isFinite(now.getTime()) ||
    !Number.isFinite(params.lat) ||
    !Number.isFinite(params.lng) ||
    !Number.isFinite(params.radius) ||
    params.radius <= 0
  )
    throw new Error("Samsun arama konumu geçersiz.");
  if (typeof payload !== "string" || !payload || payload.length > 2_000_000)
    throw new Error("Samsun nöbet kaynağının veri biçimi değişmiş.");

  const html = stripNonContent(payload);
  const { day: today, sourceUpdatedAt } = sourceInfo(html);
  if (!activeDutyDates(now).includes(today))
    throw new Error("Samsun kaynağının nöbet tarihi güncel değil. Eski kayıtlar gösterilmedi.");

  const city = normalized(params.city ?? "Samsun");
  if (city !== "samsun" && city !== "sinop") throw new Error("Samsun kaynağı bu il için doğrulanmadı.");
  const province = city === "sinop" ? "Sinop" : "Samsun";
  const sectionId = city === "sinop" ? "sinopNobetBaslik" : "samsunNobetBaslik";
  const sections = elements(
    html,
    "section",
    (tag) => hasClass(tag, "nobet-section") && attribute(tag, "aria-labelledby") === sectionId,
  );
  if (
    sections.length !== 1 ||
    classText(sections[0], "h2", "nobet-section-title") !== `${province} Bugün Nöbetçi Eczaneler`
  )
    throw new Error(`${province} resmî nöbet bölümü doğrulanamadı.`);
  const cards = elements(sections[0], "article", (tag) => hasClass(tag, "nobet-card"));
  if (!cards.length || cards.length > 500) throw new Error(`${province} nöbet kaynağının kart biçimi değişmiş.`);

  const fetchedAt = now.toISOString();
  const verifiedUntil = new Date(Math.min(now.getTime() + 300_000, dutyListEnds(today))).toISOString();
  const places: Place[] = [];
  const ids = new Set<string>();
  let unlocatedCount = 0,
    missingPhone = 0,
    duplicateCount = 0;

  for (const card of cards) {
    const name = classText(card, "span", "nobet-card-name");
    const district = classText(card, "span", "nobet-card-ilce");
    const addressLines = elements(card, "p", (tag) => hasClass(tag, "nobet-card-line")).filter((line) =>
      Array.from(line.matchAll(/<i\b[^>]*>/gi)).some((match) => hasClass(match[0], "fa-house")),
    );
    if (addressLines.length !== 1) throw new Error(`${province} nöbet kaynağının adres biçimi değişmiş.`);
    const address = text(addressLines[0]);
    if (!name || name.length > 200 || !district || district.length > 100 || !address || address.length > 1000)
      throw new Error(`${province} nöbet kaynağının kart bilgileri doğrulanamadı.`);

    const hrefs = Array.from(card.matchAll(/<a\b[^>]*>/gi), (match) => attribute(match[0], "href"));
    const point = pointFromLinks(hrefs, province);
    if (!point) unlocatedCount++;

    const phones = hrefs.filter((href) => /^tel:/i.test(href)).map((href) => phoneNumber(href.slice(4)));
    const phone = phones.length === 1 ? phones[0] : undefined;
    if (!phone) missingPhone++;

    const id = point
      ? `seo-${city}-${normalized(name)}-${point.lat}-${point.lng}`
      : `seo-${city}-unlocated-${normalized(name)}-${normalized(district)}`;
    if (ids.has(id)) {
      duplicateCount++;
      continue;
    }
    ids.add(id);

    let distance: number | undefined;
    if (point) {
      distance = distanceKm(params.lat, params.lng, point.lat, point.lng);
      if (distance > params.radius) continue;
    }

    places.push({
      id,
      name,
      category: "Eczane",
      ...(point ? { lat: point.lat, lng: point.lng, distance, distanceKind: "straight-line" as const } : { distanceKind: "unknown" as const }),
      coordinatesVerified: Boolean(point),
      address: `${address} · ${district}, ${province}`,
      province,
      district,
      phone,
      status: "unknown",
      allDay: false,
      duty: true,
      dutyDate: today,
      verification: "official-duty",
      verifiedUntil,
      verifiedAt: fetchedAt,
      expiresAt: verifiedUntil,
      ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
      fetchedAt,
      source,
      sourceKind: "official",
      sourceUrl: SAMSUN_SOURCE_URL,
      officialSourceUrl: SAMSUN_SOURCE_URL,
      hours: `Resmî nöbet tarihi: ${today.split("-").reverse().join(".")}. Başlangıç ve bitiş aralığı doğrulanmamış; telefonla teyit et.`,
    });
  }

  const warnings: string[] = [];
  if (unlocatedCount) {
    warnings.push(
      `${unlocatedCount} ${province} nöbet kaydının konumu doğrulanamadığı için haritada gösterilmiyor ancak listede yer alıyor.`,
    );
  }
  if (missingPhone) warnings.push(`${missingPhone} ${province} nöbet kaydının telefon bilgisi doğrulanamadı.`);

  const integrity: DataIntegrityReport = {
    sourceCount: cards.length,
    ingestedCount: cards.length - duplicateCount,
    displayedCount: places.length,
    unlocatedCount,
    geocodedCount: 0,
    invalidCoordCount: unlocatedCount,
    missingAddressCount: 0,
    missingPhoneCount: missingPhone,
    duplicateCount,
    expiredCount: 0,
    lossCount: 0,
    lossRate: 0,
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
    officialSourceUrl: SAMSUN_SOURCE_URL,
    fetchedAt,
    ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
    verifiedAt: fetchedAt,
    expiresAt: verifiedUntil,
    coverage: `${province} için ${source} güncel resmî nöbet listesi`,
    integrity,
    ...(warnings.length ? { partial: true, warnings } : {}),
  };
}

export async function searchSamsunPharmacies(params: SearchParams): Promise<PlacesResult> {
  const response = await requestSource(
    SAMSUN_SOURCE_URL,
    { headers: { Accept: "text/html" } },
    { provider: source, province: params.city ?? "Samsun", retries: 1 },
  );
  return parseSamsunPharmacies(await response.text(), params, new Date());
}

export const samsunPharmacyProvider: PlacesProvider = { search: searchSamsunPharmacies };
