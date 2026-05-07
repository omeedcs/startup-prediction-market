import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * Recent events feed, gated by classifier relevance.
 *
 * By default returns events where (relevance >= 0.5 AND verdict != IRRELEVANT)
 * OR no classification yet (so unprocessed events still show, transitionally).
 * Pass ?raw=1 to skip the gate.
 *
 * Filters:
 *   ?source=hn           — restrict to one source
 *   ?companyId=stripe    — restrict to one company
 *   ?filter=drama|heat   — uses classifier category (drama = controversy|shutdown, heat = fundraise|launch|acquisition)
 *   ?category=fundraise  — single classifier category
 *   ?q=foo               — text search across text/company/source
 *   ?minScore=10         — minimum HN-style score
 *   ?relevance=0.5       — override the relevance gate (only when not raw)
 *   ?limit=30            — max results (capped at 200)
 *   ?raw=1               — disable the relevance gate
 */

const FILTER_CATEGORIES: Record<string, string[]> = {
  drama: ["controversy", "shutdown"],
  heat: ["fundraise", "launch", "acquisition"],
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  const source = url.searchParams.get("source") ?? null;
  const companyId = url.searchParams.get("companyId") ?? null;
  const filter = url.searchParams.get("filter") ?? null;
  const category = url.searchParams.get("category") ?? null;
  const search = url.searchParams.get("q")?.trim() ?? null;
  const minScore = Number(url.searchParams.get("minScore") ?? "0") || 0;
  const relevanceArg = Number(url.searchParams.get("relevance"));
  const relevanceGate = Number.isFinite(relevanceArg) && relevanceArg >= 0 && relevanceArg <= 1
    ? relevanceArg
    : 0.5;
  const raw = url.searchParams.get("raw") === "1";
  const limit = Math.min(200, Number(url.searchParams.get("limit") ?? 30) || 30);

  const where: string[] = ["1=1"];
  if (source) where.push(`re.source = '${source.replace(/'/g, "''")}'`);
  if (companyId) where.push(`re.company_id = '${companyId.replace(/'/g, "''")}'`);

  // Filter pills → classifier category
  const filterCats = filter && FILTER_CATEGORIES[filter];
  if (filterCats) {
    const list = filterCats.map((c) => `'${c}'`).join(",");
    where.push(`ec.category IN (${list})`);
  } else if (category) {
    where.push(`ec.category = '${category.replace(/'/g, "''")}'`);
  }

  if (search) {
    const safe = search.replace(/'/g, "''");
    where.push(`(re.text ILIKE '%${safe}%' OR c.name ILIKE '%${safe}%' OR re.source ILIKE '%${safe}%')`);
  }
  if (minScore > 0) where.push(`COALESCE(re.score, 0) >= ${Math.floor(minScore)}`);

  if (!raw) {
    // Gate: prefer high-relevance classified events, but let unclassified ones
    // through during the backfill window.
    where.push(
      `(ec.id IS NULL OR (COALESCE(ec.relevance, 1.0) >= ${relevanceGate} AND ec.verdict != 'IRRELEVANT'))`,
    );
  }

  const whereClause = where.join(" AND ");

  const result = await db.execute(sql`
    SELECT
      re.id, re.source, re.ts, re.url, re.text, re.score,
      re.company_id, c.name AS company_name,
      ec.relevance, ec.category, ec.verdict
    FROM raw_events re
    LEFT JOIN companies c ON c.id = re.company_id
    LEFT JOIN event_classifications ec ON ec.raw_event_id = re.id
    WHERE ${sql.raw(whereClause)}
    ORDER BY re.ts DESC
    LIMIT ${limit}
  `);

  const events = (result as unknown as Array<{
    id: number; source: string; ts: Date; url: string | null; text: string | null;
    score: number | null; company_id: string | null; company_name: string | null;
    relevance: number | null; category: string | null; verdict: string | null;
  }>).map((e) => ({
    id: e.id,
    source: e.source,
    ts: e.ts.toISOString(),
    url: e.url,
    text: e.text,
    score: e.score,
    companyId: e.company_id,
    companyName: e.company_name,
    relevance: e.relevance,
    category: e.category,
    verdict: e.verdict,
  }));

  return NextResponse.json({ events });
}
