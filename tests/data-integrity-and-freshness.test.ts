import test from "node:test";
import assert from "node:assert/strict";
import { parseEczaneApi } from "../lib/providers/eczaneapi";
import {
  filterPlaces,
  hasVerifiedCoordinates,
  isFreshDuty,
  parsePlacesResult,
  type Place,
} from "../lib/places";
import {
  activeDutyDates,
  istanbulDateTimeMs,
  parseExplicitShiftRange,
  turkeyClock,
  turkeyDay,
  verifiedShiftStatus,
} from "../lib/duty-day";
import { validateCoordinateForProvince, resolveProvince } from "../lib/province-bounds";
import {
  getIntegrityOverview,
  recordProvinceSuccess,
  resetIntegrityForTests,
} from "../lib/integrity-monitor";

test("P0 Coordinate data loss: 25 unlocated Istanbul pharmacies stay listed without coordinates or fake distance", () => {
  const day = "2026-12-06";
  const now = new Date(`${day}T14:00:00+03:00`);
  const rows = [
    ...Array.from({ length: 117 }, (_, i) => ({
      id: i + 1,
      name: `KONUMLU ECZANE ${i + 1}`,
      address: `Test Cad. No:${i + 1}`,
      phone: "0212 555 00 00",
      location: { latitude: 41.01 + (i % 10) * 0.001, longitude: 28.97 + (i % 10) * 0.001 },
      city: { name: "İstanbul", slug: "istanbul" },
      district: { name: "Fatih" },
      duty: { date: day },
    })),
    ...Array.from({ length: 25 }, (_, i) => ({
      id: 200 + i,
      name: `KONUMSUZ ECZANE ${i + 1}`,
      address: `Ara Sokak No:${i + 1}`,
      phone: "0212 444 11 22",
      location: i % 2 === 0 ? null : { latitude: 0, longitude: 0 },
      city: { name: "İstanbul", slug: "istanbul" },
      district: { name: i < 10 ? "Fatih" : "Kadıköy" },
      duty: { date: day },
    })),
  ];

  const result = parseEczaneApi(
    { success: true, data: { pharmacies: rows } },
    { city: "İstanbul", lat: 41.0082, lng: 28.9784, radius: 2000, query: "", category: "Eczane", demo: false },
    now,
  );

  assert.equal(result.places.length, 142);
  assert.equal(result.integrity?.sourceCount, 142);
  assert.equal(result.integrity?.ingestedCount, 142);
  assert.equal(result.integrity?.unlocatedCount, 25);
  assert.equal(result.integrity?.lossCount, 0);
  assert.equal(result.integrity?.lossRate, 0);

  const mappable = result.places.filter(hasVerifiedCoordinates);
  const unlocated = result.places.filter((p) => !hasVerifiedCoordinates(p));
  assert.equal(mappable.length, 117);
  assert.equal(unlocated.length, 25);

  for (const p of unlocated) {
    assert.equal(p.coordinatesVerified, false);
    assert.equal(p.lat, undefined);
    assert.equal(p.lng, undefined);
    assert.equal(p.distance, undefined);
    assert.equal(p.distanceKind, "unknown");
    assert.equal(p.province, "İstanbul");
    assert.ok(p.district);
    assert.equal(p.phone, "02124441122");
  }

  // Runtime parsePlacesResult preserves unlocated rows cleanly while rejecting malformed ones.
  const validated = parsePlacesResult(result, now.getTime());
  assert.equal(validated.places.length, 142);

  // District filter keeps matching unlocated pharmacies and excludes other districts' unlocated ones.
  const fatihFiltered = filterPlaces(validated.places, {
    category: "Eczane",
    radius: 10,
    onlyOpen: true,
    hasPhone: false,
    favoritesOnly: false,
    favorites: [],
    query: "",
    now: now.getTime(),
    district: "Fatih",
    provinceOverview: false,
  });
  assert.equal(fatihFiltered.filter((p) => !hasVerifiedCoordinates(p)).length, 10);
});

test("Province bounds reject swapped, out-of-country and out-of-province coordinates", () => {
  assert.equal(validateCoordinateForProvince(41.0082, 28.9784, "İstanbul").valid, true);
  assert.equal(validateCoordinateForProvince(28.9784, 41.0082, "İstanbul").reason, "swapped");
  assert.equal(validateCoordinateForProvince(39.9334, 32.8597, "İstanbul").reason, "out-of-province");
  assert.equal(validateCoordinateForProvince(NaN, 29, "İstanbul").reason, "non-finite");
  assert.equal(resolveProvince("İçel")?.name, "Mersin");
  assert.equal(resolveProvince("sanliurfa")?.name, "Şanlıurfa");
  assert.equal(resolveProvince("istanbul")?.name, "İstanbul");
});

test("Duty day, midnight transitions (23:59, 00:00, 00:01) and handover boundaries (08:59 -> 09:00) in Europe/Istanbul", () => {
  const beforeMidnight = new Date("2026-12-06T23:59:00+03:00");
  const atMidnight = new Date("2026-12-07T00:00:00+03:00");
  const afterMidnight = new Date("2026-12-07T00:01:00+03:00");
  const beforeHandover = new Date("2026-12-07T08:59:00+03:00");
  const atHandover = new Date("2026-12-07T09:00:00+03:00");

  assert.equal(turkeyDay(beforeMidnight), "2026-12-06");
  assert.equal(turkeyDay(atMidnight), "2026-12-07");
  assert.deepEqual(turkeyClock(afterMidnight), { day: "2026-12-07", hour: 0, minute: 1 });

  assert.deepEqual(activeDutyDates(beforeMidnight), ["2026-12-06"]);
  assert.deepEqual(activeDutyDates(atMidnight), ["2026-12-07", "2026-12-06"]);
  assert.deepEqual(activeDutyDates(afterMidnight), ["2026-12-07", "2026-12-06"]);
  assert.deepEqual(activeDutyDates(beforeHandover), ["2026-12-07", "2026-12-06"]);
  assert.deepEqual(activeDutyDates(atHandover), ["2026-12-07"]);

  // Overnight shift 18:30 -> 08:30 crossing midnight
  const shift = parseExplicitShiftRange("18:30 - 08:30", "2026-12-06");
  assert.equal(shift.dutyStartsAt, new Date("2026-12-06T18:30:00+03:00").toISOString());
  assert.equal(shift.dutyEndsAt, new Date("2026-12-07T08:30:00+03:00").toISOString());

  assert.equal(verifiedShiftStatus(shift.dutyStartsAt, shift.dutyEndsAt, beforeMidnight.getTime()), "open");
  assert.equal(verifiedShiftStatus(shift.dutyStartsAt, shift.dutyEndsAt, atMidnight.getTime()), "open");
  assert.equal(verifiedShiftStatus(shift.dutyStartsAt, shift.dutyEndsAt, afterMidnight.getTime()), "open");
  assert.equal(
    verifiedShiftStatus(shift.dutyStartsAt, shift.dutyEndsAt, new Date("2026-12-07T08:30:00+03:00").getTime()),
    "closed",
  );

  // Unknown hours never claim confirmed open
  assert.equal(verifiedShiftStatus(undefined, undefined, afterMidnight.getTime()), "unknown");

  // Invalid calendar date (e.g. Feb 30) rejected
  assert.ok(Number.isNaN(istanbulDateTimeMs("2026-02-30", "08:30")));

  // Public holiday / weekend (e.g. Jan 1) works consistently
  const holiday = parseExplicitShiftRange("08:30 - 08:30", "2027-01-01");
  assert.equal(holiday.dutyEndsAt, new Date("2027-01-02T08:30:00+03:00").toISOString());

  // Expired dutyEndsAt is rejected by isFreshDuty even if verifiedUntil is in the future
  const expiredPlace: Place = {
    id: "p1",
    name: "Test Eczanesi",
    category: "Eczane",
    lat: 41.01,
    lng: 28.97,
    distance: 1,
    address: "Test",
    status: "closed",
    allDay: false,
    duty: true,
    dutyEndsAt: new Date("2026-12-07T08:30:00+03:00").toISOString(),
    verifiedUntil: new Date("2026-12-07T09:00:00+03:00").toISOString(),
    fetchedAt: new Date("2026-12-07T08:25:00+03:00").toISOString(),
    source: "Test",
  };
  assert.equal(isFreshDuty(expiredPlace, new Date("2026-12-07T08:31:00+03:00").getTime()), false);
});

test("Integrity monitor tracks province losses without silent drops", () => {
  resetIntegrityForTests();
  recordProvinceSuccess(
    "İstanbul",
    {
      places: [],
      fetchedAt: new Date().toISOString(),
      source: "EczaneAPI",
      sourceKind: "third-party-api",
      integrity: {
        sourceCount: 100,
        ingestedCount: 90,
        displayedCount: 90,
        unlocatedCount: 10,
        geocodedCount: 5,
        invalidCoordCount: 10,
        missingAddressCount: 0,
        missingPhoneCount: 2,
        duplicateCount: 0,
        expiredCount: 0,
        lossCount: 10,
        lossRate: 0.1,
      },
    },
    120,
  );
  const overview = getIntegrityOverview();
  assert.equal(overview.counts.partial, 1);
  assert.equal(overview.records.totalSource, 100);
  assert.equal(overview.records.unlocatedCount, 10);
});
