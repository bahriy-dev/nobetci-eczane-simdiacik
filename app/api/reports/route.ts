import {
  createPharmacyReport,
  getReportById,
  getReportsSummary,
  reportSubmissionSchema,
} from "@/lib/reports";
import {
  createRequestRateLimiter,
  rateLimitResponse,
  requestRateLimitKey,
} from "@/lib/request-rate-limit";

const allowReport = createRequestRateLimiter({ limit: 8, windowMs: 10 * 60_000 });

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

  // Honeypot spam trap: respond 200 without storing if bot filled hidden field.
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
  const id = new URL(request.url).searchParams.get("id")?.trim();
  if (id) {
    const found = getReportById(id);
    if (!found) {
      return Response.json({ error: "Bildirim bulunamadı." }, { status: 404 });
    }
    return Response.json(found, { headers: { "Cache-Control": "no-store" } });
  }
  return Response.json(getReportsSummary(), { headers: { "Cache-Control": "no-store" } });
}
