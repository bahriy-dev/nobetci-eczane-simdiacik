import { timingSafeEqual } from "node:crypto";
import {
  REPORT_STATUSES,
  createPharmacyReport,
  getReportById,
  getReportsSummary,
  listPharmacyReports,
  reportStatusUpdateSchema,
  reportSubmissionSchema,
  updatePharmacyReportStatus,
  type ReportStatus,
} from "@/lib/reports";
import {
  createRequestRateLimiter,
  rateLimitResponse,
  requestRateLimitKey,
} from "@/lib/request-rate-limit";

const allowReport = createRequestRateLimiter({ limit: 8, windowMs: 10 * 60_000 });

const DEFAULT_ADMIN_ORIGINS = [
  "https://bahriyilmaz.dev",
  "https://www.bahriyilmaz.dev",
  "https://devcontrol.up.railway.app",
];

function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  const extra = (process.env.REPORTS_ADMIN_ORIGIN ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const allowed = new Set([...DEFAULT_ADMIN_ORIGINS, ...extra]);
  return allowed.has(origin) ? origin : null;
}

function corsHeaders(request: Request): Record<string, string> {
  const origin = allowedOrigin(request.headers.get("origin"));
  const headers: Record<string, string> = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function isAdminAuthorized(request: Request): boolean {
  const expected =
    process.env.REPORTS_ADMIN_TOKEN?.trim() || process.env.DEVCONTROL_INGEST_KEY?.trim();
  if (!expected) return false;

  const authHeader = request.headers.get("authorization") ?? "";
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
  const candidate = (bearerMatch ? bearerMatch[1] : request.headers.get("x-api-key") ?? "").trim();
  if (!candidate) return false;

  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function OPTIONS(request: Request) {
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

export async function POST(request: Request) {
  const clientKey = requestRateLimitKey(request);
  const rate = allowReport(clientKey);
  if (!rate.allowed) return rateLimitResponse(rate.retryAfterSeconds);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Geçersiz bildirim verisi." }, { status: 400 });
  }

  const parsed = reportSubmissionSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Lütfen zorunlu bildirim alanlarını kontrol et." },
      { status: 400 },
    );
  }

  // Honeypot spam trap: respond 202 without storing if bot filled hidden field.
  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return Response.json(
      { ok: true, id: "RPT-ACCEPTED", status: "pending-review" },
      { status: 202, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { report, duplicate } = createPharmacyReport(parsed.data, clientKey);
  return Response.json(
    {
      ok: true,
      id: report.id,
      status: report.status,
      createdAt: report.createdAt,
      duplicate,
      message:
        "Bildirimin alındı ve inceleme sırasına eklendi. Doğrulanmadan canlı verilere otomatik yansıtılmaz.",
    },
    { status: duplicate ? 200 : 201, headers: { "Cache-Control": "no-store" } },
  );
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const cors = corsHeaders(request);
  const id = url.searchParams.get("id")?.trim();

  if (id) {
    const found = getReportById(id);
    if (!found) {
      return Response.json(
        { error: "Bildirim bulunamadı." },
        { status: 404, headers: { "Cache-Control": "no-store", ...cors } },
      );
    }
    return Response.json(found, { headers: { "Cache-Control": "no-store", ...cors } });
  }

  if (url.searchParams.get("list") === "1") {
    if (!isAdminAuthorized(request)) {
      return Response.json(
        { error: "Yetkisiz erişim." },
        { status: 401, headers: { "Cache-Control": "no-store", ...cors } },
      );
    }
    const rawStatus = url.searchParams.get("status")?.trim();
    const status = REPORT_STATUSES.includes(rawStatus as ReportStatus)
      ? (rawStatus as ReportStatus)
      : undefined;
    const province = url.searchParams.get("province")?.trim() || undefined;
    const rawLimit = Number(url.searchParams.get("limit"));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 100;

    return Response.json(listPharmacyReports({ status, province, limit }), {
      headers: { "Cache-Control": "no-store", ...cors },
    });
  }

  return Response.json(getReportsSummary(), {
    headers: { "Cache-Control": "no-store", ...cors },
  });
}

export async function PATCH(request: Request) {
  const cors = corsHeaders(request);
  if (!isAdminAuthorized(request)) {
    return Response.json(
      { error: "Yetkisiz erişim." },
      { status: 401, headers: { "Cache-Control": "no-store", ...cors } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "Geçersiz istek gövdesi." },
      { status: 400, headers: { "Cache-Control": "no-store", ...cors } },
    );
  }

  const parsed = reportStatusUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Geçerli bir bildirim kimliği ve durum seç." },
      { status: 400, headers: { "Cache-Control": "no-store", ...cors } },
    );
  }

  const updated = updatePharmacyReportStatus(parsed.data.id, parsed.data.status);
  if (!updated) {
    return Response.json(
      { error: "Bildirim bulunamadı." },
      { status: 404, headers: { "Cache-Control": "no-store", ...cors } },
    );
  }

  return Response.json(
    { ok: true, report: updated },
    { headers: { "Cache-Control": "no-store", ...cors } },
  );
}
