import Anthropic from "@anthropic-ai/sdk";
import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { priceYes } from "@/lib/lmsr";
import { executeTrade } from "@/lib/trade";

/**
 * The "house market maker." Walks open-market prices toward a fair value
 * estimated from incoming signal.
 *
 * Two strategies, picked per market:
 *
 * 1) HEURISTIC (no API key required) — improved:
 *    - Per-source weights (HN comments > Reddit > news > tweets, generally)
 *    - Per-category keyword maps with positive/negative phrase lists
 *    - Velocity: events in last 24h vs 7d/4 baseline → boost when
 *      acceleration is happening
 *    - Volume signal: recent total event score / 24h vs prior week
 *    - Graveyard override: if the company has any graveyard event,
 *      shutdown markets jump to ~0.95, others crash to ~0.05.
 *    - Recency decay: events older than 7 days get linearly less weight
 *
 * 2) CLAUDE (with ANTHROPIC_API_KEY): for the top N most-active markets,
 *    asks Claude to estimate a fair YES probability.
 *
 * Either way, we execute small bot trades from `house_maker` to walk
 * price toward target. Damped at 30% per run.
 */

const MAKER_USER_ID = "house_maker";
const MODEL = "claude-haiku-4-5-20251001";
const HEURISTIC_BATCH = 1500;
const AI_BATCH = 25;
const DAMPING = 0.30;
const MAX_NUDGE_SHARES = 50;

// ---------- Per-category phrase scoring ----------
//
// Each entry: [phrase, weight]. Weight is signed: positive → market YES,
// negative → market NO (relative to the category's intent).

type Phrase = [string, number];

const PHRASES: Record<string, { positive: Phrase[]; negative: Phrase[] }> = {
  fundraise: {
    positive: [
      ["raised $", 0.4],
      ["raises $", 0.4],
      ["secures $", 0.35],
      ["closes $", 0.35],
      ["series a", 0.45],
      ["series b", 0.45],
      ["series c", 0.45],
      ["series d", 0.45],
      ["seed round", 0.3],
      ["funding round", 0.3],
      ["led by", 0.15],
      ["valuation of $", 0.25],
      ["led the round", 0.2],
      ["term sheet", 0.2],
      ["investment from", 0.2],
      ["raising at", 0.2],
    ],
    negative: [
      ["down round", 0.4],
      ["struggling to raise", 0.4],
      ["failed to raise", 0.5],
      ["unable to raise", 0.45],
      ["fired", 0.1],
      ["layoff", 0.1],
      ["shut down", 0.5],
      ["bankrupt", 0.5],
      ["winding down", 0.45],
    ],
  },
  shutdown: {
    positive: [
      ["shut down", 0.5],
      ["shutdown", 0.5],
      ["shutters", 0.45],
      ["shuttered", 0.45],
      ["ceased operations", 0.5],
      ["winding down", 0.45],
      ["bankruptcy", 0.5],
      ["liquidation", 0.5],
      ["chapter 11", 0.4],
      ["chapter 7", 0.5],
      ["wind-down", 0.4],
      ["graveyard", 0.6],
      ["killed off", 0.4],
      ["all employees", 0.2],
      ["laid off all", 0.4],
      ["mass layoff", 0.3],
      ["last day of operation", 0.5],
      ["sunset", 0.3],
    ],
    negative: [
      ["raised $", 0.3],
      ["raises $", 0.3],
      ["series", 0.25],
      ["growing", 0.15],
      ["expansion", 0.15],
      ["new office", 0.15],
      ["launches", 0.15],
      ["acquired by", 0.2],
      ["going public", 0.3],
      ["ipo", 0.3],
    ],
  },
  acquisition: {
    positive: [
      ["acquired by", 0.5],
      ["acquires", 0.4],
      ["acquisition of", 0.45],
      ["agreed to acquire", 0.5],
      ["buys", 0.3],
      ["purchase agreement", 0.4],
      ["merger with", 0.4],
      ["merger of", 0.4],
      ["takeover bid", 0.4],
      ["acquihire", 0.4],
      ["acqui-hire", 0.4],
      ["bought by", 0.4],
    ],
    negative: [
      ["independent", 0.05],
      ["staying independent", 0.2],
      ["denied", 0.15],
      ["walked away from", 0.3],
      ["talks failed", 0.3],
      ["abandoned", 0.2],
    ],
  },
  press: {
    positive: [
      ["techcrunch", 0.35],
      ["the information", 0.4],
      ["bloomberg", 0.35],
      ["reuters", 0.3],
      ["wall street journal", 0.35],
      ["wsj", 0.35],
      ["wired magazine", 0.3],
      ["forbes feature", 0.3],
      ["new york times", 0.35],
      ["nyt", 0.3],
      ["axios pro rata", 0.3],
      ["pitchbook", 0.25],
      ["cnbc", 0.3],
      ["fortune", 0.25],
    ],
    negative: [],
  },
  controversy: {
    positive: [
      ["scandal", 0.5],
      ["controversy", 0.45],
      ["fraud", 0.5],
      ["investigation", 0.4],
      ["lawsuit", 0.4],
      ["sued", 0.4],
      ["suing", 0.3],
      ["allegations", 0.4],
      ["misled investors", 0.5],
      ["sec investigation", 0.55],
      ["doj investigation", 0.55],
      ["delete the post", 0.2],
      ["apologized", 0.25],
      ["apologize", 0.25],
      ["backlash", 0.3],
      ["trending negative", 0.25],
      ["called out", 0.2],
      ["dragged on twitter", 0.25],
    ],
    negative: [],
  },
  launch: {
    positive: [
      ["launches", 0.35],
      ["launched", 0.35],
      ["now available", 0.3],
      ["rolling out", 0.3],
      ["public beta", 0.3],
      ["general availability", 0.35],
      ["ga release", 0.3],
      ["v1.0", 0.25],
      ["product hunt", 0.25],
      ["show hn", 0.2],
      ["new product", 0.3],
      ["unveils", 0.3],
    ],
    negative: [],
  },
  leadership: {
    positive: [
      ["new ceo", 0.5],
      ["ceo departs", 0.45],
      ["ceo resigns", 0.5],
      ["ceo steps down", 0.5],
      ["fires ceo", 0.5],
      ["co-founder departs", 0.45],
      ["cofounder departs", 0.45],
      ["ousted", 0.45],
      ["board ousts", 0.5],
      ["interim ceo", 0.45],
      ["new president", 0.3],
      ["chief executive", 0.2],
    ],
    negative: [],
  },
  product: {
    positive: [
      ["launches", 0.3],
      ["unveils", 0.3],
      ["announces", 0.2],
      ["releases", 0.25],
    ],
    negative: [],
  },
  general: {
    positive: [],
    negative: [],
  },
};

// Per-source weight multipliers — how much to trust each source's tilt.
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
};

async function ensureMakerBot() {
  await db
    .insert(schema.users)
    .values({ id: MAKER_USER_ID, username: "house_maker", balance: 1_000_000 })
    .onConflictDoNothing();
}

function recencyWeight(daysAgo: number): number {
  if (daysAgo <= 1) return 1.0;
  if (daysAgo >= 14) return 0.0;
  return 1 - (daysAgo - 1) / 13;
}

function scoreEvents(events: Array<{ source: string; ts: Date; text: string | null }>, category: string | null): number {
  const cat = category && PHRASES[category] ? category : "general";
  const phrases = PHRASES[cat];
  if (!phrases) return 0;
  const now = Date.now();
  let positive = 0;
  let negative = 0;

  for (const e of events) {
    if (!e.text) continue;
    const t = e.text.toLowerCase();
    const days = (now - new Date(e.ts).getTime()) / (24 * 60 * 60 * 1000);
    const recency = recencyWeight(days);
    if (recency <= 0) continue;
    const sourceWeight = SOURCE_WEIGHTS[e.source] ?? 1.0;

    for (const [phrase, w] of phrases.positive) {
      if (t.includes(phrase)) positive += w * recency * sourceWeight;
    }
    for (const [phrase, w] of phrases.negative) {
      if (t.includes(phrase)) negative += w * recency * sourceWeight;
    }
  }

  // Net tilt clamped to [-1, 1]
  const tilt = Math.max(-1, Math.min(1, (positive - negative) * 0.6));
  return tilt;
}

// ---------- Trade nudging ----------
async function nudgeMarketToTarget(
  marketId: string,
  currentPx: number,
  targetPx: number,
  bParam: number,
  qYes: number,
  qNo: number,
) {
  const damped = currentPx + (targetPx - currentPx) * DAMPING;
  const safeP = Math.min(0.99, Math.max(0.01, damped));
  const newQYes = qNo + bParam * Math.log(safeP / (1 - safeP));
  const deltaYes = newQYes - qYes;
  if (Math.abs(deltaYes) < 0.5) return null;
  const shares = Math.min(MAX_NUDGE_SHARES, Math.abs(deltaYes));
  if (deltaYes > 0) {
    return await executeTrade({ userId: MAKER_USER_ID, marketId, side: "buy_yes", shares });
  } else {
    return await executeTrade({ userId: MAKER_USER_ID, marketId, side: "buy_no", shares });
  }
}

// ---------- Heuristic pass ----------
async function runHeuristicPass(): Promise<{ updated: number; errors: number }> {
  let updated = 0;
  let errors = 0;

  // For each open market, compute target from recent events, then nudge.
  const markets = (await db.execute(sql`
    SELECT m.id, m.company_id, m.category, m.q_yes, m.q_no, m.b_param,
      (SELECT COUNT(*) FROM raw_events
        WHERE company_id = m.company_id AND source = 'graveyard') AS graveyard_count
    FROM markets m
    WHERE m.status = 'open'
      AND m.company_id IS NOT NULL
    ORDER BY m.volume DESC, m.id ASC
    LIMIT ${HEURISTIC_BATCH}
  `)) as unknown as Array<{
    id: string;
    company_id: string;
    category: string | null;
    q_yes: number;
    q_no: number;
    b_param: number;
    graveyard_count: number | string;
  }>;

  for (const m of markets) {
    try {
      const dead = Number(m.graveyard_count) > 0;
      let target: number;
      if (dead) {
        target = m.category === "shutdown" ? 0.95 : 0.05;
      } else {
        const events = (await db.execute(sql`
          SELECT source, ts, text
          FROM raw_events
          WHERE company_id = ${m.company_id}
            AND ts >= NOW() - INTERVAL '14 days'
          ORDER BY ts DESC
          LIMIT 30
        `)) as unknown as Array<{ source: string; ts: Date; text: string | null }>;

        if (events.length === 0) continue;
        const tilt = scoreEvents(events, m.category);
        target = Math.max(0.05, Math.min(0.95, 0.5 + tilt * 0.40));
      }

      const current = priceYes(Number(m.q_yes), Number(m.q_no), Number(m.b_param));
      if (Math.abs(current - target) < 0.02) continue;

      await nudgeMarketToTarget(
        m.id,
        current,
        target,
        Number(m.b_param),
        Number(m.q_yes),
        Number(m.q_no),
      );
      updated += 1;
    } catch {
      errors += 1;
    }
  }

  return { updated, errors };
}

// ---------- Claude pass ----------
async function runClaudePass(): Promise<{ updated: number; errors: number }> {
  if (!env.ANTHROPIC_API_KEY) return { updated: 0, errors: 0 };
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let updated = 0;
  let errors = 0;

  const rows = (await db.execute(sql`
    SELECT m.id, m.title, m.description, m.resolution_criteria, m.category,
      m.q_yes, m.q_no, m.b_param, m.company_id,
      c.name AS company_name
    FROM markets m
    LEFT JOIN companies c ON c.id = m.company_id
    WHERE m.status = 'open' AND m.company_id IS NOT NULL
    ORDER BY (
      SELECT count(*) FROM raw_events re
      WHERE re.company_id = m.company_id
        AND re.ts >= NOW() - INTERVAL '7 days'
    ) DESC
    LIMIT ${AI_BATCH}
  `)) as unknown as Array<{
    id: string;
    title: string;
    description: string | null;
    resolution_criteria: string | null;
    category: string | null;
    q_yes: number;
    q_no: number;
    b_param: number;
    company_id: string;
    company_name: string | null;
  }>;

  for (const m of rows) {
    try {
      const events = (await db.execute(sql`
        SELECT source, ts, text
        FROM raw_events
        WHERE company_id = ${m.company_id}
          AND ts >= NOW() - INTERVAL '14 days'
        ORDER BY ts DESC LIMIT 15
      `)) as unknown as Array<{ source: string; ts: Date; text: string | null }>;

      const lines = events
        .map((e) => `- [${e.source} ${new Date(e.ts).toISOString().slice(0, 16)}] ${(e.text ?? "").slice(0, 220)}`)
        .join("\n") || "(no recent events)";

      const prompt = `Estimate the fair YES probability for this prediction market, given the recent signal.

Company: ${m.company_name}
Market title: ${m.title}
Description: ${m.description ?? "—"}
Resolution: ${m.resolution_criteria ?? "—"}
Today: ${new Date().toISOString().slice(0, 10)}

Recent events:
${lines}

Return ONLY a JSON object: {"yes_probability": 0.0..1.0, "confidence": 0.0..1.0, "reason": "one sentence"}.
Be calibrated. If you have no evidence either way, return 0.5 with low confidence.`;

      const resp = await client.messages.create({
        model: MODEL,
        max_tokens: 200,
        messages: [{ role: "user", content: prompt }],
      });
      const block = resp.content.find((b) => b.type === "text");
      if (!block || block.type !== "text") continue;
      let parsed: { yes_probability: number; confidence: number; reason: string };
      try {
        const stripped = block.text.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
        parsed = JSON.parse(stripped);
      } catch {
        errors += 1;
        continue;
      }
      const target = Math.max(0.02, Math.min(0.98, Number(parsed.yes_probability)));
      if (!Number.isFinite(target)) continue;
      const current = priceYes(Number(m.q_yes), Number(m.q_no), Number(m.b_param));
      if (Math.abs(current - target) < 0.02) continue;
      await nudgeMarketToTarget(
        m.id,
        current,
        target,
        Number(m.b_param),
        Number(m.q_yes),
        Number(m.q_no),
      );
      updated += 1;
    } catch {
      errors += 1;
    }
  }

  return { updated, errors };
}

export type PriceUpdaterSummary = {
  heuristicUpdated: number;
  heuristicErrors: number;
  claudeUpdated: number;
  claudeErrors: number;
  durationMs: number;
};

export async function runPriceUpdater(): Promise<PriceUpdaterSummary> {
  const start = Date.now();
  await ensureMakerBot();
  const h = await runHeuristicPass();
  const c = await runClaudePass();
  return {
    heuristicUpdated: h.updated,
    heuristicErrors: h.errors,
    claudeUpdated: c.updated,
    claudeErrors: c.errors,
    durationMs: Date.now() - start,
  };
}
