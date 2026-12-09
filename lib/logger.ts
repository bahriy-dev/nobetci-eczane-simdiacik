/**
 * Structured server-side JSON logging and bounded in-memory telemetry for /status and monitoring.
 * Never logs user coordinates, query text, IP addresses, or API keys.
 */
export type LogLevel = "info" | "warn" | "error";

export type TelemetryEvent = {
  at: string;
  level: LogLevel;
  event: string;
  provider?: string;
  province?: string;
  status?: number;
  errorKind?: string;
  durationMs?: number;
  detail?: string;
};

export type ProviderStats = {
  provider: string;
  requests: number;
  successes: number;
  failures: number;
  totalDurationMs: number;
  avgDurationMs: number;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastErrorKind?: string;
  lastStatus?: number;
  circuitState: "closed" | "open" | "half-open";
};

const MAX_RECENT_EVENTS = 150;
const recentEvents: TelemetryEvent[] = [];
const providerMetrics = new Map<
  string,
  {
    requests: number;
    successes: number;
    failures: number;
    totalDurationMs: number;
    lastSuccessAt?: string;
    lastFailureAt?: string;
    lastErrorKind?: string;
    lastStatus?: number;
    circuitState: "closed" | "open" | "half-open";
  }
>();

const MAX_INCIDENTS = 40;
export type SystemIncident = {
  id: string;
  at: string;
  provider: string;
  province?: string;
  kind: string;
  message: string;
  resolvedAt?: string;
};
const activeIncidents = new Map<string, SystemIncident>();
const resolvedIncidents: SystemIncident[] = [];

function sanitizeDetail(text?: string): string | undefined {
  if (!text) return undefined;
  // Redact anything resembling an API key, token, or email/query params.
  return text
    .replace(/([?&](?:key|api_key|token|secret)=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/\b(pk|sk|Bearer)\s*[A-Za-z0-9._-]{10,}/gi, "[REDACTED]")
    .slice(0, 240);
}

export function logEvent(
  level: LogLevel,
  event: string,
  meta: Omit<TelemetryEvent, "at" | "level" | "event"> = {},
): void {
  const entry: TelemetryEvent = {
    at: new Date().toISOString(),
    level,
    event,
    ...(meta.provider ? { provider: meta.provider } : {}),
    ...(meta.province ? { province: meta.province } : {}),
    ...(meta.status !== undefined ? { status: meta.status } : {}),
    ...(meta.errorKind ? { errorKind: meta.errorKind } : {}),
    ...(meta.durationMs !== undefined ? { durationMs: Math.round(meta.durationMs) } : {}),
    ...(meta.detail ? { detail: sanitizeDetail(meta.detail) } : {}),
  };

  recentEvents.push(entry);
  if (recentEvents.length > MAX_RECENT_EVENTS) recentEvents.shift();

  if (process.env.NODE_ENV !== "test") {
    const line = JSON.stringify(entry);
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
  }
}

export function recordProviderCall(
  provider: string,
  outcome: {
    ok: boolean;
    durationMs: number;
    status?: number;
    errorKind?: string;
    province?: string;
    circuitState?: "closed" | "open" | "half-open";
  },
): void {
  const now = new Date().toISOString();
  const current = providerMetrics.get(provider) ?? {
    requests: 0,
    successes: 0,
    failures: 0,
    totalDurationMs: 0,
    circuitState: "closed" as const,
  };
  current.requests += 1;
  current.totalDurationMs += Math.max(0, outcome.durationMs);
  if (outcome.circuitState) current.circuitState = outcome.circuitState;
  if (outcome.ok) {
    current.successes += 1;
    current.lastSuccessAt = now;
    const key = `${provider}:${outcome.province ?? "*"}`;
    const open = activeIncidents.get(key);
    if (open) {
      open.resolvedAt = now;
      activeIncidents.delete(key);
      resolvedIncidents.unshift(open);
      if (resolvedIncidents.length > MAX_INCIDENTS) resolvedIncidents.pop();
    }
  } else {
    current.failures += 1;
    current.lastFailureAt = now;
    current.lastErrorKind = outcome.errorKind;
    current.lastStatus = outcome.status;
    const key = `${provider}:${outcome.province ?? "*"}`;
    if (!activeIncidents.has(key)) {
      activeIncidents.set(key, {
        id: `${provider}-${Date.now().toString(36)}`,
        at: now,
        provider,
        ...(outcome.province ? { province: outcome.province } : {}),
        kind: outcome.errorKind ?? "upstream",
        message: `${provider}${outcome.province ? ` (${outcome.province})` : ""}: ${outcome.errorKind ?? "error"}${outcome.status ? ` HTTP ${outcome.status}` : ""}`,
      });
    }
  }
  providerMetrics.set(provider, current);
}

export function setProviderCircuitState(provider: string, circuitState: "closed" | "open" | "half-open"): void {
  const current = providerMetrics.get(provider) ?? {
    requests: 0,
    successes: 0,
    failures: 0,
    totalDurationMs: 0,
    circuitState,
  };
  current.circuitState = circuitState;
  providerMetrics.set(provider, current);
}

export function getTelemetrySnapshot() {
  const providers: ProviderStats[] = [...providerMetrics.entries()].map(([provider, m]) => ({
    provider,
    requests: m.requests,
    successes: m.successes,
    failures: m.failures,
    totalDurationMs: Math.round(m.totalDurationMs),
    avgDurationMs: m.requests > 0 ? Math.round(m.totalDurationMs / m.requests) : 0,
    lastSuccessAt: m.lastSuccessAt,
    lastFailureAt: m.lastFailureAt,
    lastErrorKind: m.lastErrorKind,
    lastStatus: m.lastStatus,
    circuitState: m.circuitState,
  }));
  const totalRequests = providers.reduce((sum, p) => sum + p.requests, 0);
  const totalSuccesses = providers.reduce((sum, p) => sum + p.successes, 0);
  const totalDurationMs = providers.reduce((sum, p) => sum + p.totalDurationMs, 0);
  return {
    totalRequests,
    totalSuccesses,
    successRate: totalRequests > 0 ? Number((totalSuccesses / totalRequests).toFixed(4)) : null,
    avgResponseMs: totalRequests > 0 ? Math.round(totalDurationMs / totalRequests) : null,
    providers,
    activeIncidents: [...activeIncidents.values()],
    recentResolvedIncidents: [...resolvedIncidents],
    recentEvents: [...recentEvents].slice(-40),
  };
}

export function resetTelemetryForTests(): void {
  recentEvents.length = 0;
  providerMetrics.clear();
  activeIncidents.clear();
  resolvedIncidents.length = 0;
}
