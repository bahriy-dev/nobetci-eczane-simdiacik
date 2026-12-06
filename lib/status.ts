import { getIntegrityOverview } from "./integrity-monitor";
import { getTelemetrySnapshot } from "./logger";
import { getGeocodeStats } from "./geocode";
import { getRoutingHealth } from "./routing";
import { getReportsSummary } from "./reports";
import { PROVINCES_META } from "./province-bounds";
import { pharmacyProvider } from "./providers/pharmacies";

export type OverallSystemStatus =
  | "Operational"
  | "Degraded"
  | "Partial Outage"
  | "Major Outage"
  | "Unknown";

export function computeOverallStatus(counts: {
  total: number;
  operational: number;
  partial: number;
  unsupported: number;
  failed: number;
  unknown: number;
}): OverallSystemStatus {
  const checked = counts.total - counts.unknown;
  if (checked === 0) return "Unknown";
  if (counts.failed >= Math.ceil(counts.total * 0.5) || (counts.operational + counts.partial === 0 && counts.failed > 0)) {
    return "Major Outage";
  }
  if (counts.failed >= 10) return "Partial Outage";
  if (counts.failed > 0 || counts.partial > 0 || counts.unsupported > 0) return "Degraded";
  return "Operational";
}

let probeInFlight: Promise<void> | null = null;
let lastProbeAt = 0;
const PROBE_CACHE_MS = 5 * 60_000;

/**
 * Runs a bounded concurrent verification pass across all 81 provinces when stale (>5m) or forced.
 * Never fabricates results; updates the shared integrity state directly from provider outcomes.
 */
export async function refreshAllProvincesStatus(force = false): Promise<void> {
  if (!force && Date.now() - lastProbeAt < PROBE_CACHE_MS) return;
  if (probeInFlight) return probeInFlight;

  probeInFlight = (async () => {
    const queue = [...PROVINCES_META];
    const worker = async () => {
      for (let prov = queue.shift(); prov; prov = queue.shift()) {
        await pharmacyProvider
          .search({
            city: prov.name,
            lat: prov.center[0],
            lng: prov.center[1],
            radius: 2000,
            category: "Eczane",
            query: "",
            demo: false,
            scope: "province",
          })
          .catch(() => undefined);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    lastProbeAt = Date.now();
  })().finally(() => {
    probeInFlight = null;
  });

  return probeInFlight;
}

export async function getSystemStatusSnapshot(options: { probe?: boolean } = {}) {
  if (options.probe) {
    await refreshAllProvincesStatus(false);
  }

  const integrity = getIntegrityOverview();
  const telemetry = getTelemetrySnapshot();
  const geocoding = getGeocodeStats();
  const routing = getRoutingHealth();
  const reports = getReportsSummary();

  const overallStatus = computeOverallStatus(integrity.counts);

  return {
    generatedAt: new Date().toISOString(),
    overallStatus,
    counts: integrity.counts,
    records: integrity.records,
    api: {
      totalRequests: telemetry.totalRequests,
      successRate: telemetry.successRate,
      avgResponseMs: telemetry.avgResponseMs,
    },
    freshness: {
      lastSuccessfulFetchAt: integrity.lastSuccessfulFetchAt ?? null,
      lastVerificationAt: integrity.lastVerificationAt ?? null,
    },
    activeSources: integrity.activeSources,
    ongoingOutages: telemetry.activeIncidents.map((inc) => ({
      id: inc.id,
      at: inc.at,
      provider: inc.provider,
      province: inc.province,
      kind: inc.kind,
    })),
    services: {
      routing: {
        enabled: routing.enabled,
        circuitOpen: routing.circuitOpen,
        avgLatencyMs: routing.avgLatencyMs,
        lastProvider: routing.lastProvider,
      },
      geocoding: {
        cacheEntries: geocoding.cacheEntries,
        successRate: geocoding.successRate,
        cacheHits: geocoding.cacheHits,
      },
      reports: {
        totalReceived: reports.totalReceived,
        pendingReview: reports.pendingReview,
      },
    },
    provinces: integrity.provinces.map((p) => ({
      provinceId: p.provinceId,
      province: p.province,
      slug: p.slug,
      status: p.status,
      source: p.source ?? null,
      sourceKind: p.sourceKind ?? null,
      freshnessVerified: p.freshnessVerified,
      fetchedAt: p.fetchedAt ?? null,
      sourceUpdatedAt: p.sourceUpdatedAt ?? null,
      responseMs: p.responseMs ?? null,
      errorKind: p.errorKind ?? null,
      sourceCount: p.integrity?.sourceCount ?? null,
      displayedCount: p.integrity?.displayedCount ?? null,
      unlocatedCount: p.integrity?.unlocatedCount ?? null,
      lossCount: p.integrity?.lossCount ?? null,
    })),
  };
}
