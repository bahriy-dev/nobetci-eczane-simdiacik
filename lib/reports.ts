import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { logEvent } from "./logger";
import { dispatchMonitorAlert } from "./monitoring";
import { REPORT_CATEGORIES, type ReportCategory } from "./report-categories";

export { REPORT_CATEGORIES, type ReportCategory };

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

export type PharmacyReport = {
  id: string;
  pharmacyId: string;
  pharmacyName: string;
  province: string;
  district?: string;
  source: string;
  category: ReportCategory;
  note?: string;
  status: "pending-review";
  createdAt: string;
};

const MAX_IN_MEMORY = 500;
const reports: PharmacyReport[] = [];
const duplicateGuard = new Map<string, number>();

const reportsDir = () => process.env.REPORTS_CACHE_DIR || join(process.cwd(), ".cache", "reports");

export function createPharmacyReport(
  input: z.infer<typeof reportSubmissionSchema>,
  clientKey: string,
): { report: PharmacyReport; duplicate: boolean } {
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

  if (process.env.NODE_ENV !== "test") {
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
  const found = reports.find((r) => r.id === id);
  if (!found) return undefined;
  return {
    id: found.id,
    pharmacyName: found.pharmacyName,
    province: found.province,
    category: found.category,
    status: found.status,
    createdAt: found.createdAt,
  };
}

export function getReportsSummary() {
  const byCategory: Record<string, number> = {};
  for (const r of reports) {
    byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
  }
  return {
    totalReceived: reports.length,
    pendingReview: reports.length,
    byCategory,
    lastReportedAt: reports[0]?.createdAt,
  };
}

export function resetReportsForTests() {
  reports.length = 0;
  duplicateGuard.clear();
}
