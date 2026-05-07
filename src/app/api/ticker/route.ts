import { NextResponse } from "next/server";
import { db, schema } from "@/db/client";
import { desc, eq } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";

export const dynamic = "force-dynamic";

export async function GET() {
  const items: Array<{
    kind: "trade" | "event" | "market";
    label: string;
    detail: string;
    href: string;
    delta?: number;
    ts: string;
  }> = [];

  // Recent trades
  const trades = await db
    .select({
      id: schema.trades.id,
      side: schema.trades.side,
      shares: schema.trades.shares,
      priceYesAfter: schema.trades.priceYesAfter,
      priceYesBefore: schema.trades.priceYesBefore,
      executedAt: schema.trades.executedAt,
      marketId: schema.trades.marketId,
      title: schema.markets.title,
      username: schema.users.username,
    })
    .from(schema.trades)
    .innerJoin(schema.markets, eq(schema.trades.marketId, schema.markets.id))
    .innerJoin(schema.users, eq(schema.trades.userId, schema.users.id))
    .orderBy(desc(schema.trades.executedAt))
    .limit(20);

  for (const t of trades) {
    items.push({
      kind: "trade",
      label: `${t.username} ${t.side.replace("_", " ")} ${t.shares.toFixed(0)}`,
      detail: t.title,
      href: `/markets/${t.marketId}`,
      delta: (t.priceYesAfter - t.priceYesBefore) * 100,
      ts: t.executedAt.toISOString(),
    });
  }

  // Top open markets with current price
  const mkts = await db
    .select({
      id: schema.markets.id,
      title: schema.markets.title,
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
      companyName: schema.companies.name,
    })
    .from(schema.markets)
    .leftJoin(schema.companies, eq(schema.markets.companyId, schema.companies.id))
    .where(eq(schema.markets.status, "open"))
    .orderBy(desc(schema.markets.volume))
    .limit(10);

  for (const m of mkts) {
    const px = priceYes(m.qYes, m.qNo, m.bParam);
    items.push({
      kind: "market",
      label: m.companyName ?? "—",
      detail: `${(px * 100).toFixed(1)}% — ${m.title.slice(0, 60)}`,
      href: `/markets/${m.id}`,
      ts: new Date().toISOString(),
    });
  }

  // Recent events
  const events = await db
    .select({
      id: schema.rawEvents.id,
      source: schema.rawEvents.source,
      text: schema.rawEvents.text,
      ts: schema.rawEvents.ts,
      companyId: schema.rawEvents.companyId,
      companyName: schema.companies.name,
    })
    .from(schema.rawEvents)
    .leftJoin(schema.companies, eq(schema.rawEvents.companyId, schema.companies.id))
    .orderBy(desc(schema.rawEvents.ts))
    .limit(15);

  for (const e of events) {
    items.push({
      kind: "event",
      label: `${e.source.toUpperCase()} ${e.companyName ?? ""}`.trim(),
      detail: (e.text ?? "").slice(0, 80),
      href: e.companyId ? `/companies/${e.companyId}` : "/feed",
      ts: e.ts.toISOString(),
    });
  }

  // Sort by timestamp descending and trim
  items.sort((a, b) => b.ts.localeCompare(a.ts));
  return NextResponse.json({ items: items.slice(0, 30) });
}
