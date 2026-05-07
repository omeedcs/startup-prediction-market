import { db, schema } from "@/db/client";
import { eq, isNull, sql } from "drizzle-orm";
import { sourceWeight, CATEGORIES } from "@/workers/classifier";
import { env } from "@/lib/env";
import Anthropic from "@anthropic-ai/sdk";

/**
 * Backfill relevance + category on existing event_classifications.
 *
 * Modes:
 *   --mode=heuristic (default, free, fast)
 *     relevance := sourceWeight × verdictBoost
 *     category  := keyword-matched from event text
 *   --mode=llm (paid, slow, more accurate)
 *     re-classify each NULL-relevance row by calling Claude with the new prompt
 *
 * Flags:
 *   --limit N     limit processed rows (default unlimited for heuristic, 200 for llm)
 *   --dry-run     compute and print stats but don't write
 */

const args = process.argv.slice(2);
const flag = (k: string) => args.find((a) => a === `--${k}` || a.startsWith(`--${k}=`));
const flagVal = (k: string) => {
  const a = args.find((x) => x.startsWith(`--${k}=`));
  return a ? a.split("=").slice(1).join("=") : null;
};

const MODE = (flagVal("mode") ?? "heuristic") as "heuristic" | "llm";
const LIMIT = Number(flagVal("limit")) || (MODE === "llm" ? 200 : Number.MAX_SAFE_INTEGER);
const DRY = !!flag("dry-run");

const VERDICT_BOOST: Record<string, number> = {
  RESOLVES_MARKET: 1.0,
  SUGGESTS_MARKET: 0.85,
  IRRELEVANT: 0.25,
};

const CATEGORY_KEYWORDS: Array<{ category: string; words: string[] }> = [
  { category: "fundraise", words: ["raised $", "raises $", "secures $", "closes $", "series a", "series b", "series c", "series d", "series e", "valuation", "seed round", "round", "funding", "led by"] },
  { category: "shutdown", words: ["shut down", "shutdown", "shutters", "ceased", "bankrupt", "wind down", "winding down", "dissolve", "out of business", "closing"] },
  { category: "acquisition", words: ["acquired by", "acquires", "acquisition", "buyout", "merger", "merges with"] },
  { category: "controversy", words: ["scandal", "controversy", "fraud", "investigation", "lawsuit", "sued", "fired", "ousted", "apologize", "backlash", "called out", "doj investigation", "sec investigation"] },
  { category: "leadership", words: ["ceo", "cto", "founder departs", "stepping down", "resigns", "new chief", "appoint", "hires", "joins as"] },
  { category: "launch", words: ["launches", "launch", "now generally available", "ga release", "public beta", "released", "ships"] },
  { category: "press", words: ["techcrunch", "bloomberg", "wsj", "wall street journal", "new york times", "reuters", "forbes", "interview", "podcast"] },
  { category: "product", words: ["update", "feature", "version", "v1.", "v2.", "v3.", "new product", "introducing"] },
];

function inferCategory(text: string | null): string {
  if (!text) return "other";
  const t = text.toLowerCase();
  for (const { category, words } of CATEGORY_KEYWORDS) {
    for (const w of words) {
      if (t.includes(w)) return category;
    }
  }
  return "other";
}

async function runHeuristic(): Promise<void> {
  console.log(`[heuristic] limit=${LIMIT}, dry-run=${DRY}`);

  const rows = await db.execute(sql`
    SELECT ec.id, ec.verdict, ec.confidence, re.source, re.text
    FROM event_classifications ec
    INNER JOIN raw_events re ON re.id = ec.raw_event_id
    WHERE ec.relevance IS NULL
    LIMIT ${LIMIT}
  `);

  const list = rows as unknown as Array<{
    id: number; verdict: string; confidence: number; source: string; text: string | null;
  }>;
  console.log(`found ${list.length} rows with NULL relevance`);

  let updated = 0;
  const catCounts: Record<string, number> = {};

  for (const r of list) {
    const sw = sourceWeight(r.source);
    const vb = VERDICT_BOOST[r.verdict] ?? 0.5;
    const relevance = Math.max(0, Math.min(1, sw * vb));
    const category = inferCategory(r.text);
    catCounts[category] = (catCounts[category] ?? 0) + 1;

    if (!DRY) {
      await db
        .update(schema.eventClassifications)
        .set({ relevance, category })
        .where(eq(schema.eventClassifications.id, r.id));
    }
    updated += 1;
    if (updated % 500 === 0) console.log(`  ${updated}/${list.length}…`);
  }

  console.log(`done. ${DRY ? "would update" : "updated"} ${updated} rows`);
  console.log("category distribution:", catCounts);
}

async function runLLM(): Promise<void> {
  if (!env.ANTHROPIC_API_KEY) {
    throw new Error("ANTHROPIC_API_KEY not set; cannot run --mode=llm");
  }
  console.log(`[llm] limit=${LIMIT}, dry-run=${DRY}`);

  const MODEL = "claude-haiku-4-5-20251001";
  const SYSTEM_PROMPT = `You are reclassifying existing event-classifications for a startup prediction market platform.

For each (company, event), return a single JSON object:
{
  "relevance": 0.0..1.0,
  "category": "fundraise" | "shutdown" | "acquisition" | "press" | "controversy" | "launch" | "leadership" | "product" | "other"
}

- "relevance" = how much the event is ABOUT this company. 1.0 = the company is the subject; 0.5 = meaningfully discussed; 0.2 = mentioned in passing; 0.0 = name collision or unrelated.
- "category" = the type of news. Use "other" for tutorials, opinion, threads.
- Be skeptical of name collisions, HN comments, and Show HN posts.
- Always return valid JSON, no markdown.`;

  const rows = await db.execute(sql`
    SELECT ec.id, ec.verdict, re.source, re.text, re.url, re.ts,
      c.name AS company_name, c.description AS company_description
    FROM event_classifications ec
    INNER JOIN raw_events re ON re.id = ec.raw_event_id
    INNER JOIN companies c ON c.id = ec.company_id
    WHERE ec.relevance IS NULL
    ORDER BY re.ts DESC
    LIMIT ${LIMIT}
  `);

  const list = rows as unknown as Array<{
    id: number; verdict: string; source: string; text: string | null; url: string | null;
    ts: Date; company_name: string; company_description: string | null;
  }>;
  console.log(`found ${list.length} rows; calling Claude…`);

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let updated = 0;
  let errors = 0;

  for (const r of list) {
    try {
      const userMessage = `Company: ${r.company_name}
Company description: ${r.company_description ?? "—"}

Event source: ${r.source}
Event timestamp: ${r.ts.toISOString()}
Event URL: ${r.url ?? "—"}
Event text:
${r.text ?? "(empty)"}`;

      const response = await client.messages.create({
        model: MODEL,
        max_tokens: 100,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }],
      });
      const block = response.content.find((c) => c.type === "text");
      if (!block || block.type !== "text") { errors += 1; continue; }
      const stripped = block.text.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
      const parsed = JSON.parse(stripped) as { relevance: number; category: string };
      const cat = (CATEGORIES as readonly string[]).includes(parsed.category) ? parsed.category : "other";
      const finalRelevance = Math.max(0, Math.min(1, Number(parsed.relevance) * sourceWeight(r.source)));

      if (!DRY) {
        await db
          .update(schema.eventClassifications)
          .set({ relevance: finalRelevance, category: cat })
          .where(eq(schema.eventClassifications.id, r.id));
      }
      updated += 1;
      if (updated % 25 === 0) console.log(`  ${updated}/${list.length}…`);
    } catch (err) {
      errors += 1;
      console.error(`  error on row ${r.id}:`, err instanceof Error ? err.message : err);
    }
  }

  console.log(`done. ${DRY ? "would update" : "updated"} ${updated} rows; errors=${errors}`);
}

async function main() {
  if (MODE === "llm") await runLLM();
  else await runHeuristic();
  process.exit(0);
}

await main();
