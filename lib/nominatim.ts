import { sharedState } from "./shared-state";

/**
 * One queue for every OpenStreetMap Nominatim call in this server: its usage policy allows at most
 * one request per second from an identified client, and results must be cached by the caller.
 * A lookup someone is waiting for goes before background work, so one province's long list cannot
 * hold up another visitor's search. A single interactive lookup (/api/location) goes before both.
 */
const spacingMs = 1100;
type Waiting = { urgentUntil: number; first: boolean; release: () => void };
// One queue per process, shared by the prefetch and the route bundles (see lib/shared-state.ts).
const queue = sharedState("nominatim.queue", () => ({
  last: 0,
  waiting: [] as Waiting[],
  pumping: undefined as ReturnType<typeof setTimeout> | undefined,
}));
const waiting = queue.waiting;

/** How long /api/location waits for its turn before answering "busy" (the picker gives up at 15 s). */
export const interactiveWaitMs = 4_000;

/** Claims the slot only if it is free now. */
export function claimNominatimSlot() {
  const elapsed = Date.now() - queue.last;
  if (elapsed >= 0 && elapsed < spacingMs) return false;
  queue.last = Date.now();
  return true;
}

function pump() {
  queue.pumping = undefined;
  if (!waiting.length) return;
  const wait = queue.last + spacingMs - Date.now();
  if (wait > 0 && wait <= spacingMs) {
    queue.pumping = setTimeout(pump, wait);
    return;
  }
  const now = Date.now();
  const firstIndex = waiting.findIndex((item) => item.first && item.urgentUntil > now);
  const index =
    firstIndex >= 0
      ? firstIndex
      : Math.max(0, waiting.findIndex((item) => item.urgentUntil > now));
  const [next] = waiting.splice(index, 1);
  queue.last = now;
  next.release();
  if (waiting.length) queue.pumping = setTimeout(pump, spacingMs);
}

/**
 * Waits for a free slot; `urgentUntil` is when the search that needs it gives up waiting (0: background).
 * `first` puts a single interactive lookup ahead of every search's lookups; `signal` leaves the queue
 * (the promise rejects) so a request that stopped waiting never spends a slot.
 */
export function waitNominatimSlot(
  urgentUntil = 0,
  { first = false, signal }: { first?: boolean; signal?: AbortSignal } = {},
) {
  return new Promise<void>((release, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const leave = () => {
      const index = waiting.indexOf(item);
      if (index >= 0) waiting.splice(index, 1);
      reject(signal!.reason);
    };
    const item: Waiting = {
      urgentUntil,
      first,
      release: () => {
        signal?.removeEventListener("abort", leave);
        release();
      },
    };
    signal?.addEventListener("abort", leave, { once: true });
    waiting.push(item);
    if (!queue.pumping) pump();
  });
}

export const NOMINATIM_USER_AGENT = "SimdiAcik/1.0 (https://simdiacik.com)";

export async function nominatimSearch(
  params: Record<string, string>,
  urgentUntil = 0,
  signal?: AbortSignal,
) {
  await waitNominatimSlot(urgentUntil, { signal });
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.search = new URLSearchParams({
    format: "json",
    countrycodes: "tr",
    addressdetails: "1",
    "accept-language": "tr",
    ...params,
  }).toString();
  const response = await fetch(url, {
    headers: { "User-Agent": NOMINATIM_USER_AGENT },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Nominatim " + response.status);
  const raw: unknown = await response.json();
  return Array.isArray(raw) ? raw : [];
}
