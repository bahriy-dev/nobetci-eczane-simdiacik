import { hasVerifiedCoordinates, type Place } from "./places";

export function pharmacyDistance(p: Place): string {
  if (!hasVerifiedCoordinates(p) || typeof p.distance !== "number" || !Number.isFinite(p.distance)) {
    return "Konum doğrulanamadı";
  }
  if (p.distanceKind === "road" && typeof p.routeDistanceKm === "number" && Number.isFinite(p.routeDistanceKm)) {
    const dist =
      p.routeDistanceKm < 1
        ? `${Math.round(p.routeDistanceKm * 1000)} m`
        : `${p.routeDistanceKm.toFixed(1)} km`;
    return typeof p.routeDurationMin === "number" && Number.isFinite(p.routeDurationMin)
      ? `${dist} yol · ~${p.routeDurationMin} dk`
      : `${dist} yol`;
  }
  const linear = p.distance < 1 ? `${Math.round(p.distance * 1000)} m` : `${p.distance.toFixed(1)} km`;
  return `${linear} (kuş uçuşu)`;
}

export function pharmacyStraightDistanceShort(p: Place): string {
  if (!hasVerifiedCoordinates(p) || typeof p.distance !== "number" || !Number.isFinite(p.distance)) {
    return "Konum doğrulanamadı";
  }
  return p.distance < 1 ? `${Math.round(p.distance * 1000)} m` : `${p.distance.toFixed(1)} km`;
}

// A point estimated at neighbourhood level or unverified coordinates searches by pharmacy name + address.
export function pharmacyDirections(
  p: Pick<Place, "lat" | "lng" | "coordinatesVerified"> &
    Partial<Pick<Place, "name" | "address" | "locationEstimate">>,
) {
  const verified = hasVerifiedCoordinates(p);
  const useText =
    !verified ||
    (Boolean(p.locationEstimate && p.locationEstimate !== "pharmacy") && Boolean(p.name && p.address));
  const dest =
    useText && p.name && p.address
      ? encodeURIComponent(`${p.name}, ${p.address.replace(/\s*·\s*/g, ", ")}`)
      : verified
        ? `${p.lat},${p.lng}`
        : encodeURIComponent(p.name || p.address || "Nöbetçi Eczane");
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
}

export function pharmacyLocationNote(
  p: Pick<Place, "locationEstimate" | "coordinatesVerified" | "lat" | "lng">,
) {
  if (!hasVerifiedCoordinates(p)) {
    return "Bu eczanenin harita koordinatı kaynakta doğrulanamadı. Haritada gösterilmiyor; adres ve telefon bilgisiyle ulaşabilirsin.";
  }
  return p.locationEstimate === "pharmacy"
    ? "Kaynak harita konumu vermiyor; konum OpenStreetMap eczane kaydından alındı."
    : p.locationEstimate === "neighbourhood"
      ? "Kaynak harita konumu vermiyor; konum adresteki mahalle ve sokağa göre yaklaşık gösteriliyor."
      : p.locationEstimate === "district"
        ? "Kaynak yalnızca ilçeyi veriyor; konum ilçe merkezine göre yaklaşık gösteriliyor. Yol tarifi eczane adıyla aranır."
        : undefined;
}

export const pharmacyAppleDirections = (
  p: Pick<Place, "lat" | "lng" | "coordinatesVerified"> & Partial<Pick<Place, "name" | "address">>,
) =>
  hasVerifiedCoordinates(p)
    ? `https://maps.apple.com/?daddr=${p.lat},${p.lng}`
    : `https://maps.apple.com/?q=${encodeURIComponent(`${p.name ?? ""}, ${(p.address ?? "").replace(/\s*·\s*/g, ", ")}`.trim())}`;

export const pharmacyMapLink = (
  p: Pick<Place, "lat" | "lng" | "coordinatesVerified"> & Partial<Pick<Place, "name" | "address">>,
) =>
  hasVerifiedCoordinates(p)
    ? `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name ?? ""}, ${(p.address ?? "").replace(/\s*·\s*/g, ", ")}`.trim())}`;

export const pharmacyPhoneLink = (phone: string) => "tel:" + phone.replace(/[^\d+]/g, "");

export const pharmacyTimestamp = (value: string | number) =>
  new Date(value).toLocaleString("tr-TR", {
    timeZone: "Europe/Istanbul",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

export function pharmacyDutyDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value + "T00:00:00+03:00");
  if (!Number.isFinite(date.getTime())) return undefined;
  const sourceDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(date);
  return sourceDay === value
    ? date.toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric" })
    : undefined;
}

export function pharmacyShortAddress(address: string) {
  const first = address.split(" · ")[0].trim();
  const street = first
    .replace(/(?:^|\s)[\p{L}.]+(?:\s*\/\s*[\p{L}.]+)*\s*\/\s*\p{L}+(?:\s.*)?$/u, "")
    .replace(/[\s,]+$/, "")
    .trim();
  const line = street.length >= 8 ? street : first;
  return /\p{Ll}/u.test(line)
    ? line
    : line.toLocaleLowerCase("tr-TR").replace(/(^|[\s.(/-])\p{L}/gu, (c) => c.toLocaleUpperCase("tr-TR"));
}

export function pharmacyPhoneDisplay(phone: string) {
  const digits = phone.replace(/[^\d+]/g, ""),
    local = digits.match(/^0(\d{3})(\d{3})(\d{2})(\d{2})$/),
    intl = digits.match(/^\+90(\d{3})(\d{3})(\d{2})(\d{2})$/);
  return local
    ? `0${local[1]} ${local[2]} ${local[3]} ${local[4]}`
    : intl
      ? `+90 ${intl[1]} ${intl[2]} ${intl[3]} ${intl[4]}`
      : phone;
}

export const pharmacyDisplayAddress = (address: string) =>
  address
    .split(" · ")
    .map((part) =>
      /\p{Ll}/u.test(part)
        ? part
        : part.toLocaleLowerCase("tr-TR").replace(/(^|[\s.(/-])\p{L}/gu, (c) => c.toLocaleUpperCase("tr-TR")),
    )
    .join(" · ");

export const pharmacyDisplayName = (name: string) =>
  name.toLocaleLowerCase("tr-TR").replace(/(^|\s)\S/g, (c) => c.toLocaleUpperCase("tr-TR"));
