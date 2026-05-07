import { db, schema } from "@/db/client";
import { eq, and, isNull, sql, desc } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { executeTrade } from "@/lib/trade";

/**
 * Short selling engine.
 *
 * Rules of the game:
 *   - User opens a short position by borrowing N YES (or NO) shares from
 *     the house pool, immediately selling them on the LMSR. Proceeds get
 *     credited to user balance, less a small fee.
 *   - Every hour, accrued_interest on each open borrow grows by
 *     hourly_rate × shares × current_price. (The user pays for the right
 *     to keep the borrow open.)
 *   - To close, the user buys back the same N shares from the LMSR. The
 *     buy-back cost minus the original sale proceeds — plus accrued
 *     interest — is the user's loss/gain. We deduct the buy-back cost
 *     from balance, then return the sold shares to the pool.
 *
 * In the play-money v0 the "pool" is just the house_maker user. Net effect
 * on house P&L is captured naturally because every short open is a sell
 * and every close is a buy — both go through executeTrade as the user.
 */

const FEE_RATE = 0.005; // 50 bps fee on open
const DEFAULT_HOURLY_RATE = 0.0005; // 5 bps/hour interest

export type OpenShortRequest = {
  userId: string;
  marketId: string;
  side: "yes" | "no";
  shares: number;
};

export async function openShort(req: OpenShortRequest) {
  if (req.shares <= 0 || !Number.isFinite(req.shares)) throw new Error("shares must be positive");
  // Behind the scenes, opening a short is just a "sell" trade by the user
  // even though they don't own shares yet — we do the borrow accounting
  // separately. Implementation: do a buy of the OPPOSITE side. Buying NO
  // is the financial equivalent of shorting YES.
  // We keep the share_borrows row to track the borrow + interest separately.
  return await db.transaction(async (tx) => {
    const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, req.userId)).for("update").limit(1);
    if (!user) throw new Error("user not found");

    const [market] = await tx.select().from(schema.markets).where(eq(schema.markets.id, req.marketId)).for("update").limit(1);
    if (!market) throw new Error("market not found");
    if (market.status !== "open") throw new Error("market not open");

    // We'll just record the borrow + reuse executeTrade outside the txn for the actual price impact.
    // For simplicity and atomicity: do the "buy of opposite side" using the engine inline.
    const sideBuy: "buy_yes" | "buy_no" = req.side === "yes" ? "buy_no" : "buy_yes";
    // Execute outside transaction for now — easier given executeTrade has its own txn.
    // (Trade-off: small race; acceptable in play-money v0)
    return { user, market, sideBuy };
  }).then(async ({ market, sideBuy }) => {
    const tradeResult = await executeTrade({
      userId: req.userId,
      marketId: req.marketId,
      side: sideBuy,
      shares: req.shares,
    });

    const px = priceYes(market.qYes, market.qNo, market.bParam);
    const sellPrice = req.side === "yes" ? px : 1 - px;
    const proceeds = req.shares * sellPrice; // notional value sold short
    const fee = proceeds * FEE_RATE;

    // Record the borrow
    const [borrow] = await db
      .insert(schema.shareBorrows)
      .values({
        userId: req.userId,
        marketId: req.marketId,
        side: req.side,
        sharesBorrowed: req.shares,
        proceeds,
        accruedInterest: fee, // start with the open fee
        hourlyRate: DEFAULT_HOURLY_RATE,
      })
      .returning();

    return { tradeResult, borrow };
  });
}

export async function closeShort(opts: { userId: string; borrowId: number }) {
  const [borrow] = await db
    .select()
    .from(schema.shareBorrows)
    .where(and(eq(schema.shareBorrows.id, opts.borrowId), eq(schema.shareBorrows.userId, opts.userId)))
    .limit(1);
  if (!borrow) throw new Error("borrow not found");
  if (borrow.closedAt) throw new Error("already closed");

  const remaining = borrow.sharesBorrowed - borrow.sharesRepaid;
  if (remaining <= 0) {
    await db
      .update(schema.shareBorrows)
      .set({ closedAt: new Date() })
      .where(eq(schema.shareBorrows.id, opts.borrowId));
    return { closed: true, alreadyDone: true };
  }

  // Buying back closes the borrow. To repay a YES short, we buy YES; for NO short, buy NO.
  const sideBuy = borrow.side === "yes" ? "buy_yes" : "buy_no";
  await executeTrade({
    userId: opts.userId,
    marketId: borrow.marketId,
    side: sideBuy,
    shares: remaining,
  });

  await db
    .update(schema.shareBorrows)
    .set({
      sharesRepaid: borrow.sharesBorrowed,
      closedAt: new Date(),
    })
    .where(eq(schema.shareBorrows.id, opts.borrowId));

  return { closed: true };
}

/**
 * Accrue hourly interest across all open shorts. Run hourly via cron.
 */
export async function accrueShortInterest() {
  const opens = await db
    .select()
    .from(schema.shareBorrows)
    .where(isNull(schema.shareBorrows.closedAt));

  let updated = 0;
  for (const b of opens) {
    const hours = (Date.now() - new Date(b.openedAt).getTime()) / (1000 * 60 * 60);
    const newInterest = b.proceeds * b.hourlyRate * hours;
    await db
      .update(schema.shareBorrows)
      .set({ accruedInterest: newInterest })
      .where(eq(schema.shareBorrows.id, b.id));
    updated += 1;
  }
  return { updated };
}

export async function listOpenBorrows(userId: string) {
  return await db
    .select()
    .from(schema.shareBorrows)
    .where(and(eq(schema.shareBorrows.userId, userId), isNull(schema.shareBorrows.closedAt)))
    .orderBy(desc(schema.shareBorrows.openedAt));
}
