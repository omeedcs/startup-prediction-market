import { db } from "@/db/client";
import { sql } from "drizzle-orm";

/**
 * Computes a trending score for every open market and writes it to
 * markets.trending_score. Run on a 5-minute cron.
 *
 * Score = w1 * volume_velocity + w2 * price_volatility + w3 * event_surge
 *       + w4 * trader_diversity + w5 * social_score
 *
 * volume_velocity: log(1 + 1h volume) - log(1 + (24h - 1h) avg-hour volume)
 *                  → captures "hotter than baseline"
 * price_volatility: std-dev of price across last 30 trades
 * event_surge: count of raw_events for the company in last 1h, log-scaled
 * trader_diversity: count(distinct user_id) on this market in last 24h
 * social_score: sum of raw_events.score (HN/Reddit upvotes etc) for company in last 24h
 *
 * All terms normalized into [0,1] then weighted-summed. Scaled to [0, 100].
 */

const W1 = 0.30; // volume velocity
const W2 = 0.20; // price volatility
const W3 = 0.25; // event surge
const W4 = 0.10; // trader diversity
const W5 = 0.15; // social score

export type TrendingSummary = {
  updated: number;
  durationMs: number;
};

export async function runTrendingUpdater(): Promise<TrendingSummary> {
  const start = Date.now();

  await db.execute(sql`
    WITH per_market AS (
      SELECT
        m.id,
        m.company_id,
        -- Volume velocity (1h vs avg of last 24h hours)
        COALESCE((
          SELECT SUM(ABS(t.cost))
          FROM trades t
          WHERE t.market_id = m.id
            AND t.executed_at >= NOW() - INTERVAL '1 hour'
        ), 0) AS vol_1h,
        COALESCE((
          SELECT SUM(ABS(t.cost))
          FROM trades t
          WHERE t.market_id = m.id
            AND t.executed_at >= NOW() - INTERVAL '24 hours'
            AND t.executed_at <  NOW() - INTERVAL '1 hour'
        ), 0) AS vol_other,
        -- Price volatility = std dev of last 30 trades' price_yes_after
        COALESCE((
          SELECT stddev_pop(price_yes_after)
          FROM (
            SELECT price_yes_after FROM trades
            WHERE market_id = m.id
            ORDER BY executed_at DESC
            LIMIT 30
          ) recent
        ), 0) AS volatility,
        -- Event surge = events for the company in last 1h
        COALESCE((
          SELECT count(*)::int FROM raw_events re
          WHERE re.company_id = m.company_id
            AND re.ts >= NOW() - INTERVAL '1 hour'
        ), 0) AS events_1h,
        -- Trader diversity = unique users on this market in last 24h
        COALESCE((
          SELECT COUNT(DISTINCT t.user_id)
          FROM trades t
          WHERE t.market_id = m.id
            AND t.executed_at >= NOW() - INTERVAL '24 hours'
        ), 0) AS traders_24h,
        -- Social score = sum of raw_events.score for company in last 24h
        COALESCE((
          SELECT SUM(re.score)::int FROM raw_events re
          WHERE re.company_id = m.company_id
            AND re.ts >= NOW() - INTERVAL '24 hours'
            AND re.score IS NOT NULL
        ), 0) AS social_24h
      FROM markets m
      WHERE m.status = 'open'
    ),
    bounds AS (
      SELECT
        GREATEST(MAX(vol_1h), 1) AS max_vol_1h,
        GREATEST(MAX(vol_other) / 23.0, 1) AS max_vol_other_avg,
        GREATEST(MAX(volatility), 0.01) AS max_volatility,
        GREATEST(MAX(events_1h), 1) AS max_events_1h,
        GREATEST(MAX(traders_24h), 1) AS max_traders_24h,
        GREATEST(MAX(social_24h), 1) AS max_social_24h
      FROM per_market
    ),
    scored AS (
      SELECT
        pm.id,
        ${W1} * (LN(1 + pm.vol_1h) / LN(1 + b.max_vol_1h)) +
        ${W2} * (pm.volatility / b.max_volatility) +
        ${W3} * (LN(1 + pm.events_1h) / LN(1 + b.max_events_1h)) +
        ${W4} * (pm.traders_24h::float / b.max_traders_24h) +
        ${W5} * (LN(1 + GREATEST(pm.social_24h, 0)) / LN(1 + b.max_social_24h)) AS raw_score
      FROM per_market pm CROSS JOIN bounds b
    )
    UPDATE markets m
    SET trending_score = COALESCE(s.raw_score, 0) * 100,
        trending_score_updated_at = NOW()
    FROM scored s
    WHERE s.id = m.id;
  `);

  const rows = (await db.execute(sql`
    SELECT count(*)::int AS count FROM markets WHERE status = 'open'
  `)) as unknown as Array<{ count: number }>;
  const count = rows[0]?.count ?? 0;

  return { updated: Number(count), durationMs: Date.now() - start };
}
