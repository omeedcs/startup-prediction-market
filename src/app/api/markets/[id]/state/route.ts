import { NextResponse } from "next/server";
import { db, schema } from "@/db/client";
import { eq, and } from "drizzle-orm";
import { getSessionUserId } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const [m] = await db
    .select({ qYes: schema.markets.qYes, qNo: schema.markets.qNo, status: schema.markets.status, volume: schema.markets.volume })
    .from(schema.markets)
    .where(eq(schema.markets.id, id))
    .limit(1);
  if (!m) return NextResponse.json({ error: "not found" }, { status: 404 });

  const userId = await getSessionUserId();
  let balance: number | undefined;
  let myYes: number | undefined;
  let myNo: number | undefined;
  if (userId) {
    const [u] = await db.select({ balance: schema.users.balance }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
    if (u) balance = u.balance;
    const [pos] = await db
      .select()
      .from(schema.positions)
      .where(and(eq(schema.positions.userId, userId), eq(schema.positions.marketId, id)))
      .limit(1);
    myYes = pos?.yesShares ?? 0;
    myNo = pos?.noShares ?? 0;
  }
  return NextResponse.json({ qYes: m.qYes, qNo: m.qNo, status: m.status, volume: m.volume, balance, myYes, myNo });
}
