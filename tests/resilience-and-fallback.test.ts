import test from "node:test";
import assert from "node:assert/strict";
import {
  dedupeRequest,
  getCircuitSnapshot,
  readJsonResponse,
  requestSource,
  resetCircuitsForTests,
  SourceFailure,
} from "../lib/source-request";
import { listRegions, resetRegionsCacheForTests } from "../lib/regions";
import { resolveProvince, neighborProvincesForPoint } from "../lib/province-bounds";
import { enrichWithRoadRouting, resetRoutingForTests } from "../lib/routing";
import { searchPlaces } from "../lib/providers";
import { pharmacyProvider } from "../lib/providers/pharmacies";

test("API resilience: retries transient 5xx, never retries 400/401/403/404, opens circuit on repeated failure", async () => {
  resetCircuitsForTests();
  const original = globalThis.fetch;
  try {
    // 1. Transient 503 recovers on retry
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return calls === 1 ? new Response("busy", { status: 503 }) : Response.json({ ok: true });
    };
    const okRes = await requestSource("https://resilient.test/ok", undefined, {
      retries: 1,
      baseDelayMs: 10,
      circuitKey: "ok-host",
    });
    assert.equal(okRes.status, 200);
    assert.equal(calls, 2);

    // 2. 400, 401, 403, 404 are NEVER retried
    for (const status of [400, 401, 403, 404]) {
      let c = 0;
      globalThis.fetch = async () => {
        c++;
        return new Response("denied", { status });
      };
      await assert.rejects(
        requestSource(`https://client-err-${status}.test/`, undefined, {
          retries: 2,
          baseDelayMs: 10,
          circuitKey: `client-${status}`,
        }),
        (e: unknown) => e instanceof SourceFailure && e.status === status,
      );
      assert.equal(c, 1, `HTTP ${status} must not be retried`);
    }

    // 3. Circuit breaker opens after threshold consecutive failures
    let downCalls = 0;
    globalThis.fetch = async () => {
      downCalls++;
      return new Response("down", { status: 502 });
    };
    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        requestSource("https://broken.test/api", undefined, {
          retries: 0,
          failureThreshold: 3,
          cooldownMs: 60_000,
          circuitKey: "broken-host",
        }),
      );
    }
    assert.equal(downCalls, 3);
    assert.equal(getCircuitSnapshot()["broken-host"]?.state, "open");
    await assert.rejects(
      requestSource("https://broken.test/api", undefined, {
        retries: 0,
        failureThreshold: 3,
        cooldownMs: 60_000,
        circuitKey: "broken-host",
      }),
      (e: unknown) => e instanceof SourceFailure && e.kind === "circuit-open",
    );
    assert.equal(downCalls, 3, "Open circuit must short-circuit without calling fetch");

    // 4. Invalid / empty JSON rejected safely
    await assert.rejects(
      readJsonResponse(new Response("", { status: 200 })),
      (e: unknown) => e instanceof SourceFailure && e.kind === "invalid-response",
    );
    await assert.rejects(
      readJsonResponse(new Response("<html>502</html>", { status: 200 })),
      (e: unknown) => e instanceof SourceFailure && e.kind === "invalid-response",
    );
  } finally {
    globalThis.fetch = original;
    resetCircuitsForTests();
  }
});

test("Request deduplication coalesces concurrent identical requests", async () => {
  let runs = 0;
  const results = await Promise.all([
    dedupeRequest("same-key", async () => {
      runs++;
      await new Promise((r) => setTimeout(r, 20));
      return 42;
    }),
    dedupeRequest("same-key", async () => {
      runs++;
      return 99;
    }),
  ]);
  assert.equal(runs, 1);
  assert.deepEqual(results, [42, 42]);
});

test("TurkiyeAPI fallback serves all 81 provinces and districts when upstream fails", async () => {
  resetRegionsCacheForTests();
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      throw new DOMException("Timeout", "TimeoutError");
    };
    const provinces = await listRegions();
    assert.equal(provinces.kind, "provinces");
    assert.equal(provinces.regions.length, 81);
    assert.equal(provinces.fallback, true);

    const istanbulDistricts = await listRegions(34);
    assert.equal(istanbulDistricts.kind, "districts");
    assert.equal(istanbulDistricts.regions.length, 39);
    assert.equal(istanbulDistricts.fallback, true);
  } finally {
    globalThis.fetch = original;
  }
});

test("Cross-province proximity search includes Tuzla-Gebze neighbors within radius", async () => {
  const tuzlaLat = 40.8168;
  const tuzlaLng = 29.3025;
  const neighbors = neighborProvincesForPoint(tuzlaLat, tuzlaLng, "İstanbul", 10);
  assert.ok(neighbors.some((n) => n.slug === "kocaeli"));

  const original = pharmacyProvider.search;
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 300_000).toISOString();
  try {
    pharmacyProvider.search = async (p) => {
      if (resolveProvince(p.city)?.slug === "istanbul") {
        return {
          places: [
            {
              id: "ist-1",
              name: "Tuzla Eczanesi",
              category: "Eczane",
              lat: 40.83,
              lng: 29.30,
              coordinatesVerified: true,
              distance: 1.5,
              address: "Tuzla, İstanbul",
              province: "İstanbul",
              status: "unknown",
              allDay: false,
              duty: true,
              verifiedUntil: future,
              fetchedAt: now,
              source: "Test",
            },
          ],
          fetchedAt: now,
          source: "Test",
        };
      }
      if (resolveProvince(p.city)?.slug === "kocaeli") {
        return {
          places: [
            {
              id: "koc-1",
              name: "Gebze Sınır Eczanesi",
              category: "Eczane",
              lat: 40.80,
              lng: 29.41,
              coordinatesVerified: true,
              distance: 9.2,
              address: "Gebze, Kocaeli",
              province: "Kocaeli",
              status: "unknown",
              allDay: false,
              duty: true,
              verifiedUntil: future,
              fetchedAt: now,
              source: "Kocaeli Eczacı Odası",
            },
          ],
          fetchedAt: now,
          source: "Kocaeli Eczacı Odası",
        };
      }
      return { places: [], fetchedAt: now, source: "Test" };
    };

    const nearby = await searchPlaces({
      city: "İstanbul",
      lat: tuzlaLat,
      lng: tuzlaLng,
      radius: 15,
      category: "Eczane",
      query: "",
      demo: false,
      scope: "nearby",
    });
    assert.ok(nearby.places.some((p) => p.id === "ist-1"));
    assert.ok(nearby.places.some((p) => p.id === "koc-1"));
    assert.ok(nearby.neighborProvinces?.includes("Kocaeli"));

    // Province-scoped search does NOT pull neighboring provinces
    const provOnly = await searchPlaces({
      city: "İstanbul",
      lat: tuzlaLat,
      lng: tuzlaLng,
      radius: 2000,
      category: "Eczane",
      query: "",
      demo: false,
      scope: "province",
    });
    assert.ok(!provOnly.places.some((p) => p.id === "koc-1"));
  } finally {
    pharmacyProvider.search = original;
  }
});

test("Road routing uses OSRM table when available and labels straight-line fallback when down", async () => {
  resetRoutingForTests();
  const original = globalThis.fetch;
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 300_000).toISOString();
  const basePlaces = [
    {
      id: "a",
      name: "A Eczanesi",
      category: "Eczane" as const,
      lat: 41.01,
      lng: 28.98,
      coordinatesVerified: true,
      distance: 1.0,
      address: "A",
      status: "unknown" as const,
      allDay: false,
      duty: true,
      verifiedUntil: future,
      fetchedAt: now,
      source: "Test",
    },
    {
      id: "b",
      name: "B Eczanesi",
      category: "Eczane" as const,
      lat: 41.02,
      lng: 28.99,
      coordinatesVerified: true,
      distance: 1.5,
      address: "B",
      status: "unknown" as const,
      allDay: false,
      duty: true,
      verifiedUntil: future,
      fetchedAt: now,
      source: "Test",
    },
  ];

  try {
    // OSRM swaps order because B is faster to drive than A
    globalThis.fetch = async () =>
      Response.json({
        code: "Ok",
        distances: [[0, 4200, 1800]],
        durations: [[0, 720, 240]],
      });
    const routed = await enrichWithRoadRouting(basePlaces, [41.0082, 28.9784], { forceInTest: true });
    assert.equal(routed.routingStatus, "osrm");
    assert.equal(routed.places[0].id, "b");
    assert.equal(routed.places[0].distanceKind, "road");
    assert.equal(routed.places[0].routeDistanceKm, 1.8);
    assert.equal(routed.places[0].routeDurationMin, 4);

    // When OSRM fails, falls back cleanly to straight-line without fabricating driving distance
    resetRoutingForTests();
    globalThis.fetch = async () => new Response("error", { status: 503 });
    const fallback = await enrichWithRoadRouting(basePlaces, [41.0082, 28.9784], { forceInTest: true });
    assert.equal(fallback.routingStatus, "fallback-straight-line");
    assert.equal(fallback.places[0].distanceKind, "straight-line");
    assert.equal(fallback.places[0].routeDistanceKm, undefined);
  } finally {
    globalThis.fetch = original;
    resetRoutingForTests();
  }
});
