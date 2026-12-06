import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft, Activity, RefreshCw, ChevronDown } from "lucide-react";
import { SiteMark } from "@/components/site-mark";
import { SiteFooter } from "@/components/site-footer";
import { StatusMatrix } from "@/components/status-matrix";
import { getSystemStatusSnapshot, type OverallSystemStatus } from "@/lib/status";
import { pharmacyTimestamp } from "@/lib/pharmacy-presentation";
import { siteOrigin, ogImage } from "@/lib/site-config";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sistem Durumu ve 81 İl Veri Kapsamı",
  description:
    "Şimdi Açık canlı sistem durumu, 81 il nöbetçi eczane veri kapsamı, güncellik doğrulaması, API yanıt süreleri ve veri bütünlüğü metrikleri.",
  alternates: { canonical: "/status" },
  openGraph: {
    images: [ogImage],
    title: "Sistem Durumu | Şimdi Açık",
    description: "81 il veri kapsamı ve canlı sistem durumu.",
    url: `${siteOrigin}/status`,
  },
};

function statusLabel(status: OverallSystemStatus): { text: string; tone: string } {
  switch (status) {
    case "Operational":
      return { text: "Operational — Tüm Sistemler Çalışıyor", tone: "ok" };
    case "Degraded":
      return { text: "Degraded — Kısıtlı / Kısmi Kapsam", tone: "warn" };
    case "Partial Outage":
      return { text: "Partial Outage — Kısmi Kesinti", tone: "warn" };
    case "Major Outage":
      return { text: "Major Outage — Yaygın Erişim Sorunu", tone: "error" };
    default:
      return { text: "Unknown — Henüz Yeterli Ölçüm Yok", tone: "muted" };
  }
}

export default async function StatusPage({
  searchParams,
}: {
  searchParams?: Promise<{ probe?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const shouldProbe = sp?.probe !== "0";
  const snapshot = await getSystemStatusSnapshot({ probe: shouldProbe });
  const overall = statusLabel(snapshot.overallStatus);
  const partialList = snapshot.provinces.filter((p) => p.status === "partial");
  const failedList = snapshot.provinces.filter((p) => p.status === "error");

  return (
    <>
      <header className="header">
        <SiteMark />
        <div className="header-actions">
          <Link className="legal-back" href="/">
            <ArrowLeft size={15} />
            Eczane bul
          </Link>
        </div>
      </header>

      <main className="legal-main status-page">
        <div className="legal-title">
          <span>CANLI SİSTEM DURUMU</span>
          <h1>81 İl Veri Kapsamı ve Sistem Sağlığı</h1>
          <p>
            Tüm metrikler canlı kaynak kontrollerinden ve çalışma zamanı telemetrisinden üretilir; sabit
            veya doğrulanmamış veri içermez.
          </p>
        </div>

        <section className={`status-banner ${overall.tone}`} aria-live="polite">
          <span className="status-banner-icon" aria-hidden="true">
            <Activity size={20} />
          </span>
          <div className="status-banner-body">
            <strong>{overall.text}</strong>
            <small>
              Son değerlendirme: {pharmacyTimestamp(snapshot.generatedAt)}
              {snapshot.probeInProgress
                ? " · 81 il taraması arka planda tamamlanıyor; birkaç saniye sonra yenileyebilirsin."
                : ""}
            </small>
          </div>
          <Link className="status-refresh-link" href="/status">
            <RefreshCw size={14} aria-hidden="true" />
            <span>Yenile</span>
          </Link>
        </section>

        <section className="status-metrics-grid" aria-label="Sistem metrikleri">
          <div className="status-metric-card">
            <small>Veri Alınabilen İl</small>
            <b>
              {snapshot.counts.working} / {snapshot.counts.total}
            </b>
            <span>
              {snapshot.counts.operational} tam · {snapshot.counts.partial} kısmi · {snapshot.counts.unsupported} resmî bağlantı
            </span>
          </div>
          <div className="status-metric-card">
            <small>Güncelliği Doğrulanabilen İl</small>
            <b>{snapshot.counts.freshnessVerified}</b>
            <span>
              {snapshot.counts.failed} başarısız · {snapshot.counts.unknown} kontrol edilmedi
            </span>
          </div>
          <div className="status-metric-card">
            <small>Toplam Eczane Kaydı</small>
            <b>{snapshot.records.totalDisplayed}</b>
            <span>
              {snapshot.records.unlocatedCount} harita konumu doğrulanamayan · Kaynak farkı: {snapshot.records.sourceDisplayDelta}
            </span>
          </div>
          <div className="status-metric-card">
            <small>API Başarı &amp; Yanıt Süresi</small>
            <b>
              {snapshot.api.successRate !== null ? `%${(snapshot.api.successRate * 100).toFixed(1)}` : "—"}
            </b>
            <span>
              Ortalama yanıt: {snapshot.api.avgResponseMs !== null ? `${snapshot.api.avgResponseMs} ms` : "—"}
            </span>
          </div>
          <div className="status-metric-card">
            <small>Son Başarılı Veri Çekimi</small>
            <b>
              {snapshot.freshness.lastSuccessfulFetchAt
                ? pharmacyTimestamp(snapshot.freshness.lastSuccessfulFetchAt)
                : "Henüz yok"}
            </b>
            <span>
              Son doğrulama:{" "}
              {snapshot.freshness.lastVerificationAt
                ? pharmacyTimestamp(snapshot.freshness.lastVerificationAt)
                : "Henüz yok"}
            </span>
          </div>
          <div className="status-metric-card">
            <small>Rota &amp; Konum Servisleri</small>
            <b>{snapshot.services.routing.circuitOpen ? "Fallback (Kuş Uçuşu)" : "Aktif"}</b>
            <span>
              Geocoding önbellek: {snapshot.services.geocoding.cacheEntries} · Hata bildirimi:{" "}
              {snapshot.services.reports.totalReceived}
            </span>
          </div>
        </section>

        {snapshot.activeSources.length > 0 && (
          <section className="status-section">
            <h2>Aktif Veri Kaynakları ({snapshot.activeSources.length})</h2>
            <div className="status-source-chips">
              {snapshot.activeSources.map((src) => (
                <span key={src} className="status-source-chip">
                  {src}
                </span>
              ))}
            </div>
          </section>
        )}

        {(partialList.length > 0 || failedList.length > 0 || snapshot.ongoingOutages.length > 0) && (
          <section className="status-section">
            <details className="status-disclosure">
              <summary>
                <span>
                  Kesinti ve Kısmi Veri Özeti ({failedList.length} başarısız · {partialList.length} kısmi)
                </span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className="status-disclosure-body">
                {failedList.length > 0 && (
                  <p>
                    <strong>Başarısız iller ({failedList.length}):</strong>{" "}
                    {failedList.map((p) => p.province).join(", ")}
                  </p>
                )}
                {partialList.length > 0 && (
                  <p>
                    <strong>Kısmi veri alınan iller ({partialList.length}):</strong>{" "}
                    {partialList.map((p) => p.province).join(", ")}
                  </p>
                )}
                {snapshot.ongoingOutages.length > 0 && (
                  <ul>
                    {snapshot.ongoingOutages.slice(0, 15).map((o) => (
                      <li key={o.id}>
                        {o.province ? `${o.province} · ` : ""}
                        {o.provider}: {o.kind} ({pharmacyTimestamp(o.at)})
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          </section>
        )}

        <section className="status-section">
          <h2>81 İl Durum Matrisi</h2>
          <StatusMatrix provinces={snapshot.provinces} />
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
