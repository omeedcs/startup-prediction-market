import { db, schema } from "@/db/client";
import { desc, eq, asc, and, gte } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { TrendingTable } from "./trending-table";

export const dynamic = "force-dynamic";

export default async function TrendingPage() {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const top = await db
    .select({
      id: schema.markets.id,
      title: schema.markets.title,
      category: schema.markets.category,
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
      volume: schema.markets.volume,
      trendingScore: schema.markets.trendingScore,
      autoGenSource: schema.markets.autoGenSource,
      companyId: schema.markets.companyId,
      companyName: schema.companies.name,
      batchId: schema.companies.batchId,
    })
    .from(schema.markets)
    .leftJoin(schema.companies, eq(schema.markets.companyId, schema.companies.id))
    .where(eq(schema.markets.status, "open"))
    .orderBy(desc(schema.markets.trendingScore))
    .limit(40);

  const initial = [];
  for (const m of top) {
    const recent = await db
      .select({ priceYes: schema.trades.priceYesAfter })
      .from(schema.trades)
      .where(eq(schema.trades.marketId, m.id))
      .orderBy(desc(schema.trades.executedAt))
      .limit(30);
    const yesterday = await db
      .select({ priceYes: schema.trades.priceYesAfter })
      .from(schema.trades)
      .where(and(eq(schema.trades.marketId, m.id), gte(schema.trades.executedAt, oneDayAgo)))
      .orderBy(asc(schema.trades.executedAt))
      .limit(1);
    const px = priceYes(m.qYes, m.qNo, m.bParam);
    const px24 = yesterday[0]?.priceYes ?? px;
    initial.push({
      id: m.id,
      title: m.title,
      category: m.category,
      autoGenSource: m.autoGenSource,
      companyId: m.companyId,
      companyName: m.companyName,
      batchId: m.batchId,
      priceYes: px,
      priceYesDelta24h: px - px24,
      volume: m.volume,
      trendingScore: m.trendingScore,
      history: recent.map((r) => r.priceYes).reverse(),
    });
  }

  return (
    <>
      <h1>Trending</h1>
      <p className="muted">
        Ranked by a composite score: 1h volume velocity (30%), price volatility (20%), event surge (25%),
        trader diversity (10%), and 24h social score (15%). Recomputed every 5 minutes.
      </p>
      <TrendingTable initial={initial} />
    </>
  );
}
