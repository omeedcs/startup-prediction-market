import { db, schema } from "@/db/client";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { env } from "@/lib/env";

/**
 * Pulls recent tweets from the handles of tracked active companies.
 *
 * Strategy: handle-pull, NOT firehose. Cheap, predictable, ~80% of signal.
 * Uses X API v2 GET /2/users/by/username/:username then GET /2/users/:id/tweets.
 * One handle per company; skip companies without twitter_handle.
 *
 * Cadence: every 6 hours per handle. X Basic ($200/mo) gives us roughly
 * 10K tweet pulls per month, enough for ~100 handles at 4x/day.
 */

type XUser = { id: string; username: string };
type XTweet = {
  id: string;
  text: string;
  created_at: string;
  author_id?: string;
  public_metrics?: {
    retweet_count: number;
    reply_count: number;
    like_count: number;
    quote_count: number;
  };
};

type XUserResponse = { data?: XUser; errors?: unknown };
type XTweetsResponse = { data?: XTweet[]; meta?: { result_count?: number } };

export type XPollSummary = {
  companyCount: number;
  handleCount: number;
  fetched: number;
  inserted: number;
  errors: { companyId: string; error: string }[];
  skipped: boolean;
  durationMs: number;
};

const PER_HANDLE_DELAY_MS = 1500;

async function getUserId(handle: string): Promise<string | null> {
  const url = `https://api.x.com/2/users/by/username/${encodeURIComponent(handle)}`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${env.X_BEARER_TOKEN}` },
  });
  if (!res.ok) throw new Error(`x users.by ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as XUserResponse;
  return json.data?.id ?? null;
}

async function getRecentTweets(userId: string): Promise<XTweet[]> {
  const url = `https://api.x.com/2/users/${userId}/tweets?max_results=10&tweet.fields=created_at,public_metrics`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${env.X_BEARER_TOKEN}` },
  });
  if (!res.ok) throw new Error(`x tweets ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as XTweetsResponse;
  return json.data ?? [];
}

export async function runXPoller(): Promise<XPollSummary> {
  const start = Date.now();
  if (!env.X_BEARER_TOKEN) {
    return {
      companyCount: 0,
      handleCount: 0,
      fetched: 0,
      inserted: 0,
      errors: [],
      skipped: true,
      durationMs: Date.now() - start,
    };
  }

  const active = await db
    .select()
    .from(schema.companies)
    .where(
      and(
        eq(schema.companies.status, "active"),
        isNotNull(schema.companies.twitterHandle),
        ne(schema.companies.twitterHandle, ""),
      ),
    );

  let fetched = 0;
  let inserted = 0;
  const errors: XPollSummary["errors"] = [];

  for (const company of active) {
    if (!company.twitterHandle) continue;
    try {
      const userId = await getUserId(company.twitterHandle);
      if (!userId) {
        errors.push({ companyId: company.id, error: `no x user for handle ${company.twitterHandle}` });
        continue;
      }
      const tweets = await getRecentTweets(userId);
      fetched += tweets.length;

      if (tweets.length === 0) continue;

      const rows = tweets.map((t) => ({
        sourceId: t.id,
        source: "x",
        companyId: company.id,
        ts: new Date(t.created_at),
        url: `https://x.com/${company.twitterHandle}/status/${t.id}`,
        text: t.text,
        score: (t.public_metrics?.like_count ?? 0) + (t.public_metrics?.retweet_count ?? 0) * 2,
        meta: {
          handle: company.twitterHandle,
          metrics: t.public_metrics ?? null,
        },
      }));

      const insertedRows = await db
        .insert(schema.rawEvents)
        .values(rows)
        .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
        .returning({ id: schema.rawEvents.id });
      inserted += insertedRows.length;
    } catch (err) {
      errors.push({
        companyId: company.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await new Promise((r) => setTimeout(r, PER_HANDLE_DELAY_MS));
  }

  return {
    companyCount: active.length,
    handleCount: active.length,
    fetched,
    inserted,
    errors,
    skipped: false,
    durationMs: Date.now() - start,
  };
}
