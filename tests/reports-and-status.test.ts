import test from "node:test";
import assert from "node:assert/strict";
import {
  POST as reportPOST,
  GET as reportGET,
  PATCH as reportPATCH,
  OPTIONS as reportOPTIONS,
} from "../app/api/reports/route";
import { GET as statusGET } from "../app/api/status/route";
import { GET as healthGET } from "../app/api/health/route";
import { resetReportsForTests } from "../lib/reports";
import { computeOverallStatus } from "../lib/status";
import { recordProvinceFailure, recordProvinceSuccess, resetIntegrityForTests } from "../lib/integrity-monitor";

test("Error reporting validates categories, blocks spam honeypot, prevents duplicates and never leaks PII", async () => {
  resetReportsForTests();

  const invalid = await reportPOST(
    new Request("https://example.test/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pharmacyId: "", category: "invalid" }),
    }),
  );
  assert.equal(invalid.status, 400);

  // Honeypot spam trap
  const spam = await reportPOST(
    new Request("https://example.test/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "1.2.3.4" },
      body: JSON.stringify({
        pharmacyId: "eo-1",
        pharmacyName: "Test Eczanesi",
        province: "İstanbul",
        source: "EczaneAPI",
        category: "closed",
        website: "http://spam.example",
      }),
    }),
  );
  assert.equal(spam.status, 202);

  // Valid report
  const valid = await reportPOST(
    new Request("https://example.test/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "1.2.3.5" },
      body: JSON.stringify({
        pharmacyId: "eo-1",
        pharmacyName: "Örnek Eczanesi",
        province: "İstanbul",
        district: "Kadıköy",
        source: "EczaneAPI",
        category: "wrong-address",
        note: "Kapı numarası 14 değil 18.",
      }),
    }),
  );
  assert.equal(valid.status, 201);
  const body = (await valid.json()) as { ok: boolean; id: string; status: string };
  assert.equal(body.ok, true);
  assert.match(body.id, /^RPT-/);
  assert.equal(body.status, "pending-review");

  // Tracking GET returns status without exposing submitter IP
  const lookup = await reportGET(new Request(`https://example.test/api/reports?id=${body.id}`));
  assert.equal(lookup.status, 200);
  const tracked = (await lookup.json()) as Record<string, unknown>;
  assert.equal(tracked.id, body.id);
  assert.equal(tracked.status, "pending-review");
  assert.equal("1.2.3.5" in tracked, false);

  // Duplicate report returns same ID without creating another
  const dup = await reportPOST(
    new Request("https://example.test/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "1.2.3.5" },
      body: JSON.stringify({
        pharmacyId: "eo-1",
        pharmacyName: "Örnek Eczanesi",
        province: "İstanbul",
        source: "EczaneAPI",
        category: "wrong-address",
      }),
    }),
  );
  assert.equal(dup.status, 200);
  const dupBody = (await dup.json()) as { id: string; duplicate: boolean };
  assert.equal(dupBody.id, body.id);
  assert.equal(dupBody.duplicate, true);
});

test("Status computation classifies Operational, Degraded, Partial Outage, Major Outage, Unknown accurately", () => {
  assert.equal(
    computeOverallStatus({ total: 81, operational: 0, partial: 0, unsupported: 0, failed: 0, unknown: 81 }),
    "Unknown",
  );
  assert.equal(
    computeOverallStatus({ total: 81, operational: 81, partial: 0, unsupported: 0, failed: 0, unknown: 0 }),
    "Operational",
  );
  assert.equal(
    computeOverallStatus({ total: 81, operational: 78, partial: 2, unsupported: 1, failed: 0, unknown: 0 }),
    "Degraded",
  );
  assert.equal(
    computeOverallStatus({ total: 81, operational: 65, partial: 0, unsupported: 0, failed: 16, unknown: 0 }),
    "Partial Outage",
  );
  assert.equal(
    computeOverallStatus({ total: 81, operational: 20, partial: 0, unsupported: 0, failed: 61, unknown: 0 }),
    "Major Outage",
  );
});

test("Public /api/status and /api/health?detail=1 never leak secrets or API keys", async () => {
  resetIntegrityForTests();
  const prevKey = process.env.ECZANELER_API_KEY;
  const prevEapi = process.env.ECZANEAPI_KEY;
  try {
    process.env.ECZANELER_API_KEY = "super-secret-eczaneler-key";
    process.env.ECZANEAPI_KEY = "super-secret-eczaneapi-key";
    recordProvinceSuccess(
      "Ankara",
      {
        places: [],
        fetchedAt: new Date().toISOString(),
        source: "Ankara Eczacı Odası",
        sourceKind: "official",
        integrity: {
          sourceCount: 30,
          ingestedCount: 30,
          displayedCount: 30,
          unlocatedCount: 0,
          geocodedCount: 0,
          invalidCoordCount: 0,
          missingAddressCount: 0,
          missingPhoneCount: 0,
          duplicateCount: 0,
          expiredCount: 0,
          lossCount: 0,
          lossRate: 0,
        },
      },
      140,
    );
    recordProvinceFailure("Bursa", "upstream", 250);

    const statusRes = await statusGET(new Request("https://example.test/api/status"));
    assert.equal(statusRes.status, 200);
    const statusText = await statusRes.text();
    assert.doesNotMatch(statusText, /super-secret/);
    const statusJson = JSON.parse(statusText) as {
      provinces: unknown[];
      overallStatus: string;
      probeInProgress: boolean;
    };
    assert.equal(statusJson.provinces.length, 81);
    assert.equal(statusJson.overallStatus, "Degraded");
    assert.equal(typeof statusJson.probeInProgress, "boolean");

    const healthRes = await healthGET(new Request("https://example.test/api/health?detail=1"));
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.doesNotMatch(healthText, /super-secret/);
  } finally {
    if (prevKey === undefined) delete process.env.ECZANELER_API_KEY;
    else process.env.ECZANELER_API_KEY = prevKey;
    if (prevEapi === undefined) delete process.env.ECZANEAPI_KEY;
    else process.env.ECZANEAPI_KEY = prevEapi;
  }
});

test("Admin report list & status update require valid token, support DevControl CORS and update pending count", async () => {
  resetReportsForTests();
  const prevAdminToken = process.env.REPORTS_ADMIN_TOKEN;
  try {
    process.env.REPORTS_ADMIN_TOKEN = "admin-panel-secret-token";

    const createdRes = await reportPOST(
      new Request("https://example.test/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.15" },
        body: JSON.stringify({
          pharmacyId: "adm-1",
          pharmacyName: "Şifa Eczanesi",
          province: "İstanbul",
          district: "Beşiktaş",
          source: "EczaneAPI",
          category: "closed",
          note: "Saat 23:10'da kepenk kapalıydı.",
        }),
      }),
    );
    assert.equal(createdRes.status, 201);
    const created = (await createdRes.json()) as { id: string };

    // Preflight CORS for bahriyilmaz.dev
    const preflight = await reportOPTIONS(
      new Request("https://example.test/api/reports", {
        method: "OPTIONS",
        headers: { Origin: "https://bahriyilmaz.dev" },
      }),
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "https://bahriyilmaz.dev");

    // Unauthenticated list and patch must fail closed (401)
    const unauthList = await reportGET(new Request("https://example.test/api/reports?list=1"));
    assert.equal(unauthList.status, 401);
    const unauthPatch = await reportPATCH(
      new Request("https://example.test/api/reports", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: created.id, status: "resolved" }),
      }),
    );
    assert.equal(unauthPatch.status, 401);

    // Authenticated Bearer list returns full report with DevControl CORS
    const authList = await reportGET(
      new Request("https://example.test/api/reports?list=1&province=%C4%B0stanbul", {
        headers: {
          Authorization: "Bearer admin-panel-secret-token",
          Origin: "https://devcontrol.up.railway.app",
        },
      }),
    );
    assert.equal(authList.status, 200);
    assert.equal(
      authList.headers.get("access-control-allow-origin"),
      "https://devcontrol.up.railway.app",
    );
    const listJson = (await authList.json()) as {
      summary: { totalReceived: number; pendingReview: number };
      reports: Array<{ id: string; status: string; note?: string }>;
    };
    assert.equal(listJson.summary.totalReceived, 1);
    assert.equal(listJson.summary.pendingReview, 1);
    assert.equal(listJson.reports[0]?.id, created.id);
    assert.equal(listJson.reports[0]?.note, "Saat 23:10'da kepenk kapalıydı.");

    // Authenticated X-Api-Key PATCH updates report status
    const patched = await reportPATCH(
      new Request("https://example.test/api/reports", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": "admin-panel-secret-token",
          Origin: "https://bahriyilmaz.dev",
        },
        body: JSON.stringify({ id: created.id, status: "resolved" }),
      }),
    );
    assert.equal(patched.status, 200);
    assert.equal(patched.headers.get("access-control-allow-origin"), "https://bahriyilmaz.dev");

    // Public tracking and summary reflect resolved state
    const lookup = await reportGET(
      new Request(`https://example.test/api/reports?id=${created.id}`),
    );
    const lookupJson = (await lookup.json()) as { status: string; updatedAt?: string };
    assert.equal(lookupJson.status, "resolved");
    assert.ok(lookupJson.updatedAt);

    const summaryRes = await reportGET(new Request("https://example.test/api/reports"));
    const summaryJson = (await summaryRes.json()) as {
      pendingReview: number;
      byStatus: Record<string, number>;
    };
    assert.equal(summaryJson.pendingReview, 0);
    assert.equal(summaryJson.byStatus.resolved, 1);
  } finally {
    if (prevAdminToken === undefined) delete process.env.REPORTS_ADMIN_TOKEN;
    else process.env.REPORTS_ADMIN_TOKEN = prevAdminToken;
  }
});
