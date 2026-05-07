import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";

/**
 * Postgres-backed sliding-window rate limiter.
 *
 *   const ok = await rateLimit({ key: `trade:user:${userId}`, max: 10, windowSec: 60 });
 *   if (!ok) return 429;
 *
 * Implementation: count requests per (key, window-bucket) where bucket =
 * floor(now / windowSec) * windowSec. UPSERT-increment is atomic at the
 * row level.
 *
 * GC: rows older than 1 hour are swept by a cron (or manually).
 */

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  limit: number;
  resetAt: Date;
};

export type RateLimitOptions = {
  /** Bucket key. Convention: "<scope>:<dim>:<id>", e.g. "trade:user:abc". */
  key: string;
  /** Max calls per window. */
  max: number;
  /** Window length in seconds. */
  windowSec: number;
};

export async function rateLimit(opts: RateLimitOptions): Promise<RateLimitResult> {
  const { key, max, windowSec } = opts;
  const nowMs = Date.now();
  const bucketMs = Math.floor(nowMs / (windowSec * 1000)) * (windowSec * 1000);
  const windowStart = new Date(bucketMs);
  const resetAt = new Date(bucketMs + windowSec * 1000);

  // UPSERT: insert with count=1, on conflict increment.
  const result = await db
    .insert(schema.rateLimitBuckets)
    .values({ key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [schema.rateLimitBuckets.key, schema.rateLimitBuckets.windowStart],
      set: { count: sql`${schema.rateLimitBuckets.count} + 1` },
    })
    .returning({ count: schema.rateLimitBuckets.count });

  const count = result[0]?.count ?? 1;
  return {
    allowed: count <= max,
    count,
    limit: max,
    resetAt,
  };
}

/**
 * Higher-level helper for Next route handlers. Returns a Response if the
 * limit is exceeded, otherwise null.
 */
export async function enforceRateLimit(
  opts: RateLimitOptions,
): Promise<Response | null> {
  const r = await rateLimit(opts);
  if (r.allowed) return null;
  return new Response(
    JSON.stringify({
      error: "rate_limited",
      limit: r.limit,
      retryAfter: Math.max(1, Math.ceil((r.resetAt.getTime() - Date.now()) / 1000)),
    }),
    {
      status: 429,
      headers: {
        "content-type": "application/json",
        "retry-after": String(Math.max(1, Math.ceil((r.resetAt.getTime() - Date.now()) / 1000))),
        "x-ratelimit-limit": String(r.limit),
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(Math.ceil(r.resetAt.getTime() / 1000)),
      },
    },
  );
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = req.headers.get("x-real-ip");
  if (real) return real.trim();
  return "0.0.0.0";
}

/**
 * GC sweep — delete buckets older than 1 hour.
 */
export async function sweepRateLimitBuckets(): Promise<number> {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000);
  const deleted = await db
    .delete(schema.rateLimitBuckets)
    .where(sql`${schema.rateLimitBuckets.windowStart} < ${cutoff}`)
    .returning({ key: schema.rateLimitBuckets.key });
  return deleted.length;
}
