import Link from "next/link";
import { db } from "@/db/client";
import { sql } from "drizzle-orm";
import { LiveFeed } from "@/components/live-feed";

export const dynamic = "force-dynamic";

export default async function FeedPage({
  searchParams,
}: {
  searchParams: Promise<{ source?: string }>;
}) {
  const sp = await searchParams;
  const source = sp.source ?? null;

  type Row = {
    id: number; source: string; ts: Date; url: string | null; text: string | null;
    score: number | null; company_id: string | null; company_name: string | null;
    relevance: number | null; category: string | null; verdict: string | null;
  };

  const sourceFilter = source ? sql`AND re.source = ${source}` : sql``;

  const eventsResult = await db.execute(sql`
    SELECT re.id, re.source, re.ts, re.url, re.text, re.score,
      re.company_id, c.name AS company_name,
      ec.relevance, ec.category, ec.verdict
    FROM raw_events re
    LEFT JOIN companies c ON c.id = re.company_id
    LEFT JOIN event_classifications ec ON ec.raw_event_id = re.id
    WHERE 1=1
      ${sourceFilter}
      AND (ec.id IS NULL OR (COALESCE(ec.relevance, 1.0) >= 0.5 AND ec.verdict != 'IRRELEVANT'))
    ORDER BY re.ts DESC
    LIMIT 60
  `);

  const events = (eventsResult as unknown as Row[]).map((e) => ({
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

  const sources = ["hn", "reddit", "tc", "ph", "gh", "sec", "news", "graveyard", "bluesky", "x", "cb"];

  return (
    <>
      <h1>Live feed</h1>
      <p className="muted">
        Real-time signal across all sources. Filtered to <strong>relevant</strong> events
        (classifier verdict ≠ irrelevant, relevance ≥ 0.5). Toggle <em>raw</em> to see everything.
      </p>

      <div className="row-wrap" style={{ marginTop: 12 }}>
        <Link href="/feed" className={`batch-pill ${!source ? "active" : ""}`}>all</Link>
        {sources.map((s) => (
          <Link
            key={s}
            href={`/feed?source=${s}`}
            className={`batch-pill ${source === s ? "active" : ""}`}
          >
            {s}
          </Link>
        ))}
      </div>

      <div style={{ marginTop: 16 }}>
        <LiveFeed
          initial={events}
          source={source ?? undefined}
          limit={60}
          showFilters
        />
      </div>
    </>
  );
}
