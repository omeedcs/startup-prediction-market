import { runEventTriggerPricer } from "@/workers/event-trigger-pricer";

/**
 * Runs after a successful poller. If the poller inserted any events,
 * immediately re-price affected markets. Returns a summary that can be
 * merged into the cron response.
 */
export async function rePriceIfInserted<T extends { inserted: number }>(
  pollResult: T,
): Promise<{ pricer: { companiesTouched: number; marketsNudged: number } | null }> {
  if (pollResult.inserted <= 0) return { pricer: null };
  try {
    const r = await runEventTriggerPricer(15);
    return {
      pricer: { companiesTouched: r.companiesTouched, marketsNudged: r.marketsNudged },
    };
  } catch {
    return { pricer: null };
  }
}
