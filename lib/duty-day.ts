/**
 * Turkish duty lists run from the morning handover (08:00–09:00) to the next morning, and sources
 * label them with the day they started. After midnight the previous day's list is still current.
 * All calendar and clock math uses Europe/Istanbul (+03:00).
 */
export const ISTANBUL_TZ = "Europe/Istanbul";
const handoverHour = 9;
const dayMs = 86_400_000;

export function turkeyDay(time: number | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ISTANBUL_TZ }).format(time);
}

export function turkeyClock(time: number | Date): {
  day: string;
  hour: number;
  minute: number;
} {
  const day = turkeyDay(time);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: ISTANBUL_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(time);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return { day, hour, minute };
}

/** Parses an Istanbul-local YYYY-MM-DD + HH:MM into epoch ms, validating calendar date. */
export function istanbulDateTimeMs(day: string, time = "00:00"): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const [hh, mm] = time.split(":").map(Number);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return NaN;
  const ms = Date.parse(`${day}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+03:00`);
  if (!Number.isFinite(ms)) return NaN;
  // Reject overflowed calendar dates like 2026-02-31.
  if (turkeyDay(ms) !== day) return NaN;
  return ms;
}

export function nextTurkeyDay(day: string): string {
  const noon = istanbulDateTimeMs(day, "12:00");
  return turkeyDay(noon + dayMs);
}

/** Duty-list dates that can be running now: yesterday's only until the morning handover. */
export function activeDutyDates(now: Date): string[] {
  const { day: today, hour } = turkeyClock(now);
  return hour < handoverHour ? [today, turkeyDay(now.getTime() - dayMs)] : [today];
}

/** A list dated `day` is replaced at the next morning's handover. */
export function dutyListEnds(day: string, endHour = handoverHour, endMinute = 0): number {
  const next = nextTurkeyDay(day);
  return istanbulDateTimeMs(next, `${String(endHour).padStart(2, "0")}:${String(endMinute).padStart(2, "0")}`);
}

/**
 * Parses an explicit working-hours range (e.g. "18:00 - 08:30" or "08:30 - 08:30" or "09:00 - 23:59")
 * anchored to `dutyDay` in Europe/Istanbul. Returns undefined boundaries if hours are absent or ambiguous.
 */
export function parseExplicitShiftRange(
  rawHours: string | undefined | null,
  dutyDay: string,
): { dutyStartsAt?: string; dutyEndsAt?: string } {
  if (!rawHours || !/^\d{4}-\d{2}-\d{2}$/.test(dutyDay)) return {};
  const match = rawHours.match(/\b(\d{1,2})[:.](\d{2})\s*[-–/]\s*(\d{1,2})[:.](\d{2})\b/);
  if (!match) return {};
  const h1 = Number(match[1]), m1 = Number(match[2]);
  const h2 = Number(match[3]), m2 = Number(match[4]);
  if (h1 > 23 || m1 > 59 || h2 > 24 || m2 > 59 || (h2 === 24 && m2 > 0)) return {};

  const startStr = `${String(h1).padStart(2, "0")}:${String(m1).padStart(2, "0")}`;
  const startMs = istanbulDateTimeMs(dutyDay, startStr);
  if (!Number.isFinite(startMs)) return {};

  let endMs: number;
  if (h2 === 24) {
    endMs = istanbulDateTimeMs(nextTurkeyDay(dutyDay), "00:00");
  } else {
    const endStr = `${String(h2).padStart(2, "0")}:${String(m2).padStart(2, "0")}`;
    const sameDayEnd = istanbulDateTimeMs(dutyDay, endStr);
    // If end clock <= start clock (e.g. 18:30 - 08:30, 08:30 - 08:30, 19:00 - 00:00), shift crosses midnight.
    endMs = sameDayEnd <= startMs ? istanbulDateTimeMs(nextTurkeyDay(dutyDay), endStr) : sameDayEnd;
  }
  if (!Number.isFinite(endMs) || endMs <= startMs) return {};

  return {
    dutyStartsAt: new Date(startMs).toISOString(),
    dutyEndsAt: new Date(endMs).toISOString(),
  };
}

/** Determines verified duty status strictly from explicit interval boundaries. Never guesses open if hours are missing. */
export function verifiedShiftStatus(
  dutyStartsAt: string | undefined,
  dutyEndsAt: string | undefined,
  nowMs: number,
): "open" | "closed" | "unknown" {
  const end = dutyEndsAt ? Date.parse(dutyEndsAt) : NaN;
  if (Number.isFinite(end) && end <= nowMs) return "closed";
  const start = dutyStartsAt ? Date.parse(dutyStartsAt) : NaN;
  if (Number.isFinite(start) && Number.isFinite(end)) {
    return nowMs >= start && nowMs < end ? "open" : "closed";
  }
  return "unknown";
}
