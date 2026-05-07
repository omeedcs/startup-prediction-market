import Anthropic from "@anthropic-ai/sdk";
import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";
import { env } from "@/lib/env";

/**
 * Reads recent event clusters per company and asks Claude to propose
 * 0-3 distinct, time-bounded prediction markets that are NOT already
 * covered by an existing open market on that company.
 *
 * Strategy:
 *   1. For top N companies by recent events (last 7 days):
 *      - Pull last 15 events
 *      - Pull existing open market titles
 *      - Ask Claude for new markets
 *   2. Insert proposed markets with auto_generated=true, auto_gen_source='claude'
 *
 * No-op without ANTHROPIC_API_KEY. Designed to run on a slow cron (hourly).
 */

const MODEL = "claude-haiku-4-5-20251001";
const MAX_COMPANIES = 20;

const SYSTEM_PROMPT = `You are a prediction market designer for a startup-tracking platform.

Given a YC company's recent activity (news mentions, social posts, fundraising signals)
and the list of markets that already exist on that company, propose 0-3 NEW
markets that are:
  1) time-bounded (a clear close date within the next 6 months)
  2) precisely resolvable (an unambiguous YES/NO from public information)
  3) distinct from existing markets on this company
  4) interesting to a tech-Twitter retail bettor (not boring "will the company still exist")
  5) grounded in the actual signal you see in the events (not generic hypotheticals)

Return JSON only:
{
  "markets": [
    {
      "title": "string, <90 chars",
      "description": "string, 1-3 sentences explaining context",
      "resolution_criteria": "string, precise resolution rule",
      "closes_at": "ISO 8601 date string, within next 6 months",
      "category": "fundraise" | "shutdown" | "acquisition" | "controversy" | "launch" | "leadership" | "product" | "press"
    }
  ]
}

Return an empty array if nothing interesting jumps out. Better to propose
nothing than propose noise. Do not duplicate existing markets.`;

type ProposedMarket = {
  title: string;
  description: string;
  resolution_criteria: string;
  closes_at: string;
  category: string;
};

export type ProposerSummary = {
  companiesEvaluated: number;
  proposed: number;
  inserted: number;
  errors: { companyId: string; error: string }[];
  skipped: boolean;
  durationMs: number;
};

function safeParse(text: string): { markets: ProposedMarket[] } | null {
  try {
    const stripped = text
      .trim()
      .replace(/^```(?:json)?\s*/, "")
      .replace(/\s*```$/, "");
    const parsed = JSON.parse(stripped);
    if (!parsed || !Array.isArray(parsed.markets)) return null;
    return parsed as { markets: ProposedMarket[] };
  } catch {
    return null;
  }
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export async function runAIProposer(): Promise<ProposerSummary> {
  const start = Date.now();
  if (!env.ANTHROPIC_API_KEY) {
    return {
      companiesEvaluated: 0,
      proposed: 0,
      inserted: 0,
      errors: [],
      skipped: true,
      durationMs: Date.now() - start,
    };
  }

  // Top companies by recent activity
  const result = await db.execute(sql`
    SELECT c.id, c.name, c.description,
      (SELECT count(*)::int FROM raw_events re
       WHERE re.company_id = c.id AND re.ts >= NOW() - INTERVAL '7 days') AS recent_events
    FROM companies c
    WHERE c.status = 'active'
    ORDER BY recent_events DESC, c.name ASC
    LIMIT ${MAX_COMPANIES}
  `);
  const companies = (result as unknown as Array<{
    id: string;
    name: string;
    description: string | null;
    recent_events: number | string;
  }>).filter((r) => Number(r.recent_events) > 0);

  if (companies.length === 0) {
    return {
      companiesEvaluated: 0,
      proposed: 0,
      inserted: 0,
      errors: [],
      skipped: false,
      durationMs: Date.now() - start,
    };
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let proposedTotal = 0;
  let insertedTotal = 0;
  const errors: ProposerSummary["errors"] = [];

  for (const c of companies) {
    try {
      // Last 15 events
      const events = await db.execute(sql`
        SELECT source, ts, text, url
        FROM raw_events
        WHERE company_id = ${c.id}
          AND ts >= NOW() - INTERVAL '14 days'
        ORDER BY ts DESC
        LIMIT 15
      `);
      const eventLines = (events as unknown as Array<{ source: string; ts: Date; text: string | null; url: string | null }>)
        .map((e) => `- [${e.source} ${new Date(e.ts).toISOString().slice(0, 16)}] ${(e.text ?? "").slice(0, 200)}`)
        .join("\n");

      // Existing markets
      const existingMarkets = await db
        .select({ title: schema.markets.title })
        .from(schema.markets)
        .where(sql`${schema.markets.companyId} = ${c.id} AND ${schema.markets.status} = 'open'`);
      const existingLines = existingMarkets.map((m) => `- ${m.title}`).join("\n") || "(none)";

      const userMessage = `Company: ${c.name}
Description: ${c.description ?? "—"}

Existing open markets on this company:
${existingLines}

Recent events (last 14 days, newest first):
${eventLines || "(no recent events)"}

Today: ${new Date().toISOString().slice(0, 10)}

Propose 0-3 NEW markets grounded in this signal.`;

      const response = await client.messages.create({
        model: MODEL,
        max_tokens: 800,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }],
      });
      const block = response.content.find((b) => b.type === "text");
      if (!block || block.type !== "text") {
        errors.push({ companyId: c.id, error: "no text in response" });
        continue;
      }
      const parsed = safeParse(block.text);
      if (!parsed) {
        errors.push({ companyId: c.id, error: `unparseable: ${block.text.slice(0, 80)}` });
        continue;
      }
      proposedTotal += parsed.markets.length;

      for (const m of parsed.markets) {
        const closesAt = new Date(m.closes_at);
        if (Number.isNaN(closesAt.getTime())) continue;
        const id = `claude-${c.id}-${slugify(m.title)}`.slice(0, 80);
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
            autoGenSource: "claude",
          })
          .onConflictDoNothing()
          .returning({ id: schema.markets.id });
        if (ins.length > 0) insertedTotal += 1;
      }
    } catch (err) {
      errors.push({
        companyId: c.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    companiesEvaluated: companies.length,
    proposed: proposedTotal,
    inserted: insertedTotal,
    errors,
    skipped: false,
    durationMs: Date.now() - start,
  };
}
