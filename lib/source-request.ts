import { logEvent, recordProviderCall, setProviderCircuitState } from "./logger";

export type SourceFailureKind =
  | "timeout"
  | "tls"
  | "rate-limited"
  | "upstream"
  | "network"
  | "invalid-response"
  | "circuit-open";

export class SourceFailure extends Error {
  /** True when this server declined to ask the source (a pause it keeps), so nothing was sent. */
  skipped = false;
  constructor(
    public kind: SourceFailureKind,
    public status?: number,
    public retryAfter?: number,
  ) {
    super("Güncel nöbet kaynağı doğrulanamadı.");
    this.name = "SourceFailure";
  }
}

export function classifySourceFailure(error: unknown): SourceFailure {
  if (error instanceof SourceFailure) return error;
  const e = error as { name?: string; code?: string; cause?: { code?: string } };
  const code = e?.cause?.code || e?.code || "";
  if (/CERT|TLS|SSL|VERIFY|ISSUER/.test(code)) return new SourceFailure("tls");
  if (["TimeoutError", "AbortError"].includes(e?.name || "") || /TIMEOUT/.test(code))
    return new SourceFailure("timeout");
  if (error instanceof TypeError || /ENOTFOUND|ECONN|EAI_AGAIN|ECONNRESET|EPIPE/.test(code))
    return new SourceFailure("network");
  return new SourceFailure("invalid-response");
}

type CircuitState = "closed" | "open" | "half-open";
type CircuitEntry = {
  state: CircuitState;
  consecutiveFailures: number;
  openedUntil: number;
  lastErrorKind?: SourceFailureKind;
  lastStatus?: number;
};

const circuits = new Map<string, CircuitEntry>();

export type RequestOptions = {
  provider?: string;
  province?: string;
  timeoutMs?: number;
  retries?: number;
  baseDelayMs?: number;
  circuitKey?: string;
  failureThreshold?: number;
  cooldownMs?: number;
  useCircuitBreaker?: boolean;
};

function originKey(url: string | URL, customKey?: string): string {
  if (customKey) return customKey;
  try {
    return new URL(String(url)).host;
  } catch {
    return "unknown";
  }
}

function isRetryableFailure(failure: SourceFailure): boolean {
  if (failure.kind === "timeout" || failure.kind === "network") return true;
  if (failure.kind === "upstream" && failure.status !== undefined) {
    return [408, 500, 502, 503, 504].includes(failure.status);
  }
  // Short 429s (<= 1s) can be retried; long 429s fail fast with Retry-After to protect upstream & user latency.
  if (failure.kind === "rate-limited") {
    return (failure.retryAfter ?? 0) > 0 && (failure.retryAfter ?? 0) <= 1;
  }
  return false;
}

/** Classifies a non-OK upstream response for providers that call fetch directly. */
export function httpFailure(response: Response): SourceFailure {
  return new SourceFailure(
    response.status === 429 ? "rate-limited" : "upstream",
    response.status,
    parseRetryAfterSeconds(response.headers.get("Retry-After")),
  );
}

export function parseRetryAfterSeconds(header: string | null): number | undefined {
  if (!header?.trim()) return undefined;
  const text = header.trim();
  if (/^\d+$/.test(text)) {
    const val = Number(text);
    return Number.isFinite(val) && val > 0 ? Math.min(val, 120) : undefined;
  }
  const dateMs = Date.parse(text) - Date.now();
  if (!Number.isFinite(dateMs) || dateMs <= 0) return undefined;
  return Math.min(Math.ceil(dateMs / 1000), 120);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getCircuitSnapshot(): Record<string, CircuitEntry> {
  return Object.fromEntries(circuits.entries());
}

export function resetCircuitsForTests(): void {
  circuits.clear();
}

const inFlightGets = new Map<string, Promise<unknown>>();

/** Coalesces identical concurrent async work by key to prevent thundering herds. */
export function dedupeRequest<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = inFlightGets.get(key);
  if (running) return running as Promise<T>;
  const promise = fn().finally(() => {
    inFlightGets.delete(key);
  });
  inFlightGets.set(key, promise);
  return promise;
}

export async function requestSource(
  url: string | URL,
  init?: RequestInit,
  options: RequestOptions = {},
): Promise<Response> {
  const {
    provider = originKey(url),
    province,
    timeoutMs = 12_000,
    retries = 1,
    baseDelayMs = 180,
    circuitKey = originKey(url, options.circuitKey),
    failureThreshold = 3,
    cooldownMs = 60_000,
    useCircuitBreaker = true,
  } = options;

  const circuit = circuits.get(circuitKey);
  if (useCircuitBreaker && circuit) {
    if (circuit.state === "open") {
      if (Date.now() < circuit.openedUntil) {
        const remaining = Math.max(1, Math.ceil((circuit.openedUntil - Date.now()) / 1000));
        setProviderCircuitState(provider, "open");
        recordProviderCall(provider, {
          ok: false,
          durationMs: 0,
          errorKind: "circuit-open",
          status: circuit.lastStatus,
          province,
          circuitState: "open",
        });
        throw new SourceFailure("circuit-open", circuit.lastStatus, remaining);
      }
      circuit.state = "half-open";
      setProviderCircuitState(provider, "half-open");
    }
  }

  let lastFailure: SourceFailure | undefined;
  const maxAttempts = Math.max(1, retries + 1);
  const overallStart = Date.now();

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const attemptStart = Date.now();
    try {
      const response = await fetch(url, {
        ...init,
        cache: "no-store",
        signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const retryAfter = parseRetryAfterSeconds(response.headers.get("Retry-After"));
        const kind: SourceFailureKind = response.status === 429 ? "rate-limited" : "upstream";
        throw new SourceFailure(kind, response.status, retryAfter);
      }

      if (useCircuitBreaker) {
        circuits.set(circuitKey, { state: "closed", consecutiveFailures: 0, openedUntil: 0 });
      }
      setProviderCircuitState(provider, "closed");
      recordProviderCall(provider, {
        ok: true,
        durationMs: Date.now() - attemptStart,
        status: response.status,
        province,
        circuitState: "closed",
      });
      return response;
    } catch (error) {
      const failure = classifySourceFailure(error);
      lastFailure = failure;

      const canRetry = attempt < maxAttempts - 1 && isRetryableFailure(failure);
      if (canRetry) {
        const backoff = baseDelayMs * 2 ** attempt;
        const jitter = Math.random() * baseDelayMs * 0.5;
        const waitMs = Math.max(backoff + jitter, (failure.retryAfter ?? 0) * 1000);
        logEvent("warn", "source_retry", {
          provider,
          province,
          status: failure.status,
          errorKind: failure.kind,
          durationMs: Date.now() - attemptStart,
          detail: `attempt ${attempt + 1}/${maxAttempts}`,
        });
        await sleep(waitMs);
        continue;
      }

      let nextState: CircuitState = "closed";
      if (useCircuitBreaker) {
        const prev = circuits.get(circuitKey) ?? {
          state: "closed" as CircuitState,
          consecutiveFailures: 0,
          openedUntil: 0,
        };
        const consecutive = prev.consecutiveFailures + 1;
        const shouldOpen =
          prev.state === "half-open" || consecutive >= failureThreshold;
        const pauseMs =
          failure.status === 403 || failure.status === 429
            ? Math.max(cooldownMs, (failure.retryAfter ?? 0) * 1000, 120_000)
            : cooldownMs;
        nextState = shouldOpen ? "open" : "closed";
        circuits.set(circuitKey, {
          state: nextState,
          consecutiveFailures: consecutive,
          openedUntil: shouldOpen ? Date.now() + pauseMs : 0,
          lastErrorKind: failure.kind,
          lastStatus: failure.status,
        });
      }

      recordProviderCall(provider, {
        ok: false,
        durationMs: Date.now() - overallStart,
        status: failure.status,
        errorKind: failure.kind,
        province,
        circuitState: nextState,
      });
      logEvent("error", "source_failed", {
        provider,
        province,
        status: failure.status,
        errorKind: failure.kind,
        durationMs: Date.now() - overallStart,
      });
      throw failure;
    }
  }

  throw lastFailure ?? new SourceFailure("upstream");
}

/** Parses JSON safely, rejecting empty bodies, HTML error pages, or malformed JSON as invalid-response. */
export async function readJsonResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text || !text.trim()) throw new SourceFailure("invalid-response");
  if (text.length > 5_000_000) throw new SourceFailure("invalid-response");
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SourceFailure("invalid-response");
  }
}
