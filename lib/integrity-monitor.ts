import type { DataIntegrityReport, PlacesResult, SourceKind } from "./places";
import { PROVINCES_META, resolveProvince } from "./province-bounds";
import { dispatchMonitorAlert } from "./monitoring";
import { logEvent } from "./logger";

export type ProvinceStatusKind = "operational" | "partial" | "unsupported" | "error" | "unknown";

export type ProvinceIntegrityState = {
  provinceId: number;
  province: string;
  slug: string;
  status: ProvinceStatusKind;
  source?: string;
  sourceKind?: SourceKind;
  checkedAt?: string;
  fetchedAt?: string;
  sourceUpdatedAt?: string;
  freshnessVerified: boolean;
  responseMs?: number;
  integrity?: DataIntegrityReport;
  errorKind?: string;
  warnings?: string[];
};

const provinceStates = new Map<number, ProvinceIntegrityState>();

for (const p of PROVINCES_META) {
  provinceStates.set(p.id, {
    provinceId: p.id,
    province: p.name,
    slug: p.slug,
    status: "unknown",
    freshnessVerified: false,
  });
}

export const INTEGRITY_THRESHOLDS = {
  maxLossRate: 0.05,
  maxUnlocatedRate: 0.35,
  maxMissingPhoneRate: 0.65,
} as const;

export function recordProvinceSuccess(
  cityName: string,
  result: PlacesResult,
  responseMs: number,
): void {
  const prov = resolveProvince(cityName);
  if (!prov) return;

  const isUnsupported = result.coverageStatus === "unsupported";
  const integrity = result.integrity;
  const unlocatedRate =
    integrity && integrity.ingestedCount > 0 ? integrity.unlocatedCount / integrity.ingestedCount : 0;

  let status: ProvinceStatusKind = "operational";
  if (isUnsupported) {
    status = "unsupported";
  } else if (
    result.freshnessUnconfirmed ||
    (integrity && (integrity.lossRate > INTEGRITY_THRESHOLDS.maxLossRate || unlocatedRate > INTEGRITY_THRESHOLDS.maxUnlocatedRate))
  ) {
    status = "partial";
  } else if (result.partial && integrity && integrity.unlocatedCount > 0) {
    status = "partial";
  }

  const prev = provinceStates.get(prov.id);
  const now = new Date().toISOString();
  provinceStates.set(prov.id, {
    provinceId: prov.id,
    province: prov.name,
    slug: prov.slug,
    status,
    source: result.source,
    sourceKind: result.sourceKind,
    checkedAt: now,
    fetchedAt: result.fetchedAt,
    sourceUpdatedAt: result.sourceUpdatedAt,
    freshnessVerified: !isUnsupported && !result.freshnessUnconfirmed,
    responseMs: Math.round(responseMs),
    integrity,
    warnings: result.warnings,
  });

  if (prev?.status === "error") {
    void dispatchMonitorAlert({
      key: `province:${prov.slug}:outage`,
      severity: "recovery",
      title: `${prov.name} veri akışı düzeldi`,
      message: `${result.source} üzerinden ${result.places.length} kayıt alındı.`,
      province: prov.name,
      provider: result.source,
    });
  }

  if (integrity && integrity.lossRate > INTEGRITY_THRESHOLDS.maxLossRate && integrity.sourceCount >= 5) {
    logEvent("warn", "integrity_loss_threshold_exceeded", {
      province: prov.name,
      provider: result.source,
      detail: `loss=${integrity.lossCount}/${integrity.sourceCount} (${(integrity.lossRate * 100).toFixed(1)}%)`,
    });
    void dispatchMonitorAlert({
      key: `integrity:${prov.slug}:loss`,
      severity: "warning",
      title: `${prov.name} veri kaybı eşiği aşıldı`,
      message: `Kayıp oranı %${(integrity.lossRate * 100).toFixed(1)} (${integrity.lossCount}/${integrity.sourceCount}).`,
      province: prov.name,
      provider: result.source,
      metrics: {
        lossRate: integrity.lossRate,
        lossCount: integrity.lossCount,
        sourceCount: integrity.sourceCount,
      },
    });
  }
}

export function recordProvinceFailure(
  cityName: string,
  errorKind: string,
  responseMs: number,
): void {
  const prov = resolveProvince(cityName);
  if (!prov) return;

  provinceStates.set(prov.id, {
    provinceId: prov.id,
    province: prov.name,
    slug: prov.slug,
    status: "error",
    checkedAt: new Date().toISOString(),
    freshnessVerified: false,
    responseMs: Math.round(responseMs),
    errorKind,
  });

  void dispatchMonitorAlert({
    key: `province:${prov.slug}:outage`,
    severity: "critical",
    title: `${prov.name} nöbet verisi alınamadı`,
    message: `Hata türü: ${errorKind}`,
    province: prov.name,
    metrics: { responseMs: Math.round(responseMs) },
  });
}

export function getIntegrityOverview() {
  const provinces = [...provinceStates.values()].sort((a, b) => a.provinceId - b.provinceId);
  const operational = provinces.filter((p) => p.status === "operational").length;
  const partial = provinces.filter((p) => p.status === "partial").length;
  const unsupported = provinces.filter((p) => p.status === "unsupported").length;
  const failed = provinces.filter((p) => p.status === "error").length;
  const unknown = provinces.filter((p) => p.status === "unknown").length;
  const freshnessVerifiedCount = provinces.filter((p) => p.freshnessVerified).length;

  let totalRecords = 0;
  let totalUnlocated = 0;
  let totalSourceRecords = 0;
  let totalDisplayedRecords = 0;
  let lastSuccessfulFetchAt: string | undefined;
  let lastVerificationAt: string | undefined;
  const activeSources = new Set<string>();

  for (const p of provinces) {
    if (p.source && p.status !== "error" && p.status !== "unsupported") activeSources.add(p.source);
    if (p.integrity) {
      totalSourceRecords += p.integrity.sourceCount;
      totalRecords += p.integrity.ingestedCount;
      totalDisplayedRecords += p.integrity.displayedCount;
      totalUnlocated += p.integrity.unlocatedCount;
    }
    if (p.fetchedAt && (!lastSuccessfulFetchAt || p.fetchedAt > lastSuccessfulFetchAt)) {
      lastSuccessfulFetchAt = p.fetchedAt;
    }
    if (p.freshnessVerified && p.checkedAt && (!lastVerificationAt || p.checkedAt > lastVerificationAt)) {
      lastVerificationAt = p.checkedAt;
    }
  }

  return {
    provinces,
    counts: {
      total: provinces.length,
      operational,
      partial,
      working: operational + partial,
      unsupported,
      failed,
      unknown,
      freshnessVerified: freshnessVerifiedCount,
    },
    records: {
      totalIngested: totalRecords,
      totalDisplayed: totalDisplayedRecords,
      totalSource: totalSourceRecords,
      unlocatedCount: totalUnlocated,
      sourceDisplayDelta: Math.max(0, totalSourceRecords - totalIngestedOrZero(totalRecords)),
    },
    activeSources: [...activeSources].sort(),
    lastSuccessfulFetchAt,
    lastVerificationAt,
  };
}

function totalIngestedOrZero(n: number) {
  return Number.isFinite(n) ? n : 0;
}

export function resetIntegrityForTests() {
  for (const p of PROVINCES_META) {
    provinceStates.set(p.id, {
      provinceId: p.id,
      province: p.name,
      slug: p.slug,
      status: "unknown",
      freshnessVerified: false,
    });
  }
}
