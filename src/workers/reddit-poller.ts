import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";

/**
 * Pulls Reddit submissions mentioning each tracked company.
 *
 * Strategy: hit Reddit's public JSON search endpoint per company. No auth
 * required for read-only search. We restrict to a curated list of tech
 * subreddits where YC/startup conversation actually happens, plus a
 * site-wide search.
 *
 * Reddit rate-limits at ~60 req/min for public endpoints. With 30 companies
 * and 2s delay, we stay well under.
 */

const SUBREDDITS = [
  "startups",
  "ycombinator",
  "SaaS",
  "programming",
  "technology",
  "ArtificialIntelligence",
  "ChatGPT",
  "MachineLearning",
];

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type RedditChild = {
  kind: string;
  data: {
    id: string;
    title: string;
    selftext?: string;
    subreddit: string;
    author: string;
    permalink: string;
    url?: string;
    score: number;
    num_comments: number;
    created_utc: number;
  };
};

type RedditResponse = {
  data?: { children?: RedditChild[] };
};

export type RedditPollSummary = {
  companyCount: number;
  fetched: number;
  inserted: number;
  errors: { companyId: string; error: string }[];
  durationMs: number;
};

const PER_COMPANY_DELAY_MS = 2000;
const MAX_COMPANIES = 30;

async function searchOnce(query: string, restrictSr: boolean) {
  const params = new URLSearchParams({
    q: query,
    sort: "new",
    limit: "10",
    t: "week",
  });
  if (restrictSr) params.set("restrict_sr", "true");
  const url = `https://www.reddit.com/r/${SUBREDDITS.join("+")}/search.json?${params}`;
  const res = await fetch(url, {
    headers: {
      "user-agent": UA,
      accept: "application/json",
    },
  });
  if (!res.ok) throw new Error(`reddit ${res.status}: ${(await res.text()).slice(0, 100)}`);
  return (await res.json()) as RedditResponse;
}

export async function runRedditPoller(): Promise<RedditPollSummary> {
  const start = Date.now();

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
  const errors: RedditPollSummary["errors"] = [];

  for (const company of active) {
    try {
      const data = await searchOnce(`"${company.name}"`, true);
      const children = data.data?.children ?? [];
      fetched += children.length;
      if (children.length === 0) continue;

      const needle = company.name.toLowerCase();
      const filtered = children.filter((c) => {
        const text = `${c.data.title} ${c.data.selftext ?? ""}`.toLowerCase();
        return text.includes(needle);
      });
      if (filtered.length === 0) continue;

      const rows = filtered.map((c) => ({
        sourceId: c.data.id,
        source: "reddit",
        companyId: company.id,
        ts: new Date(c.data.created_utc * 1000),
        url: `https://www.reddit.com${c.data.permalink}`,
        text: [c.data.title, c.data.selftext ?? ""].filter(Boolean).join("\n").trim(),
        score: c.data.score,
        meta: {
          subreddit: c.data.subreddit,
          author: c.data.author,
          num_comments: c.data.num_comments,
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
