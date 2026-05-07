import { db, schema } from "@/db/client";
import { and, eq, isNull, sql } from "drizzle-orm";

/**
 * Resolve a market and pay out positions, limit orders, and shorts atomically.
 *
 * Payout convention:
 *   - YES wins:    yes_share = 1.0p,  no_share = 0p
 *   - NO wins:     yes_share = 0p,    no_share = 1.0p
 *   - INVALID:     yes_share = 0.5p,  no_share = 0.5p   (LMSR par; refund both sides)
 *
 * For shorts: a short position means the user borrowed shares of `side`,
 * sold them for `proceeds`. To close at resolution we charge them
 *   sharesBorrowed * payout(side) + accruedInterest
 * from their balance. (No "margin call" — balance can go negative;
 * we don't enforce in v0.)
 *
 * For open limit/stop orders on the market: cancel them.
 *
 * For trade-history audit, we insert one synthetic `trade` row per non-zero
 * position payout with side `sell_yes` or `sell_no` and cost = -payout (a credit).
 */

export type ResolveOutcome = "yes" | "no" | "invalid";

export type ResolveRequest = {
  marketId: string;
  outcome: ResolveOutcome;
  resolvedByUserId: string;
  note?: string;
};

export type ResolveSummary = {
  marketId: string;
  outcome: ResolveOutcome;
  status: "resolved_yes" | "resolved_no" | "resolved_invalid";
  positionsPaid: number;
  totalPayoutPoints: number;
  limitOrdersCancelled: number;
  shortsClosed: number;
  shortsCharged: number;
};

const STATUS_MAP = {
  yes: "resolved_yes",
  no: "resolved_no",
  invalid: "resolved_invalid",
} as const;

function payoutPerShare(outcome: ResolveOutcome): { yes: number; no: number } {
  if (outcome === "yes") return { yes: 1.0, no: 0 };
  if (outcome === "no") return { yes: 0, no: 1.0 };
  return { yes: 0.5, no: 0.5 };
}

export async function executeResolve(req: ResolveRequest): Promise<ResolveSummary> {
  if (!req.marketId) throw new Error("marketId required");
  if (!["yes", "no", "invalid"].includes(req.outcome)) {
    throw new Error(`invalid outcome: ${req.outcome}`);
  }
  if (!req.resolvedByUserId) throw new Error("resolvedByUserId required");

  const newStatus = STATUS_MAP[req.outcome];
  const { yes: payYes, no: payNo } = payoutPerShare(req.outcome);

  return await db.transaction(async (tx) => {
    const [market] = await tx
      .select()
      .from(schema.markets)
      .where(eq(schema.markets.id, req.marketId))
      .for("update")
      .limit(1);
    if (!market) throw new Error("market not found");
    if (market.status !== "open" && market.status !== "closed") {
      throw new Error(`market is ${market.status}; already resolved`);
    }

    // 1. Pay out positions
    const positions = await tx
      .select()
      .from(schema.positions)
      .where(eq(schema.positions.marketId, req.marketId))
      .for("update");

    let positionsPaid = 0;
    let totalPayoutPoints = 0;
    const now = new Date();

    for (const pos of positions) {
      const yesPayout = pos.yesShares * payYes;
      const noPayout = pos.noShares * payNo;
      const total = yesPayout + noPayout;
      if (total <= 0 && pos.yesShares === 0 && pos.noShares === 0) continue;

      if (total > 0) {
        await tx
          .update(schema.users)
          .set({ balance: sql`${schema.users.balance} + ${total}` })
          .where(eq(schema.users.id, pos.userId));
        positionsPaid += 1;
        totalPayoutPoints += total;

        // Audit row: encode payout as a sell with negative cost (credit)
        if (yesPayout > 0) {
          await tx.insert(schema.trades).values({
            userId: pos.userId,
            marketId: req.marketId,
            side: "sell_yes",
            shares: pos.yesShares,
            cost: -yesPayout,
            priceYesBefore: payYes,
            priceYesAfter: payYes,
            executedAt: now,
          });
        }
        if (noPayout > 0) {
          await tx.insert(schema.trades).values({
            userId: pos.userId,
            marketId: req.marketId,
            side: "sell_no",
            shares: pos.noShares,
            cost: -noPayout,
            priceYesBefore: payYes,
            priceYesAfter: payYes,
            executedAt: now,
          });
        }
      }

      // Zero out the position regardless
      await tx
        .update(schema.positions)
        .set({ yesShares: 0, noShares: 0, updatedAt: now })
        .where(eq(schema.positions.id, pos.id));
    }

    // 2. Cancel open limit / stop orders
    const cancelled = await tx
      .update(schema.limitOrders)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(schema.limitOrders.marketId, req.marketId),
          eq(schema.limitOrders.status, "open"),
        ),
      )
      .returning({ id: schema.limitOrders.id });

    // 3. Close open shorts: charge user `sharesBorrowed * payout(side) + accruedInterest`
    const openShorts = await tx
      .select()
      .from(schema.shareBorrows)
      .where(
        and(
          eq(schema.shareBorrows.marketId, req.marketId),
          isNull(schema.shareBorrows.closedAt),
        ),
      )
      .for("update");

    let shortsCharged = 0;
    for (const s of openShorts) {
      const sidePayout = s.side === "yes" ? payYes : payNo;
      const cost = s.sharesBorrowed * sidePayout + s.accruedInterest;

      await tx
        .update(schema.users)
        .set({ balance: sql`${schema.users.balance} - ${cost}` })
        .where(eq(schema.users.id, s.userId));

      await tx
        .update(schema.shareBorrows)
        .set({
          sharesRepaid: s.sharesBorrowed,
          closedAt: now,
        })
        .where(eq(schema.shareBorrows.id, s.id));

      shortsCharged += cost;
    }

    // 4. Mark market resolved
    await tx
      .update(schema.markets)
      .set({
        status: newStatus,
        resolvedAt: now,
        resolvedBy: req.resolvedByUserId,
        resolutionNote: req.note ?? null,
        resolutionPayout: totalPayoutPoints,
      })
      .where(eq(schema.markets.id, req.marketId));

    return {
      marketId: req.marketId,
      outcome: req.outcome,
      status: newStatus,
      positionsPaid,
      totalPayoutPoints,
      limitOrdersCancelled: cancelled.length,
      shortsClosed: openShorts.length,
      shortsCharged,
    };
  });
}
