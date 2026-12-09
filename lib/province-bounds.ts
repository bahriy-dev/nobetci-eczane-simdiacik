import { PHARMACY_CHAMBERS } from "./pharmacy-sources";

function norm(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i");
}

function slugify(value: string): string {
  return norm(value).replace(/[^a-z0-9]/g, "");
}

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * r) / 2) ** 2 +
    Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLng - aLng) * r) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export type ProvinceMeta = {
  id: number;
  name: string;
  slug: string;
  center: readonly [number, number];
  maxRadiusKm: number;
  neighbors: readonly string[];
};

// Static geographic bounds (center, safe extent radius in km, and adjacent province slugs) for all 81 provinces.
// Radii are calibrated to cover each province's furthest district while rejecting coordinates in wrong regions or swapped lat/lng.
const PROVINCE_GEO: Record<number, { center: [number, number]; maxRadiusKm: number; neighbors: string[] }> = {
  1: { center: [36.9864, 35.3253], maxRadiusKm: 155, neighbors: ["mersin", "nigde", "kayseri", "kahramanmaras", "osmaniye", "hatay"] },
  2: { center: [37.7603, 38.2773], maxRadiusKm: 105, neighbors: ["sanliurfa", "gaziantep", "kahramanmaras", "malatya", "diyarbakir"] },
  3: { center: [38.7507, 30.5567], maxRadiusKm: 130, neighbors: ["kutahya", "eskisehir", "konya", "isparta", "burdur", "denizli", "usak"] },
  4: { center: [39.7191, 43.0503], maxRadiusKm: 120, neighbors: ["kars", "igdir", "van", "bitlis", "mus", "erzurum"] },
  5: { center: [40.6499, 35.8353], maxRadiusKm: 95, neighbors: ["samsun", "tokat", "yozgat", "corum"] },
  6: { center: [39.9334, 32.8597], maxRadiusKm: 155, neighbors: ["bolu", "cankiri", "kirikkale", "kirsehir", "aksaray", "konya", "eskisehir"] },
  7: { center: [36.8866, 30.703], maxRadiusKm: 210, neighbors: ["mugla", "burdur", "isparta", "konya", "karaman", "mersin"] },
  8: { center: [41.1828, 41.8183], maxRadiusKm: 95, neighbors: ["rize", "erzurum", "ardahan"] },
  9: { center: [37.8484, 27.8436], maxRadiusKm: 115, neighbors: ["izmir", "manisa", "denizli", "mugla"] },
  10: { center: [39.6474, 27.888], maxRadiusKm: 150, neighbors: ["canakkale", "bursa", "kutahya", "manisa", "izmir"] },
  11: { center: [40.1435, 29.9753], maxRadiusKm: 80, neighbors: ["bursa", "sakarya", "bolu", "eskisehir", "kutahya"] },
  12: { center: [38.8847, 40.4939], maxRadiusKm: 100, neighbors: ["erzincan", "erzurum", "mus", "diyarbakir", "elazig", "tunceli"] },
  13: { center: [38.4006, 42.1095], maxRadiusKm: 110, neighbors: ["mus", "agri", "van", "siirt", "batman"] },
  14: { center: [40.7395, 31.6116], maxRadiusKm: 110, neighbors: ["duzce", "zonguldak", "karabuk", "cankiri", "ankara", "eskisehir", "bilecik", "sakarya"] },
  15: { center: [37.7248, 30.2887], maxRadiusKm: 105, neighbors: ["antalya", "isparta", "afyonkarahisar", "denizli", "mugla"] },
  16: { center: [40.1826, 29.0675], maxRadiusKm: 120, neighbors: ["yalova", "kocaeli", "sakarya", "bilecik", "kutahya", "balikesir"] },
  17: { center: [40.1553, 26.4142], maxRadiusKm: 130, neighbors: ["edirne", "tekirdag", "balikesir"] },
  18: { center: [40.5972, 33.6213], maxRadiusKm: 100, neighbors: ["kastamonu", "corum", "kirikkale", "ankara", "bolu", "karabuk"] },
  19: { center: [40.5506, 34.9556], maxRadiusKm: 115, neighbors: ["sinop", "samsun", "amasya", "yozgat", "kirikkale", "cankiri", "kastamonu"] },
  20: { center: [37.7828, 29.0966], maxRadiusKm: 120, neighbors: ["manisa", "usak", "afyonkarahisar", "burdur", "mugla", "aydin"] },
  21: { center: [37.9162, 40.2364], maxRadiusKm: 125, neighbors: ["elazig", "bingol", "mus", "batman", "mardin", "sanliurfa", "adiyaman", "malatya"] },
  22: { center: [41.6771, 26.5557], maxRadiusKm: 130, neighbors: ["kirklareli", "tekirdag", "canakkale"] },
  23: { center: [38.681, 39.2264], maxRadiusKm: 110, neighbors: ["tunceli", "bingol", "diyarbakir", "malatya", "erzincan"] },
  24: { center: [39.75, 39.4914], maxRadiusKm: 135, neighbors: ["giresun", "gumushane", "bayburt", "erzurum", "bingol", "tunceli", "elazig", "malatya", "sivas"] },
  25: { center: [39.9043, 41.2679], maxRadiusKm: 155, neighbors: ["rize", "artvin", "ardahan", "kars", "agri", "mus", "bingol", "erzincan", "bayburt"] },
  26: { center: [39.7744, 30.5191], maxRadiusKm: 125, neighbors: ["bilecik", "bolu", "ankara", "konya", "afyonkarahisar", "kutahya"] },
  27: { center: [37.0662, 37.3833], maxRadiusKm: 100, neighbors: ["kahramanmaras", "adiyaman", "sanliurfa", "kilis", "hatay", "osmaniye"] },
  28: { center: [40.9128, 38.3895], maxRadiusKm: 105, neighbors: ["trabzon", "gumushane", "erzincan", "sivas", "ordu"] },
  29: { center: [40.4603, 39.4814], maxRadiusKm: 90, neighbors: ["trabzon", "bayburt", "erzincan", "giresun"] },
  30: { center: [37.5744, 43.7408], maxRadiusKm: 100, neighbors: ["van", "sirnak"] },
  31: { center: [36.2025, 36.1606], maxRadiusKm: 115, neighbors: ["adana", "osmaniye", "gaziantep", "kilis"] },
  32: { center: [37.7648, 30.5566], maxRadiusKm: 110, neighbors: ["afyonkarahisar", "konya", "antalya", "burdur"] },
  33: { center: [36.7978, 34.6298], maxRadiusKm: 175, neighbors: ["antalya", "karaman", "konya", "nigde", "adana"] },
  34: { center: [41.0082, 28.9784], maxRadiusKm: 95, neighbors: ["tekirdag", "kocaeli", "yalova", "kirklareli"] },
  35: { center: [38.4237, 27.1428], maxRadiusKm: 125, neighbors: ["balikesir", "manisa", "aydin"] },
  36: { center: [40.6013, 43.0975], maxRadiusKm: 100, neighbors: ["ardahan", "igdir", "agri", "erzurum"] },
  37: { center: [41.3765, 33.777], maxRadiusKm: 120, neighbors: ["sinop", "corum", "cankiri", "karabuk", "bartin"] },
  38: { center: [38.7312, 35.4787], maxRadiusKm: 135, neighbors: ["nevsehir", "yozgat", "sivas", "kahramanmaras", "adana", "nigde"] },
  39: { center: [41.737, 27.2236], maxRadiusKm: 100, neighbors: ["edirne", "tekirdag", "istanbul"] },
  40: { center: [39.1461, 34.1606], maxRadiusKm: 90, neighbors: ["kirikkale", "yozgat", "nevsehir", "aksaray", "ankara"] },
  41: { center: [40.7654, 29.9407], maxRadiusKm: 80, neighbors: ["istanbul", "yalova", "bursa", "sakarya"] },
  42: { center: [37.8714, 32.4846], maxRadiusKm: 185, neighbors: ["ankara", "aksaray", "nigde", "mersin", "karaman", "antalya", "isparta", "afyonkarahisar", "eskisehir"] },
  43: { center: [39.4242, 29.9833], maxRadiusKm: 115, neighbors: ["bursa", "bilecik", "eskisehir", "afyonkarahisar", "usak", "manisa", "balikesir"] },
  44: { center: [38.3552, 38.3095], maxRadiusKm: 120, neighbors: ["sivas", "erzincan", "elazig", "diyarbakir", "adiyaman", "kahramanmaras"] },
  45: { center: [38.6126, 27.4334], maxRadiusKm: 130, neighbors: ["balikesir", "kutahya", "usak", "denizli", "aydin", "izmir"] },
  46: { center: [37.5813, 36.9275], maxRadiusKm: 125, neighbors: ["kayseri", "sivas", "malatya", "adiyaman", "gaziantep", "osmaniye", "adana"] },
  47: { center: [37.3133, 40.7354], maxRadiusKm: 115, neighbors: ["diyarbakir", "batman", "siirt", "sirnak", "sanliurfa"] },
  48: { center: [37.2152, 28.3637], maxRadiusKm: 165, neighbors: ["aydin", "denizli", "burdur", "antalya"] },
  49: { center: [38.7322, 41.4899], maxRadiusKm: 105, neighbors: ["erzurum", "agri", "bitlis", "batman", "diyarbakir", "bingol"] },
  50: { center: [38.625, 34.7151], maxRadiusKm: 85, neighbors: ["kirsehir", "yozgat", "kayseri", "nigde", "aksaray"] },
  51: { center: [37.9698, 34.6764], maxRadiusKm: 95, neighbors: ["aksaray", "nevsehir", "kayseri", "adana", "mersin", "konya"] },
  52: { center: [40.9862, 37.8797], maxRadiusKm: 105, neighbors: ["samsun", "tokat", "sivas", "giresun"] },
  53: { center: [41.0201, 40.5234], maxRadiusKm: 85, neighbors: ["trabzon", "bayburt", "erzurum", "artvin"] },
  54: { center: [40.7569, 30.3781], maxRadiusKm: 85, neighbors: ["kocaeli", "duzce", "bolu", "bilecik", "bursa"] },
  55: { center: [41.2867, 36.33], maxRadiusKm: 115, neighbors: ["sinop", "corum", "amasya", "tokat", "ordu"] },
  56: { center: [37.9274, 41.9422], maxRadiusKm: 90, neighbors: ["bitlis", "van", "sirnak", "mardin", "batman"] },
  57: { center: [42.0231, 35.1531], maxRadiusKm: 100, neighbors: ["kastamonu", "corum", "samsun"] },
  58: { center: [39.7477, 37.0179], maxRadiusKm: 175, neighbors: ["tokat", "ordu", "giresun", "erzincan", "malatya", "kahramanmaras", "kayseri", "yozgat"] },
  59: { center: [40.978, 27.511], maxRadiusKm: 95, neighbors: ["edirne", "kirklareli", "istanbul", "canakkale"] },
  60: { center: [40.3139, 36.5544], maxRadiusKm: 115, neighbors: ["samsun", "ordu", "sivas", "yozgat", "amasya"] },
  61: { center: [41.0027, 39.7168], maxRadiusKm: 95, neighbors: ["giresun", "gumushane", "bayburt", "rize"] },
  62: { center: [39.1062, 39.5483], maxRadiusKm: 95, neighbors: ["erzincan", "bingol", "elazig"] },
  63: { center: [37.1591, 38.7969], maxRadiusKm: 145, neighbors: ["gaziantep", "adiyaman", "diyarbakir", "mardin"] },
  64: { center: [38.6823, 29.4082], maxRadiusKm: 85, neighbors: ["kutahya", "afyonkarahisar", "denizli", "manisa"] },
  65: { center: [38.4942, 43.38], maxRadiusKm: 150, neighbors: ["agri", "bitlis", "siirt", "sirnak", "hakkari"] },
  66: { center: [39.8222, 34.8081], maxRadiusKm: 115, neighbors: ["corum", "amasya", "tokat", "sivas", "kayseri", "nevsehir", "kirsehir", "kirikkale"] },
  67: { center: [41.4527, 31.7876], maxRadiusKm: 80, neighbors: ["duzce", "bolu", "karabuk", "bartin"] },
  68: { center: [38.3705, 34.0269], maxRadiusKm: 85, neighbors: ["ankara", "kirsehir", "nevsehir", "nigde", "konya"] },
  69: { center: [40.2552, 40.2249], maxRadiusKm: 70, neighbors: ["trabzon", "rize", "erzurum", "erzincan", "gumushane"] },
  70: { center: [37.1811, 33.215], maxRadiusKm: 105, neighbors: ["konya", "mersin", "antalya"] },
  71: { center: [39.8468, 33.5153], maxRadiusKm: 80, neighbors: ["ankara", "cankiri", "corum", "yozgat", "kirsehir"] },
  72: { center: [37.8836, 41.1278], maxRadiusKm: 85, neighbors: ["mus", "bitlis", "siirt", "mardin", "diyarbakir"] },
  73: { center: [37.522, 42.457], maxRadiusKm: 100, neighbors: ["mardin", "siirt", "van", "hakkari"] },
  74: { center: [41.635, 32.3366], maxRadiusKm: 70, neighbors: ["zonguldak", "karabuk", "kastamonu"] },
  75: { center: [41.1105, 42.7022], maxRadiusKm: 75, neighbors: ["artvin", "erzurum", "kars"] },
  76: { center: [39.9237, 44.045], maxRadiusKm: 75, neighbors: ["kars", "agri"] },
  77: { center: [40.655, 29.2769], maxRadiusKm: 55, neighbors: ["istanbul", "kocaeli", "bursa"] },
  78: { center: [41.1955, 32.6231], maxRadiusKm: 70, neighbors: ["bartin", "kastamonu", "cankiri", "bolu", "zonguldak"] },
  79: { center: [36.7184, 37.1212], maxRadiusKm: 45, neighbors: ["gaziantep", "hatay"] },
  80: { center: [37.0734, 36.2508], maxRadiusKm: 75, neighbors: ["kahramanmaras", "gaziantep", "hatay", "adana"] },
  81: { center: [40.8438, 31.1565], maxRadiusKm: 65, neighbors: ["zonguldak", "bolu", "sakarya"] },
};

export const PROVINCES_META: readonly ProvinceMeta[] = Object.freeze(
  PHARMACY_CHAMBERS.map((c) => {
    const geo = PROVINCE_GEO[c.provinceId];
    return Object.freeze({
      id: c.provinceId,
      name: c.province,
      slug: slugify(c.province),
      center: Object.freeze([geo.center[0], geo.center[1]] as const),
      maxRadiusKm: geo.maxRadiusKm,
      neighbors: Object.freeze([...geo.neighbors]),
    });
  }),
);

const ALIASES: Record<string, string> = {
  icel: "mersin",
  afyon: "afyonkarahisar",
  kmaras: "kahramanmaras",
  kahramanmaras: "kahramanmaras",
  antep: "gaziantep",
  urfa: "sanliurfa",
  maras: "kahramanmaras",
};

const byKey = new Map<string, ProvinceMeta>();
for (const p of PROVINCES_META) {
  byKey.set(norm(p.name), p);
  byKey.set(p.slug, p);
}

export function resolveProvince(input?: string | null): ProvinceMeta | undefined {
  if (!input) return undefined;
  const cleaned = norm(input).replace(/\s+ili$/i, "").trim();
  const slug = slugify(cleaned);
  return byKey.get(cleaned) ?? byKey.get(slug) ?? byKey.get(ALIASES[slug] ?? "");
}

export function isTurkeyCoordinate(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 35.5 &&
    lat <= 42.5 &&
    lng >= 25.5 &&
    lng <= 45.0
  );
}

export function isLikelySwappedLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat < 35 && lng >= 35 && lng <= 43 && lat >= 25 && lat <= 35;
}

export function validateCoordinateForProvince(
  lat: number,
  lng: number,
  provinceInput?: string | null,
): { valid: boolean; reason?: "non-finite" | "out-of-turkey" | "swapped" | "out-of-province"; distanceFromCenterKm?: number } {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { valid: false, reason: "non-finite" };
  if (isLikelySwappedLatLng(lat, lng)) return { valid: false, reason: "swapped" };
  if (!isTurkeyCoordinate(lat, lng)) return { valid: false, reason: "out-of-turkey" };
  const province = resolveProvince(provinceInput);
  if (!province) return { valid: true };
  const d = haversineKm(province.center[0], province.center[1], lat, lng);
  if (d > province.maxRadiusKm) {
    return { valid: false, reason: "out-of-province", distanceFromCenterKm: d };
  }
  return { valid: true, distanceFromCenterKm: d };
}

export function neighborProvincesForPoint(lat: number, lng: number, primaryCity: string, searchRadiusKm: number): ProvinceMeta[] {
  const primary = resolveProvince(primaryCity);
  if (!primary || !isTurkeyCoordinate(lat, lng)) return [];
  // Include neighboring provinces whose center or border is plausibly within reach of the search point.
  // Because province centers can be 50-140 km from their borders (e.g. İstanbul center vs Gebze is ~45km, Ankara vs Kırıkkale is ~60km),
  // check neighbor if distance to neighbor center <= neighbor.maxRadiusKm + searchRadiusKm.
  return primary.neighbors
    .map((slug) => byKey.get(slug))
    .filter((n): n is ProvinceMeta => {
      if (!n) return false;
      const dist = haversineKm(lat, lng, n.center[0], n.center[1]);
      return dist <= n.maxRadiusKm + Math.max(searchRadiusKm, 10);
    });
}
