import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";
import { env } from "@/lib/env";

/**
 * Daily LLM spend ledger + kill switch. Every Anthropic call goes through
 * `recordLlmCall()` which writes a row and updates the running total.
 * Before each call, `checkBudget()` throws if the rolling 24h spend
 * exceeds SPM_LLM_DAILY_USD_CAP.
 *
 * Pricing (claude-haiku-4-5, USD per 1M tokens):
 *   input  $1.00
 *   output $5.00
 *
 * For other models, override via the `priceUsdPerMillion` arg.
 */

const HAIKU_INPUT_USD_PER_M = 1.0;
const HAIKU_OUTPUT_USD_PER_M = 5.0;

export type LlmCallInfo = {
  worker: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  ok?: boolean;
  error?: string | null;
};

export class LlmBudgetExceededError extends Error {
  constructor(public usedUsd: number, public capUsd: number) {
    super(`LLM daily budget exceeded: $${usedUsd.toFixed(4)} / $${capUsd.toFixed(2)}`);
    this.name = "LlmBudgetExceededError";
  }
}

function estimateUsd(input: number, output: number, model: string): number {
  // For non-haiku models, scale up proportionally as a rough guard.
  if (model.includes("opus")) {
    return (input * 15) / 1e6 + (output * 75) / 1e6;
  }
  if (model.includes("sonnet")) {
    return (input * 3) / 1e6 + (output * 15) / 1e6;
  }
  return (input * HAIKU_INPUT_USD_PER_M) / 1e6 + (output * HAIKU_OUTPUT_USD_PER_M) / 1e6;
}

/** Sum of est_usd in the last 24 hours. */
async function dailySpendUsd(): Promise<number> {
  const result = await db.execute(sql`
    SELECT COALESCE(SUM(est_usd), 0) AS spent
    FROM llm_calls
    WHERE occurred_at >= NOW() - INTERVAL '24 hours'
  `);
  const rows = result as unknown as Array<{ spent: number | string }>;
  return Number(rows[0]?.spent ?? 0);
}

/**
 * Throws LlmBudgetExceededError if today's spend is at or above the cap.
 * Call this BEFORE making the LLM request.
 */
export async function checkBudget(): Promise<void> {
  const cap = env.SPM_LLM_DAILY_USD_CAP;
  if (cap <= 0) return; // explicit zero disables the check
  const spent = await dailySpendUsd();
  if (spent >= cap) {
    throw new LlmBudgetExceededError(spent, cap);
  }
}

export async function recordLlmCall(info: LlmCallInfo): Promise<number> {
  const estUsd = estimateUsd(info.inputTokens, info.outputTokens, info.model);
  await db.insert(schema.llmCalls).values({
    worker: info.worker,
    model: info.model,
    inputTokens: info.inputTokens,
    outputTokens: info.outputTokens,
    estUsd,
    ok: info.ok ?? true,
    error: info.error ?? null,
  });
  return estUsd;
}

export async function getDailySpend(): Promise<{ spent: number; cap: number; ok: boolean }> {
  const cap = env.SPM_LLM_DAILY_USD_CAP;
  const spent = await dailySpendUsd();
  return { spent, cap, ok: spent < cap };
}
