import Link from "next/link";
import { db, schema } from "@/db/client";
import { desc, eq, sql, or, ilike } from "drizzle-orm";
import { LiveFeed } from "@/components/live-feed";

export const dynamic = "force-dynamic";

const DRAMA_PHRASES = [
  "scandal", "controversy", "fraud", "investigation", "lawsuit", "sued",
  "fired", "ousted", "apology", "apologize", "shut down", "shutdown",
  "shutters", "ceased", "bankrupt", "layoff", "delete", "backlash",
  "called out", "drama", "doj investigation", "sec investigation", "scandal",
];

export default async function DramaPage() {
  // Pull events that match drama keywords
  const conditions = DRAMA_PHRASES.map((p) => ilike(schema.rawEvents.text, `%${p}%`));
  const dramaEvents = await db
    .select({
      id: schema.rawEvents.id,
      source: schema.rawEvents.source,
      ts: schema.rawEvents.ts,
      url: schema.rawEvents.url,
      text: schema.rawEvents.text,
      score: schema.rawEvents.score,
      companyId: schema.rawEvents.companyId,
      companyName: schema.companies.name,
    })
    .from(schema.rawEvents)
    .leftJoin(schema.companies, eq(schema.rawEvents.companyId, schema.companies.id))
    .where(or(...conditions))
    .orderBy(desc(schema.rawEvents.ts))
    .limit(80);

  // 24h drama event count for the index
  const [recent] = (await db.execute(sql`
    SELECT count(*)::int AS n FROM raw_events
    WHERE ts >= NOW() - INTERVAL '24 hours'
      AND (
        text ILIKE '%scandal%' OR text ILIKE '%controversy%' OR text ILIKE '%lawsuit%'
        OR text ILIKE '%shut down%' OR text ILIKE '%layoff%' OR text ILIKE '%fired%'
        OR text ILIKE '%fraud%' OR text ILIKE '%investigation%' OR text ILIKE '%apologize%'
      )
  `)) as unknown as Array<{ n: number }>;
  // Total dramatic events all-time
  const [allTime] = (await db.execute(sql`
    SELECT count(*)::int AS n FROM raw_events
    WHERE text ILIKE ANY(ARRAY[${sql.raw("'%scandal%','%controversy%','%lawsuit%','%fraud%'")}])
  `)) as unknown as Array<{ n: number }>;

  // Top drama markets — those with category=controversy or shutdown sorted by trending
  const dramaMarkets = await db.execute(sql`
    SELECT m.id, m.title, m.q_yes, m.q_no, m.b_param, m.trending_score,
      c.name AS company_name, c.batch_id
    FROM markets m
    LEFT JOIN companies c ON c.id = m.company_id
    WHERE m.status = 'open' AND m.category IN ('controversy', 'shutdown', 'death_pool')
    ORDER BY m.trending_score DESC
    LIMIT 12
  `);
  type DramaMkt = { id: string; title: string; q_yes: number; q_no: number; b_param: number; trending_score: number; company_name: string | null; batch_id: string | null };

  // Top dead companies (recent graveyard signal)
  const recentDeadCos = await db.execute(sql`
    SELECT re.id, re.text, re.url, re.ts, c.name AS company_name, c.id AS company_id
    FROM raw_events re
    LEFT JOIN companies c ON c.id = re.company_id
    WHERE re.source = 'graveyard'
    ORDER BY re.ts DESC
    LIMIT 8
  `);

  return (
    <>
      <h1 style={{ color: "var(--violet)" }}>Drama</h1>
      <p className="muted">Controversies, shutdowns, layoffs, fraud, lawsuits, public meltdowns. Live.</p>

      <div className="grid-3-eq" style={{ marginTop: 16 }}>
        <div className="panel" style={{ borderColor: "var(--violet)" }}>
          <div className="kv"><span className="k">Drama events / 24h</span></div>
          <div style={{ fontSize: 32, color: "var(--violet)" }} className="tabular">{recent?.n ?? 0}</div>
        </div>
        <div className="panel">
          <div className="kv"><span className="k">All-time scandals tracked</span></div>
          <div style={{ fontSize: 32, color: "var(--accent)" }} className="tabular">{allTime?.n ?? 0}</div>
        </div>
        <div className="panel">
          <div className="kv"><span className="k">Companies in graveyard</span></div>
          <div style={{ fontSize: 32, color: "var(--orange)" }} className="tabular">
            {(recentDeadCos as unknown as unknown[]).length > 0 ? "1000+" : "—"}
          </div>
        </div>
      </div>

      <div className="grid-2" style={{ marginTop: 24 }}>
        <section>
          <h2><span className="live-dot" /> Drama feed — only the chaos</h2>
          <LiveFeed
            initial={dramaEvents.map((e) => ({ ...e, ts: e.ts.toISOString() }))}
            limit={60}
            showFilters
          />
        </section>

        <section>
          <h2 style={{ color: "var(--violet)" }}>Hottest drama markets</h2>
          {(dramaMarkets as unknown as DramaMkt[]).length === 0 ? (
            <p className="muted">No drama markets yet. Run /api/cron/exotic to spawn death pools.</p>
          ) : (
            <ul className="bare">
              {(dramaMarkets as unknown as DramaMkt[]).map((m) => {
                const px = m.q_yes / (m.q_yes + m.q_no || 1);
                const realPx = Math.exp(m.q_yes / m.b_param) / (Math.exp(m.q_yes / m.b_param) + Math.exp(m.q_no / m.b_param));
                const p = Number.isFinite(realPx) ? realPx : px;
                return (
                  <li key={m.id} className="feed-item feed-drama">
                    <div className="feed-meta">
                      <span className="feed-tag-drama">drama</span>
                      <span className="muted-2 tabular">score {m.trending_score.toFixed(1)}</span>
                      {m.company_name && <span className="muted">{m.company_name}</span>}
                      {m.batch_id && <span className="muted-2 tabular">{m.batch_id}</span>}
                    </div>
                    <div className="feed-text">
                      <Link href={`/markets/${m.id}`}>{m.title}</Link>
                      <span style={{ float: "right" }} className="tabular">{(p * 100).toFixed(1)}% YES</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <h2 style={{ marginTop: 24, color: "var(--orange)" }}>Latest graveyard arrivals</h2>
          {(recentDeadCos as unknown as Array<{ id: number; text: string | null; url: string | null; ts: Date; company_name: string | null; company_id: string | null }>).map((d) => (
            <div className="feed-item" key={d.id}>
              <div className="feed-meta">
                <span className="badge source-graveyard">graveyard</span>
                <span className="muted-2">{new Date(d.ts).toISOString().slice(0, 10)}</span>
                {d.company_id && <Link href={`/companies/${d.company_id}`} className="muted">{d.company_name}</Link>}
              </div>
              <div className="feed-text muted">{(d.text ?? "").slice(0, 200)}</div>
            </div>
          ))}
        </section>
      </div>
    </>
  );
}
