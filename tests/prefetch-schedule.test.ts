import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PREFETCH_CONFIG,
  dailySlots,
  nextPrefetchAt,
  parsePrefetchConfig,
} from "../lib/prefetch-schedule";

const tr = (local: string) => Date.parse(local + "+03:00");

test("default prefetch plan runs at 00:35 Türkiye time and every 3 hours", () => {
  assert.deepEqual(dailySlots(DEFAULT_PREFETCH_CONFIG), [
    "00:35",
    "03:35",
    "06:35",
    "09:35",
    "12:35",
    "15:35",
    "18:35",
    "21:35",
  ]);
  assert.equal(nextPrefetchAt(tr("2026-12-09T09:40:00"), DEFAULT_PREFETCH_CONFIG), tr("2026-12-09T12:35:00"));
  assert.equal(nextPrefetchAt(tr("2026-12-09T00:10:00"), DEFAULT_PREFETCH_CONFIG), tr("2026-12-09T00:35:00"));
  // Exactly on a slot: the next one, never the same instant again.
  assert.equal(nextPrefetchAt(tr("2026-12-09T03:35:00"), DEFAULT_PREFETCH_CONFIG), tr("2026-12-09T06:35:00"));
  // After the last slot of the day it rolls over to tomorrow night.
  assert.equal(nextPrefetchAt(tr("2026-12-09T22:00:00"), DEFAULT_PREFETCH_CONFIG), tr("2026-12-10T00:35:00"));
});

test("prefetch config reads env and ignores invalid values", () => {
  const custom = parsePrefetchConfig({ PREFETCH_START: "00:05", PREFETCH_INTERVAL_HOURS: "4" });
  assert.equal(custom.enabled, true);
  assert.deepEqual(dailySlots(custom), ["00:05", "04:05", "08:05", "12:05", "16:05", "20:05"]);
  assert.equal(nextPrefetchAt(tr("2026-12-09T21:00:00"), custom), tr("2026-12-10T00:05:00"));

  const invalid = parsePrefetchConfig({ PREFETCH_START: "25:99", PREFETCH_INTERVAL_HOURS: "0" });
  assert.equal(invalid.startMinutes, DEFAULT_PREFETCH_CONFIG.startMinutes);
  assert.equal(invalid.intervalHours, DEFAULT_PREFETCH_CONFIG.intervalHours);

  assert.equal(parsePrefetchConfig({ PREFETCH_DISABLED: "1" }).enabled, false);
});
