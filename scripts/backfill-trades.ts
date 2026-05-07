/**
 * Generates realistic trade history on every seeded market for the past 30 days.
 *
 * Creates ~3-5 demo bot users with starting balance 5000.
 * For each open market, simulates a price walk: a series of buys and sells
 * that drift the LMSR price toward a per-market "true" target with noise.
 *
 * Use this to make the price chart non-flat for the demo. Idempotent guard:
 * skips any market that already has > 5 trades.
 */

import { db, schema } from "@/db/client";
import { eq, sql } from "drizzle-orm";
import { quoteYes, quoteNo, priceYes } from "@/lib/lmsr";
import { randomBytes } from "node:crypto";

const BOT_USERS = [
  { id: "bot_axiom",   username: "axiom_bot",   bias: 0.6  }, // bullish
  { id: "bot_skeptic", username: "skeptic_bot", bias: 0.35 }, // bearish
  { id: "bot_gamma",   username: "gamma_bot",   bias: 0.5  }, // mean-reverting
  { id: "bot_macro",   username: "macro_bot",   bias: 0.55 },
  { id: "bot_news",    username: "news_bot",    bias: 0.45 },
];

const TRADES_PER_MARKET = 80;
const HISTORY_DAYS = 30;

async function ensureBots() {
  await db
    .insert(schema.users)
    .values(BOT_USERS.map((b) => ({ id: b.id, username: b.username, balance: 50000 })))
    .onConflictDoNothing();
}

function gauss(): number {
  // Box-Muller
  const u1 = Math.random() || 1e-9;
  const u2 = Math.random();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

function pickBot() {
  const idx = Math.floor(Math.random() * BOT_USERS.length);
  return BOT_USERS[idx]!;
}

function jitterTime(base: Date, dayOffset: number) {
  // dayOffset 0 = oldest, HISTORY_DAYS = newest
  const t = Date.now() - (HISTORY_DAYS - dayOffset) * 24 * 60 * 60 * 1000;
  // jitter ±90 minutes
  return new Date(t + (Math.random() - 0.5) * 180 * 60 * 1000);
}

async function backfillMarket(marketId: string) {
  const [m] = await db.select().from(schema.markets).where(eq(schema.markets.id, marketId)).limit(1);
  if (!m) return;
  if (m.status !== "open") return;

  const counts = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.trades)
    .where(eq(schema.trades.marketId, marketId));
  const count = counts[0]?.count ?? 0;
  if (count > 5) {
    console.log(`  skip ${marketId} — has ${count} trades already`);
    return;
  }

  // Pick a "true price" target per market with some bias
  const target = 0.25 + Math.random() * 0.5; // [0.25, 0.75]
  console.log(`  ${marketId} target px=${(target * 100).toFixed(1)}%`);

  let qYes = m.qYes;
  let qNo = m.qNo;
  let totalVolume = m.volume;

  for (let i = 0; i < TRADES_PER_MARKET; i++) {
    const px = priceYes(qYes, qNo, m.bParam);
    // Direction: bias toward target with noise
    const drift = target - px;
    const r = gauss() * 0.04 + drift * 0.5;

    let side: "buy_yes" | "buy_no";
    let shares: number;
    if (r > 0) {
      side = "buy_yes";
      shares = Math.max(1, Math.abs(r) * (60 + gauss() * 20));
    } else {
      side = "buy_no";
      shares = Math.max(1, Math.abs(r) * (60 + gauss() * 20));
    }

    const q = side === "buy_yes" ? quoteYes(qYes, qNo, m.bParam, shares) : quoteNo(qYes, qNo, m.bParam, shares);
    if (q.cost <= 0 || !Number.isFinite(q.cost)) continue;

    const bot = pickBot();
    const ts = jitterTime(new Date(), (i / TRADES_PER_MARKET) * HISTORY_DAYS);

    // Insert trade
    await db.insert(schema.trades).values({
      userId: bot.id,
      marketId,
      side,
      shares,
      cost: q.cost,
      priceYesBefore: q.priceYesBefore,
      priceYesAfter: q.priceYesAfter,
      executedAt: ts,
    });

    // Upsert position
    const existing = await db
      .select()
      .from(schema.positions)
      .where(sql`${schema.positions.userId} = ${bot.id} AND ${schema.positions.marketId} = ${marketId}`)
      .limit(1);
    const currYes = existing[0]?.yesShares ?? 0;
    const currNo = existing[0]?.noShares ?? 0;
    const newYes = side === "buy_yes" ? currYes + shares : currYes;
    const newNo = side === "buy_no" ? currNo + shares : currNo;

    if (existing.length > 0 && existing[0]) {
      await db
        .update(schema.positions)
        .set({ yesShares: newYes, noShares: newNo, updatedAt: ts })
        .where(eq(schema.positions.id, existing[0].id));
    } else {
      await db.insert(schema.positions).values({
        userId: bot.id,
        marketId,
        yesShares: newYes,
        noShares: newNo,
      });
    }

    // Debit bot
    await db
      .update(schema.users)
      .set({ balance: sql`${schema.users.balance} - ${q.cost}` })
      .where(eq(schema.users.id, bot.id));

    qYes = q.qYesAfter;
    qNo = q.qNoAfter;
    totalVolume += Math.abs(q.cost);
  }

  // Update market state
  await db
    .update(schema.markets)
    .set({ qYes, qNo, volume: totalVolume })
    .where(eq(schema.markets.id, marketId));

  console.log(`  ${marketId} now px=${(priceYes(qYes, qNo, m.bParam) * 100).toFixed(1)}% vol=${totalVolume.toFixed(0)}p`);
}

async function main() {
  await ensureBots();
  const markets = await db.select({ id: schema.markets.id }).from(schema.markets);
  console.log(`Backfilling trades for ${markets.length} markets...`);
  for (const m of markets) {
    await backfillMarket(m.id);
  }
  console.log("Backfill complete.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
