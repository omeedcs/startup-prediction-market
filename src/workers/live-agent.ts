import Anthropic from "@anthropic-ai/sdk";
import { checkBudget, recordLlmCall, LlmBudgetExceededError } from "@/lib/llm-budget";
import { db, schema } from "@/db/client";
import { sql, eq, and, isNull, lt, isNotNull } from "drizzle-orm";
import { env } from "@/lib/env";

/**
 * THE LIVE AGENT.
 *
 * A Claude-driven worker that runs every few minutes and does three jobs:
 *
 *   1. WRITE/UPDATE SUMMARIES — for each company with fresh signal in
 *      the last 24h, ask Claude to write a 2-3 sentence narrative that
 *      ties the recent events together and explains "what's going on
 *      with this company right now." Attach this summary to all open
 *      markets on that company.
 *
 *   2. PROPOSE NEW SPECIFIC MARKETS — when the recent signal contains a
 *      concrete event that doesn't fit any existing market template
 *      (a controversy, a leadership change, a specific lawsuit, etc),
 *      generate a NEW market with a title and resolution criteria
 *      grounded in that specific event.
 *
 *   3. ARCHIVE STALE MARKETS — close (status=resolved_invalid) any
 *      auto-generated market on a company that has been in graveyard
 *      for >30d, OR whose company has had zero signal in 90d AND zero
 *      volume — they're dead weight cluttering the platform.
 *
 * No-op without ANTHROPIC_API_KEY (except archiving, which is a SQL
 * pass that always runs).
 */

const MODEL = "claude-haiku-4-5-20251001";
const MAX_COMPANIES_PER_RUN = 12;
const MAX_NEW_MARKETS_PER_CO = 2;

const SYSTEM_PROMPT = `You are the live editor of a prediction market platform for YC startups.

For each company you receive, you'll see:
  - The company's name and one-liner
  - 10-15 recent events (HN posts, news, social posts, website changes, jobs, SEC filings)
  - A list of existing open markets on that company

Output JSON ONLY in this exact shape:
{
  "summary": "2-3 sentences explaining what's actually going on with this company right now, grounded in the recent events. Punchy, plain, factual. Do NOT speculate beyond the signal.",
  "new_markets": [
    {
      "title": "string, <=100 chars, specific to a real event in the signal",
      "description": "1-2 sentences, why this market exists",
      "resolution_criteria": "exact public-data resolution rule",
      "closes_at": "ISO-8601 date string, within next 6 months",
      "category": "fundraise" | "shutdown" | "acquisition" | "controversy" | "launch" | "leadership" | "press" | "product" | "drama"
    }
  ]
}

Rules:
  - Propose AT MOST 2 new markets per company.
  - Only propose a new market if you see a specific, named, time-bounded
    event in the signal. "Will Cluely make a public statement about the
    [specific recent controversy] by Friday?" — yes. Generic "Will Cluely
    still operate?" — no, that already exists.
  - If the signal is boring or repetitive, return summary + empty new_markets.
  - Do not duplicate existing markets.
  - Be willing to be controversial. Drama markets are encouraged when the
    signal warrants them.`;

type AgentOutput = {
  summary: string;
  new_markets: Array<{
    title: string;
    description: string;
    resolution_criteria: string;
    closes_at: string;
    category: string;
  }>;
};

export type AgentSummary = {
  companiesProcessed: number;
  summariesWritten: number;
  newMarketsCreated: number;
  marketsArchived: number;
  errors: number;
  skipped: boolean;
  durationMs: number;
};

function safeParse(text: string): AgentOutput | null {
  try {
    const stripped = text.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
    const parsed = JSON.parse(stripped) as Partial<AgentOutput>;
    if (typeof parsed.summary !== "string") return null;
    if (!Array.isArray(parsed.new_markets)) return null;
    return parsed as AgentOutput;
  } catch {
    return null;
  }
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

async function archiveStale(): Promise<{ archived: number }> {
  // 1) Companies in graveyard for >30d → archive their auto-generated markets
  const stale1 = await db.execute(sql`
    UPDATE markets m
    SET archived_at = NOW(),
        archive_reason = 'company in graveyard',
        status = 'resolved_invalid',
        resolved_at = NOW()
    WHERE m.status = 'open'
      AND m.auto_generated = TRUE
      AND m.company_id IN (
        SELECT c.id FROM companies c WHERE c.dead_at IS NOT NULL AND c.dead_at < NOW() - INTERVAL '30 days'
      )
      AND m.id NOT IN (
        SELECT id FROM markets WHERE category = 'shutdown'
      )
    RETURNING m.id
  `);
  const ar1 = (stale1 as unknown as Array<{ id: string }>).length;

  // 2) Markets on companies with zero signal in 90d AND zero volume → archive
  const stale2 = await db.execute(sql`
    UPDATE markets m
    SET archived_at = NOW(),
        archive_reason = 'no signal + zero volume in 90d',
        status = 'resolved_invalid',
        resolved_at = NOW()
    WHERE m.status = 'open'
      AND m.auto_generated = TRUE
      AND m.volume = 0
      AND m.created_at < NOW() - INTERVAL '90 days'
      AND NOT EXISTS (
        SELECT 1 FROM raw_events re
        WHERE re.company_id = m.company_id
          AND re.ts >= NOW() - INTERVAL '90 days'
      )
    RETURNING m.id
  `);
  const ar2 = (stale2 as unknown as Array<{ id: string }>).length;

  return { archived: ar1 + ar2 };
}

export async function runLiveAgent(): Promise<AgentSummary> {
  const start = Date.now();

  // Always run the archiver, even without API key
  const { archived } = await archiveStale();

  if (!env.ANTHROPIC_API_KEY) {
    return {
      companiesProcessed: 0,
      summariesWritten: 0,
      newMarketsCreated: 0,
      marketsArchived: archived,
      errors: 0,
      skipped: true,
      durationMs: Date.now() - start,
    };
  }

  // Top companies by recent activity that don't yet have a fresh agent_summary
  const cands = await db.execute(sql`
    SELECT c.id, c.name, c.description,
      (SELECT count(*)::int FROM raw_events re
       WHERE re.company_id = c.id AND re.ts >= NOW() - INTERVAL '24 hours') AS recent
    FROM companies c
    WHERE c.status = 'active'
    ORDER BY recent DESC, c.name ASC
    LIMIT ${MAX_COMPANIES_PER_RUN}
  `);
  const companies = (cands as unknown as Array<{ id: string; name: string; description: string | null; recent: number | string }>).filter((r) => Number(r.recent) >= 2);

  if (companies.length === 0) {
    return {
      companiesProcessed: 0, summariesWritten: 0, newMarketsCreated: 0,
      marketsArchived: archived, errors: 0, skipped: false, durationMs: Date.now() - start,
    };
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let summariesWritten = 0;
  let newMarketsCreated = 0;
  let errors = 0;

  for (const c of companies) {
    try {
      const events = (await db.execute(sql`
        SELECT source, ts, text
        FROM raw_events
        WHERE company_id = ${c.id}
          AND ts >= NOW() - INTERVAL '14 days'
        ORDER BY ts DESC LIMIT 15
      `)) as unknown as Array<{ source: string; ts: Date; text: string | null }>;

      const existing = await db
        .select({ title: schema.markets.title })
        .from(schema.markets)
        .where(and(eq(schema.markets.companyId, c.id), eq(schema.markets.status, "open")));
      const existingLines = existing.map((m) => `- ${m.title}`).join("\n") || "(none)";

      const eventLines = events
        .map((e) => `- [${e.source} ${new Date(e.ts).toISOString().slice(0, 16)}] ${(e.text ?? "").slice(0, 220)}`)
        .join("\n") || "(no recent events)";

      const userMsg = `Company: ${c.name}
One-liner: ${c.description ?? "—"}
Today: ${new Date().toISOString().slice(0, 10)}

Existing open markets:
${existingLines}

Recent events (last 14 days, newest first):
${eventLines}

Write the summary and propose 0-2 NEW specific markets.`;

      try { await checkBudget(); }
      catch (e) {
        if (e instanceof LlmBudgetExceededError) {
          errors += 1;
          break;
        }
        throw e;
      }

      const resp = await client.messages.create({
        model: MODEL,
        max_tokens: 1000,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMsg }],
      });
      await recordLlmCall({
        worker: "live-agent",
        model: MODEL,
        inputTokens: resp.usage?.input_tokens ?? 0,
        outputTokens: resp.usage?.output_tokens ?? 0,
      });
      const block = resp.content.find((b) => b.type === "text");
      if (!block || block.type !== "text") { errors += 1; continue; }
      const parsed = safeParse(block.text);
      if (!parsed) { errors += 1; continue; }

      // Update agent_summary on ALL open markets for this company
      const upd = await db
        .update(schema.markets)
        .set({ agentSummary: parsed.summary, agentSummaryUpdatedAt: new Date() })
        .where(and(eq(schema.markets.companyId, c.id), eq(schema.markets.status, "open")))
        .returning({ id: schema.markets.id });
      summariesWritten += upd.length;

      // Insert new markets, capped per co
      const toInsert = parsed.new_markets.slice(0, MAX_NEW_MARKETS_PER_CO);
      for (const m of toInsert) {
        const closesAt = new Date(m.closes_at);
        if (Number.isNaN(closesAt.getTime())) continue;
        const id = `agent-${c.id}-${slugify(m.title)}-${Math.floor(Date.now() / 1000)}`.slice(0, 100);
        const ins = await db
          .insert(schema.markets)
          .values({
            id,
            companyId: c.id,
            title: m.title.slice(0, 200),
            description: m.description,
            resolutionCriteria: m.resolution_criteria,
            category: m.category,
            closesAt,
            status: "open",
            bParam: 80,
            autoGenerated: true,
            autoGenSource: "agent",
            agentSummary: parsed.summary,
            agentSummaryUpdatedAt: new Date(),
          })
          .onConflictDoNothing()
          .returning({ id: schema.markets.id });
        if (ins.length > 0) newMarketsCreated += 1;
      }
    } catch {
      errors += 1;
    }
  }

  return {
    companiesProcessed: companies.length,
    summariesWritten,
    newMarketsCreated,
    marketsArchived: archived,
    errors,
    skipped: false,
    durationMs: Date.now() - start,
  };
}
