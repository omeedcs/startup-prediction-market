import Anthropic from "@anthropic-ai/sdk";
import { db, schema } from "@/db/client";
import { eq, sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { checkBudget, recordLlmCall, LlmBudgetExceededError } from "@/lib/llm-budget";

/**
 * For each raw_event whose classifier says category='fundraise', call Claude
 * to extract structured fields: amount, round_type, lead_investor,
 * valuation. Insert into funding_rounds, then refresh denormalized
 * companies.{total_raised_usd, last_round_type, last_round_at}.
 *
 * One LLM call per fundraise event. Keeps batches small. Uses
 * onConflictDoNothing on (source_event_id) so re-runs are idempotent.
 */

const MODEL = "claude-haiku-4-5-20251001";
const BATCH_SIZE = 20;

const ROUND_TYPES = [
  "pre_seed",
  "seed",
  "series_a",
  "series_b",
  "series_c",
  "series_d",
  "series_e",
  "series_f",
  "growth",
  "mezzanine",
  "ipo",
  "secondary",
  "debt",
  "grant",
  "bridge",
  "convertible",
  "other",
] as const;

type RoundType = (typeof ROUND_TYPES)[number];

type ExtractorOutput = {
  amount_usd: number | null;
  round_type: RoundType;
  lead_investor: string | null;
  investors: string[];
  valuation_usd: number | null;
  notes: string | null;
};

export type FundingExtractSummary = {
  pending: number;
  extracted: number;
  errors: { rawEventId: number; error: string }[];
  skipped: boolean;
  durationMs: number;
};

const SYSTEM_PROMPT = `You extract structured funding-round data from event text.

Return ONLY valid JSON, no markdown:
{
  "amount_usd": number | null,           // total raised in USD (e.g. 50000000 for $50M). Null if no amount stated.
  "round_type": "pre_seed" | "seed" | "series_a" | "series_b" | "series_c" | "series_d" | "series_e" | "series_f" | "growth" | "mezzanine" | "ipo" | "secondary" | "debt" | "grant" | "bridge" | "convertible" | "other",
  "lead_investor": string | null,        // single firm name, no "led by"
  "investors": string[],                 // all investors mentioned, including lead, deduplicated
  "valuation_usd": number | null,        // post-money valuation USD if stated
  "notes": string | null                 // one short sentence if context is unusual
}

Rules:
- If the event text doesn't actually announce a round (just speculation, recap, or mention), return all nulls and round_type="other".
- For "$10M" → 10000000. "$1.2B" → 1200000000. "£" or "€" → convert assuming 1.0 (note in "notes").
- "Series A extension" or "extension round" → round_type="series_a", note "extension".
- "Bridge" → "bridge". "Pre-seed" or "Pre Seed" → "pre_seed".
- Do not invent investors; if not stated, return [].`;

function clamp(v: unknown, fallback: number | null): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  if (v < 0 || v > 1e13) return fallback;
  return v;
}

function safeParse(text: string): ExtractorOutput | null {
  try {
    const stripped = text.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
    const j = JSON.parse(stripped) as Partial<ExtractorOutput>;
    const round = (ROUND_TYPES as readonly string[]).includes(j.round_type as string)
      ? (j.round_type as RoundType)
      : "other";
    return {
      amount_usd: clamp(j.amount_usd, null),
      round_type: round,
      lead_investor: typeof j.lead_investor === "string" && j.lead_investor.trim() ? j.lead_investor.trim() : null,
      investors: Array.isArray(j.investors)
        ? j.investors.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 10)
        : [],
      valuation_usd: clamp(j.valuation_usd, null),
      notes: typeof j.notes === "string" && j.notes.trim() ? j.notes.trim() : null,
    };
  } catch {
    return null;
  }
}

async function refreshCompanyAggregates(companyId: string): Promise<void> {
  const result = await db.execute(sql`
    SELECT
      SUM(amount_usd) FILTER (WHERE amount_usd IS NOT NULL) AS total,
      (SELECT round_type FROM funding_rounds WHERE company_id = ${companyId} AND announced_at IS NOT NULL ORDER BY announced_at DESC LIMIT 1) AS last_type,
      (SELECT announced_at FROM funding_rounds WHERE company_id = ${companyId} AND announced_at IS NOT NULL ORDER BY announced_at DESC LIMIT 1) AS last_at
    FROM funding_rounds
    WHERE company_id = ${companyId}
  `);
  const rows = result as unknown as Array<{ total: number | null; last_type: string | null; last_at: Date | null }>;
  const r = rows[0];
  if (!r) return;
  await db
    .update(schema.companies)
    .set({
      totalRaisedUsd: r.total,
      lastRoundType: r.last_type,
      lastRoundAt: r.last_at,
    })
    .where(eq(schema.companies.id, companyId));
}

export async function runFundingExtractor(): Promise<FundingExtractSummary> {
  const start = Date.now();
  if (!env.ANTHROPIC_API_KEY) {
    return { pending: 0, extracted: 0, errors: [], skipped: true, durationMs: Date.now() - start };
  }

  // Pull fundraise-classified events that don't yet have a funding_round row.
  const result = await db.execute(sql`
    SELECT re.id AS event_id, re.text, re.url, re.ts, re.company_id, c.name AS company_name
    FROM event_classifications ec
    INNER JOIN raw_events re ON re.id = ec.raw_event_id
    INNER JOIN companies c ON c.id = re.company_id
    WHERE ec.category = 'fundraise'
      AND ec.verdict != 'IRRELEVANT'
      AND COALESCE(ec.relevance, 1.0) >= 0.4
      AND NOT EXISTS (
        SELECT 1 FROM funding_rounds fr WHERE fr.source_event_id = re.id
      )
    ORDER BY re.ts DESC
    LIMIT ${BATCH_SIZE}
  `);
  const pending = result as unknown as Array<{
    event_id: number; text: string | null; url: string | null; ts: Date;
    company_id: string; company_name: string;
  }>;

  if (pending.length === 0) {
    return { pending: 0, extracted: 0, errors: [], skipped: false, durationMs: Date.now() - start };
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const errors: FundingExtractSummary["errors"] = [];
  let extracted = 0;
  const touchedCompanies = new Set<string>();

  for (const ev of pending) {
    if (!ev.text || ev.text.trim().length < 5) {
      // Mark with a stub so we don't re-process
      await db.insert(schema.fundingRounds).values({
        companyId: ev.company_id,
        roundType: "other",
        sourceEventId: ev.event_id,
        sourceUrl: ev.url,
        extractor: "skip-empty",
      }).onConflictDoNothing();
      continue;
    }
    try {
      try { await checkBudget(); }
      catch (e) {
        if (e instanceof LlmBudgetExceededError) {
          errors.push({ rawEventId: ev.event_id, error: e.message });
          break;
        }
        throw e;
      }

      const userMessage = `Company: ${ev.company_name}
Date: ${ev.ts.toISOString().slice(0, 10)}
URL: ${ev.url ?? "—"}

Event text:
${ev.text}`;

      const response = await client.messages.create({
        model: MODEL,
        max_tokens: 350,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }],
      });
      await recordLlmCall({
        worker: "funding-extractor",
        model: MODEL,
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
      });
      const block = response.content.find((c) => c.type === "text");
      if (!block || block.type !== "text") {
        errors.push({ rawEventId: ev.event_id, error: "no text block" });
        continue;
      }
      const parsed = safeParse(block.text);
      if (!parsed) {
        errors.push({ rawEventId: ev.event_id, error: `unparseable: ${block.text.slice(0, 120)}` });
        continue;
      }

      await db
        .insert(schema.fundingRounds)
        .values({
          companyId: ev.company_id,
          roundType: parsed.round_type,
          amountUsd: parsed.amount_usd,
          announcedAt: ev.ts,
          leadInvestor: parsed.lead_investor,
          investors: parsed.investors,
          valuationUsd: parsed.valuation_usd,
          sourceEventId: ev.event_id,
          sourceUrl: ev.url,
          extractor: MODEL,
          notes: parsed.notes,
        })
        .onConflictDoNothing({ target: schema.fundingRounds.sourceEventId });

      touchedCompanies.add(ev.company_id);
      extracted += 1;
    } catch (err) {
      errors.push({
        rawEventId: ev.event_id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Refresh denormalized aggregates
  for (const cid of touchedCompanies) {
    try { await refreshCompanyAggregates(cid); } catch { /* ignore */ }
  }

  return {
    pending: pending.length,
    extracted,
    errors,
    skipped: false,
    durationMs: Date.now() - start,
  };
}
