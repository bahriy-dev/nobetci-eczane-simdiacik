import { logEvent } from "./logger";

export type AlertSeverity = "critical" | "warning" | "recovery";

export type MonitorAlert = {
  key: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  province?: string;
  provider?: string;
  metrics?: Record<string, string | number | boolean>;
};

const COOLDOWN_MS = 30 * 60_000;
const sentAlerts = new Map<string, { at: number; severity: AlertSeverity }>();
const recentAlerts: Array<MonitorAlert & { at: string; delivered: boolean }> = [];

export function getRecentAlerts() {
  return [...recentAlerts];
}

export function resetAlertsForTests() {
  sentAlerts.clear();
  recentAlerts.length = 0;
}

function escapeTelegram(text: string): string {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!]/g, "\\$&");
}

async function postTelegram(alert: MonitorAlert): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return false;
  const icon = alert.severity === "critical" ? "🚨" : alert.severity === "recovery" ? "✅" : "⚠️";
  const lines = [
    `${icon} *Şimdi Açık — ${escapeTelegram(alert.title)}*`,
    escapeTelegram(alert.message),
    ...(alert.province ? [`İl: ${escapeTelegram(alert.province)}`] : []),
    ...(alert.provider ? [`Kaynak: ${escapeTelegram(alert.provider)}`] : []),
  ];
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: lines.join("\n"),
        parse_mode: "MarkdownV2",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function postDevControl(alert: MonitorAlert): Promise<boolean> {
  const webhook = process.env.DEVCONTROL_ALERT_WEBHOOK?.trim();
  const key = process.env.DEVCONTROL_INGEST_KEY?.trim();
  if (!webhook) return false;
  try {
    const res = await fetch(webhook, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: `Bearer ${key}`, "X-Api-Key": key } : {}),
      },
      body: JSON.stringify({
        service: "simdiacik",
        timestamp: new Date().toISOString(),
        ...alert,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Emits a deduplicated operational alert to DevControl / Telegram.
 * Suppresses repeated identical alerts within the 30-minute cooldown unless severity escalates or recovers.
 */
export async function dispatchMonitorAlert(alert: MonitorAlert): Promise<boolean> {
  if (process.env.NODE_ENV === "test") return false;
  const now = Date.now();
  const prev = sentAlerts.get(alert.key);

  if (alert.severity === "recovery") {
    if (!prev || prev.severity === "recovery") return false;
  } else if (prev && prev.severity === alert.severity && now - prev.at < COOLDOWN_MS) {
    return false;
  }

  sentAlerts.set(alert.key, { at: now, severity: alert.severity });
  const [tgOk, dcOk] = await Promise.all([postTelegram(alert), postDevControl(alert)]);
  const delivered = tgOk || dcOk;
  recentAlerts.unshift({ ...alert, at: new Date(now).toISOString(), delivered });
  if (recentAlerts.length > 50) recentAlerts.pop();

  logEvent(alert.severity === "critical" ? "error" : "warn", "monitor_alert", {
    provider: alert.provider,
    province: alert.province,
    detail: `${alert.key}: ${alert.title} (delivered=${delivered})`,
  });
  return delivered;
}
