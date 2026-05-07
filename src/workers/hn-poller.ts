import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";

type AlgoliaHit = {
  objectID: string;
  title?: string | null;
  story_text?: string | null;
  url?: string | null;
  author?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at: string;
};

type AlgoliaResponse = {
  hits: AlgoliaHit[];
  nbHits: number;
};

type PollResult = {
  companyId: string;
  query: string;
  fetched: number;
  inserted: number;
  error?: string;
};

const ALGOLIA_BASE = "https://hn.algolia.com/api/v1/search_by_date";
const HITS_PER_PAGE = 20;
const PER_COMPANY_DELAY_MS = 250;

async function fetchHN(query: string): Promise<AlgoliaResponse> {
  const url = `${ALGOLIA_BASE}?query=${encodeURIComponent(query)}&hitsPerPage=${HITS_PER_PAGE}`;
  const res = await fetch(url, {
    headers: { "user-agent": "spm-hn-poller/0.0.1" },
  });
  if (!res.ok) {
    throw new Error(`HN Algolia ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as AlgoliaResponse;
}

function buildQueries(name: string, aliases: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of [name, ...aliases]) {
    const trimmed = candidate.trim();
    if (trimmed.length < 3) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Post-filter HN hits: require the query to appear as a whole-word match
 * in title or story_text. HN Algolia returns substring matches, which is
 * disastrous for short common-word company names ("Bear", "Mount", "Zag").
 */
function isWholeWordMatch(query: string, hit: AlgoliaHit): boolean {
  const haystack = `${hit.title ?? ""}\n${hit.story_text ?? ""}`;
  if (!haystack.trim()) return false;
  const re = new RegExp(`\\b${escapeRegex(query)}\\b`, "i");
  return re.test(haystack);
}

async function pollCompany(company: typeof schema.companies.$inferSelect): Promise<PollResult[]> {
  const queries = buildQueries(company.name, company.aliases ?? []);
  const results: PollResult[] = [];

  for (const query of queries) {
    const result: PollResult = {
      companyId: company.id,
      query,
      fetched: 0,
      inserted: 0,
    };
    try {
      const data = await fetchHN(query);
      result.fetched = data.hits.length;
      if (data.hits.length === 0) {
        results.push(result);
        continue;
      }

      const filteredHits = data.hits.filter((hit) => {
        if (!isWholeWordMatch(query, hit)) return false;
        const text = [hit.title ?? "", hit.story_text ?? ""].filter(Boolean).join("\n").trim();
        return text.length > 0;
      });
      if (filteredHits.length === 0) {
        results.push(result);
        continue;
      }

      const rows: typeof schema.rawEvents.$inferInsert[] = filteredHits.map((hit) => ({
        sourceId: hit.objectID,
        source: "hackernews",
        companyId: company.id,
        ts: new Date(hit.created_at),
        url: hit.url ?? `https://news.ycombinator.com/item?id=${hit.objectID}`,
        text: [hit.title ?? "", hit.story_text ?? ""].filter(Boolean).join("\n").trim(),
        score: hit.points ?? null,
        meta: {
          author: hit.author ?? null,
          num_comments: hit.num_comments ?? null,
          query,
        },
      }));

      const inserted = await db
        .insert(schema.rawEvents)
        .values(rows)
        .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
        .returning({ id: schema.rawEvents.id });
      result.inserted = inserted.length;
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err);
    }
    results.push(result);
    await new Promise((r) => setTimeout(r, PER_COMPANY_DELAY_MS));
  }

  return results;
}

export type PollSummary = {
  companyCount: number;
  queryCount: number;
  fetched: number;
  inserted: number;
  errors: { companyId: string; query: string; error: string }[];
  durationMs: number;
};

export async function runHNPoller(): Promise<PollSummary> {
  const start = Date.now();
  const active = await db
    .select()
    .from(schema.companies)
    .where(eq(schema.companies.status, "active"));

  let fetched = 0;
  let inserted = 0;
  let queryCount = 0;
  const errors: PollSummary["errors"] = [];

  for (const company of active) {
    const perCompany = await pollCompany(company);
    queryCount += perCompany.length;
    for (const r of perCompany) {
      fetched += r.fetched;
      inserted += r.inserted;
      if (r.error) errors.push({ companyId: r.companyId, query: r.query, error: r.error });
    }
  }

  return {
    companyCount: active.length,
    queryCount,
    fetched,
    inserted,
    errors,
    durationMs: Date.now() - start,
  };
}
