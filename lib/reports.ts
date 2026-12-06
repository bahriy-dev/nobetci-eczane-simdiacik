import { readFileSync } from "node:fs";
import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { logEvent } from "./logger";
import { dispatchMonitorAlert } from "./monitoring";
import { REPORT_CATEGORIES, type ReportCategory } from "./report-categories";

export { REPORT_CATEGORIES, type ReportCategory };

export const REPORT_STATUSES = [
  "pending-review",
  "reviewed",
  "resolved",
  "dismissed",
] as const;

export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const reportSubmissionSchema = z.object({
  pharmacyId: z.string().trim().min(1).max(120),
  pharmacyName: z.string().trim().min(1).max(200),
  province: z.string().trim().min(1).max(80),
  district: z.string().trim().max(80).optional(),
  source: z.string().trim().min(1).max(120),
  category: z.enum([
    "closed",
    "wrong-address",
    "wrong-phone",
    "wrong-location",
    "wrong-duty",
    "permanently-closed",
    "other",
  ]),
  note: z.string().trim().max(300).optional(),
  // Spam honeypot field; legitimate clients always leave it empty.
  website: z.string().max(100).optional(),
});

export const reportStatusUpdateSchema = z.object({
  id: z.string().trim().min(1).max(64),
  status: z.enum(REPORT_STATUSES),
});

export type PharmacyReport = {
  id: string;
  pharmacyId: string;
  pharmacyName: string;
  province: string;
  district?: string;
  source: string;
  category: ReportCategory;
  note?: string;
  status: ReportStatus;
  createdAt: string;
  updatedAt?: string;
};

const MAX_IN_MEMORY = 500;
const reports: PharmacyReport[] = [];
const duplicateGuard = new Map<string, number>();
let hydrated = false;
let testIsolated = false;

const reportsDir = () => process.env.REPORTS_CACHE_DIR || join(process.cwd(), ".cache", "reports");

function hydrateReportsOnce() {
  if (hydrated || testIsolated || process.env.NODE_ENV === "test") return;
  hydrated = true;
  try {
    const raw = readFileSync(join(reportsDir(), "reports.jsonl"), "utf8");
    const byId = new Map<string, PharmacyReport>();
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as Partial<PharmacyReport>;
        if (
          typeof parsed.id === "string" &&
          typeof parsed.pharmacyId === "string" &&
          typeof parsed.pharmacyName === "string" &&
          typeof parsed.province === "string" &&
          typeof parsed.source === "string" &&
          typeof parsed.category === "string" &&
          typeof parsed.status === "string" &&
          typeof parsed.createdAt === "string"
        ) {
          byId.set(parsed.id, parsed as PharmacyReport);
        }
      } catch {
        // Ignore malformed log line rather than discarding valid reports.
      }
    }
    const merged = [...byId.values()].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
    reports.length = 0;
    reports.push(...merged.slice(0, MAX_IN_MEMORY));
  } catch {
    // No persisted reports file yet; start empty.
  }
}

export function createPharmacyReport(
  input: z.infer<typeof reportSubmissionSchema>,
  clientKey: string,
): { report: PharmacyReport; duplicate: boolean } {
  hydrateReportsOnce();
  const dedupeKey = `${clientKey}|${input.pharmacyId}|${input.category}`;
  const now = Date.now();
  const prevAt = duplicateGuard.get(dedupeKey);
  if (prevAt && now - prevAt < 15 * 60_000) {
    const existing = reports.find(
      (r) => r.pharmacyId === input.pharmacyId && r.category === input.category,
    );
    if (existing) return { report: existing, duplicate: true };
  }
  duplicateGuard.set(dedupeKey, now);
  if (duplicateGuard.size > 2000) duplicateGuard.delete(duplicateGuard.keys().next().value!);

  const report: PharmacyReport = {
    id: `RPT-${randomUUID().slice(0, 8).toUpperCase()}`,
    pharmacyId: input.pharmacyId,
    pharmacyName: input.pharmacyName,
    province: input.province,
    ...(input.district ? { district: input.district } : {}),
    source: input.source,
    category: input.category,
    ...(input.note ? { note: input.note } : {}),
    status: "pending-review",
    createdAt: new Date(now).toISOString(),
  };

  reports.unshift(report);
  if (reports.length > MAX_IN_MEMORY) reports.pop();

  if (process.env.NODE_ENV !== "test" && !testIsolated) {
    void persistReport(report);
    const label = REPORT_CATEGORIES.find((c) => c.id === report.category)?.label ?? report.category;
    logEvent("info", "pharmacy_error_reported", {
      provider: report.source,
      province: report.province,
      detail: `${report.id} ${report.category}`,
    });
    void dispatchMonitorAlert({
      key: `report:${report.pharmacyId}:${report.category}`,
      severity: "warning",
      title: `Kullanıcı hata bildirimi (${report.province})`,
      message: `${report.pharmacyName} — ${label} (Takip: ${report.id})`,
      province: report.province,
      provider: report.source,
      metrics: {
        reportId: report.id,
        pharmacyId: report.pharmacyId,
        pharmacyName: report.pharmacyName,
        province: report.province,
        ...(report.district ? { district: report.district } : {}),
        source: report.source,
        category: report.category,
        categoryLabel: label,
        ...(report.note ? { note: report.note } : {}),
        createdAt: report.createdAt,
      },
    });
  }

  return { report, duplicate: false };
}

async function persistReport(report: PharmacyReport): Promise<void> {
  try {
    await mkdir(reportsDir(), { recursive: true, mode: 0o700 });
    await appendFile(join(reportsDir(), "reports.jsonl"), JSON.stringify(report) + "\n", {
      mode: 0o600,
    });
  } catch {
    // Persistence failure must not lose the in-memory tracking response.
  }
}

export function getReportById(id: string) {
  hydrateReportsOnce();
  const found = reports.find((r) => r.id === id);
  if (!found) return undefined;
  return {
    id: found.id,
    pharmacyName: found.pharmacyName,
    province: found.province,
    category: found.category,
    status: found.status,
    createdAt: found.createdAt,
    ...(found.updatedAt ? { updatedAt: found.updatedAt } : {}),
  };
}

export function listPharmacyReports(
  options: { status?: ReportStatus; province?: string; limit?: number } = {},
) {
  hydrateReportsOnce();
  const limit = Math.min(MAX_IN_MEMORY, Math.max(1, options.limit ?? 100));
  const targetProvince = options.province?.trim().toLocaleLowerCase("tr-TR");
  const filtered = reports
    .filter((r) => {
      if (options.status && r.status !== options.status) return false;
      if (targetProvince && r.province.toLocaleLowerCase("tr-TR") !== targetProvince) return false;
      return true;
    })
    .slice(0, limit)
    .map((r) => ({ ...r }));

  return {
    summary: getReportsSummary(),
    reports: filtered,
  };
}

export function updatePharmacyReportStatus(
  id: string,
  status: ReportStatus,
): PharmacyReport | undefined {
  hydrateReportsOnce();
  const found = reports.find((r) => r.id === id);
  if (!found) return undefined;
  found.status = status;
  found.updatedAt = new Date().toISOString();
  if (process.env.NODE_ENV !== "test" && !testIsolated) {
    void persistReport(found);
  }
  return { ...found };
}

export function getReportsSummary() {
  hydrateReportsOnce();
  const byCategory: Record<string, number> = {};
  const byStatus: Record<ReportStatus, number> = {
    "pending-review": 0,
    reviewed: 0,
    resolved: 0,
    dismissed: 0,
  };
  for (const r of reports) {
    byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    if (r.status in byStatus) {
      byStatus[r.status] += 1;
    }
  }
  return {
    totalReceived: reports.length,
    pendingReview: byStatus["pending-review"],
    byStatus,
    byCategory,
    lastReportedAt: reports[0]?.createdAt,
  };
}

export function resetReportsForTests() {
  reports.length = 0;
  duplicateGuard.clear();
  hydrated = true;
  testIsolated = true;
}
