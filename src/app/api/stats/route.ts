import { NextResponse } from "next/server";
import { db, schema } from "@/db/client";
import { eq, sql, gte } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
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
  const [markets] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.markets)
    .where(eq(schema.markets.status, "open"));
  const [trades] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.trades);
  const [trades24h] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.trades)
    .where(gte(schema.trades.executedAt, oneDayAgo));

  return NextResponse.json({
    companies: companies?.count ?? 0,
    events: events?.count ?? 0,
    events1h: events1h?.count ?? 0,
    events24h: events24h?.count ?? 0,
    markets: markets?.count ?? 0,
    trades: trades?.count ?? 0,
    trades24h: trades24h?.count ?? 0,
  });
}
