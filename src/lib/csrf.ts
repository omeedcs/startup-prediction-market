import { env } from "@/lib/env";

/**
 * Lightweight CSRF protection: require the Origin (or Referer) header
 * to match the configured site URL on mutating requests. Cookies are
 * set with sameSite="lax" already; this is a second layer.
 *
 * For local dev, also accept localhost:* origins.
 */

function allowedOrigins(): Set<string> {
  const out = new Set<string>();
  try {
    out.add(new URL(env.NEXT_PUBLIC_SITE_URL).origin);
  } catch { /* ignore */ }
  if (env.NODE_ENV !== "production") {
    out.add("http://localhost:3000");
    out.add("http://127.0.0.1:3000");
  }
  return out;
}

export function checkSameOrigin(req: Request): boolean {
  const allowed = allowedOrigins();
  const origin = req.headers.get("origin");
  if (origin) return allowed.has(origin);
  // Fall back to Referer for browsers that strip Origin
  const referer = req.headers.get("referer");
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  // Browsers always send Origin or Referer on cross-origin POSTs.
  // Server-to-server callers (curl, scripts) won't, so we let those
  // through if they're already authenticated — auth is the gate.
  return true;
}
