import Link from "next/link";
import { notFound } from "next/navigation";
import { db, schema } from "@/db/client";
import { desc, eq, sql } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { fmtPct } from "@/lib/format";
import { MicroBars } from "@/components/sparkline";
import { LiveFeed } from "@/components/live-feed";

export const dynamic = "force-dynamic";

const SOURCE_LABEL: Record<string, string> = {
  yc: "Y Combinator",
  techstars: "Techstars",
  antler: "Antler",
  spc: "South Park Commons",
  hf0: "HF0",
  neo: "Neo",
  pioneer: "Pioneer",
  "500global": "500 Global",
  autodiscovered: "Autodiscovered",
  ph: "ProductHunt",
  "show-hn": "Show HN",
  betalist: "BetaList",
  "gh-trending": "GitHub Trending",
};

function fmtUsd(n: number | null): string {
  if (n == null) return "—";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n.toFixed(0)}`;
}

function fmtRoundType(t: string | null): string {
  if (!t) return "—";
  return t.replace(/_/g, " ");
}

export default async function CompanyDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [company] = await db
    .select()
    .from(schema.companies)
    .where(eq(schema.companies.id, id))
    .limit(1);
  if (!company) return notFound();

  const markets = await db
    .select()
    .from(schema.markets)
    .where(eq(schema.markets.companyId, id))
    .orderBy(desc(schema.markets.volume));

  const eventsResult = await db.execute(sql`
    SELECT re.id, re.source, re.ts, re.url, re.text, re.score, re.company_id,
      ec.relevance, ec.category, ec.verdict
    FROM raw_events re
    LEFT JOIN event_classifications ec ON ec.raw_event_id = re.id
    WHERE re.company_id = ${id}
      AND (ec.id IS NULL OR (COALESCE(ec.relevance, 1.0) >= 0.5 AND ec.verdict != 'IRRELEVANT'))
    ORDER BY re.ts DESC
    LIMIT 50
  `);
  const events = (eventsResult as unknown as Array<{
    id: number; source: string; ts: Date; url: string | null; text: string | null;
    score: number | null; company_id: string | null;
    relevance: number | null; category: string | null; verdict: string | null;
  }>);

  // Press mentions: classifier verdict != IRRELEVANT, category in (press, fundraise, acquisition, launch, controversy, leadership)
  const pressResult = await db.execute(sql`
    SELECT re.id, re.source, re.ts, re.url, re.text, ec.category, ec.relevance
    FROM raw_events re
    INNER JOIN event_classifications ec ON ec.raw_event_id = re.id
    WHERE re.company_id = ${id}
      AND ec.verdict != 'IRRELEVANT'
      AND ec.category IN ('press','fundraise','acquisition','launch','controversy','leadership')
      AND COALESCE(ec.relevance, 0) >= 0.5
    ORDER BY re.ts DESC
    LIMIT 12
  `);
  const press = pressResult as unknown as Array<{
    id: number; source: string; ts: Date; url: string | null; text: string | null;
    category: string | null; relevance: number | null;
  }>;

  // Funding rounds (newest first)
  const rounds = await db
    .select()
    .from(schema.fundingRounds)
    .where(eq(schema.fundingRounds.companyId, id))
    .orderBy(desc(schema.fundingRounds.announcedAt));

  // 14-day sparkline
  const sparkResult = await db.execute(sql`
    WITH series AS (SELECT generate_series(0, 13) AS d)
    SELECT s.d AS bucket, COUNT(re.id)::int AS n
    FROM series s
    LEFT JOIN raw_events re
      ON re.company_id = ${id}
      AND re.ts >= NOW() - (INTERVAL '1 day' * (s.d + 1))
      AND re.ts <  NOW() - (INTERVAL '1 day' * s.d)
    GROUP BY s.d
    ORDER BY s.d DESC
  `);
  const spark = (sparkResult as unknown as Array<{ bucket: number; n: number }>).map((r) => Number(r.n));

  const sourceCountsResult = await db.execute(sql`
    SELECT source, COUNT(*)::int AS n
    FROM raw_events
    WHERE company_id = ${id}
    GROUP BY source
    ORDER BY n DESC
  `);
  const sourceCounts = (sourceCountsResult as unknown as Array<{ source: string; n: number }>).map((r) => ({
    source: r.source,
    n: Number(r.n),
  }));

  const sourceLabel = SOURCE_LABEL[company.source ?? "yc"] ?? company.source ?? "yc";
  const heroBlurb = company.ogDescription ?? company.description;

  return (
    <>
      <p className="muted">
        <Link href="/companies">← all companies</Link>
        {company.batchId && (
          <>
            {" · "}
            <Link href={`/companies?batch=${company.batchId}`}>{company.batchId}</Link>
          </>
        )}
      </p>

      <div style={{ display: "flex", alignItems: "flex-start", gap: 18, marginTop: 4 }}>
        {company.ogImage && (
          /* eslint-disable @next/next/no-img-element */
          <img
            src={company.ogImage}
            alt=""
            width={88}
            height={88}
            style={{
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--bg-1)",
              objectFit: "cover",
              flex: "0 0 auto",
            }}
          />
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <h1 style={{ fontSize: 26, color: "var(--fg)", textTransform: "none", letterSpacing: "-0.02em" }}>
            {company.name}
          </h1>
          <p className="muted" style={{ marginTop: 2 }}>
            <span className={`badge source-${company.source ?? "yc"}`}>{sourceLabel}</span>
            {" · "}
            {company.status}
            {company.url && (
              <>
                {" · "}
                <a href={company.url} target="_blank" rel="noreferrer">{company.url.replace(/^https?:\/\//, "").replace(/\/$/, "")}</a>
              </>
            )}
            {company.twitterHandle && (
              <>
                {" · "}
                <a href={`https://x.com/${company.twitterHandle}`} target="_blank" rel="noreferrer">@{company.twitterHandle}</a>
              </>
            )}
            {company.githubRepo && (
              <>
                {" · "}
                <a href={`https://github.com/${company.githubRepo}`} target="_blank" rel="noreferrer">{company.githubRepo}</a>
              </>
            )}
          </p>
          {heroBlurb && <p style={{ maxWidth: 760, marginTop: 8, color: "var(--fg-2)" }}>{heroBlurb}</p>}
        </div>
      </div>

      <div className="grid-stat" style={{ marginTop: 18 }}>
        <div className="stat-cell">
          <div className="stat-label">Total raised</div>
          <div className="stat-value stat-accent">{fmtUsd(company.totalRaisedUsd)}</div>
          {company.lastRoundType && (
            <div className="muted-2" style={{ fontSize: 11, marginTop: 2 }}>
              last: {fmtRoundType(company.lastRoundType)}
            </div>
          )}
        </div>
        <div className="stat-cell">
          <div className="stat-label">Rounds</div>
          <div className="stat-value">{rounds.length}</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Markets</div>
          <div className="stat-value">{markets.length}</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Total events</div>
          <div className="stat-value">{spark.reduce((a, b) => a + b, 0) || events.length}</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">14-day signal</div>
          <div style={{ marginTop: 6 }}>
            <MicroBars values={spark} width={220} height={36} />
          </div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Discovered</div>
          <div style={{ fontSize: 14, marginTop: 6, color: "var(--fg-2)" }}>
            {company.discoveredAt
              ? new Date(company.discoveredAt).toISOString().slice(0, 10)
              : new Date(company.createdAt).toISOString().slice(0, 10)}
          </div>
          {company.discoveredUrl && (
            <a href={company.discoveredUrl} target="_blank" rel="noreferrer" className="muted-2" style={{ fontSize: 10 }}>
              source
            </a>
          )}
        </div>
      </div>

      {rounds.length > 0 && (
        <>
          <h2 style={{ marginTop: 24 }}>Funding history</h2>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Round</th>
                <th>Amount</th>
                <th>Valuation</th>
                <th>Lead</th>
                <th>Investors</th>
                <th>Source</th>
              </tr>
            </thead>
            <tbody>
              {rounds.map((r) => (
                <tr key={r.id}>
                  <td className="muted">{r.announcedAt ? new Date(r.announcedAt).toISOString().slice(0, 10) : "—"}</td>
                  <td><span className="badge">{fmtRoundType(r.roundType)}</span></td>
                  <td className="tabular accent-amber" style={{ fontWeight: 600 }}>{fmtUsd(r.amountUsd)}</td>
                  <td className="tabular muted">{fmtUsd(r.valuationUsd)}</td>
                  <td>{r.leadInvestor ?? <span className="muted-2">—</span>}</td>
                  <td className="muted" style={{ fontSize: 11 }}>
                    {r.investors && r.investors.length > 0 ? r.investors.slice(0, 4).join(", ") : "—"}
                  </td>
                  <td>
                    {r.sourceUrl ? (
                      <a href={r.sourceUrl} target="_blank" rel="noreferrer" className="muted">link</a>
                    ) : <span className="muted-2">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div className="grid-2" style={{ marginTop: 24 }}>
        <section>
          <h2>Press &amp; signal</h2>
          {press.length === 0 ? (
            <p className="muted">No press picked up yet.</p>
          ) : (
            <ul className="bare">
              {press.map((p) => (
                <li key={p.id} className="feed-item">
                  <div className="feed-meta">
                    <span className={`badge source-${p.source}`}>{p.source}</span>
                    {p.category && p.category !== "other" && (
                      <span className="muted-2" style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: 0.06 + "em" }}>
                        {p.category}
                      </span>
                    )}
                    <span className="muted-2 tabular">
                      {new Date(p.ts).toISOString().slice(0, 10)}
                    </span>
                  </div>
                  <div className="feed-text">
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noreferrer">{(p.text ?? p.url).slice(0, 200)}</a>
                    ) : (p.text ?? "").slice(0, 200)}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h2 style={{ marginTop: 24 }}>Markets</h2>
          {markets.length === 0 ? (
            <p className="muted">No markets on this company yet.</p>
          ) : (
            <table>
              <thead>
                <tr><th>Market</th><th>YES</th><th>Volume</th><th>Status</th></tr>
              </thead>
              <tbody>
                {markets.map((m) => {
                  const p = priceYes(m.qYes, m.qNo, m.bParam);
                  return (
                    <tr key={m.id}>
                      <td><Link href={`/markets/${m.id}`}>{m.title}</Link></td>
                      <td>
                        <span className="price-bar"><span style={{ width: `${(p * 100).toFixed(1)}%` }} /></span>{" "}
                        <span className="tabular">{fmtPct(p)}</span>
                      </td>
                      <td className="tabular">{m.volume.toFixed(0)}p</td>
                      <td><span className="badge">{m.status.replace("_", " ")}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          <h2 style={{ marginTop: 24 }}>By source</h2>
          {sourceCounts.length === 0 ? (
            <p className="muted">No events.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 4, maxWidth: 320 }}>
              {sourceCounts.map((s) => (
                <div key={s.source} style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span className={`badge source-${s.source}`}>{s.source}</span>
                  <span className="tabular muted">{s.n}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2><span className="live-dot" /> Live signal feed</h2>
          <LiveFeed
            initial={events.map((e) => ({
              id: e.id,
              source: e.source,
              ts: e.ts.toISOString(),
              url: e.url,
              text: e.text,
              score: e.score,
              companyId: e.company_id,
              companyName: company.name,
              relevance: e.relevance,
              category: e.category,
              verdict: e.verdict,
            }))}
            companyId={id}
            limit={50}
            showFilters
          />
        </section>
      </div>
    </>
  );
}
