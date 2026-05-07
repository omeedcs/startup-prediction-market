import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runEventTriggerPricer } from "@/workers/event-trigger-pricer";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Live event-triggered re-pricing. Runs on a fast cron and re-prices any
 * market whose company received new signal recently. Cheap when nothing
 * changed.
 */
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const summary = await runEventTriggerPricer(15);
    return NextResponse.json({ ok: true, summary });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
