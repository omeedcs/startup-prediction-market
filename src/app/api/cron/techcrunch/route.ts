import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runTechCrunchPoller } from "@/workers/techcrunch-poller";
import { rePriceIfInserted } from "@/lib/cron-helpers";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const summary = await runTechCrunchPoller();
    console.log("[cron/techcrunch]", summary);
    const trigger = await rePriceIfInserted(summary);
    return NextResponse.json({ ok: true, summary, ...trigger });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
