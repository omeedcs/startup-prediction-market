import { db, schema } from "@/db/client";
import { eq, sql } from "drizzle-orm";

/**
 * Pulls recent Bluesky posts mentioning each tracked company name.
 *
 * The public endpoint at public.api.bsky.app is fronted by Bunny CDN,
 * which aggressively rate-limits non-browser User-Agents. We mitigate by:
 *   - using a browser-like User-Agent
 *   - sticking to top-30 most-active companies per run
 *   - 1.5s delay between requests
 *
 * Even with this, expect partial 403s under load. Reddit and HN cover
 * the same gap in case Bluesky is throttled.
 */

const BSKY_BASE = "https://public.api.bsky.app";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type BskyPost = {
  uri: string;
  cid: string;
  author: { handle: string; displayName?: string; did: string };
  record: { text: string; createdAt: string };
  replyCount?: number;
  repostCount?: number;
  likeCount?: number;
  indexedAt: string;
};

type BskySearchResponse = { posts: BskyPost[]; cursor?: string };

export type BskyPollSummary = {
  companyCount: number;
  fetched: number;
  inserted: number;
  errors: { companyId: string; error: string }[];
  durationMs: number;
};

const PER_COMPANY_DELAY_MS = 1500;
const MAX_COMPANIES = 30;

export async function runBlueskyPoller(): Promise<BskyPollSummary> {
  const start = Date.now();

  // Top 30 most-active companies in the last 7 days
  const result = await db.execute(sql`
    SELECT c.id, c.name
    FROM companies c
    WHERE c.status = 'active'
    ORDER BY (
      SELECT count(*) FROM raw_events re
      WHERE re.company_id = c.id AND re.ts >= NOW() - INTERVAL '7 days'
    ) DESC,
    c.name ASC
    LIMIT ${MAX_COMPANIES}
  `);
  const active = (result as unknown as Array<{ id: string; name: string }>).map((r) => ({
    id: r.id,
    name: r.name,
  }));

  let fetched = 0;
  let inserted = 0;
  const errors: BskyPollSummary["errors"] = [];

  for (const company of active) {
    try {
      const url = `${BSKY_BASE}/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(
        company.name,
      )}&limit=15&sort=latest`;
      const res = await fetch(url, {
        headers: {
          "user-agent": UA,
          accept: "application/json",
          "accept-language": "en-US,en;q=0.9",
        },
      });
      if (!res.ok) {
        errors.push({ companyId: company.id, error: `bsky ${res.status}` });
        if (res.status === 429 || res.status === 403) await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      const data = (await res.json()) as BskySearchResponse;
      fetched += data.posts.length;
      if (data.posts.length === 0) continue;

      const needle = company.name.toLowerCase();
      const filtered = data.posts.filter((p) => p.record.text.toLowerCase().includes(needle));
      if (filtered.length === 0) continue;

      const rows = filtered.map((p) => {
        const handle = p.author.handle;
        const rkey = p.uri.split("/").pop() ?? p.cid;
        return {
          sourceId: p.uri,
          source: "bluesky",
          companyId: company.id,
          ts: new Date(p.record.createdAt),
          url: `https://bsky.app/profile/${handle}/post/${rkey}`,
          text: p.record.text,
          score: (p.likeCount ?? 0) + (p.repostCount ?? 0) * 2 + (p.replyCount ?? 0),
          meta: {
            handle,
            display_name: p.author.displayName ?? null,
            likes: p.likeCount ?? 0,
            reposts: p.repostCount ?? 0,
            replies: p.replyCount ?? 0,
          },
        };
      });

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
    await new Promise((r) => setTimeout(r, PER_COMPANY_DELAY_MS));
  }

  return {
    companyCount: active.length,
    fetched,
    inserted,
    errors,
    durationMs: Date.now() - start,
  };
}
