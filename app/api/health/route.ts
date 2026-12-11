import { getSystemStatusSnapshot } from "@/lib/status";
import { getPrefetchState } from "@/lib/prefetch";
import { getEczaneApiQuota } from "@/lib/providers/eczaneapi";

export async function GET(request: Request) {
  const commit = process.env.RAILWAY_GIT_COMMIT_SHA;
  const detail = new URL(request.url).searchParams.get("detail") === "1";

  if (!detail) {
    return Response.json(
      {
        status: "ok",
        ...(commit && /^[a-f0-9]{40}$/.test(commit) ? { commit } : {}),
        runtime: process.version,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const snapshot = await getSystemStatusSnapshot({ probe: false });
  return Response.json(
    {
      status: "ok",
      overallStatus: snapshot.overallStatus,
      ...(commit && /^[a-f0-9]{40}$/.test(commit) ? { commit } : {}),
      runtime: process.version,
      counts: snapshot.counts,
      records: snapshot.records,
      api: snapshot.api,
      freshness: snapshot.freshness,
      services: snapshot.services,
      prefetch: getPrefetchState(),
      eczaneApi: await getEczaneApiQuota(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
