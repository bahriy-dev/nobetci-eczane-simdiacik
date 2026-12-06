import { ShieldCheck } from "lucide-react";
import { isFreshDuty, type Place } from "@/lib/places";

const clock = (value: string) =>
  new Date(value).toLocaleTimeString("tr-TR", {
    timeZone: "Europe/Istanbul",
    hour: "2-digit",
    minute: "2-digit",
  });

export function PharmacyStatus({ p, now }: { p: Place; now: number }) {
  const fresh = isFreshDuty(p, now);
  const startIso = p.opens ?? p.dutyStartsAt;
  const upcoming = fresh && startIso && Date.parse(startIso) > now;
  const confirmedOpen = fresh && !upcoming && p.status === "open" && Boolean(p.dutyStartsAt && p.dutyEndsAt);

  return (
    <span className={"status " + (upcoming ? "upcoming" : fresh ? "duty" : "expired")}>
      <ShieldCheck size={13} />
      {upcoming
        ? `Nöbet başlangıcı ${clock(startIso!)}`
        : confirmedOpen
          ? "Nöbette · Açık"
          : fresh
            ? p.freshnessUnconfirmed
              ? "Liste tarihi doğrulanamadı"
              : "Nöbet listesinde"
            : "Nöbet bilgisi yenilenmeli"}
    </span>
  );
}
