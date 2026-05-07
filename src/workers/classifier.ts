import Anthropic from "@anthropic-ai/sdk";
import { db, schema } from "@/db/client";
import { eq, sql, desc } from "drizzle-orm";
import { env } from "@/lib/env";
import { checkBudget, recordLlmCall, LlmBudgetExceededError } from "@/lib/llm-budget";

/**
 * Reads new raw_events that haven't been classified yet, asks Claude
 * "is this market-relevant for [company]?" and writes results to
 * event_classifications.
 *
 * The classifier output decides whether downstream we (a) auto-resolve
 * an open market, (b) auto-suggest a new market, or (c) hide it.
 */

const MODEL = "claude-haiku-4-5-20251001";
const BATCH_SIZE = 25;

export const CATEGORIES = [
  "fundraise",
  "shutdown",
  "acquisition",
  "press",
  "controversy",
  "launch",
  "leadership",
  "product",
  "other",
] as const;

type Category = (typeof CATEGORIES)[number];

/**
 * Per-source default weight. Final stored `relevance` is
 *   sourceWeight * llmRelevance.
 * This lowers the floor for low-signal sources (HN comments, Show HN,
 * Reddit self-posts) before they pollute the feed.
 */
export const SOURCE_WEIGHTS: Record<string, number> = {
  // Authoritative
  sec: 1.0,
  graveyard: 1.0,
  website: 0.9,
  // High signal
  tc: 0.95,
  techcrunch: 0.95,
  news: 0.85,
  cb: 0.9,
  yc: 0.9,
  ph: 0.7,
  producthunt: 0.7,
  // Mixed signal
  gh: 0.65,
  github: 0.65,
  jobs: 0.7,
  // Social: noisy by default
  hn: 0.55,
  reddit: 0.5,
  bsky: 0.45,
  bluesky: 0.45,
  ih: 0.5,
  indiehackers: 0.5,
  x: 0.6,
};

export function sourceWeight(source: string): number {
  return SOURCE_WEIGHTS[source] ?? 0.5;
}

const SYSTEM_PROMPT = `You are an event classifier for a startup prediction market platform.

For each (company, event) pair, decide:
1. Is this event materially relevant to a betting market about that company's outcome (fundraising, shutdown, acquisition, controversy, leadership change, product launch, press)?
2. How likely is the event actually about THIS company vs. a name-collision or off-topic mention?

Return a JSON object with these fields:
{
  "verdict": "RESOLVES_MARKET" | "SUGGESTS_MARKET" | "IRRELEVANT",
  "confidence": 0.0..1.0,
  "relevance": 0.0..1.0,
  "category": "fundraise" | "shutdown" | "acquisition" | "press" | "controversy" | "launch" | "leadership" | "product" | "other",
  "reason": "one sentence",
  "suggested_market_title": "string or null"
}

Rules:
- "RESOLVES_MARKET": direct evidence of an outcome (announces $10M Series A, files for bankruptcy, gets acquired, CEO resigns).
- "SUGGESTS_MARKET": hints at a future outcome that would make a good market (founder hints at fundraise, product about to launch, viral controversy brewing).
- "IRRELEVANT": noise, random unrelated mention, name collision, low-quality content, generic listicle, comment thread that just mentions the name in passing.

- "confidence" is your certainty in the verdict.
- "relevance" is how much the event is ABOUT this company. 1.0 = the company is the subject; 0.5 = the company is meaningfully discussed but not the focus; 0.2 = mentioned in passing or in a list; 0.0 = name collision or unrelated.
- "category" is the type of news. Use "other" for tutorials, opinion, threads, etc.
- Be skeptical of name collisions: if the company name might match a band, common word, or different entity, mark IRRELEVANT and lower relevance.
- Be skeptical of HN comments and Show HN posts: an HN top-level submission about a launch can be high-relevance, but a comment thread tangentially mentioning the company should be low.
- Always return valid JSON, no markdown fences.`;

type ClassifierOutput = {
  verdict: "RESOLVES_MARKET" | "SUGGESTS_MARKET" | "IRRELEVANT";
  confidence: number;
  relevance: number;
  category: Category;
  reason: string;
  suggested_market_title: string | null;
};

export type ClassifySummary = {
  pending: number;
  classified: number;
  errors: { rawEventId: number; error: string }[];
  skipped: boolean;
  durationMs: number;
};

function clamp01(n: unknown): number {
  const x = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(1, x));
}

function safeParse(text: string): ClassifierOutput | null {
  try {
    const stripped = text
      .trim()
      .replace(/^```(?:json)?\s*/, "")
      .replace(/\s*```$/, "");
    const parsed = JSON.parse(stripped) as Partial<ClassifierOutput>;
    if (!parsed.verdict || typeof parsed.confidence !== "number") return null;
    if (!["RESOLVES_MARKET", "SUGGESTS_MARKET", "IRRELEVANT"].includes(parsed.verdict)) return null;
    const cat = (CATEGORIES as readonly string[]).includes(parsed.category as string)
      ? (parsed.category as Category)
      : "other";
    return {
      verdict: parsed.verdict,
      confidence: clamp01(parsed.confidence),
      relevance: clamp01(parsed.relevance ?? (parsed.verdict === "IRRELEVANT" ? 0.2 : 0.7)),
      category: cat,
      reason: String(parsed.reason ?? ""),
      suggested_market_title: parsed.suggested_market_title ?? null,
    };
  } catch {
    return null;
  }
}

export async function runClassifier(): Promise<ClassifySummary> {
  const start = Date.now();
  if (!env.ANTHROPIC_API_KEY) {
    return {
      pending: 0,
      classified: 0,
      errors: [],
      skipped: true,
      durationMs: Date.now() - start,
    };
  }

  const pending = await db
    .select({
      eventId: schema.rawEvents.id,
      eventText: schema.rawEvents.text,
      eventUrl: schema.rawEvents.url,
      eventSource: schema.rawEvents.source,
      eventTs: schema.rawEvents.ts,
      companyId: schema.rawEvents.companyId,
      companyName: schema.companies.name,
      companyDescription: schema.companies.description,
    })
    .from(schema.rawEvents)
    .innerJoin(schema.companies, eq(schema.rawEvents.companyId, schema.companies.id))
    .where(
      sql`NOT EXISTS (
        SELECT 1 FROM ${schema.eventClassifications} ec
        WHERE ec.raw_event_id = ${schema.rawEvents.id}
          AND ec.model = ${MODEL}
      )`,
    )
    .orderBy(desc(schema.rawEvents.ts))
    .limit(BATCH_SIZE);

  if (pending.length === 0) {
    return { pending: 0, classified: 0, errors: [], skipped: false, durationMs: Date.now() - start };
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let classified = 0;
  const errors: ClassifySummary["errors"] = [];

  for (const ev of pending) {
    if (!ev.companyId || !ev.companyName) continue;

    // Pre-filter: empty text or no whole-word company-name match → IRRELEVANT
    // without an LLM call. Saves $$ on obvious noise.
    const text = ev.eventText ?? "";
    const hasText = text.trim().length >= 5;
    const escaped = ev.companyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordMatch = hasText && new RegExp(`\\b${escaped}\\b`, "i").test(text);
    if (!hasText || !wordMatch) {
      await db
        .insert(schema.eventClassifications)
        .values({
          rawEventId: ev.eventId,
          companyId: ev.companyId,
          verdict: "IRRELEVANT",
          confidence: 0.95,
          relevance: 0,
          category: "other",
          reason: !hasText ? "empty text" : "no whole-word company-name match",
          model: MODEL,
        })
        .onConflictDoNothing({
          target: [schema.eventClassifications.rawEventId, schema.eventClassifications.model],
        });
      classified += 1;
      continue;
    }

    try {
      try { await checkBudget(); }
      catch (e) {
        if (e instanceof LlmBudgetExceededError) {
          errors.push({ rawEventId: ev.eventId, error: e.message });
          break;
        }
        throw e;
      }

      const userMessage = `Company: ${ev.companyName}
Company description: ${ev.companyDescription ?? "—"}

Event source: ${ev.eventSource}
Event timestamp: ${ev.eventTs.toISOString()}
Event URL: ${ev.eventUrl ?? "—"}
Event text:
${ev.eventText ?? "(empty)"}`;

      const response = await client.messages.create({
        model: MODEL,
        max_tokens: 350,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }],
      });
      await recordLlmCall({
        worker: "classifier",
        model: MODEL,
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
      });

      const block = response.content.find((c) => c.type === "text");
      if (!block || block.type !== "text") {
        errors.push({ rawEventId: ev.eventId, error: "no text block in response" });
        continue;
      }
      const parsed = safeParse(block.text);
      if (!parsed) {
        errors.push({ rawEventId: ev.eventId, error: `unparseable: ${block.text.slice(0, 120)}` });
        continue;
      }

      // Multiply LLM relevance by per-source weight to dampen low-signal sources
      const finalRelevance = clamp01(parsed.relevance * sourceWeight(ev.eventSource));

      await db
        .insert(schema.eventClassifications)
        .values({
          rawEventId: ev.eventId,
          companyId: ev.companyId,
          verdict: parsed.verdict,
          confidence: parsed.confidence,
          relevance: finalRelevance,
          category: parsed.category,
          reason: parsed.reason,
          suggestedMarketTitle: parsed.suggested_market_title,
          model: MODEL,
        })
        .onConflictDoNothing({
          target: [schema.eventClassifications.rawEventId, schema.eventClassifications.model],
        });
      classified += 1;
    } catch (err) {
      errors.push({
        rawEventId: ev.eventId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    pending: pending.length,
    classified,
    errors,
    skipped: false,
    durationMs: Date.now() - start,
  };
}
