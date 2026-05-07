import { describe, expect, it, afterEach } from "vitest";
import { executeTrade } from "@/lib/trade";
import {
  uniqueTag, makeUser, makeMarket, cleanupUser, cleanupMarket,
  getUserBalance, getPosition,
} from "./_helpers";

describe("executeTrade", () => {
  const created: { users: string[]; markets: string[] } = { users: [], markets: [] };

  afterEach(async () => {
    for (const u of created.users) await cleanupUser(u);
    for (const m of created.markets) await cleanupMarket(m);
    created.users = [];
    created.markets = [];
  });

  it("buy_yes increments YES position, debits balance, updates qYes", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag, { balance: 1000 });
    const m = await makeMarket(tag);
    created.users.push(u.id);
    created.markets.push(m.id);

    const res = await executeTrade({
      userId: u.id, marketId: m.id, side: "buy_yes", shares: 10,
    });

    expect(res.trade.shares).toBe(10);
    expect(res.trade.cost).toBeGreaterThan(0);
    expect(res.newBalance).toBeCloseTo(1000 - res.trade.cost, 6);
    expect(res.newPosition.yesShares).toBe(10);
    expect(res.newPosition.noShares).toBe(0);
    expect(res.market.qYes).toBe(10);

    const bal = await getUserBalance(u.id);
    expect(bal).toBeCloseTo(1000 - res.trade.cost, 6);
  });

  it("rejects buy with insufficient balance", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag, { balance: 1 });
    const m = await makeMarket(tag);
    created.users.push(u.id);
    created.markets.push(m.id);

    await expect(
      executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: 100 }),
    ).rejects.toThrow(/insufficient balance/i);

    const bal = await getUserBalance(u.id);
    expect(bal).toBe(1); // balance unchanged
  });

  it("rejects sell beyond holdings", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag);
    const m = await makeMarket(tag);
    created.users.push(u.id);
    created.markets.push(m.id);

    await executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: 5 });
    await expect(
      executeTrade({ userId: u.id, marketId: m.id, side: "sell_yes", shares: 50 }),
    ).rejects.toThrow(/cannot sell/i);
  });

  it("sell_yes credits balance and decrements position", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag);
    const m = await makeMarket(tag);
    created.users.push(u.id);
    created.markets.push(m.id);

    await executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: 10 });
    const balAfterBuy = await getUserBalance(u.id);
    const sellRes = await executeTrade({
      userId: u.id, marketId: m.id, side: "sell_yes", shares: 5,
    });
    expect(sellRes.newPosition.yesShares).toBe(5);
    expect(sellRes.newBalance).toBeGreaterThan(balAfterBuy);
  });

  it("rejects trade on closed market", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag);
    const m = await makeMarket(tag, { status: "closed" });
    created.users.push(u.id);
    created.markets.push(m.id);

    await expect(
      executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: 1 }),
    ).rejects.toThrow(/market is closed/i);
  });

  it("rejects negative or zero shares", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag);
    const m = await makeMarket(tag);
    created.users.push(u.id);
    created.markets.push(m.id);

    await expect(
      executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: 0 }),
    ).rejects.toThrow();
    await expect(
      executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: -1 }),
    ).rejects.toThrow();
  });

  it("buy_no makes priceYes go down", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag);
    const m = await makeMarket(tag);
    created.users.push(u.id);
    created.markets.push(m.id);

    const res = await executeTrade({
      userId: u.id, marketId: m.id, side: "buy_no", shares: 20,
    });
    expect(res.market.priceYesAfter).toBeLessThan(0.5);
    expect(res.newPosition.noShares).toBe(20);
  });

  it("two trades on same market accumulate", async () => {
    const tag = uniqueTag();
    const u = await makeUser(tag, { balance: 5000 });
    const m = await makeMarket(tag);
    created.users.push(u.id);
    created.markets.push(m.id);

    await executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: 10 });
    const r2 = await executeTrade({ userId: u.id, marketId: m.id, side: "buy_yes", shares: 15 });
    expect(r2.newPosition.yesShares).toBe(25);
    expect(r2.market.qYes).toBe(25);
  });
});
