import { NextResponse } from "next/server";
import { db, schema } from "@/db/client";
import { desc, eq, and, sql, gte, asc } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";

export const dynamic = "force-dynamic";

export async function GET() {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const markets = await db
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
    .limit(15);

  const result = [];
  for (const m of markets) {
    // 24h volume
    const [vol24] = await db
      .select({ sum: sql<number>`COALESCE(SUM(ABS(${schema.trades.cost})), 0)` })
      .from(schema.trades)
      .where(and(eq(schema.trades.marketId, m.id), gte(schema.trades.executedAt, oneDayAgo)));

    // Earliest trade in last 24h, for the delta
    const yesterday = await db
      .select({ priceYes: schema.trades.priceYesAfter })
      .from(schema.trades)
      .where(and(eq(schema.trades.marketId, m.id), gte(schema.trades.executedAt, oneDayAgo)))
      .orderBy(asc(schema.trades.executedAt))
      .limit(1);

    // 30 sample points for sparkline
    const recent = await db
      .select({ priceYes: schema.trades.priceYesAfter })
      .from(schema.trades)
      .where(eq(schema.trades.marketId, m.id))
      .orderBy(desc(schema.trades.executedAt))
      .limit(30);

    const px = priceYes(m.qYes, m.qNo, m.bParam);
    const px24 = yesterday[0]?.priceYes ?? 0.5;

    result.push({
      id: m.id,
      title: m.title,
      companyId: m.companyId,
      companyName: m.companyName,
      priceYes: px,
      priceYesDelta24h: px - px24,
      volume: m.volume,
      volume24h: Number(vol24?.sum ?? 0),
      history: recent.map((r) => r.priceYes).reverse(),
    });
  }

  return NextResponse.json({ markets: result });
}
