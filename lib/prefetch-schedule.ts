/**
 * Pure schedule math for the background prefetch of all 81 provinces (no I/O, no imports).
 * Times are Türkiye local time (Europe/Istanbul is fixed UTC+03:00, no DST since 2016).
 *
 * Default plan: first run at 00:35 every night, then every 3 hours (00:35, 03:35, … 21:35).
 * 00:35 rather than 00:00: the third-party provider publishes the new day at 00:00 and the
 * daily EczaneAPI cache turns over at 00:30, so a run at 00:00 would only re-read yesterday.
 */
const TURKEY_OFFSET_MS = 3 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export type PrefetchConfig = {
  enabled: boolean;
  /** Minutes after local midnight of the first daily run (0–1439). */
  startMinutes: number;
  /** Hours between runs (1–24). */
  intervalHours: number;
  /** Delay before the first run after the server starts (warms caches after each deploy). */
  bootDelayMs: number;
};

export const DEFAULT_PREFETCH_CONFIG: PrefetchConfig = {
  enabled: true,
  startMinutes: 35,
  intervalHours: 3,
  bootDelayMs: 90_000,
};

export function parsePrefetchConfig(env: Record<string, string | undefined>): PrefetchConfig {
  const config = { ...DEFAULT_PREFETCH_CONFIG };
  if (/^(1|true|yes)$/i.test(env.PREFETCH_DISABLED?.trim() ?? "")) config.enabled = false;

  const start = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(env.PREFETCH_START?.trim() ?? "");
  if (start) config.startMinutes = Number(start[1]) * 60 + Number(start[2]);

  const interval = Number(env.PREFETCH_INTERVAL_HOURS?.trim());
  if (Number.isInteger(interval) && interval >= 1 && interval <= 24) config.intervalHours = interval;

  return config;
}

/** Returns the UTC epoch ms of the first scheduled run strictly after `nowMs`. */
export function nextPrefetchAt(nowMs: number, config: Pick<PrefetchConfig, "startMinutes" | "intervalHours">): number {
  const local = nowMs + TURKEY_OFFSET_MS;
  const dayStart = Math.floor(local / DAY_MS) * DAY_MS;
  const first = config.startMinutes * 60_000;
  const step = config.intervalHours * 60 * 60_000;

  for (let slot = first; slot < DAY_MS; slot += step) {
    if (dayStart + slot > local) return dayStart + slot - TURKEY_OFFSET_MS;
  }
  return dayStart + DAY_MS + first - TURKEY_OFFSET_MS;
}

/** All run times of one local day as "HH:MM", for display in health output and docs. */
export function dailySlots(config: Pick<PrefetchConfig, "startMinutes" | "intervalHours">): string[] {
  const slots: string[] = [];
  for (let minutes = config.startMinutes; minutes < 24 * 60; minutes += config.intervalHours * 60) {
    slots.push(`${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`);
  }
  return slots;
}
