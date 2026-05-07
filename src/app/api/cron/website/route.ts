import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runWebsiteMonitor } from "@/workers/website-monitor";
import { runEventTriggerPricer } from "@/workers/event-trigger-pricer";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const monitor = await runWebsiteMonitor();
    // Re-price markets for any company whose website just changed
    const repricer = monitor.changed > 0 ? await runEventTriggerPricer(60) : null;
    return NextResponse.json({ ok: true, monitor, repricer });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
