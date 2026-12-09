const baseUrl = (process.env.SMOKE_BASE_URL || process.env.SOURCE_MONITOR_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");

async function check(name, path, fn) {
  const res = await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(15_000) });
  await fn(res);
  console.log(`✔ ${name} (${res.status})`);
}

async function main() {
  await check("health", "/api/health?detail=1", async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (j.status !== "ok") throw new Error("health not ok");
  });

  await check("status API", "/api/status", async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!Array.isArray(j.provinces) || j.provinces.length !== 81) {
      throw new Error(`expected 81 provinces, got ${j.provinces?.length}`);
    }
  });

  await check("status page", "/status?probe=0", async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const html = await r.text();
    if (!html.includes("81 İl Veri Kapsamı")) throw new Error("missing status heading");
  });

  await check("home page", "/", async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
  });

  await check("regions fallback-safe", "/api/regions", async (r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    if (!Array.isArray(j.regions) || j.regions.length !== 81) {
      throw new Error(`expected 81 regions, got ${j.regions?.length}`);
    }
  });

  await check("places rejects invalid category", "/api/places?lat=41&lng=29&category=Veteriner", async (r) => {
    if (r.status !== 400) throw new Error(`expected 400, got ${r.status}`);
  });

  const repRes = await fetch(`${baseUrl}/api/reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category: "invalid" }),
    signal: AbortSignal.timeout(10_000),
  });
  if (repRes.status !== 400) throw new Error(`reports validation expected 400, got ${repRes.status}`);
  console.log(`✔ reports validation (400)`);
}

main().catch((err) => {
  console.error("✖ Smoke test failed:", err);
  process.exitCode = 1;
});
