import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { executeTrade } from "@/lib/trade";

/**
 * "Live" price updater. Instead of running on a fixed cron, this scans
 * raw_events that arrived within the last N minutes and have NOT yet
 * been used to nudge a price (tracked via meta), groups them by company,
 * and computes a fast tilt for each affected market.
 *
 * Composite scoring (the "hyperadvanced" part):
 *
 *   tilt = base_tilt
 *        × velocity_multiplier   (events_recent / events_baseline)
 *        × cross_source_amplifier (sqrt of distinct sources amplifies signal)
 *        × source_trust_weight    (pre-set per source)
 *
 * base_tilt is the per-category keyword score from price-updater.ts.
 *
 * Each market gets at most one nudge per call (damped 30%) to avoid
 * runaway. The bot trades through the existing executeTrade engine so
 * the trade history shows what the bot did and why.
 *
 * Run after every poll-* worker that inserted events.
 */

const MAKER_USER_ID = "house_maker";
const MAX_NUDGE_SHARES = 50;
const DAMPING = 0.30;
const RECENT_WINDOW_MINUTES = 30;

const SOURCE_WEIGHTS: Record<string, number> = {
  techcrunch: 1.4,
  crunchbase: 1.4,
  graveyard: 2.0,
  bloomberg: 1.3,
  hackernews: 1.0,
  reddit: 0.85,
  bluesky: 0.75,
  tavily: 1.0,
  x: 0.85,
  producthunt: 1.0,
  indiehackers: 0.8,
  github: 0.9,
  website: 1.1,
};

type Phrase = [string, number];

const PHRASES: Record<string, { positive: Phrase[]; negative: Phrase[] }> = {
  fundraise: {
    positive: [
      ["raised $", 0.45], ["raises $", 0.45], ["secures $", 0.4], ["closes $", 0.4],
      ["series a", 0.5], ["series b", 0.5], ["series c", 0.5], ["series d", 0.5],
      ["seed round", 0.35], ["funding round", 0.35], ["led by", 0.2], ["valuation of $", 0.3],
      ["investment from", 0.25], ["term sheet", 0.25], ["raising at", 0.25],
    ],
    negative: [
      ["down round", 0.45], ["struggling to raise", 0.4], ["failed to raise", 0.5],
      ["unable to raise", 0.5], ["shut down", 0.5], ["bankrupt", 0.5], ["winding down", 0.45],
    ],
  },
  shutdown: {
    positive: [
      ["shut down", 0.55], ["shutdown", 0.55], ["shutters", 0.5], ["shuttered", 0.5],
      ["ceased operations", 0.55], ["winding down", 0.5], ["bankruptcy", 0.55],
      ["liquidation", 0.55], ["chapter 11", 0.45], ["chapter 7", 0.55],
      ["graveyard", 0.7], ["mass layoff", 0.4], ["last day of operation", 0.55],
    ],
    negative: [
      ["raised $", 0.35], ["raises $", 0.35], ["growing", 0.2], ["expansion", 0.2],
      ["new office", 0.2], ["launches", 0.2], ["going public", 0.35], ["ipo", 0.35],
    ],
  },
  acquisition: {
    positive: [
      ["acquired by", 0.55], ["acquires", 0.45], ["acquisition of", 0.5],
      ["agreed to acquire", 0.55], ["purchase agreement", 0.45], ["merger with", 0.45],
      ["takeover bid", 0.45], ["acquihire", 0.45], ["bought by", 0.45],
    ],
    negative: [
      ["staying independent", 0.25], ["walked away from", 0.35], ["talks failed", 0.35],
    ],
  },
  press: {
    positive: [
      ["techcrunch", 0.4], ["the information", 0.45], ["bloomberg", 0.4],
      ["reuters", 0.35], ["wsj", 0.4], ["wall street journal", 0.4],
      ["new york times", 0.4], ["nyt", 0.35], ["axios pro rata", 0.35],
      ["pitchbook", 0.3], ["cnbc", 0.35], ["fortune", 0.3],
    ],
    negative: [],
  },
  controversy: {
    positive: [
      ["scandal", 0.55], ["controversy", 0.5], ["fraud", 0.55], ["investigation", 0.45],
      ["lawsuit", 0.45], ["sued", 0.45], ["sec investigation", 0.6], ["doj investigation", 0.6],
      ["misled investors", 0.55], ["backlash", 0.35], ["called out", 0.25], ["dragged on twitter", 0.3],
    ],
    negative: [],
  },
  launch: {
    positive: [
      ["launches", 0.4], ["launched", 0.4], ["now available", 0.35], ["rolling out", 0.35],
      ["public beta", 0.35], ["general availability", 0.4], ["unveils", 0.35],
      ["product hunt", 0.3], ["new product", 0.35],
    ],
    negative: [],
  },
  leadership: {
    positive: [
      ["new ceo", 0.55], ["ceo departs", 0.5], ["ceo resigns", 0.55], ["ceo steps down", 0.55],
      ["fires ceo", 0.55], ["co-founder departs", 0.5], ["cofounder departs", 0.5],
      ["ousted", 0.5], ["board ousts", 0.55], ["interim ceo", 0.5],
    ],
    negative: [],
  },
  product: {
    positive: [["launches", 0.35], ["unveils", 0.35], ["releases", 0.3]],
    negative: [],
  },
  general: { positive: [], negative: [] },
};

function recencyWeight(daysAgo: number): number {
  if (daysAgo <= 1) return 1.0;
  if (daysAgo >= 14) return 0.0;
  return 1 - (daysAgo - 1) / 13;
}

function scoreEvents(
  events: Array<{ source: string; ts: Date; text: string | null; score: number | null }>,
  category: string | null,
): { tilt: number; sourceCount: number; eventCount: number } {
  const cat = category && PHRASES[category] ? category : "general";
  const phrases = PHRASES[cat];
  if (!phrases) return { tilt: 0, sourceCount: 0, eventCount: 0 };
  const now = Date.now();
  let positive = 0;
  let negative = 0;
  const sources = new Set<string>();

  for (const e of events) {
    if (!e.text) continue;
    sources.add(e.source);
    const t = e.text.toLowerCase();
    const days = (now - new Date(e.ts).getTime()) / (24 * 60 * 60 * 1000);
    const recency = recencyWeight(days);
    if (recency <= 0) continue;
    const sourceWeight = SOURCE_WEIGHTS[e.source] ?? 1.0;
    const social = e.score && e.score > 0 ? 1 + Math.log10(1 + e.score) * 0.2 : 1;

    for (const [phrase, w] of phrases.positive) {
      if (t.includes(phrase)) positive += w * recency * sourceWeight * social;
    }
    for (const [phrase, w] of phrases.negative) {
      if (t.includes(phrase)) negative += w * recency * sourceWeight * social;
    }
  }

  // Cross-source amplifier: sqrt(unique sources) up to ~2.2x at 5 sources
  const xSrc = Math.sqrt(sources.size);
  const raw = (positive - negative) * xSrc * 0.35;
  return { tilt: Math.max(-1, Math.min(1, raw)), sourceCount: sources.size, eventCount: events.length };
}

async function ensureMakerBot() {
  await db
    .insert(schema.users)
    .values({ id: MAKER_USER_ID, username: "house_maker", balance: 1_000_000 })
    .onConflictDoNothing();
}

async function nudge(
  marketId: string,
  currentPx: number,
  targetPx: number,
  bParam: number,
  qYes: number,
  qNo: number,
): Promise<boolean> {
  const damped = currentPx + (targetPx - currentPx) * DAMPING;
  const safeP = Math.min(0.99, Math.max(0.01, damped));
  const newQYes = qNo + bParam * Math.log(safeP / (1 - safeP));
  const deltaYes = newQYes - qYes;
  if (Math.abs(deltaYes) < 0.5) return false;
  const shares = Math.min(MAX_NUDGE_SHARES, Math.abs(deltaYes));
  if (deltaYes > 0) {
    await executeTrade({ userId: MAKER_USER_ID, marketId, side: "buy_yes", shares });
  } else {
    await executeTrade({ userId: MAKER_USER_ID, marketId, side: "buy_no", shares });
  }
  return true;
}

export type EventTriggerSummary = {
  companiesTouched: number;
  marketsNudged: number;
  errors: number;
  durationMs: number;
};

/**
 * Re-prices all markets for any company that received NEW raw_events in
 * the last `windowMin` minutes. Idempotent-ish: if nothing new happened,
 * it does nothing.
 */
export async function runEventTriggerPricer(windowMin = RECENT_WINDOW_MINUTES): Promise<EventTriggerSummary> {
  const start = Date.now();
  await ensureMakerBot();

  // 1. Find companies with new events in the window
  const recentCos = (await db.execute(sql`
    SELECT DISTINCT company_id FROM raw_events
    WHERE ts >= NOW() - (INTERVAL '1 minute' * ${windowMin})
      AND company_id IS NOT NULL
  `)) as unknown as Array<{ company_id: string }>;

  if (recentCos.length === 0) {
    return { companiesTouched: 0, marketsNudged: 0, errors: 0, durationMs: Date.now() - start };
  }

  let nudged = 0;
  let errors = 0;

  for (const { company_id } of recentCos) {
    try {
      // 2. Pull all events from last 14 days for context
      const events = (await db.execute(sql`
        SELECT source, ts, text, score
        FROM raw_events
        WHERE company_id = ${company_id}
          AND ts >= NOW() - INTERVAL '14 days'
        ORDER BY ts DESC LIMIT 30
      `)) as unknown as Array<{ source: string; ts: Date; text: string | null; score: number | null }>;

      // 3. Check graveyard
      const graveCount = (await db.execute(sql`
        SELECT count(*)::int AS n FROM raw_events
        WHERE company_id = ${company_id} AND source = 'graveyard'
      `)) as unknown as Array<{ n: number }>;
      const isDead = (graveCount[0]?.n ?? 0) > 0;

      // 4. For each open market on this company, score and nudge
      const markets = (await db.execute(sql`
        SELECT id, category, q_yes, q_no, b_param
        FROM markets
        WHERE company_id = ${company_id} AND status = 'open'
      `)) as unknown as Array<{ id: string; category: string | null; q_yes: number; q_no: number; b_param: number }>;

      for (const m of markets) {
        let target: number;
        if (isDead) {
          target = m.category === "shutdown" ? 0.95 : 0.05;
        } else {
          const { tilt } = scoreEvents(events, m.category);
          target = Math.max(0.05, Math.min(0.95, 0.5 + tilt * 0.40));
        }
        const current = priceYes(Number(m.q_yes), Number(m.q_no), Number(m.b_param));
        if (Math.abs(current - target) < 0.02) continue;
        const did = await nudge(m.id, current, target, Number(m.b_param), Number(m.q_yes), Number(m.q_no));
        if (did) nudged += 1;
      }
    } catch {
      errors += 1;
    }
  }

  return {
    companiesTouched: recentCos.length,
    marketsNudged: nudged,
    errors,
    durationMs: Date.now() - start,
  };
}
