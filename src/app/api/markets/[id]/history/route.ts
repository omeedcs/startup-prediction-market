import { NextResponse } from "next/server";
import { db, schema } from "@/db/client";
import { asc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const trades = await db
    .select({
      ts: schema.trades.executedAt,
      priceYes: schema.trades.priceYesAfter,
    })
    .from(schema.trades)
    .where(eq(schema.trades.marketId, id))
    .orderBy(asc(schema.trades.executedAt))
    .limit(2000);

  // Always include market open at 50% and current price at "now"
  const [m] = await db
    .select({ qYes: schema.markets.qYes, qNo: schema.markets.qNo, bParam: schema.markets.bParam, createdAt: schema.markets.createdAt })
    .from(schema.markets)
    .where(eq(schema.markets.id, id))
    .limit(1);

  const points: { ts: string; priceYes: number }[] = [];
  if (m) {
    points.push({ ts: m.createdAt.toISOString(), priceYes: 0.5 });
  }
  for (const t of trades) {
    points.push({ ts: t.ts.toISOString(), priceYes: t.priceYes });
  }
  return NextResponse.json({ points });
}
