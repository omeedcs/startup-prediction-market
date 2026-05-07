import { describe, expect, it, afterEach } from "vitest";
import { executeTrade } from "@/lib/trade";
import { executeResolve } from "@/lib/resolve";
import { db, schema } from "@/db/client";
import { eq, and } from "drizzle-orm";
import {
  uniqueTag, makeUser, makeMarket, cleanupUser, cleanupMarket,
  getUserBalance,
} from "./_helpers";

describe("executeResolve", () => {
  const created: { users: string[]; markets: string[] } = { users: [], markets: [] };

  afterEach(async () => {
    // Markets first — they reference users via resolved_by FK
    for (const m of created.markets) await cleanupMarket(m);
    for (const u of created.users) await cleanupUser(u);
    created.users = [];
    created.markets = [];
  });

  it("YES outcome pays 1.0p × yesShares to YES holders, 0 to NO holders", async () => {
    const tag = uniqueTag();
    const yesU = await makeUser(`${tag}y`, { balance: 1000 });
    const noU = await makeUser(`${tag}n`, { balance: 1000 });
    const admin = await makeUser(`${tag}a`);
    const m = await makeMarket(tag);
    created.users.push(yesU.id, noU.id, admin.id);
    created.markets.push(m.id);

    await executeTrade({ userId: yesU.id, marketId: m.id, side: "buy_yes", shares: 30 });
    await executeTrade({ userId: noU.id, marketId: m.id, side: "buy_no", shares: 30 });

    const yesBefore = await getUserBalance(yesU.id);
    const noBefore = await getUserBalance(noU.id);

    const result = await executeResolve({
      marketId: m.id, outcome: "yes", resolvedByUserId: admin.id, note: "test",
    });

    expect(result.status).toBe("resolved_yes");
    expect(result.positionsPaid).toBe(1);
    expect(result.totalPayoutPoints).toBeCloseTo(30, 6); // 30 YES shares × 1.0p

    const yesAfter = await getUserBalance(yesU.id);
    const noAfter = await getUserBalance(noU.id);
    expect(yesAfter).toBeCloseTo(yesBefore + 30, 6);
    expect(noAfter).toBe(noBefore); // NO holder gets nothing
  });

  it("NO outcome pays NO holders only", async () => {
    const tag = uniqueTag();
    const yesU = await makeUser(`${tag}y`);
    const noU = await makeUser(`${tag}n`);
    const admin = await makeUser(`${tag}a`);
    const m = await makeMarket(tag);
    created.users.push(yesU.id, noU.id, admin.id);
    created.markets.push(m.id);

    await executeTrade({ userId: yesU.id, marketId: m.id, side: "buy_yes", shares: 20 });
    await executeTrade({ userId: noU.id, marketId: m.id, side: "buy_no", shares: 20 });

    const yesBefore = await getUserBalance(yesU.id);
    const noBefore = await getUserBalance(noU.id);

    await executeResolve({
      marketId: m.id, outcome: "no", resolvedByUserId: admin.id,
    });

    const yesAfter = await getUserBalance(yesU.id);
    const noAfter = await getUserBalance(noU.id);
    expect(yesAfter).toBe(yesBefore);
    expect(noAfter).toBeCloseTo(noBefore + 20, 6);
  });

  it("INVALID outcome refunds 0.5p × shares to both sides", async () => {
    const tag = uniqueTag();
    const yesU = await makeUser(`${tag}y`);
    const noU = await makeUser(`${tag}n`);
    const admin = await makeUser(`${tag}a`);
    const m = await makeMarket(tag);
    created.users.push(yesU.id, noU.id, admin.id);
    created.markets.push(m.id);

    await executeTrade({ userId: yesU.id, marketId: m.id, side: "buy_yes", shares: 10 });
    await executeTrade({ userId: noU.id, marketId: m.id, side: "buy_no", shares: 10 });

    const yesBefore = await getUserBalance(yesU.id);
    const noBefore = await getUserBalance(noU.id);

    const r = await executeResolve({
      marketId: m.id, outcome: "invalid", resolvedByUserId: admin.id,
    });

    expect(r.status).toBe("resolved_invalid");
    const yesAfter = await getUserBalance(yesU.id);
    const noAfter = await getUserBalance(noU.id);
    expect(yesAfter).toBeCloseTo(yesBefore + 5, 6); // 10 × 0.5
    expect(noAfter).toBeCloseTo(noBefore + 5, 6);
  });

  it("cancels open limit orders on the market", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag);
    const admin = await makeUser(`${tag}a`);
    const m = await makeMarket(tag);
    created.users.push(u.id, admin.id);
    created.markets.push(m.id);

    await db.insert(schema.limitOrders).values({
      userId: u.id, marketId: m.id,
      orderType: "limit_buy", side: "buy_yes",
      shares: 10, triggerPrice: 0.4, status: "open",
    });

    const r = await executeResolve({
      marketId: m.id, outcome: "yes", resolvedByUserId: admin.id,
    });
    expect(r.limitOrdersCancelled).toBe(1);

    const orders = await db
      .select()
      .from(schema.limitOrders)
      .where(eq(schema.limitOrders.marketId, m.id));
    expect(orders[0]?.status).toBe("cancelled");
  });

  it("settles open shorts: YES outcome charges YES-shorter 1.0p × borrowed + interest", async () => {
    const tag = uniqueTag();
    const shorter = await makeUser(tag, { balance: 10_000 });
    const admin = await makeUser(`${tag}a`);
    const m = await makeMarket(tag);
    created.users.push(shorter.id, admin.id);
    created.markets.push(m.id);

    await db.insert(schema.shareBorrows).values({
      userId: shorter.id, marketId: m.id, side: "yes",
      sharesBorrowed: 50, sharesRepaid: 0,
      proceeds: 25, accruedInterest: 0.5,
      hourlyRate: 0.0005, openedAt: new Date(),
    });

    const balBefore = await getUserBalance(shorter.id);

    await executeResolve({ marketId: m.id, outcome: "yes", resolvedByUserId: admin.id });

    const balAfter = await getUserBalance(shorter.id);
    // charged 50 × 1.0 + 0.5 = 50.5
    expect(balAfter).toBeCloseTo(balBefore - 50.5, 6);

    const [s] = await db
      .select()
      .from(schema.shareBorrows)
      .where(eq(schema.shareBorrows.marketId, m.id));
    expect(s?.closedAt).not.toBeNull();
    expect(s?.sharesRepaid).toBe(50);
  });

  it("rejects re-resolution of an already-resolved market", async () => {
    const tag = uniqueTag();
    const admin = await makeUser(`${tag}a`);
    const m = await makeMarket(tag);
    created.users.push(admin.id);
    created.markets.push(m.id);

    await executeResolve({ marketId: m.id, outcome: "yes", resolvedByUserId: admin.id });
    await expect(
      executeResolve({ marketId: m.id, outcome: "no", resolvedByUserId: admin.id }),
    ).rejects.toThrow(/already resolved/i);
  });

  it("sets resolvedBy, resolutionNote, resolvedAt", async () => {
    const tag = uniqueTag();
    const admin = await makeUser(`${tag}a`);
    const m = await makeMarket(tag);
    created.users.push(admin.id);
    created.markets.push(m.id);

    await executeResolve({
      marketId: m.id, outcome: "no", resolvedByUserId: admin.id, note: "company shut down",
    });

    const [updated] = await db
      .select()
      .from(schema.markets)
      .where(eq(schema.markets.id, m.id));
    expect(updated?.status).toBe("resolved_no");
    expect(updated?.resolvedBy).toBe(admin.id);
    expect(updated?.resolutionNote).toBe("company shut down");
    expect(updated?.resolvedAt).not.toBeNull();
  });

  it("zeroes positions after payout (idempotent re-read)", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag);
    const admin = await makeUser(`${tag}a`);
    const m = await makeMarket(tag);
    created.users.push(u.id, admin.id);
    created.markets.push(m.id);

    await executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: 10 });
    await executeResolve({ marketId: m.id, outcome: "yes", resolvedByUserId: admin.id });

    const pos = await db
      .select()
      .from(schema.positions)
      .where(and(eq(schema.positions.userId, u.id), eq(schema.positions.marketId, m.id)));
    expect(pos[0]?.yesShares).toBe(0);
    expect(pos[0]?.noShares).toBe(0);
  });
});
