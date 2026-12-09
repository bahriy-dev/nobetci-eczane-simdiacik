import { dailySlots, nextPrefetchAt, parsePrefetchConfig, type PrefetchConfig } from "./prefetch-schedule";
import { refreshAllProvincesStatus } from "./status";
import { getIntegrityOverview } from "./integrity-monitor";
import { logEvent } from "./logger";
import { resolveProvince } from "./province-bounds";
import { pharmacyProvider } from "./providers/pharmacies";

const RETRY_PASS_DELAY_MS = 100_000;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.());

/** Second, sequential pass over provinces that failed (e.g. a burst limit hit during the parallel pass). */
async function retryFailedProvinces(): Promise<number> {
  const failed = getIntegrityOverview().provinces.filter((p) => p.status === "error");
  if (!failed.length) return 0;
  await sleep(RETRY_PASS_DELAY_MS);
  for (const state of failed) {
    const prov = resolveProvince(state.province);
    if (!prov) continue;
    await pharmacyProvider
      .search({
        city: prov.name,
        lat: prov.center[0],
        lng: prov.center[1],
        radius: 2000,
        category: "Eczane",
        query: "",
        demo: false,
        scope: "province",
      })
      .catch(() => undefined);
  }
  return failed.length;
}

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
  /** Provinces that failed the parallel pass and were tried once more, one at a time. */
  retried?: number;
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
    .then(retryFailedProvinces)
    .then((retried) => {
      run.retried = retried;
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
      const detail = run.error
        ? `${trigger}: ${run.error}`
        : `${trigger}: working=${c?.working ?? 0} unsupported=${c?.unsupported ?? 0} failed=${c?.failed ?? 0} of ${c?.total ?? 0} (retried ${run.retried ?? 0})`;
      logEvent(run.error ? "error" : "info", "prefetch_completed", { durationMs: run.durationMs, detail });
      // The shared logger prints only warn/error; the run summary is printed here so it shows in Railway logs.
      if (!run.error && process.env.NODE_ENV !== "test") {
        console.info(JSON.stringify({ at: run.finishedAt, level: "info", event: "prefetch_completed", durationMs: run.durationMs, detail }));
      }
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
  const detail = `slots=${dailySlots(config).join(",")} (Europe/Istanbul)`;
  logEvent("info", "prefetch_scheduled", { detail });
  console.info(JSON.stringify({ at: new Date().toISOString(), level: "info", event: "prefetch_scheduled", detail }));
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
