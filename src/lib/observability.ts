import { env } from "@/lib/env";

/**
 * Lightweight error reporter.
 *
 * Always logs to stderr with a structured tag. If SENTRY_DSN is set,
 * also fires a single envelope to Sentry over HTTP (no SDK dependency,
 * no source-map upload). For richer instrumentation later, swap to
 * @sentry/nextjs — this helper's call sites will keep working.
 */

type ReportContext = Record<string, unknown>;

function parseDsn(dsn: string): { host: string; projectId: string; publicKey: string } | null {
  try {
    const u = new URL(dsn);
    const projectId = u.pathname.replace(/^\//, "");
    const publicKey = u.username;
    if (!projectId || !publicKey) return null;
    return { host: u.host, projectId, publicKey };
  } catch {
    return null;
  }
}

export function reportError(err: unknown, ctx?: ReportContext): void {
  const payload = {
    msg: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
    ctx: ctx ?? {},
    at: new Date().toISOString(),
  };
  // Structured stderr
  console.error("[spm-error]", JSON.stringify(payload));

  // Best-effort Sentry envelope
  const dsn = env.SENTRY_DSN;
  if (!dsn) return;
  const parsed = parseDsn(dsn);
  if (!parsed) return;

  const eventId = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`)
    .replace(/-/g, "");
  const envelopeHeader = JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() });
  const eventHeader = JSON.stringify({ type: "event" });
  const event = {
    event_id: eventId,
    level: "error",
    message: payload.msg,
    timestamp: Date.now() / 1000,
    extra: payload.ctx,
    exception: err instanceof Error ? {
      values: [{ type: err.name || "Error", value: err.message, stacktrace: { frames: [] } }],
    } : undefined,
  };
  const body = `${envelopeHeader}\n${eventHeader}\n${JSON.stringify(event)}\n`;
  const url = `https://${parsed.host}/api/${parsed.projectId}/envelope/`;

  // Fire-and-forget; never await.
  fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-sentry-envelope",
      "x-sentry-auth":
        `Sentry sentry_version=7,sentry_client=spm-lite/0.1,sentry_key=${parsed.publicKey}`,
    },
    body,
  }).catch(() => { /* swallow */ });
}

/**
 * Wrap a cron-style worker handler. Logs success summary or reports error.
 * Returns the original Response.
 */
export async function withReporting<T>(
  workerName: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    reportError(err, { worker: workerName });
    throw err;
  }
}
