import { db, schema } from "@/db/client";
import { desc, eq, sql, gte } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { LiveStats } from "@/components/live-stats";
import { LiveMarkets } from "@/components/live-markets";
import { LiveFeed } from "@/components/live-feed";
import { TopMovers } from "@/components/top-movers";

export const dynamic = "force-dynamic";

async function loadInitial() {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [companies] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.companies)
    .where(eq(schema.companies.status, "active"));
  const [events] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.rawEvents);
  const [events1h] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.rawEvents)
    .where(gte(schema.rawEvents.ts, oneHourAgo));
  const [events24h] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.rawEvents)
    .where(gte(schema.rawEvents.ts, oneDayAgo));
  const [marketCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.markets)
    .where(eq(schema.markets.status, "open"));
  const [tradeCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.trades);
  const [trades24h] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.trades)
    .where(gte(schema.trades.executedAt, oneDayAgo));

  // Top markets
  const topMarkets = await db
    .select({
      id: schema.markets.id,
      title: schema.markets.title,
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
      volume: schema.markets.volume,
      companyId: schema.markets.companyId,
      companyName: schema.companies.name,
    })
    .from(schema.markets)
    .leftJoin(schema.companies, eq(schema.markets.companyId, schema.companies.id))
    .where(eq(schema.markets.status, "open"))
    .orderBy(desc(schema.markets.volume))
    .limit(10);

  const topMarketsLive = topMarkets.map((m) => ({
    id: m.id,
    title: m.title,
    companyId: m.companyId,
    companyName: m.companyName,
    priceYes: priceYes(m.qYes, m.qNo, m.bParam),
    priceYesDelta24h: 0,
    volume: m.volume,
    volume24h: 0,
    history: [] as number[],
  }));

  const recentEvents = await db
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
    .orderBy(desc(schema.rawEvents.ts))
    .limit(30);

  return {
    stats: {
      companies: companies?.count ?? 0,
      events: events?.count ?? 0,
      events1h: events1h?.count ?? 0,
      events24h: events24h?.count ?? 0,
      markets: marketCount?.count ?? 0,
      trades: tradeCount?.count ?? 0,
      trades24h: trades24h?.count ?? 0,
    },
    topMarkets: topMarketsLive,
    recentEvents: recentEvents.map((e) => ({
      ...e,
      ts: e.ts.toISOString(),
    })),
  };
}

export default async function Page() {
  const initial = await loadInitial();
  return (
    <>
      <h1>Prediction Markets for the Startup Universe</h1>
      <p className="muted">
        Live signal pipeline. Play money v0. Ranked by trending velocity, priced from real signal.
      </p>

      <section style={{ marginTop: 14 }}>
        <LiveStats initial={initial.stats} />
      </section>

      <div className="grid-2" style={{ marginTop: 24 }}>
        <section>
          <h2><span className="live-dot" /> Top markets — live prices</h2>
          <LiveMarkets initial={initial.topMarkets} />
        </section>

        <section>
          <h2><span className="live-dot" /> Top movers — last 24h</h2>
          <TopMovers initial={[]} />
        </section>
      </div>

      <section style={{ marginTop: 24 }}>
        <h2><span className="live-dot" /> Live feed — all sources</h2>
        <LiveFeed initial={initial.recentEvents} limit={30} />
      </section>
    </>
  );
}
