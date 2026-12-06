"use client";
import { MapPin, Navigation, Phone, Copy, Flag } from "lucide-react";
import { hasVerifiedCoordinates, type Place } from "@/lib/places";
import {
  pharmacyDistance,
  pharmacyDirections,
  pharmacyPhoneLink,
  pharmacyShortAddress,
  pharmacyDisplayName,
} from "@/lib/pharmacy-presentation";
import { PharmacyStatus } from "./pharmacy-status";

type Props = {
  p: Place;
  number?: number;
  now: number;
  highlighted: boolean;
  closest: boolean;
  hideDistance?: boolean;
  searchedProvince?: string;
  onOpen: () => void;
  onHover: (id: string | null) => void;
  onCopy: () => void;
  onReport?: () => void;
};

export function PharmacyCard({
  p,
  number,
  now,
  highlighted,
  closest,
  hideDistance = false,
  searchedProvince,
  onOpen,
  onHover,
  onCopy,
  onReport,
}: Props) {
  const verifiedCoords = hasVerifiedCoordinates(p);
  const crossProvince =
    Boolean(searchedProvince && p.province && p.province.toLocaleLowerCase("tr-TR") !== searchedProvince.toLocaleLowerCase("tr-TR"));

  return (
    <article
      id={"pharmacy-" + p.id}
      className={"pharmacy-card " + (highlighted ? "highlight" : "")}
      onMouseEnter={() => onHover(p.id)}
      onMouseLeave={() => onHover(null)}
    >
      <button
        className="card-open"
        aria-label={p.name + " eczane bilgilerini aç"}
        onClick={onOpen}
      />
      <div className="pharmacy-card-top">
        <span
          className={"pharmacy-symbol " + (verifiedCoords ? "" : "unlocated")}
          aria-label={verifiedCoords && number ? number + " numaralı harita pini" : "Haritada konum yok"}
        >
          {verifiedCoords && number ? number : "—"}
        </span>
        <div>
          <h3 className="pharmacy-name">{pharmacyDisplayName(p.name)}</h3>
          <div className="card-status-row">
            <PharmacyStatus p={p} now={now} />
            {(!hideDistance || !verifiedCoords) && (
              <span
                title={
                  p.distanceKind === "road"
                    ? "Gerçek yol mesafesi ve tahmini sürüş süresi."
                    : verifiedCoords
                      ? "Kuş uçuşu doğrusal mesafe; yol uzunluğu farklı olabilir."
                      : "Harita konumu kaynakta doğrulanamadı."
                }
              >
                {pharmacyDistance(p)}
              </span>
            )}
            {closest && verifiedCoords && <span className="closest">En yakın</span>}
            {crossProvince && <span className="neighbor-badge">{p.province}</span>}
          </div>
        </div>
      </div>
      <p className="pharmacy-address">
        <MapPin size={14} />
        <span title={p.address}>
          {pharmacyShortAddress(p.address)}
          {!verifiedCoords && <em className="location-estimate"> · konum doğrulanamadı</em>}
          {verifiedCoords &&
            (p.locationEstimate === "neighbourhood" || p.locationEstimate === "district") && (
              <em className="location-estimate"> · yaklaşık konum</em>
            )}
        </span>
        <button
          className="card-copy-address"
          onClick={onCopy}
          aria-label={p.name + " adresini kopyala"}
          title="Adresi kopyala"
        >
          <Copy size={14} />
        </button>
      </p>
      <div className="pharmacy-actions">
        {p.phone ? (
          <a className="primary" href={pharmacyPhoneLink(p.phone)}>
            <Phone size={16} />
            Eczaneyi ara
          </a>
        ) : (
          <span className="no-phone">Telefon paylaşılmamış</span>
        )}
        <a
          className="directions-button"
          href={pharmacyDirections(p)}
          data-dc-event="directions_clicked"
          target="_blank"
          rel="noreferrer"
        >
          <Navigation size={16} />
          Yol tarifi
        </a>
        {onReport && (
          <button
            type="button"
            className="card-report-btn"
            onClick={onReport}
            aria-label={p.name + " için hata bildir"}
            title="Hata bildir"
          >
            <Flag size={14} />
            <span>Hata bildir</span>
          </button>
        )}
      </div>
    </article>
  );
}
