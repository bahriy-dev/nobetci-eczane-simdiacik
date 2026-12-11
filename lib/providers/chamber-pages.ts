import {
  distanceKm,
  normalized,
  type DataIntegrityReport,
  type Place,
  type PlacesResult,
  type SearchParams,
} from "../places";
import { SourceFailure, classifySourceFailure, parseRetryAfterSeconds } from "../source-request";
import { activeDutyDates, dutyListEnds, turkeyDay, verifiedShiftStatus } from "../duty-day";
import { listRegions } from "../regions";
import { plateForCity } from "./eczaneler-org";
import { PHARMACY_CHAMBERS } from "../pharmacy-sources";
import { cachedPharmacyPoint, getCachedPharmacyPointSync, type EstimatedPoint } from "../geocode";
import { z } from "zod";
import { ORDU_DISTRICT_LISTS } from "../official-lists";
import { resolveProvince, validateCoordinateForProvince } from "../province-bounds";
import { logEvent, recordProviderCall } from "../logger";
import { sharedState } from "../shared-state";

type PageRequest = { url: string; form?: Record<string, string> };
type PageOptions = {
  locate?: boolean;
  schedule?: boolean;
  areaCode?: string;
  parts?: [string, string][];
  request?: (days: string[]) => PageRequest;
  prepare?: (html: string) => string;
  lines?: (body: string, days: string[]) => string[];
  phoneNote?: string;
};
type ChamberPage = {
  url: string;
  source: string;
  center: [number, number];
  siblings?: string[];
} & PageOptions;

const page = (
  url: string,
  source: string,
  center: [number, number],
  siblings?: string[],
  options: PageOptions = {},
): ChamberPage => ({ url, source, center, siblings, ...options });

export const CHAMBER_PAGES: Readonly<Record<string, ChamberPage>> = Object.freeze({
  adana: page("https://www.adanaeo.org.tr/nobetci-eczaneler", "Adana Eczacı Odası", [36.9864, 35.3253]),
  adiyaman: page("https://www.adiyamaneo.org.tr/nobetci-eczaneler", "Adıyaman Eczacı Odası", [37.7603, 38.2773]),
  aksaray: page("https://www.aksarayeo.org.tr/nobetci-eczaneler/68", "Aksaray Eczacı Odası", [38.3705, 34.0269], ["kirsehir"]),
  kirsehir: page("https://www.aksarayeo.org.tr/nobetci-eczaneler/40", "Aksaray Eczacı Odası · Kırşehir", [39.1461, 34.1606], ["aksaray"]),
  antalya: page("https://www.antalyaeo.org.tr/tr/nobetci-eczaneler", "Antalya Eczacı Odası", [36.8866, 30.703]),
  aydin: page("https://www.aydineczaciodasi.org.tr/nobetci-eczaneler", "Aydın Eczacı Odası", [37.8484, 27.8436]),
  balikesir: page("https://www.balikesireczaciodasi.org.tr/nobetci-eczaneler", "Balıkesir Eczacı Odası", [39.6474, 27.888]),
  batman: page("https://batmaneczaciodasi.org.tr/nobetci-eczaneler/72", "Batman Eczacı Odası", [37.8836, 41.1278], ["mus"]),
  mus: page("https://batmaneczaciodasi.org.tr/nobetci-eczaneler/49", "Batman Eczacı Odası · Muş", [38.7322, 41.4899], ["batman"]),
  burdur: page("https://www.burdureo.org.tr/nobetci-eczaneler", "Burdur Eczacı Odası", [37.7248, 30.2887]),
  bursa: page("https://www.beo.org.tr/nobetci-eczaneler", "Bursa Eczacı Odası", [40.1826, 29.0675]),
  denizli: page("https://denizlieczaciodasi.org.tr/nobetci-eczaneler", "Denizli Eczacı Odası", [37.7828, 29.0966]),
  diyarbakir: page("https://diyarbakireo.org.tr/nobetci-eczaneler", "Diyarbakır Eczacı Odası", [37.9162, 40.2364]),
  eskisehir: page("https://www.eskisehireo.org.tr/nobetkarti", "Eskişehir Eczacı Odası", [39.7744, 30.5191], ["bilecik"]),
  bilecik: page("https://www.eskisehireo.org.tr/nobetkarti", "Eskişehir Eczacı Odası · Bilecik", [40.1435, 29.9753], ["eskisehir"]),
  kahramanmaras: page("https://www.kahramanmaraseo.org.tr/nobetci-eczaneler", "Kahramanmaraş Eczacı Odası", [37.5813, 36.9275]),
  kastamonu: page("https://kastamonueo.org.tr/nobetci-eczaneler/37", "Kastamonu Eczacı Odası", [41.3765, 33.777], ["cankiri", "karabuk"]),
  cankiri: page("https://kastamonueo.org.tr/nobetci-eczaneler/18", "Kastamonu Eczacı Odası · Çankırı", [40.5972, 33.6213], ["kastamonu", "karabuk"]),
  karabuk: page("https://kastamonueo.org.tr/nobetci-eczaneler/78", "Kastamonu Eczacı Odası · Karabük", [41.1955, 32.6231], ["kastamonu", "cankiri"]),
  izmir: page("https://www.izmireczaciodasi.org.tr/nobetci-eczaneler", "İzmir Eczacı Odası", [38.4237, 27.1428]),
  kirklareli: page("https://kirklarelieo.org.tr/nobetci-eczaneler", "Kırklareli Eczacı Odası", [41.737, 27.2236]),
  kocaeli: page("https://www.kocaelieo.org.tr/nobetci-eczaneler", "Kocaeli Eczacı Odası", [40.7654, 29.9407]),
  manisa: page("https://www.manisaeczaciodasi.org.tr/nobetci-eczaneler", "Manisa Eczacı Odası", [38.6126, 27.4334]),
  mardin: page("https://www.mardineczaciodasi.org.tr/nobetci-eczaneler", "Mardin Eczacı Odası", [37.3133, 40.7354]),
  mersin: page("https://www.mersineczaciodasi.org.tr/nobetci-eczaneler", "Mersin Eczacı Odası", [36.7978, 34.6298]),
  mugla: page("https://www.muglaeczaciodasi.org.tr/nobetci-eczaneler", "Muğla Eczacı Odası", [37.2152, 28.3637]),
  nevsehir: page("https://www.nevsehireo.org.tr/nobetci-eczaneler", "Nevşehir Eczacı Odası", [38.625, 34.7151]),
  nigde: page("https://neo.org.tr/nobetci-eczaneler", "Niğde Eczacı Odası", [37.9698, 34.6764]),
  osmaniye: page("https://www.osmaniyeeczaciodasi.org.tr/nobetci-eczaneler", "Osmaniye Eczacı Odası", [37.0734, 36.2508]),
  siirt: page("https://siirteo.org.tr/nobetci-eczaneler", "Siirt Eczacı Odası", [37.9274, 41.9422]),
  sirnak: page("https://sirnakeo.org.tr/nobetci-eczaneler", "Şırnak Eczacı Odası", [37.522, 42.457]),
  yozgat: page("https://www.yozgateo.org.tr/nobetci-eczaneler", "Yozgat Eczacı Odası", [39.8222, 34.8081]),
  zonguldak: page("https://www.zeo.org.tr/nobetci-eczaneler/67", "Zonguldak Eczacı Odası", [41.4527, 31.7876], ["bartin"]),
  bartin: page("https://www.zeo.org.tr/nobetci-eczaneler/74", "Zonguldak Eczacı Odası · Bartın", [41.635, 32.3366], ["zonguldak"]),
  afyonkarahisar: page("https://www.afyoneczaciodasi.org.tr/nobetci-eczaneler", "Afyonkarahisar Eczacı Odası", [38.7507, 30.5567]),
  agri: page("https://agrieo.org.tr/nobetci-eczaneler", "Ağrı Eczacı Odası", [39.7191, 43.0503]),
  canakkale: page("https://www.canakkaleeo.org.tr/nobetci-eczaneler", "Çanakkale Eczacı Odası", [40.1553, 26.4142]),
  corum: page("https://www.corumeo.org.tr/nobetci-eczaneler", "Çorum Eczacı Odası", [40.5506, 34.9556]),
  duzce: page("https://duzceeo.org/nobetci-eczaneler", "Düzce Eczacı Odası", [40.8438, 31.1565]),
  erzincan: page("https://erzincaneo.org.tr/nobetci-eczaneler", "Erzincan Eczacı Odası", [39.75, 39.4914]),
  erzurum: page("https://www.erzurumeo.org.tr/nobetci-eczaneler/25", "Erzurum Eczacı Odası", [39.9043, 41.2679]),
  kars: page("https://www.erzurumeo.org.tr/nobetci-eczaneler/36", "Erzurum Eczacı Odası · Kars", [40.6013, 43.0975]),
  bayburt: page("https://www.erzurumeo.org.tr/nobetci-eczaneler/69", "Erzurum Eczacı Odası · Bayburt", [40.2552, 40.2249]),
  ardahan: page("https://www.erzurumeo.org.tr/nobetci-eczaneler/75", "Erzurum Eczacı Odası · Ardahan", [41.1105, 42.7022]),
  igdir: page("https://www.erzurumeo.org.tr/nobetci-eczaneler/76", "Erzurum Eczacı Odası · Iğdır", [39.9237, 44.045]),
  hatay: page("https://www.hatayeo.org.tr/nobetci-eczaneler", "Hatay Eczacı Odası", [36.2025, 36.1606]),
  isparta: page("https://www.ispartaeo.org.tr/nobetci-eczaneler", "Isparta Eczacı Odası", [37.7648, 30.5566]),
  kutahya: page("https://www.kutahyaeo.org.tr/nobetci-eczaneler", "Kütahya Eczacı Odası", [39.4242, 29.9833]),
  sakarya: page("https://www.seo.org.tr/nobetci-eczaneler", "Sakarya Eczacı Odası", [40.7569, 30.3781]),
  bolu: page("https://www.seo.org.tr/nobetci-eczaneler/14", "Sakarya Eczacı Odası · Bolu", [40.7395, 31.6116]),
  sivas: page("https://sivaseo.org.tr/nobetci-eczaneler", "Sivas Eczacı Odası", [39.7477, 37.0179]),
  tekirdag: page("https://www.teo.org.tr/nobetci-eczaneler", "Tekirdağ Eczacı Odası", [40.978, 27.511]),
  trabzon: page("https://www.trabzoneczaciodasi.org.tr/nobetci-eczaneler/61", "Trabzon Eczacı Odası", [41.0027, 39.7168]),
  artvin: page("https://www.trabzoneczaciodasi.org.tr/nobetci-eczaneler/8", "Trabzon Eczacı Odası · Artvin", [41.1828, 41.8183]),
  gumushane: page("https://www.trabzoneczaciodasi.org.tr/nobetci-eczaneler/29", "Trabzon Eczacı Odası · Gümüşhane", [40.4603, 39.4814]),
  van: page("https://www.vaneczaciodasi.org.tr/nobetci-eczaneler", "Van Eczacı Odası", [38.4942, 43.38], ["bitlis", "hakkari"]),
  bitlis: page("https://www.vaneczaciodasi.org.tr/nobetci-eczaneler", "Van Eczacı Odası · Bitlis", [38.4006, 42.1095], ["van", "hakkari"]),
  hakkari: page("https://www.vaneczaciodasi.org.tr/nobetci-eczaneler", "Van Eczacı Odası · Hakkari", [37.5744, 43.7408], ["van", "bitlis"]),
  malatya: page("https://www.malatyaeczaciodasi.org.tr/nobetci-eczaneler", "Malatya Eczacı Odası", [38.3552, 38.3095], undefined, { locate: true }),
  usak: page("https://usakeczaciodasi.org.tr/usak-nobetci-eczaneler", "Uşak Eczacı Odası", [38.6823, 29.4082], undefined, {
    locate: true,
    areaCode: "0276",
  }),
  tokat: page("https://tokateo.org/NobetciEczane.aspx", "Tokat Eczacı Odası · Merkez", [40.3139, 36.5544], undefined, {
    locate: true,
    schedule: true,
  }),
  ordu: page("https://ordueczaciodasi.org.tr/nobetci-eczaneler/", "Ordu Eczacı Odası", [40.9862, 37.8797], undefined, {
    parts: ORDU_DISTRICT_LISTS.map(({ district, url }) => [district, url]),
  }),
  sanliurfa: page("https://sanliurfaeo.org.tr/nobetci-eczaneler", "Şanlıurfa Eczacı Odası", [37.1591, 38.7969], undefined, {
    locate: true,
    lines: sanliurfaLines,
    request: (days) => ({
      url: `https://portal.sanliurfaeo.birodam.org.tr/auth-server/api/duty-rosters/list-grouped?page=0&size=200&sort=id,asc&dutyDateFrom=${days.at(-1)}&dutyDateTo=${days[0]}`,
    }),
  }),
  giresun: page("https://giresuneczaciodasi.org.tr/giresun_nobetci_eczaneler", "Giresun Eczacı Odası", [40.9128, 38.3895], undefined, {
    locate: true,
    lines: giresunLines,
    request: () => ({ url: "https://giresuneczaciodasi.org.tr/api/pharmacies" }),
  }),
  elazig: page("https://www.elazigeczaciodasi.org.tr/nobetci-eczaneler", "Elazığ Eczacı Odası", [38.681, 39.2264], ["bingol", "tunceli"], {
    request: elazigSearch,
  }),
  bingol: page("https://www.elazigeczaciodasi.org.tr/nobetci-eczaneler", "Elazığ Eczacı Odası · Bingöl", [38.8847, 40.4939], ["elazig", "tunceli"], {
    request: elazigSearch,
  }),
  tunceli: page("https://www.elazigeczaciodasi.org.tr/nobetci-eczaneler", "Elazığ Eczacı Odası · Tunceli", [39.1062, 39.5483], ["elazig", "bingol"], {
    request: elazigSearch,
  }),
  karaman: page("https://karamaneo.org.tr/nobet-listesi", "Karaman Eczacı Odası", [37.1811, 33.215], undefined, {
    prepare: karamanMarkup,
  }),
  edirne: page("https://www.edirneeo.org.tr/nobetci-eczaneler", "Edirne Eczacı Odası", [41.6771, 26.5557]),
  rize: page("https://rizeeczaciodasi.org.tr/nobetci-eczane", "Rize Eczacı Odası", [41.0201, 40.5234], undefined, {
    prepare: rizeMarkup,
  }),
  konya: page("https://www.konyanobetcieczaneleri.com/", "Konya Eczacı Odası", [37.8714, 32.4846], undefined, {
    locate: true,
    lines: konyaLines,
    phoneNote: "Konya nöbet sitesi telefonları yalnızca kendi sayfasında gösteriyor; aramak için resmî listeyi aç.",
  }),
});

export const chamberPageFor = (city: string) => {
  const resolved = resolveProvince(city);
  return CHAMBER_PAGES[resolved?.slug ?? normalized(city).trim()];
};

function elazigSearch(days: string[]): PageRequest {
  const day = days.at(-1)!;
  return {
    url: "https://www.elazigeczaciodasi.org.tr/nobetci-eczaneler",
    form: { tarih1: day, tarih2: day, ilce: "", gnr: "ARA" },
  };
}

function karamanMarkup(html: string) {
  return html
    .replace(/N[öo]bet[çc]i Eczaneler\s*<br\s*\/?>\s*(\d{2}-\d{2}-\d{4})/gi, "Nöbetçi Eczaneler $1")
    .replace(/<h4>\s*(?:<i[^>]*><\/i>)?\s*([^<]{2,60}?)\s*<\/h4>/gi, (tag, name: string) =>
      /eczane/i.test(name) ? tag : `<h4>${name} ECZANESİ</h4>`,
    );
}

const monthNames = [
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
const isoOf = (day: string, month: string, year: number) => {
  const m = monthNames.indexOf(normalized(month)) + 1;
  return m ? `${year}-${String(m).padStart(2, "0")}-${day.padStart(2, "0")}` : undefined;
};

function rizeMarkup(html: string) {
  const heading = html.match(/(\d{1,2})\s+(\p{L}+)\s+(20\d\d)/u),
    year = Number(heading?.[3]),
    day = heading ? isoOf(heading[1], heading[2], year) : undefined;
  const marked = html
    .replace(/<h3([^>]*leading-snug[^>]*)>\s*([^<]{2,60}?)\s*<\/h3>/g, (tag, attrs: string, name: string) =>
      /eczane/i.test(name) ? tag : `<h3${attrs}>${name} ECZANESİ</h3>`,
    )
    .replace(
      /N[öo]bet:\s*(\d{1,2})\s+(\p{L}+)\s+(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2})\s+(\p{L}+)\s+(\d{1,2}:\d{2})/gu,
      (whole, d1: string, m1: string, t1: string, d2: string, m2: string, t2: string) => {
        const start = isoOf(d1, m1, year),
          end = isoOf(d2, m2, normalized(m2) === "ocak" && normalized(m1) === "aralik" ? year + 1 : year);
        return start && end ? `${dotted(start)} ${t1} / ${dotted(end)} ${t2} nöbetçidir.` : whole;
      },
    );
  return day ? `<input type="date" name="tarih1" value="${day}">${marked}` : marked;
}

function konyaLines(body: string, days: string[]) {
  const title = body.match(/<title>[^<]*?(\d{1,2})\s+(\p{L}+)\s+(20\d\d)/u),
    day = title ? isoOf(title[1], title[2], Number(title[3])) : undefined;
  if (!day) return [];
  const decodeAttr = (value: string) =>
    value.replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
  const rows: ApiRow[] = body
    .split(/<article\b/)
    .slice(1)
    .flatMap((card) => {
      const attr = (name: string) => decodeAttr(card.match(new RegExp(`data-${name}="([^"]*)"`))?.[1] ?? "");
      const name = attr("ad"),
        region = attr("bolge"),
        kind = attr("tur"),
        number = attr("no");
      if (!name || !region || !/^(merkez|ilce)$/.test(kind)) return [];
      const hours = card.match(/(\d{2}:\d{2})\s*[–-]\s*(\d{2}:\d{2})/);
      return [
        {
          day,
          name: `${name} ECZANESİ`,
          district: kind === "ilce" ? region : undefined,
          address: kind === "merkez" ? `${region} · ${number}. nöbet bölgesi` : `${region} ilçesi`,
          from: hours?.[1] ?? "08:30",
          to: hours?.[2] ?? "08:30",
        },
      ];
    });
  return apiLines([day, ...days.filter((item) => item !== day)], rows);
}

const dotted = (iso: string) => iso.split("-").reverse().join(".");
const nextDay = (iso: string) => turkeyDay(Date.parse(`${iso}T12:00:00+03:00`) + 86_400_000);
type ApiRow = {
  day: string;
  name: string;
  district?: string;
  address: string;
  phone?: string;
  lat?: number | null;
  lng?: number | null;
  from: string;
  to: string;
};

function apiLines(days: string[], rows: ApiRow[]) {
  return [
    `⟦DATE:${days[0]}⟧`,
    ...rows.flatMap((row) => {
      const point =
        row.lat && row.lng && Number.isFinite(row.lat) && Number.isFinite(row.lng)
          ? [`⟦GEO:${row.lat},${row.lng}⟧`]
          : [];
      const ends = row.to <= row.from ? nextDay(row.day) : row.day;
      return [
        row.name,
        ...(row.district ? [row.district] : []),
        row.address,
        ...(row.phone ? [`⟦TEL:${row.phone}⟧`] : []),
        ...point,
        `${dotted(row.day)} ${row.from} / ${dotted(ends)} ${row.to}`,
      ];
    }),
  ];
}

const text = z.string().trim().max(300);
const coordinate = z.unknown().transform((value) => {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value.trim().replace(",", "."))
        : NaN;
  return Number.isFinite(number) ? number : null;
});
const urfaRosters = z.object({
  content: z.array(
    z.object({
      dutyDate: z.string(),
      regionName: text.nullable().optional(),
      dutyList: z.array(
        z.object({
          eczane: z.object({
            name: text,
            phone: text.nullable().optional(),
            location: text.nullable().optional(),
            district: text.nullable().optional(),
            latitude: coordinate,
            longitude: coordinate,
          }),
        }),
      ),
    }),
  ),
});

function sanliurfaLines(body: string, days: string[]) {
  const rosters = urfaRosters
    .parse(JSON.parse(body))
    .content.filter((roster) => days.includes(roster.dutyDate.slice(0, 10)));
  return apiLines(
    days,
    rosters.flatMap((roster) => {
      const day = roster.dutyDate.slice(0, 10),
        from = roster.dutyDate.slice(11, 16) || "08:30";
      return roster.dutyList.map(({ eczane }) => {
        const [, name, hint] = eczane.name.match(/^(.*?)\s*(?:\(([^)]*)\))?$/)!;
        const district = eczane.district && !/merkez/i.test(eczane.district) ? eczane.district : undefined;
        return {
          day,
          name,
          district,
          address: [eczane.location, hint].filter(Boolean).join(" · "),
          phone: eczane.phone ?? undefined,
          lat: eczane.latitude,
          lng: eczane.longitude,
          from,
          to: from,
        };
      });
    }),
  );
}

const giresunRows = z.array(
  z.object({
    name: text,
    address: text,
    phone: text.nullable().optional(),
    district: text.nullable().optional(),
    is_duty: z.boolean().optional(),
    duty_status: text.nullable().optional(),
    date: z.string(),
    lat: coordinate,
    lng: coordinate,
  }),
);

function giresunLines(body: string, days: string[]) {
  return apiLines(
    days,
    giresunRows
      .parse(JSON.parse(body))
      .filter((row) => days.some((day) => row.date === dotted(day)) && row.is_duty !== false)
      .map((row) => {
        const hours = row.duty_status?.match(/(\d{1,2})[:.](\d{2})\s*-\s*(\d{1,2})[:.](\d{2})/);
        const [from, to] = hours
          ? [`${hours[1].padStart(2, "0")}:${hours[2]}`, `${hours[3].padStart(2, "0")}:${hours[4]}`]
          : ["08:00", "08:00"];
        return {
          day: row.date.split(".").reverse().join("-"),
          name: row.name,
          district: row.district ?? undefined,
          address: row.address,
          phone: row.phone ?? undefined,
          lat: row.lat,
          lng: row.lng,
          from,
          to,
        };
      }),
  );
}

const entities: Record<string, string> = { nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
const decode = (value: string) =>
  value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e[0] !== "#") return entities[e.toLowerCase()] ?? whole;
    const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
const geoPattern =
  /(?:[?&](?:q|query|ll|daddr|destination)=|@|\/place\/|\/dir\/\/?)\s*(-?\d{2}\.\d{3,})\s*(?:,|%2C)\s*(-?\d{2}\.\d{3,})/i;

export function pageLines(html: string) {
  let h = html,
    previous;
  do {
    previous = h;
    h = h
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style|noscript|svg|select)\b[\s\S]*?<\/\1\s*>/gi, " ");
  } while (h !== previous);
  h = h.replace(/<input\b[^>]*>/gi, (tag) => {
    const value =
      /type\s*=\s*["']?date/i.test(tag) && /name\s*=\s*["']?tarih/i.test(tag)
        ? tag.match(/value\s*=\s*["'](20\d\d-\d\d-\d\d)["']/)?.[1]
        : undefined;
    return value ? `\n⟦DATE:${value}⟧\n` : " ";
  });
  h = h.replace(/<a\b((?:[^>"']|"[^"]{0,400}"|'[^']{0,400}')*)>([\s\S]*?)<\/a\s*>/gi, (_, attrs: string, inner: string) => {
    const href = decode(attrs.match(/href\s*=\s*["']([^"']*)["']/i)?.[1] ?? "");
    if (/^tel:/i.test(href)) return `\n⟦TEL:${href.slice(4).trim()}⟧\n${/eczane/i.test(inner) ? inner + "\n" : ""}`;
    const geo = href.match(geoPattern);
    if (geo && nameLine.test(inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()))
      return `\n${inner}\n⟦GEO:${geo[1]},${geo[2]}⟧\n`;
    return geo ? `\n⟦GEO:${geo[1]},${geo[2]}⟧\n${inner}\n` : `\n${inner}\n`;
  });
  h = h.replace(/<img\b[^>]*>/gi, (tag) => {
    const geo = decode(tag).match(geoPattern);
    return geo ? `\n⟦GEO:${geo[1]},${geo[2]}⟧\n` : " ";
  });
  h = h
    .replace(
      /<\/?(?:h[1-6]|p|div|li|tr|td|th|br|section|article|header|span|strong|b|small|table|ul|ol|label|button)\b[^>]*>/gi,
      "\n",
    )
    .replace(/<[^>]+>/g, " ");
  return decode(h)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

type RawRecord = { name: string; phones: string[]; geo?: [number, number]; text: string[]; district?: string };
const nameLine = /^(?!.*(?:nöbetçi|nobetci|bugün|listesi|eczaneler(?!\p{L})))(?:.{2,90}?\s)?ECZANES[İIiı](?!\p{L})/iu;
const plainPhone = /^\+?[\d\s()-]{10,18}$/;

function headingDistrict(line: string, districts: Map<string, string>) {
  const n = normalized(line).replace(/\s+/g, " ").trim();
  const base = n.replace(/\s*(?:bugun\s+)?(?:nobetci|nobet)\b.*$/, "").trim();
  return districts.get(n) ?? districts.get(base) ?? (base.includes("/") ? districts.get(base.split("/")[0].trim()) : undefined);
}

export function pageRecords(lines: string[], districtNames: string[] = [], province = "") {
  const districts = new Map(districtNames.map((name) => [normalized(name).trim(), name]));
  if (province && districtNames.includes("Merkez") && !districts.has(normalized(province).trim()))
    districts.set(normalized(province).trim(), "Merkez");
  const records: RawRecord[] = [];
  let current: RawRecord | undefined, heading: string | undefined;
  for (const line of lines) {
    if (!line.startsWith("⟦") && nameLine.test(line)) {
      if (current?.name === line && !current.phones.length && !current.geo && !current.text.length) continue;
      if (
        current &&
        !current.text.length &&
        !current.geo &&
        line.length > current.name.length &&
        normalized(line).includes(normalized(current.name))
      ) {
        current.text.push(line);
        continue;
      }
      current = { name: line, phones: [], text: [], district: heading };
      records.push(current);
      continue;
    }
    const section = line.length <= 60 && !line.startsWith("⟦") ? headingDistrict(line, districts) : undefined;
    if (section && current && !current.text.length) {
      current.district = section;
      continue;
    }
    if (section) {
      heading = section;
      continue;
    }
    if (!current) continue;
    const tel = line.match(/^⟦TEL:(.*)⟧$/);
    if (tel) {
      current.phones.push(tel[1]);
      continue;
    }
    const geo = line.match(/^⟦GEO:(.*),(.*)⟧$/);
    if (geo) {
      current.geo ??= [Number(geo[1]), Number(geo[2])];
      continue;
    }
    if (plainPhone.test(line) && line.replace(/\D/g, "").length >= 10) {
      current.phones.push(line);
      continue;
    }
    const labelled = line.match(/^(.*?)\s*Telefon\s*:\s*([\d\s()+-]{7,20})$/i);
    if (labelled) {
      current.phones.push(labelled[2]);
      if (labelled[1] && current.text.length < 8) current.text.push(labelled[1]);
      continue;
    }
    if (current.text.length < 8) current.text.push(line);
  }
  return records;
}

function phoneNumber(value: string, areaCode = "") {
  let digits = value.replace(/\D/g, "");
  if (areaCode && digits.length === 7) digits = areaCode + digits;
  if (/^0[2-5]\d{9}$/.test(digits)) return digits;
  if (/^[2-5]\d{9}$/.test(digits)) return "0" + digits;
  if (/^90[2-5]\d{9}$/.test(digits)) return "+" + digits;
  return undefined;
}

const istanbulTime = (d: string, m: string, y: string, h: string, min: string) =>
  Date.parse(`${y}-${m}-${d}T${h.padStart(2, "0")}:${min}:00+03:00`);
const nextLocal = (now: number, h: string, min: string) => {
  let at = Date.parse(`${turkeyDay(now)}T${h.padStart(2, "0")}:${min}:00+03:00`);
  if (at <= now) at += 86_400_000;
  return at;
};

export function recordInterval(text: string, now: number, day?: string): { start?: number; end?: number } {
  const both = text.match(
    /(\d{2})[./](\d{2})[./](\d{4})\s+(\d{1,2})[:.](\d{2})\s*[/–-]\s*(\d{2})[./](\d{2})[./](\d{4})\s+(\d{1,2})[:.](\d{2})/,
  );
  if (both)
    return {
      start: istanbulTime(both[1], both[2], both[3], both[4], both[5]),
      end: istanbulTime(both[6], both[7], both[8], both[9], both[10]),
    };
  const until = text.match(/(\d{2})[./](\d{2})[./](\d{4})\s+(?:saat\s+)?(\d{1,2})[:.](\d{2})\s*['’]?\s*(?:a|e|ya|ye)?\s*kadar/i);
  if (until) return { end: istanbulTime(until[1], until[2], until[3], until[4], until[5]) };
  const tomorrow = text.match(/yar[ıi]n\s+sabah(?:\s+saat)?\s*,?\s*(\d{1,2})[:.](\d{2})/i);
  if (tomorrow) return { end: nextLocal(now, tomorrow[1], tomorrow[2]) };
  const clock = day ? text.match(/(?:saat\s+)?(\d{1,2})[:.](\d{2})\s*['’]\s*(?:a|e|ya|ye)\s*kadar/i) : null;
  if (clock && day) {
    const [y, m, d] = day.split("-"),
      hour = Number(clock[1]);
    if (hour > 24) return {};
    return { end: istanbulTime(d, m, y, String(hour % 24), clock[2]) + (hour < 9 || hour === 24 ? 86_400_000 : 0) };
  }
  return {};
}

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

export function pageDutyDay(lines: string[]) {
  for (const line of lines) {
    if (!/n[öo]bet/i.test(line) || line.length > 160) continue;
    const n = normalized(line);
    const words = n.match(/(\d{1,2})\s+([a-z]+)\s+(20\d\d)/);
    const month = words ? months.indexOf(words[2]) + 1 : 0;
    if (words && month) return `${words[3]}-${String(month).padStart(2, "0")}-${words[1].padStart(2, "0")}`;
    const digits = /n[öo]bet[çc]i eczane/i.test(line)
      ? line.match(/(\d{1,2})[.\/-](\d{1,2})[.\/-](20\d\d)/)
      : null;
    if (digits) return `${digits[3]}-${digits[2].padStart(2, "0")}-${digits[1].padStart(2, "0")}`;
  }
  return lines.map((line) => line.match(/^⟦DATE:(20\d\d-\d\d-\d\d)⟧$/)?.[1]).find(Boolean);
}

export function scheduleLines(lines: string[], day: string) {
  const [y, m, d] = day.split("-");
  const wanted = `${Number(d)} ${months[Number(m) - 1]} ${y}`,
    isDate = (line: string) => /^\d{1,2} [a-z]+ 20\d\d$/.test(normalized(line).trim());
  const start = lines.findIndex((line) => normalized(line).trim() === wanted);
  if (start < 0) return undefined;
  const end = lines.findIndex((line, i) => i > start && isDate(line));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

const recordKey = (record: RawRecord) => record.name + "|" + (record.text[0] ?? "");
const repeats = (records: RawRecord[]) => {
  const placed = new Set(records.filter((record) => record.geo).map((record) => normalized(record.name)));
  return (record: RawRecord) => !record.geo && placed.has(normalized(record.name));
};

function readPage(config: ChamberPage, html: string, names: string[], province: string, now: Date) {
  const lines = config.lines
    ? config.lines(html, activeDutyDates(now))
    : pageLines(config.prepare ? config.prepare(html) : html);
  if (!config.schedule) return { records: pageRecords(lines, names, province), day: pageDutyDay(lines) };
  const active = activeDutyDates(now),
    day = active[active.length - 1],
    rows = scheduleLines(lines, day);
  if (!rows) throw new Error(`${config.source} çizelgesinde güncel nöbet günü bulunamadı.`);
  return { records: pageRecords(rows, names, province), day };
}

const noise =
  /n[öo]bet(?:çidir|cidir| kart)|^n[öo]bet[çc][İIiı]\W*$|saat a[çc][ıi]k|^ecz(?:ac[ıi])?\s*[:.]|kadar|['’]?d[ae]n sonra|yazd[ıi]r|iletişim|harita|yol tarifi|konum|^ara$|^tümü$|telefon|^\W+$|^\*|^\d{2}\.\d{2}\.\d{4} \d{1,2}:\d{2} \/ /i;

function addressOf(text: string[], heading = "") {
  const lines = text.filter((line) => !noise.test(line) && !/^⟦/.test(line));
  const first = lines[0] ?? "";
  const prefixed = first.match(/^-\s*([^/]{2,40}?)\s*\/\s*(.{5,})$/);
  if (prefixed) return { district: prefixed[1].trim(), address: prefixed[2].trim() };
  if (first && first.length <= 25 && !/\d/.test(first) && lines[1])
    return { district: first.replace(/^[-–]\s*/, ""), address: lines[1] };
  return { district: heading, address: first };
}

const titleCase = (value: string) =>
  value.toLocaleLowerCase("tr-TR").replace(/(^|[\s(/-])\p{L}/gu, (c) => c.toLocaleUpperCase("tr-TR"));
const cleanName = (raw: string) => {
  const value = raw
    .replace(/^[\p{Lu}\s-]{2,30}:\s*/u, "")
    .replace(/\s+-\s+\d{1,2}[./]\d{1,2}[./]\d{4}$/, "")
    .trim();
  return (value.length > 40 ? value.match(/((?:[\p{L}\d.'’&-]+\s){0,3}ECZANES[İIiı])(?!\p{L})/iu)?.[1] ?? value : value).trim();
};

export function parseChamberPage(
  html: string,
  params: SearchParams,
  now = new Date(),
  districtNames: string[] = [],
  siblingDistricts: string[] = [],
  located = new Map<string, EstimatedPoint>(),
): PlacesResult {
  const resolvedProv = resolveProvince(params.city);
  const city = resolvedProv?.slug ?? normalized(params.city ?? "").trim();
  const provinceName = resolvedProv?.name ?? (params.city ?? "");
  const config = CHAMBER_PAGES[city];
  if (!config || !Number.isFinite(now.getTime()) || !Number.isFinite(params.radius) || params.radius <= 0)
    throw new Error("Oda kaynağı bu il için tanımlı değil.");
  if (html.length > 3_000_000) throw new SourceFailure("invalid-response");

  const { records, day } = readPage(config, html, [...districtNames, ...siblingDistricts], provinceName, now),
    time = now.getTime();
  if (day && !activeDutyDates(now).includes(day))
    throw new Error(`${config.source} sayfasının tarihi güncel değil. Eski kayıtlar gösterilmedi.`);

  const siblings = (config.siblings ?? []).map((key) => CHAMBER_PAGES[key].center);
  const label = (value: string) => normalized(value).replace(/\s*[(-].*$/, "").trim();
  const ownDistricts = new Set(districtNames.map(label)),
    foreignDistricts = new Set(siblingDistricts.map(label));
  const fetchedAt = now.toISOString(),
    places: Place[] = [],
    ids = new Set<string>();

  let sourceRecords = 0,
    ingested = 0,
    schemaSkipped = 0,
    expired = 0,
    upcoming = 0,
    missingPhone = 0,
    unlocatedCount = 0,
    geocodedCount = 0,
    invalidCoordCount = 0,
    duplicateCount = 0;

  const isRepeat = repeats(records);
  for (const record of records) {
    if (isRepeat(record)) continue;
    const named = cleanName(record.name).match(/^(.*ECZANES[İIiı])\s+-\s+(.{2,40})$/iu);
    const name = named ? named[1] : cleanName(record.name);
    const listed = addressOf(record.text, record.district);
    const address = listed.address,
      district = listed.district || named?.[2] || "";

    if (siblings.length) {
      const area = label(district);
      const mine = ownDistricts.has(area),
        theirs = foreignDistricts.has(area);
      if (theirs && !mine) continue;
      if (record.geo && !(mine && !theirs)) {
        const own = distanceKm(config.center[0], config.center[1], record.geo[0], record.geo[1]);
        if (siblings.some(([a, b]) => distanceKm(a, b, record.geo![0], record.geo![1]) < own)) continue;
      }
    }

    sourceRecords++;
    if (!name || address.length < 5) {
      schemaSkipped++;
      continue;
    }

    const { start, end } = recordInterval(record.text.join(" "), time, day);
    if (end !== undefined && end <= time) {
      expired++;
      continue;
    }
    if ((start !== undefined && start - time > 10 * 3_600_000) || (end !== undefined && end - time > 25 * 3_600_000)) {
      upcoming++;
      continue;
    }

    const estimate =
      record.geo
        ? undefined
        : located.get(recordKey(record)) ??
          getCachedPharmacyPointSync({
            name,
            address,
            province: provinceName,
            district: district || undefined,
          });
    const rawGeo = record.geo ?? (estimate ? ([estimate.lat, estimate.lng] as [number, number]) : undefined);

    let verifiedGeo: [number, number] | undefined;
    if (rawGeo) {
      const [lat, lng] = rawGeo;
      const check = validateCoordinateForProvince(lat, lng, provinceName);
      if (check.valid) {
        verifiedGeo = [lat, lng];
        if (!record.geo && estimate) geocodedCount++;
      } else {
        invalidCoordCount++;
      }
    }

    if (!verifiedGeo) {
      unlocatedCount++;
    }

    ingested++;
    const id = verifiedGeo
      ? `oda-${city}-${verifiedGeo[0].toFixed(5)}-${verifiedGeo[1].toFixed(5)}-${normalized(name).slice(0, 20)}`
      : `oda-${city}-unlocated-${normalized(name)}-${normalized(district || address.slice(0, 24))}`;
    if (ids.has(id)) {
      duplicateCount++;
      continue;
    }
    ids.add(id);

    const phone = record.phones.map((value) => phoneNumber(value, config.areaCode)).find(Boolean);
    if (!phone) missingPhone++;

    let distance: number | undefined;
    if (verifiedGeo) {
      distance = distanceKm(params.lat, params.lng, verifiedGeo[0], verifiedGeo[1]);
      if (distance > params.radius) continue;
    }

    const active = activeDutyDates(now);
    const until = end ?? dutyListEnds(day ?? active[active.length - 1]);
    const verifiedUntil = new Date(Math.min(time + 300_000, until)).toISOString();
    const opens = start !== undefined && start > time ? new Date(start).toISOString() : undefined;
    const dutyStartsAt = start !== undefined ? new Date(start).toISOString() : undefined;
    const dutyEndsAt = end !== undefined ? new Date(end).toISOString() : undefined;
    const status = verifiedShiftStatus(dutyStartsAt, dutyEndsAt, time);
    const freshnessUnconfirmed = !day;

    places.push({
      id,
      name,
      category: "Eczane",
      ...(verifiedGeo
        ? { lat: verifiedGeo[0], lng: verifiedGeo[1], distance, distanceKind: "straight-line" as const }
        : { distanceKind: "unknown" as const }),
      coordinatesVerified: Boolean(verifiedGeo),
      address: [
        address,
        district && !normalized(address).includes(normalized(district)) ? titleCase(district) : "",
        !verifiedGeo && !normalized(address).includes(normalized(provinceName)) ? provinceName : estimate && !normalized(address).includes(normalized(provinceName)) ? provinceName : "",
      ]
        .filter(Boolean)
        .join(" · "),
      province: provinceName,
      ...(district ? { district: titleCase(district) } : {}),
      phone,
      status,
      allDay: false,
      duty: true,
      ...(day ? { dutyDate: day } : {}),
      ...(dutyStartsAt ? { dutyStartsAt } : {}),
      ...(dutyEndsAt ? { dutyEndsAt, closes: dutyEndsAt } : {}),
      ...(opens ? { opens } : {}),
      verification: "official-duty",
      verifiedUntil,
      verifiedAt: fetchedAt,
      expiresAt: verifiedUntil,
      ...(freshnessUnconfirmed ? { freshnessUnconfirmed: true } : {}),
      hours: end
        ? "Resmî listeye göre nöbet bitişi kaynakta belirtilmiştir. Gitmeden önce telefonla teyit et."
        : "Güncel resmî nöbet listesinde. Başlangıç ve bitiş aralığı doğrulanmamış; telefonla teyit et.",
      ...(estimate && verifiedGeo ? { locationEstimate: estimate.precision } : {}),
      source: config.source,
      sourceKind: "official",
      sourceUrl: config.url,
      officialSourceUrl: config.url,
      fetchedAt,
    });
  }

  if (!ingested && (expired || upcoming))
    throw new Error(`${config.source} sayfası şu an geçerli nöbet listesini göstermiyor.`);
  if (!ingested) throw new Error(`${config.source} sayfasında doğrulanabilir nöbet kaydı bulunamadı.`);

  const warnings: string[] = [];
  if (unlocatedCount) {
    warnings.push(
      `${unlocatedCount} nöbet kaydının harita konumu doğrulanamadığı için haritada gösterilmiyor ancak listede yer alıyor.`,
    );
  }
  if (schemaSkipped) warnings.push(`${schemaSkipped} kayıt eksik adres nedeniyle gösterilmedi.`);
  if (missingPhone) warnings.push(config.phoneNote ?? `${missingPhone} nöbet kaydının telefon bilgisi doğrulanamadı.`);
  if (!day) {
    warnings.push("Kaynak sayfasında nöbet tarihi açıkça belirtilmemiş; gitmeden önce telefonla teyit et.");
  }

  const integrity: DataIntegrityReport = {
    sourceCount: sourceRecords - expired - upcoming,
    ingestedCount: ingested - duplicateCount,
    displayedCount: places.length,
    unlocatedCount,
    geocodedCount,
    invalidCoordCount,
    missingAddressCount: schemaSkipped,
    missingPhoneCount: missingPhone,
    duplicateCount,
    expiredCount: expired,
    lossCount: schemaSkipped,
    lossRate:
      sourceRecords - expired - upcoming > 0
        ? Number((schemaSkipped / (sourceRecords - expired - upcoming)).toFixed(4))
        : 0,
  };

  return {
    places: places.sort((a, b) => {
      if (a.coordinatesVerified !== false && b.coordinatesVerified === false) return -1;
      if (a.coordinatesVerified === false && b.coordinatesVerified !== false) return 1;
      if (a.distance !== undefined && b.distance !== undefined) return a.distance - b.distance;
      return a.name.localeCompare(b.name, "tr");
    }),
    source: config.source,
    sourceKind: "official",
    officialSourceUrl: config.url,
    fetchedAt,
    verifiedAt: fetchedAt,
    expiresAt: places[0]?.expiresAt,
    ...(day ? {} : { freshnessUnconfirmed: true }),
    coverage: `${config.source} güncel resmî nöbet listesi`,
    integrity,
    ...(warnings.length ? { partial: true, warnings } : {}),
  };
}

export function decodePage(bytes: ArrayBuffer, contentType: string) {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 4096));
  const declared = (
    contentType.match(/charset=([\w-]+)/i)?.[1] ??
    head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ??
    "utf-8"
  ).toLowerCase();
  const label = /1254|8859-9|turkish/.test(declared) ? "windows-1254" : "utf-8";
  const text = new TextDecoder(label).decode(bytes);
  return label === "utf-8" && (text.match(/\uFFFD/g)?.length ?? 0) > 20
    ? new TextDecoder("windows-1254").decode(bytes)
    : text;
}

/**
 * A site that answers 403/429 refuses this server. It is left alone, by host, until the next fixed
 * window (09:15 or 18:15 Turkey time, at least an hour away, or later if the site's Retry-After says
 * so): the pages of one site (Ordu's 19 district lists, Erzurum's five provinces) share one refusal,
 * and a refusing site is asked at most twice a day. Requests stay honestly identified; nothing tries
 * to get around the refusal. Each refusal logs what the site's answer says about itself once
 * (chamber_refusal), so a deliberate block can be told from a rate limit.
 */
export const REFUSAL_WINDOWS_TR: readonly (readonly [number, number])[] = [[9, 15], [18, 15]];
const REFUSAL_MIN_PAUSE_MS = 60 * 60_000;
const TURKEY_OFFSET_MS = 3 * 60 * 60_000;

/** The first refusal window at least an hour after `now` (Turkey has no daylight saving time). */
export function nextRefusalWindow(now: number): number {
  const earliest = now + REFUSAL_MIN_PAUSE_MS;
  const local = new Date(earliest + TURKEY_OFFSET_MS);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - TURKEY_OFFSET_MS;
  for (let day = 0; day < 2; day++) {
    for (const [hour, minute] of REFUSAL_WINDOWS_TR) {
      const at = midnight + day * 86_400_000 + (hour * 60 + minute) * 60_000;
      if (at >= earliest) return at;
    }
  }
  return earliest + 86_400_000;
}

const WAF_HEADERS: [string, string][] = [
  ["cf-ray", "Cloudflare"],
  ["cf-mitigated", "Cloudflare"],
  ["x-sucuri-id", "Sucuri"],
  ["x-iinfo", "Imperva"],
  ["x-akamai-transformed", "Akamai"],
  ["x-datadome", "DataDome"],
];

/** What a refusing site's answer says about itself: server software, a known filter, the page title. */
export function refusalDetail(headers: Headers, body: string): string {
  const parts: string[] = [];
  const server = headers.get("server");
  if (server) parts.push(`server=${server.slice(0, 40)}`);
  const waf = WAF_HEADERS.find(([name]) => headers.has(name));
  if (waf) parts.push(`filter=${waf[1]}`);
  const retryAfter = headers.get("retry-after");
  if (retryAfter) parts.push(`retry-after=${retryAfter.slice(0, 20)}`);
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1];
  const text = (title ?? body.replace(/<[^>]+>/g, " "))
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/[^\p{L}\p{N} .,:!?()'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  if (text) parts.push(`${title !== undefined ? "title" : "text"}=${text}`);
  return parts.join(" ") || "no identifying headers";
}
const cacheMs = 10 * 60_000,
  answerWithinMs = 11_000;
// Shared across the prefetch and the route bundles, so one refusal pauses a site for both.
const pageCache = sharedState("chamber.pageCache", () => new Map<string, { html: string; expires: number; fetched: number }>());
const paused = sharedState("chamber.paused", () => new Map<string, number>());
const loading = sharedState("chamber.loading", () => new Map<string, Promise<string>>());

async function fetchPage(url: string, form?: Record<string, string>, reuse = false) {
  const key = form ? `${url}#${new URLSearchParams(form)}` : url,
    cached = pageCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.html;
  const handover = dutyListEnds(activeDutyDates(new Date()).at(-1)!) - 86_400_000;
  if (reuse && cached && cached.fetched >= handover) {
    void fetchPage(url, form).catch(() => undefined);
    return cached.html;
  }
  const running = loading.get(key);
  if (running) return running;
  const request = download(url, form)
    .then((html) => {
      pageCache.set(key, { html, expires: Date.now() + cacheMs, fetched: Date.now() });
      return html;
    })
    .finally(() => loading.delete(key));
  loading.set(key, request);
  return request;
}

async function download(url: string, form?: Record<string, string>) {
  const host = new URL(url).host;
  const pausedUntil = paused.get(host) ?? 0;
  if (pausedUntil > Date.now()) {
    recordProviderCall(host, { ok: false, durationMs: 0, errorKind: "rate-limited", status: 403 });
    const failure = new SourceFailure("rate-limited", undefined, Math.ceil((pausedUntil - Date.now()) / 1000));
    failure.skipped = true;
    throw failure;
  }
  const t0 = Date.now();
  let html: string;
  try {
    const response = await fetch(url, {
      method: form ? "POST" : "GET",
      body: form ? new URLSearchParams(form) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SimdiAcik/1.0; +https://simdiacik.com)",
        Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "tr",
        ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      },
    });
    if (response.status === 403 || response.status === 429) {
      const now = Date.now();
      const retryAfter = parseRetryAfterSeconds(response.headers.get("retry-after"));
      paused.set(host, Math.max(nextRefusalWindow(now), now + (retryAfter ?? 0) * 1000));
      const body = await response.text().catch(() => "");
      logEvent("warn", "chamber_refusal", {
        provider: host,
        status: response.status,
        detail: refusalDetail(response.headers, body.slice(0, 20_000)),
      });
      throw new SourceFailure(response.status === 429 ? "rate-limited" : "upstream", response.status);
    }
    if (!response.ok) {
      throw new SourceFailure(response.status === 429 ? "rate-limited" : "upstream", response.status);
    }
    html = decodePage(await response.arrayBuffer(), response.headers.get("content-type") ?? "");
    recordProviderCall(host, { ok: true, durationMs: Date.now() - t0, status: response.status });
  } catch (error) {
    const failure = classifySourceFailure(error);
    recordProviderCall(host, {
      ok: false,
      durationMs: Date.now() - t0,
      status: failure.status,
      errorKind: failure.kind,
    });
    logEvent("warn", "chamber_page_failed", {
      provider: host,
      status: failure.status,
      errorKind: failure.kind,
      durationMs: Date.now() - t0,
    });
    throw failure;
  }
  return html;
}

async function fetchSource(config: ChamberPage, now: Date, within: number) {
  if (!config.parts) {
    const request = config.request?.(activeDutyDates(now)) ?? { url: config.url };
    return { html: await fetchPage(request.url, request.form), missing: 0 };
  }
  const pages = new Map<string, string>(),
    queue = [...config.parts],
    deadline = Date.now() + within;
  let failure: unknown = new SourceFailure("timeout"),
    refused = false;
  const worker = async () => {
    for (let part = queue.shift(); part && !refused && Date.now() < deadline; part = queue.shift()) {
      const [district, url] = part;
      try {
        pages.set(district, `<h2>${district}</h2>\n${await fetchPage(url, undefined, true)}`);
      } catch (error) {
        failure = error;
        if (error instanceof SourceFailure && (error.kind === "rate-limited" || error.status === 403)) refused = true;
      }
    }
  };
  await Promise.race([
    Promise.all([worker(), worker(), worker()]),
    new Promise((resolve) => setTimeout(resolve, within)),
  ]);
  if (!pages.size) throw failure;
  return {
    html: config.parts.map(([district]) => pages.get(district) ?? "").join("\n"),
    missing: config.parts.length - pages.size,
  };
}

export async function searchChamberPage(params: SearchParams): Promise<PlacesResult> {
  const config = chamberPageFor(params.city ?? ""),
    started = Date.now();
  if (!config) throw new Error("Oda kaynağı bu il için tanımlı değil.");
  const resolved = resolveProvince(params.city);
  const provinceName = resolved?.name ?? (params.city ?? "");
  const { html, missing } = await fetchSource(config, new Date(), answerWithinMs - 2_000);
  const plate = plateForCity(provinceName);
  const districtsOf = (plate?: number) =>
    plate
      ? listRegions(plate).then(
          (result) => result.regions.map((region) => region.name),
          () => [] as string[],
        )
      : Promise.resolve([] as string[]);
  const [districts, ...others] = await Promise.all([
    districtsOf(plate),
    ...(config.siblings ?? []).map((key) => districtsOf(plateForCity(key))),
  ]);

  const located = new Map<string, EstimatedPoint>();
  let unsettled = 0,
    settled = 0;
  if (config.locate) {
    const { records } = readPage(config, html, [...districts, ...others.flat()], provinceName, new Date());
    const isRepeat = repeats(records);
    const lookups = records
      .filter((item) => !item.geo && !isRepeat(item))
      .slice(0, 40)
      .flatMap((record) => {
        const { district, address } = addressOf(record.text, record.district);
        if (address.length < 5) return [];
        return [
          cachedPharmacyPoint({
            name: cleanName(record.name),
            address,
            province: provinceName,
            district,
            center: config.center,
            urgentUntil: started + answerWithinMs,
          })
            .then(
              (point) => {
                if (point) located.set(recordKey(record), point);
              },
              () => undefined,
            )
            .finally(() => {
              settled++;
            }),
        ];
      });
    await Promise.race([
      Promise.all(lookups),
      new Promise((resolve) => setTimeout(resolve, Math.max(1_500, answerWithinMs - (Date.now() - started)))),
    ]);
    unsettled = lookups.length - settled;

    if (config.schedule) {
      const lines = pageLines(html),
        today = activeDutyDates(new Date()).at(-1)!;
      for (const day of [nextDay(today), nextDay(nextDay(today))])
        for (const record of pageRecords(scheduleLines(lines, day) ?? []).filter((item) => !item.geo)) {
          const { district, address } = addressOf(record.text, record.district);
          if (address.length >= 5)
            void cachedPharmacyPoint({
              name: cleanName(record.name),
              address,
              province: provinceName,
              district,
              center: config.center,
            }).catch(() => undefined);
        }
    }
  }

  const result = parseChamberPage(html, params, new Date(), districts, others.flat(), new Map(located));
  const notes = [
    ...(unsettled ? [`${unsettled} nöbet kaydının harita konumu arka planda hazırlanıyor; listede görüntüleniyor.`] : []),
    ...(missing ? [`${missing} ilçenin listesi kaynaktan zamanında alınamadı; resmî listeyi de kontrol et.`] : []),
  ];
  if (!notes.length) return result;
  return {
    ...result,
    partial: true,
    warnings: [...(result.warnings ?? []), ...notes],
  };
}

const warm = sharedState("chamber.warming", () => ({ running: false }));
async function warmLocatedPages() {
  if (warm.running) return;
  warm.running = true;
  try {
    for (const [key, config] of Object.entries(CHAMBER_PAGES)) {
      if (!config.locate) continue;
      const province = PHARMACY_CHAMBERS.find((chamber) => chamber.provinceId === plateForCity(key))?.province ?? key;
      await searchChamberPage({
        city: province,
        lat: config.center[0],
        lng: config.center[1],
        radius: 1,
        category: "Eczane",
        query: "",
        demo: false,
      }).catch(() => undefined);
    }
  } finally {
    warm.running = false;
  }
}

if (process.env.NODE_ENV === "production" && typeof setInterval === "function") {
  setTimeout(() => void warmLocatedPages(), 60_000).unref?.();
  setInterval(() => void warmLocatedPages(), 30 * 60_000).unref?.();
}
