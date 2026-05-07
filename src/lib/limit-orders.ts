import { db, schema } from "@/db/client";
import { and, eq, lt, gt, sql } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { executeTrade } from "@/lib/trade";

/**
 * Limit / stop / take-profit order engine.
 *
 *   - LIMIT_BUY:  fire when price <= trigger  (buy when it drops to X)
 *   - LIMIT_SELL: fire when price >= trigger  (sell when it rises to X)
 *   - STOP_LOSS:  fire when price <= trigger  (cap losses for a YES bet)
 *   - TAKE_PROFIT: fire when price >= trigger (lock in gains)
 *
 * Stops are basically asymmetric limits. The engine treats them
 * identically except in user copy.
 *
 * Run on a fast cron (every minute). Cheap when no orders are pending.
 */

export type CreateOrder = {
  userId: string;
  marketId: string;
  orderType: "limit_buy" | "limit_sell" | "stop_loss" | "take_profit";
  side: "buy_yes" | "buy_no" | "sell_yes" | "sell_no";
  shares: number;
  triggerPrice: number; // 0..1, expressed as a YES probability
  expiresInDays?: number;
};

export async function createOrder(req: CreateOrder) {
  if (!Number.isFinite(req.shares) || req.shares <= 0) throw new Error("shares must be positive");
  if (!Number.isFinite(req.triggerPrice) || req.triggerPrice < 0 || req.triggerPrice > 1) {
    throw new Error("trigger_price must be in [0,1]");
  }
  const expiresAt = req.expiresInDays
    ? new Date(Date.now() + req.expiresInDays * 24 * 60 * 60 * 1000)
    : null;
  const [order] = await db
    .insert(schema.limitOrders)
    .values({
      userId: req.userId,
      marketId: req.marketId,
      orderType: req.orderType,
      side: req.side,
      shares: req.shares,
      triggerPrice: req.triggerPrice,
      expiresAt,
    })
    .returning();
  return order;
}

export async function cancelOrder(opts: { userId: string; orderId: number }) {
  const [order] = await db
    .select()
    .from(schema.limitOrders)
    .where(and(eq(schema.limitOrders.id, opts.orderId), eq(schema.limitOrders.userId, opts.userId)))
    .limit(1);
  if (!order) throw new Error("order not found");
  if (order.status !== "open") throw new Error(`order is ${order.status}`);
  await db
    .update(schema.limitOrders)
    .set({ status: "cancelled" })
    .where(eq(schema.limitOrders.id, opts.orderId));
  return { ok: true };
}

export async function listOpenOrders(userId: string) {
  return await db
    .select()
    .from(schema.limitOrders)
    .where(and(eq(schema.limitOrders.userId, userId), eq(schema.limitOrders.status, "open")));
}

export type LimitEngineSummary = {
  scanned: number;
  filled: number;
  expired: number;
  errors: number;
  durationMs: number;
};

/** Iterate every open limit order, fire if its trigger condition holds, mark filled. */
export async function processLimitOrders(): Promise<LimitEngineSummary> {
  const start = Date.now();
  const open = await db
    .select()
    .from(schema.limitOrders)
    .where(eq(schema.limitOrders.status, "open"));

  let filled = 0;
  let expired = 0;
  let errors = 0;

  for (const ord of open) {
    // Expiry check first
    if (ord.expiresAt && ord.expiresAt.getTime() < Date.now()) {
      await db
        .update(schema.limitOrders)
        .set({ status: "expired" })
        .where(eq(schema.limitOrders.id, ord.id));
      expired += 1;
      continue;
    }

    const [m] = await db
      .select({ qYes: schema.markets.qYes, qNo: schema.markets.qNo, bParam: schema.markets.bParam, status: schema.markets.status })
      .from(schema.markets)
      .where(eq(schema.markets.id, ord.marketId))
      .limit(1);
    if (!m || m.status !== "open") continue;

    const px = priceYes(m.qYes, m.qNo, m.bParam);
    const trip =
      ord.orderType === "limit_buy" || ord.orderType === "stop_loss"
        ? px <= ord.triggerPrice
        : px >= ord.triggerPrice;
    if (!trip) continue;

    try {
      const tradeRes = await executeTrade({
        userId: ord.userId,
        marketId: ord.marketId,
        side: ord.side,
        shares: ord.shares,
      });
      await db
        .update(schema.limitOrders)
        .set({
          status: "filled",
          filledAt: new Date(),
          filledTradeId: tradeRes.trade?.id ?? null,
        })
        .where(eq(schema.limitOrders.id, ord.id));
      filled += 1;
    } catch {
      errors += 1;
    }
  }

  return { scanned: open.length, filled, expired, errors, durationMs: Date.now() - start };
}
