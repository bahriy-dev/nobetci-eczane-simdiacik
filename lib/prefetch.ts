import { dailySlots, nextPrefetchAt, parsePrefetchConfig, type PrefetchConfig } from "./prefetch-schedule";
import { refreshAllProvincesStatus } from "./status";
import { getIntegrityOverview } from "./integrity-monitor";
import { logEvent } from "./logger";

/**
 * Background prefetch: on a fixed nightly schedule (default 00:35, then every 3 hours) every
 * province is fetched once through the normal provider chain. This fills the provider caches
 * (EczaneAPI daily disk cache, chamber page cache, geocoding cache) and the /status integrity
 * state, so visitors get answers without waiting on upstream sources.
 *
 * It only uses the sources the app is already allowed to use. A source that refuses this
 * server (403/429) stays paused; the prefetch never retries around that refusal.
 */
type PrefetchRun = {
  trigger: "boot" | "schedule" | "manual";
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  counts?: ReturnType<typeof getIntegrityOverview>["counts"];
  error?: string;
};

let config: PrefetchConfig = parsePrefetchConfig(process.env);
let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let nextRunAt: number | undefined;
let lastRun: PrefetchRun | undefined;
let running: Promise<PrefetchRun> | undefined;

export function runPrefetch(trigger: PrefetchRun["trigger"]): Promise<PrefetchRun> {
  if (running) return running;
  const t0 = Date.now();
  const run: PrefetchRun = { trigger, startedAt: new Date(t0).toISOString() };
  logEvent("info", "prefetch_started", { detail: trigger });

  running = refreshAllProvincesStatus(true)
    .then(() => {
      run.counts = getIntegrityOverview().counts;
    })
    .catch((error: unknown) => {
      run.error = error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200);
    })
    .then(() => {
      run.finishedAt = new Date().toISOString();
      run.durationMs = Date.now() - t0;
      lastRun = run;
      const c = run.counts;
      logEvent(run.error ? "error" : "info", "prefetch_completed", {
        durationMs: run.durationMs,
        detail: run.error
          ? `${trigger}: ${run.error}`
          : `${trigger}: working=${c?.working ?? 0} unsupported=${c?.unsupported ?? 0} failed=${c?.failed ?? 0} of ${c?.total ?? 0}`,
      });
      return run;
    })
    .finally(() => {
      running = undefined;
    });
  return running;
}

function scheduleNext() {
  nextRunAt = nextPrefetchAt(Date.now(), config);
  timer = setTimeout(() => {
    void runPrefetch("schedule").finally(scheduleNext);
  }, Math.max(1_000, nextRunAt - Date.now()));
  timer.unref?.();
}

/** Starts the scheduler once per server process. Safe to call repeatedly. */
export function startPrefetchScheduler() {
  if (started) return;
  config = parsePrefetchConfig(process.env);
  started = true;
  if (!config.enabled) {
    logEvent("info", "prefetch_disabled");
    return;
  }
  const boot = setTimeout(() => void runPrefetch("boot"), config.bootDelayMs);
  boot.unref?.();
  scheduleNext();
  logEvent("info", "prefetch_scheduled", { detail: `slots=${dailySlots(config).join(",")} (Europe/Istanbul)` });
}

export function getPrefetchState() {
  return {
    enabled: config.enabled,
    started,
    running: Boolean(running),
    slots: dailySlots(config),
    timeZone: "Europe/Istanbul",
    nextRunAt: nextRunAt ? new Date(nextRunAt).toISOString() : null,
    lastRun: lastRun ?? null,
  };
}
