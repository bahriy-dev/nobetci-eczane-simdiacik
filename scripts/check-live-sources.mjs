const baseUrl = (process.env.SOURCE_MONITOR_BASE_URL || "https://simdiacik.com").replace(/\/$/, "");
const cities = [
  ["İstanbul", 41.0082, 28.9784],
  ["Yalova", 40.655, 29.2769],
  ["Ankara", 39.9334, 32.8597],
  ["İzmir", 38.4237, 27.1428],
  ["Kayseri", 38.7312, 35.4787],
  ["Konya", 37.8746, 32.4932],
  ["Samsun", 41.2867, 36.33],
  ["Sinop", 42.0231, 35.1531],
  ["Gaziantep", 37.0662, 37.3833],
];
const maxAgeMs = 15 * 60_000;
let failed = false;

for (const [city, lat, lng] of cities) {
  const query = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
    radius: "10",
    city,
    category: "Eczane",
  });
  try {
    const started = Date.now();
    const response = await fetch(`${baseUrl}/api/places?${query}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    const body = await response.json();
    const fetchedAt = Date.parse(body?.fetchedAt || "");
    const current =
      Number.isFinite(fetchedAt) && fetchedAt <= Date.now() + 60_000 && Date.now() - fetchedAt <= maxAgeMs;
    const validPlaces =
      Array.isArray(body?.places) &&
      body.places.every(
        (p) =>
          p.category === "Eczane" &&
          p.duty === true &&
          Date.parse(p.verifiedUntil) > Date.now() &&
          (p.coordinatesVerified === false || (Number.isFinite(p.lat) && Number.isFinite(p.lng))),
      );
    const valid =
      response.ok &&
      body?.coverageStatus !== "unsupported" &&
      typeof body?.source === "string" &&
      current &&
      validPlaces;
    if (!valid) {
      failed = true;
      console.error(
        `${city}: başarısız (HTTP ${response.status}, kaynak: ${body?.source || "yok"}, güncel yanıt: ${current ? "evet" : "hayır"})`,
      );
      continue;
    }
    const unlocated = body.places.filter((p) => p.coordinatesVerified === false).length;
    console.log(
      `${city}: OK (${body.places.length} eczane, ${unlocated} konumsuz, ${body.source}, ${Date.now() - started} ms)`,
    );
  } catch (error) {
    failed = true;
    console.error(`${city}: istek başarısız (${error instanceof Error ? error.name : "bilinmeyen hata"})`);
  }
}

if (failed) process.exitCode = 1;
