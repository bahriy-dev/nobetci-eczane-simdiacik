import { timingSafeEqual } from "node:crypto";
import { getPrefetchState, runPrefetch } from "@/lib/prefetch";

/**
 * Manual trigger and status for the background prefetch.
 *   GET  /api/cron/prefetch  → schedule, next run, last run summary
 *   POST /api/cron/prefetch  → starts a run now (returns 202 at once; the run continues in the background)
 * Both need `Authorization: Bearer <PREFETCH_TOKEN>` (falls back to REPORTS_ADMIN_TOKEN). Without a
 * configured token the endpoint answers 404, like the other admin endpoints.
 */
function expectedToken() {
  return process.env.PREFETCH_TOKEN?.trim() || process.env.REPORTS_ADMIN_TOKEN?.trim() || "";
}

function authorized(request: Request, expected: string) {
  const header = request.headers.get("authorization") ?? "";
  const candidate = (/^Bearer\s+(.+)$/i.exec(header)?.[1] ?? request.headers.get("x-api-key") ?? "").trim();
  if (!candidate) return false;
  const a = Buffer.from(candidate),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function guard(request: Request): Response | null {
  const expected = expectedToken();
  if (!expected) return Response.json({ error: "Not found" }, { status: 404 });
  if (!authorized(request, expected)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return null;
}

export async function GET(request: Request) {
  const denied = guard(request);
  if (denied) return denied;
  return Response.json(getPrefetchState(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const denied = guard(request);
  if (denied) return denied;
  void runPrefetch("manual");
  return Response.json(
    { accepted: true, ...getPrefetchState() },
    { status: 202, headers: { "Cache-Control": "no-store" } },
  );
}
