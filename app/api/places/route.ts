import { istanbulOverview } from "@/lib/default-search";
import { z } from "zod";
import { categoryNames } from "@/lib/places";
import { searchPlaces } from "@/lib/providers";
import { classifySourceFailure, SourceFailure } from "@/lib/source-request";
import { getPharmacySource } from "@/lib/pharmacy-sources";
import { resolveProvince } from "@/lib/province-bounds";
import {
  createRequestRateLimiter,
  rateLimitResponse,
  requestRateLimitKey,
} from "@/lib/request-rate-limit";

const schema = z.object({
  lat: z.coerce.number().min(35).max(43),
  lng: z.coerce.number().min(25).max(45),
  radius: z.coerce.number().min(0.5).max(20).default(10),
  category: z.enum(categoryNames).default("Eczane"),
  scope: z.enum(["nearby", "province"]).default("nearby"),
  city: z.string().trim().min(2).max(60).default("İstanbul"),
  district: z.string().trim().min(2).max(60).optional(),
});

const allowSearch = createRequestRateLimiter({ limit: 60, windowMs: 60_000 });

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.getAll("category").some((category) => category !== "Eczane")) {
    return Response.json(
      { error: "Bu hizmet yalnızca nöbetçi eczaneleri gösterir." },
      { status: 400 },
    );
  }
  const parsed = schema.safeParse(Object.fromEntries(params));
  const resolvedCity = parsed.success ? resolveProvince(parsed.data.city)?.name ?? parsed.data.city : "";
  if (
    !parsed.success ||
    (parsed.data.scope === "province" && resolvedCity !== "İstanbul")
  ) {
    return Response.json(
      { error: "Türkiye içinde geçerli bir konum ve 0,5–20 km mesafe seç." },
      { status: 400 },
    );
  }
  const rate = allowSearch(requestRateLimitKey(request));
  if (!rate.allowed) return rateLimitResponse(rate.retryAfterSeconds);

  try {
    const queryParams =
      parsed.data.scope === "province"
        ? { ...parsed.data, ...istanbulOverview, scope: "province" as const }
        : { ...parsed.data, city: resolvedCity, scope: "nearby" as const };
    const data = await searchPlaces({ ...queryParams, demo: false, query: "" });
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const failure = classifySourceFailure(error);
    const official = getPharmacySource(resolvedCity);
    console.error("places_source_failed", {
      city: resolvedCity,
      kind: failure.kind,
    });
    return Response.json(
      {
        state: "source-error",
        errorKind: failure.kind,
        ...(failure.status ? { upstreamStatus: failure.status } : {}),
        sourceUrl: official.url,
        ...(error instanceof Error &&
        !(error instanceof SourceFailure) &&
        error.message.length <= 200
          ? { detail: error.message }
          : {}),
        error:
          "Güncel eczane kayıtları alınamadı. Tekrar dene veya resmî nöbet listesini aç.",
      },
      {
        status: 502,
        headers: {
          "Cache-Control": "no-store",
          ...(failure.retryAfter
            ? { "Retry-After": String(failure.retryAfter) }
            : {}),
        },
      },
    );
  }
}
