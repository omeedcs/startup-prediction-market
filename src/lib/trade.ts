import { db, schema } from "@/db/client";
import { eq, sql } from "drizzle-orm";
import { quoteYes, quoteNo } from "@/lib/lmsr";

export type TradeRequest = {
  userId: string;
  marketId: string;
  side: "buy_yes" | "buy_no" | "sell_yes" | "sell_no";
  shares: number; // positive
};

export async function executeTrade(req: TradeRequest) {
  if (!Number.isFinite(req.shares) || req.shares <= 0) {
    throw new Error("shares must be a positive finite number");
  }

  return await db.transaction(async (tx) => {
    const [user] = await tx
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, req.userId))
      .for("update")
      .limit(1);
    if (!user) throw new Error("user not found");

    const [market] = await tx
      .select()
      .from(schema.markets)
      .where(eq(schema.markets.id, req.marketId))
      .for("update")
      .limit(1);
    if (!market) throw new Error("market not found");
    if (market.status !== "open") throw new Error(`market is ${market.status}, not open`);
    if (market.closesAt && market.closesAt.getTime() < Date.now()) {
      throw new Error("market has closed");
    }

    let cost: number;
    let priceYesBefore: number;
    let priceYesAfter: number;
    let qYesAfter = market.qYes;
    let qNoAfter = market.qNo;

    if (req.side === "buy_yes") {
      const q = quoteYes(market.qYes, market.qNo, market.bParam, req.shares);
      cost = q.cost;
      priceYesBefore = q.priceYesBefore;
      priceYesAfter = q.priceYesAfter;
      qYesAfter = q.qYesAfter;
      qNoAfter = q.qNoAfter;
    } else if (req.side === "buy_no") {
      const q = quoteNo(market.qYes, market.qNo, market.bParam, req.shares);
      cost = q.cost;
      priceYesBefore = q.priceYesBefore;
      priceYesAfter = q.priceYesAfter;
      qYesAfter = q.qYesAfter;
      qNoAfter = q.qNoAfter;
    } else if (req.side === "sell_yes") {
      const q = quoteYes(market.qYes, market.qNo, market.bParam, -req.shares);
      cost = q.cost;
      priceYesBefore = q.priceYesBefore;
      priceYesAfter = q.priceYesAfter;
      qYesAfter = q.qYesAfter;
      qNoAfter = q.qNoAfter;
    } else if (req.side === "sell_no") {
      const q = quoteNo(market.qYes, market.qNo, market.bParam, -req.shares);
      cost = q.cost;
      priceYesBefore = q.priceYesBefore;
      priceYesAfter = q.priceYesAfter;
      qYesAfter = q.qYesAfter;
      qNoAfter = q.qNoAfter;
    } else {
      throw new Error(`unknown side ${req.side as string}`);
    }

    // For buys cost > 0 (debit user); for sells cost < 0 (credit user).
    if (cost > user.balance + 1e-9) {
      throw new Error(`insufficient balance: need ${cost.toFixed(2)}, have ${user.balance.toFixed(2)}`);
    }

    // Find current position to validate sells.
    const [pos] = await tx
      .select()
      .from(schema.positions)
      .where(
        sql`${schema.positions.userId} = ${req.userId} AND ${schema.positions.marketId} = ${req.marketId}`,
      )
      .limit(1);

    const currYes = pos?.yesShares ?? 0;
    const currNo = pos?.noShares ?? 0;

    if (req.side === "sell_yes" && req.shares > currYes + 1e-9) {
      throw new Error(`cannot sell ${req.shares} YES shares, only own ${currYes}`);
    }
    if (req.side === "sell_no" && req.shares > currNo + 1e-9) {
      throw new Error(`cannot sell ${req.shares} NO shares, only own ${currNo}`);
    }

    // Update position.
    const newYes =
      req.side === "buy_yes" ? currYes + req.shares
      : req.side === "sell_yes" ? currYes - req.shares
      : currYes;
    const newNo =
      req.side === "buy_no" ? currNo + req.shares
      : req.side === "sell_no" ? currNo - req.shares
      : currNo;

    if (pos) {
      await tx
        .update(schema.positions)
        .set({ yesShares: newYes, noShares: newNo, updatedAt: new Date() })
        .where(eq(schema.positions.id, pos.id));
    } else {
      await tx.insert(schema.positions).values({
        userId: req.userId,
        marketId: req.marketId,
        yesShares: newYes,
        noShares: newNo,
      });
    }

    await tx
      .update(schema.users)
      .set({ balance: user.balance - cost })
      .where(eq(schema.users.id, req.userId));

    await tx
      .update(schema.markets)
      .set({
        qYes: qYesAfter,
        qNo: qNoAfter,
        volume: market.volume + Math.abs(cost),
      })
      .where(eq(schema.markets.id, req.marketId));

    const inserted = await tx
      .insert(schema.trades)
      .values({
        userId: req.userId,
        marketId: req.marketId,
        side: req.side,
        shares: req.shares,
        cost,
        priceYesBefore,
        priceYesAfter,
      })
      .returning();
    const trade = inserted[0];
    if (!trade) throw new Error("trade insert returned no row");

    return {
      trade,
      newBalance: user.balance - cost,
      newPosition: { yesShares: newYes, noShares: newNo },
      market: { qYes: qYesAfter, qNo: qNoAfter, priceYesAfter },
    };
  });
}
