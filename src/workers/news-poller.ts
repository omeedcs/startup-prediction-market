import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";
import { env } from "@/lib/env";

/**
 * Polls the Tavily news search API for each tracked active company.
 *
 * One search per company per run. Tavily's free tier is 1K searches/mo,
 * so at 200 active companies and a daily run that's ~6K searches/mo.
 * Either upgrade to a paid tier ($50/mo for 4K) or only poll the top
 * ~30 most-watched companies daily and the rest weekly.
 *
 * Dedup via (source="tavily", source_id=hashed url+published_date).
 */

type TavilyResult = {
  title: string;
  url: string;
  content?: string;
  score?: number;
  published_date?: string;
};

type TavilyResponse = {
  query: string;
  results: TavilyResult[];
};

export type NewsPollSummary = {
  companyCount: number;
  fetched: number;
  inserted: number;
  errors: { companyId: string; error: string }[];
  skipped: boolean;
  durationMs: number;
};

const TAVILY_URL = "https://api.tavily.com/search";
const PER_COMPANY_DELAY_MS = 300;

export async function runNewsPoller(): Promise<NewsPollSummary> {
  const start = Date.now();
  if (!env.TAVILY_API_KEY) {
    return {
      companyCount: 0,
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
    .where(eq(schema.companies.status, "active"))
    .limit(200); // soft cap: top 200 by id order until we add a "watch priority" column

  let fetched = 0;
  let inserted = 0;
  const errors: NewsPollSummary["errors"] = [];

  for (const company of active) {
    try {
      const query = `"${company.name}" startup`;
      const res = await fetch(TAVILY_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${env.TAVILY_API_KEY}`,
        },
        body: JSON.stringify({
          query,
          search_depth: "basic",
          max_results: 5,
          include_answer: false,
          time_range: "week",
        }),
      });
      if (!res.ok) throw new Error(`tavily ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as TavilyResponse;
      fetched += data.results.length;

      if (data.results.length === 0) continue;

      const rows = data.results.map((r) => {
        const sourceId = r.url; // url is unique enough for dedup
        const ts = r.published_date ? new Date(r.published_date) : new Date();
        return {
          sourceId,
          source: "tavily",
          companyId: company.id,
          ts,
          url: r.url,
          text: [r.title, r.content ?? ""].filter(Boolean).join("\n").trim() || null,
          score: r.score != null ? Math.round(r.score * 100) : null,
          meta: { query },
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
    skipped: false,
    durationMs: Date.now() - start,
  };
}
