"use client";
import {
  X,
  MapPin,
  Phone,
  Navigation,
  Share2,
  Copy,
  Flag,
} from "lucide-react";
import { SheetTitle, SheetDescription } from "./ui/sheet";
import { PharmacyStatus } from "./pharmacy-status";
import {
  pharmacyDistance,
  pharmacyDirections,
  pharmacyAppleDirections,
  pharmacyPhoneLink,
  pharmacyDutyDate,
  pharmacyTimestamp,
  pharmacyDisplayName,
  pharmacyLocationNote,
  pharmacyPhoneDisplay,
  pharmacyDisplayAddress,
} from "@/lib/pharmacy-presentation";
import { hasVerifiedCoordinates, safeUrl, type Place } from "@/lib/places";

type Props = {
  place: Place;
  now: number;
  hideDistance?: boolean;
  onClose: () => void;
  onCopy: () => void;
  onCopyPhone: () => void;
  onShare: () => void;
  onReport?: () => void;
  reportUrl?: string;
};

export function PharmacyDetail({
  place: p,
  now,
  hideDistance = false,
  onClose,
  onCopy,
  onCopyPhone,
  onShare,
  onReport,
  reportUrl,
}: Props) {
  const date = pharmacyDutyDate(p.dutyDate);
  const verifiedCoords = hasVerifiedCoordinates(p);
  const sourceLabel =
    p.sourceKind === "third-party-api"
      ? `${p.source} (üçüncü taraf sağlayıcı)`
      : p.sourceKind === "licensed-api"
        ? `${p.source} (lisanslı veri sağlayıcı)`
        : `${p.source} (resmî kaynak)`;
  const startsAt = (p.opens ?? p.dutyStartsAt) && Number.isFinite(Date.parse((p.opens ?? p.dutyStartsAt)!))
    ? pharmacyTimestamp((p.opens ?? p.dutyStartsAt)!)
    : null;
  const endsAt = (p.closes ?? p.dutyEndsAt) && Number.isFinite(Date.parse((p.closes ?? p.dutyEndsAt)!))
    ? pharmacyTimestamp((p.closes ?? p.dutyEndsAt)!)
    : null;
  const locationNote = pharmacyLocationNote(p);

  return (
    <div className="pharmacy-detail-content">
      <div className="panel-handle" aria-hidden="true" />
      <button className="panel-close" onClick={onClose} aria-label="Kapat">
        <X size={18} />
      </button>

      <div className="detail-head">
        <div className="detail-status-line">
          <PharmacyStatus p={p} now={now} />
          {(!hideDistance || !verifiedCoords) && (
            <span className="detail-distance">
              {verifiedCoords ? `${pharmacyDistance(p)} uzaklıkta` : "Harita konumu doğrulanamadı"}
            </span>
          )}
        </div>
        <SheetTitle className="detail-title">{pharmacyDisplayName(p.name)}</SheetTitle>
        <SheetDescription className="sr-only">
          Eczane adresi, telefonu ve yol tarifi
        </SheetDescription>
      </div>

      <div className="detail-bottom-actions">
        {p.phone && (
          <a className="primary" href={pharmacyPhoneLink(p.phone)}>
            <Phone size={17} />
            Eczaneyi ara
          </a>
        )}
        <a
          className={p.phone ? "detail-call" : "primary"}
          href={pharmacyDirections(p)}
          data-dc-event="directions_clicked"
          target="_blank"
          rel="noreferrer"
        >
          <Navigation size={17} />
          Yol tarifi
        </a>
      </div>

      <dl className="detail-rows">
        <div className="detail-row">
          <dt>Adres</dt>
          <dd>
            <span>{pharmacyDisplayAddress(p.address)}</span>
            <button type="button" className="detail-inline-action" onClick={onCopy}>
              <Copy size={13} />
              Adresi kopyala
            </button>
          </dd>
        </div>

        <div className="detail-row">
          <dt>Telefon</dt>
          <dd>
            {p.phone ? (
              <div className="detail-phone-row">
                <a className="detail-phone-link" href={pharmacyPhoneLink(p.phone)}>
                  {pharmacyPhoneDisplay(p.phone)}
                </a>
                <button type="button" className="detail-inline-action" onClick={onCopyPhone}>
                  <Copy size={13} />
                  Kopyala
                </button>
              </div>
            ) : (
              <span className="detail-muted">Bu eczanenin telefon bilgisi paylaşılmamış.</span>
            )}
          </dd>
        </div>

        {(date || startsAt || endsAt || locationNote) && (
          <div className="detail-row">
            <dt>Nöbet bilgisi</dt>
            <dd className="detail-duty-lines">
              {date && <span>Nöbet günü: {date}</span>}
              {startsAt && <span>Başlangıç: {startsAt}</span>}
              {endsAt && <span>Bitiş: {endsAt}</span>}
              {locationNote && <span>{locationNote}</span>}
            </dd>
          </div>
        )}
      </dl>

      <details className="detail-source">
        <summary>Veri kaynağı ve güncellik</summary>
        {p.hours && <p>{p.hours}</p>}
        <p>Veri kaynağı: {sourceLabel}</p>
        <p>Son kontrol (sunucu): {pharmacyTimestamp(p.fetchedAt)}</p>
        {p.sourceUpdatedAt && Number.isFinite(Date.parse(p.sourceUpdatedAt)) && (
          <p>Kaynak güncellemesi: {pharmacyTimestamp(p.sourceUpdatedAt)}</p>
        )}
        {safeUrl(p.officialSourceUrl ?? p.sourceUrl) && (
          <a href={safeUrl(p.officialSourceUrl ?? p.sourceUrl)} target="_blank" rel="noreferrer">
            Resmî listeyi aç
          </a>
        )}
        <p>
          {p.distanceKind === "road"
            ? "Gösterilen mesafe ve süre yol ağına göre hesaplanmıştır; trafik durumuna göre değişebilir."
            : "Mesafe doğrusal (kuş uçuşu) ölçümdür; gerçek yol uzunluğu daha fazla olabilir."}
        </p>
      </details>

      <div className="detail-footer">
        <p className="detail-confirm">Gitmeden önce telefonla teyit et.</p>
        <div className="detail-utility-actions">
          <button type="button" onClick={onShare}>
            <Share2 size={14} />
            Paylaş
          </button>
          <a href={pharmacyAppleDirections(p)} target="_blank" rel="noreferrer">
            <MapPin size={14} />
            Apple Harita
          </a>
          {onReport ? (
            <button type="button" onClick={onReport}>
              <Flag size={14} />
              Hata bildir
            </button>
          ) : (
            reportUrl && (
              <a href={reportUrl}>
                <Flag size={14} />
                Hata bildir
              </a>
            )
          )}
        </div>
      </div>
    </div>
  );
}
