import { NextResponse } from "next/server";
import { db, schema } from "@/db/client";
import { asc, eq, desc } from "drizzle-orm";

export const dynamic = "force-dynamic";

type Candle = {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  trades: number;
};

const TIMEFRAME_SECONDS: Record<string, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
  "4h": 14400,
  "1d": 86400,
  "1w": 604800,
};

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  const tf = url.searchParams.get("tf") ?? "1h";
  const seconds = TIMEFRAME_SECONDS[tf] ?? 3600;

  const trades = await db
    .select({
      ts: schema.trades.executedAt,
      priceYes: schema.trades.priceYesAfter,
      priceYesBefore: schema.trades.priceYesBefore,
      cost: schema.trades.cost,
    })
    .from(schema.trades)
    .where(eq(schema.trades.marketId, id))
    .orderBy(asc(schema.trades.executedAt));

  if (trades.length === 0) {
    // Get market created_at as the floor; return one flat 50% candle so the chart isn't empty
    const [m] = await db
      .select({ createdAt: schema.markets.createdAt })
      .from(schema.markets)
      .where(eq(schema.markets.id, id))
      .limit(1);
    const ts = m ? m.createdAt.toISOString() : new Date().toISOString();
    return NextResponse.json({
      timeframe: tf,
      candles: [{ t: ts, o: 0.5, h: 0.5, l: 0.5, c: 0.5, v: 0, trades: 0 }] satisfies Candle[],
      events: [],
    });
  }

  // Bucket trades by floor(ts / seconds)
  const buckets = new Map<number, { o: number; h: number; l: number; c: number; v: number; n: number }>();
  for (const t of trades) {
    const epoch = Math.floor(t.ts.getTime() / 1000);
    const bucket = Math.floor(epoch / seconds) * seconds;
    const px = t.priceYes;
    let bag = buckets.get(bucket);
    if (!bag) {
      bag = { o: t.priceYesBefore, h: px, l: px, c: px, v: 0, n: 0 };
      buckets.set(bucket, bag);
    }
    if (px > bag.h) bag.h = px;
    if (px < bag.l) bag.l = px;
    bag.c = px;
    bag.v += Math.abs(t.cost);
    bag.n += 1;
  }
  const candles: Candle[] = Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([epoch, bag]) => ({
      t: new Date(epoch * 1000).toISOString(),
      o: bag.o,
      h: bag.h,
      l: bag.l,
      c: bag.c,
      v: bag.v,
      trades: bag.n,
    }));

  // Pull recent events (max 100) for overlay markers
  const [marketRow] = await db
    .select({ companyId: schema.markets.companyId })
    .from(schema.markets)
    .where(eq(schema.markets.id, id))
    .limit(1);

  let events: Array<{ id: number; ts: string; source: string; text: string | null; url: string | null }> = [];
  if (marketRow?.companyId) {
    const ev = await db
      .select({
        id: schema.rawEvents.id,
        ts: schema.rawEvents.ts,
        source: schema.rawEvents.source,
        text: schema.rawEvents.text,
        url: schema.rawEvents.url,
      })
      .from(schema.rawEvents)
      .where(eq(schema.rawEvents.companyId, marketRow.companyId))
      .orderBy(desc(schema.rawEvents.ts))
      .limit(100);
    events = ev.map((e) => ({ id: e.id, ts: e.ts.toISOString(), source: e.source, text: e.text, url: e.url }));
  }

  return NextResponse.json({ timeframe: tf, candles, events });
}
