import Link from "next/link";
import { notFound } from "next/navigation";
import { db, schema } from "@/db/client";
import { desc, eq, sql } from "drizzle-orm";
import { priceYes, priceNo } from "@/lib/lmsr";
import { fmtPct, fmtBal, fmtRel } from "@/lib/format";
import { getSessionUser } from "@/lib/auth";
import { TradePanel } from "./trade-panel";
import { CandlestickChart } from "@/components/candlestick-chart";
import { LiveFeed } from "@/components/live-feed";
import { LivePriceHeader } from "@/components/live-price-header";
import { StarButton } from "@/components/star-button";
import { and } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function MarketDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await getSessionUser();

  const [market] = await db
    .select({
      id: schema.markets.id,
      title: schema.markets.title,
      description: schema.markets.description,
      resolutionCriteria: schema.markets.resolutionCriteria,
      status: schema.markets.status,
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
      volume: schema.markets.volume,
      closesAt: schema.markets.closesAt,
      resolvedAt: schema.markets.resolvedAt,
      companyId: schema.markets.companyId,
      companyName: schema.companies.name,
      agentSummary: schema.markets.agentSummary,
      agentSummaryUpdatedAt: schema.markets.agentSummaryUpdatedAt,
      resolutionNote: schema.markets.resolutionNote,
      resolutionPayout: schema.markets.resolutionPayout,
      resolvedBy: schema.markets.resolvedBy,
    })
    .from(schema.markets)
    .leftJoin(schema.companies, eq(schema.markets.companyId, schema.companies.id))
    .where(eq(schema.markets.id, id))
    .limit(1);

  if (!market) return notFound();

  const recentTrades = await db
    .select({
      id: schema.trades.id,
      side: schema.trades.side,
      shares: schema.trades.shares,
      cost: schema.trades.cost,
      priceYesAfter: schema.trades.priceYesAfter,
      executedAt: schema.trades.executedAt,
      userId: schema.trades.userId,
      username: schema.users.username,
    })
    .from(schema.trades)
    .leftJoin(schema.users, eq(schema.trades.userId, schema.users.id))
    .where(eq(schema.trades.marketId, id))
    .orderBy(desc(schema.trades.executedAt))
    .limit(20);

  // Recent events for this company, gated by classifier relevance.
  type RecentEv = {
    id: number; source: string; ts: Date; url: string | null; text: string | null;
    score: number | null; companyId: string | null; companyName: string | null;
    relevance: number | null; category: string | null; verdict: string | null;
  };
  const recentEvents: RecentEv[] = market.companyId
    ? (await db.execute(sql`
        SELECT re.id, re.source, re.ts, re.url, re.text, re.score,
          re.company_id AS "companyId",
          c.name AS "companyName",
          ec.relevance, ec.category, ec.verdict
        FROM raw_events re
        LEFT JOIN companies c ON c.id = re.company_id
        LEFT JOIN event_classifications ec ON ec.raw_event_id = re.id
        WHERE re.company_id = ${market.companyId}
          AND (ec.id IS NULL OR (COALESCE(ec.relevance, 1.0) >= 0.5 AND ec.verdict != 'IRRELEVANT'))
        ORDER BY re.ts DESC
        LIMIT 20
      `)) as unknown as RecentEv[]
    : [];

  const myPosition = me
    ? await db
        .select()
        .from(schema.positions)
        .where(eq(schema.positions.userId, me.id))
        .limit(50)
        .then((rows) => rows.find((r) => r.marketId === id))
    : null;

  // Watchlist state for the star button
  const watching = me
    ? (await db
        .select({ id: schema.watchlist.id })
        .from(schema.watchlist)
        .where(and(
          eq(schema.watchlist.userId, me.id),
          eq(schema.watchlist.targetKind, "market"),
          eq(schema.watchlist.targetId, market.id),
        ))
        .limit(1)).length > 0
    : false;

  return (
    <>
      <p className="muted">
        <Link href="/markets">← all markets</Link>
        {market.companyId && (
          <>
            {" · "}
            <Link href={`/companies/${market.companyId}`}>{market.companyName ?? market.companyId}</Link>
          </>
        )}
      </p>

      <h1 style={{ fontSize: 22, color: "var(--fg)", textTransform: "none", letterSpacing: 0, display: "flex", alignItems: "center", gap: 8 }}>
        {me && <StarButton targetKind="market" targetId={market.id} initialWatching={watching} />}
        {market.title}
      </h1>

      {market.description && <p className="muted" style={{ maxWidth: 720 }}>{market.description}</p>}

      {market.agentSummary && (
        <div className="agent-summary">
          <div className="agent-summary-header">
            <span className="agent-summary-tag">AGENT</span>
            <span className="muted-2" style={{ fontSize: 10 }}>
              live narrative · updated {market.agentSummaryUpdatedAt ? fmtRel(market.agentSummaryUpdatedAt) : "—"}
            </span>
          </div>
          <p>{market.agentSummary}</p>
        </div>
      )}

      <LivePriceHeader
        marketId={market.id}
        initial={{
          qYes: market.qYes,
          qNo: market.qNo,
          bParam: market.bParam,
          volume: market.volume,
          status: market.status,
        }}
      />

      <h2 style={{ marginTop: 24 }}><span className="live-dot" /> Price chart — candles + volume + event overlay</h2>
      <CandlestickChart marketId={market.id} />

      <div className="grid-2" style={{ marginTop: 24 }}>
        <section>
          <h2>Trade</h2>
          {market.status !== "open" ? (
            <p className="muted">This market is <strong>{market.status.replace("_", " ")}</strong>. No more trading.</p>
          ) : !me ? (
            <p className="muted">
              <Link href="/login">Log in</Link> to place a trade. New users get 1000 play points.
            </p>
          ) : (
            <TradePanel
              marketId={market.id}
              qYes={market.qYes}
              qNo={market.qNo}
              bParam={market.bParam}
              balance={me.balance}
              myYes={myPosition?.yesShares ?? 0}
              myNo={myPosition?.noShares ?? 0}
            />
          )}

          <h2 style={{ marginTop: 24 }}>Resolution</h2>
          {market.status.startsWith("resolved") ? (
            <div style={{ border: "1px solid var(--border)", padding: 12, background: "var(--bg-2)" }}>
              <div className="muted-2" style={{ fontSize: 11, letterSpacing: 0.5 }}>RESOLVED</div>
              <div style={{ fontSize: 14, marginTop: 4 }}>
                <span className={`badge ${
                  market.status === "resolved_yes" ? "yes" :
                  market.status === "resolved_no" ? "no" : ""
                }`}>{market.status.replace("_", " ").toUpperCase()}</span>
                {market.resolvedAt && (
                  <span className="muted" style={{ marginLeft: 8, fontSize: 12 }}>
                    on {new Date(market.resolvedAt).toISOString().slice(0, 10)}
                  </span>
                )}
              </div>
              {market.resolutionNote && (
                <p style={{ marginTop: 8, fontSize: 13 }}>{market.resolutionNote}</p>
              )}
              {market.resolutionPayout != null && (
                <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                  Paid out {market.resolutionPayout.toFixed(0)}p across all positions.
                </p>
              )}
            </div>
          ) : (
            <p className="muted">{market.resolutionCriteria ?? "Resolved by spm operators when canonical evidence appears in the signal feed."}</p>
          )}
          <div className="kv">
            <span className="k">Closes</span>
            <span className="v">{market.closesAt ? new Date(market.closesAt).toISOString() : "no close"}</span>
          </div>

          <h2 style={{ marginTop: 24 }}>Recent trades</h2>
          {recentTrades.length === 0 ? (
            <p className="muted">No trades yet.</p>
          ) : (
            <table>
              <thead>
                <tr><th>When</th><th>Trader</th><th>Side</th><th>Shares</th><th>YES→</th></tr>
              </thead>
              <tbody>
                {recentTrades.map((t) => (
                  <tr key={t.id}>
                    <td className="muted">{fmtRel(t.executedAt)}</td>
                    <td>{t.username ?? t.userId.slice(0, 6)}</td>
                    <td>
                      <span className={`badge ${t.side.includes("yes") ? "yes" : "no"}`}>
                        {t.side.replace("_", " ")}
                      </span>
                    </td>
                    <td className="tabular">{t.shares.toFixed(1)}</td>
                    <td className="tabular">{fmtPct(t.priceYesAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section>
          <h2><span className="live-dot" /> Signal feed — {market.companyName ?? "this company"}</h2>
          {market.companyId ? (
            <LiveFeed
              initial={recentEvents.map((e) => ({ ...e, ts: e.ts.toISOString() }))}
              companyId={market.companyId}
              limit={20}
              showFilters
            />
          ) : (
            <p className="muted">No company link.</p>
          )}
        </section>
      </div>
    </>
  );
}
