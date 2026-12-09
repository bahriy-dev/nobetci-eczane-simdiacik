import { getSystemStatusSnapshot } from "@/lib/status";
import {
  createRequestRateLimiter,
  rateLimitResponse,
  requestRateLimitKey,
} from "@/lib/request-rate-limit";

const allowStatus = createRequestRateLimiter({ limit: 30, windowMs: 60_000 });

export async function GET(request: Request) {
  const rate = allowStatus(requestRateLimitKey(request));
  if (!rate.allowed) return rateLimitResponse(rate.retryAfterSeconds);

  const probe = new URL(request.url).searchParams.get("probe") === "1";
  const snapshot = await getSystemStatusSnapshot({ probe });
  return Response.json(snapshot, {
    headers: { "Cache-Control": "no-store" },
  });
}
