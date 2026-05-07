import { db, schema } from "@/db/client";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";

/**
 * Test fixtures: create+cleanup users/markets with unique IDs so tests
 * never collide with each other or seed data. Each call gets a unique
 * `tag` (8 hex chars) to namespace IDs.
 */

export function uniqueTag(): string {
  return randomBytes(4).toString("hex");
}

export async function makeUser(tag: string, opts?: { balance?: number }): Promise<{ id: string; username: string }> {
  const id = `t-${tag}`;
  const username = `t_${tag}`;
  await db.insert(schema.users).values({
    id,
    username,
    balance: opts?.balance ?? 1000,
  });
  return { id, username };
}

export async function makeMarket(tag: string, opts?: {
  bParam?: number; status?: "open" | "closed" | "resolved_yes" | "resolved_no" | "resolved_invalid";
}): Promise<{ id: string }> {
  const id = `m-${tag}`;
  await db.insert(schema.markets).values({
    id,
    title: `test market ${tag}`,
    status: opts?.status ?? "open",
    bParam: opts?.bParam ?? 100,
    qYes: 0,
    qNo: 0,
    volume: 0,
  });
  return { id };
}

export async function cleanupUser(id: string): Promise<void> {
  // Trades, positions, watchlist, share_borrows, limit_orders cascade off user/market
  await db.delete(schema.trades).where(eq(schema.trades.userId, id));
  await db.delete(schema.positions).where(eq(schema.positions.userId, id));
  await db.delete(schema.watchlist).where(eq(schema.watchlist.userId, id));
  await db.delete(schema.shareBorrows).where(eq(schema.shareBorrows.userId, id));
  await db.delete(schema.limitOrders).where(eq(schema.limitOrders.userId, id));
  await db.delete(schema.users).where(eq(schema.users.id, id));
}

export async function cleanupMarket(id: string): Promise<void> {
  await db.delete(schema.trades).where(eq(schema.trades.marketId, id));
  await db.delete(schema.positions).where(eq(schema.positions.marketId, id));
  await db.delete(schema.shareBorrows).where(eq(schema.shareBorrows.marketId, id));
  await db.delete(schema.limitOrders).where(eq(schema.limitOrders.marketId, id));
  await db.delete(schema.markets).where(eq(schema.markets.id, id));
}

export async function getUserBalance(id: string): Promise<number> {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
  return u?.balance ?? 0;
}

export async function getPosition(userId: string, marketId: string): Promise<{ yesShares: number; noShares: number } | null> {
  const [p] = await db
    .select()
    .from(schema.positions)
    .where(eq(schema.positions.userId, userId))
    .limit(50)
    .then((rows) => rows.filter((r) => r.marketId === marketId));
  return p ? { yesShares: p.yesShares, noShares: p.noShares } : null;
}
