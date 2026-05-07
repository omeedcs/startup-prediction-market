import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runHNPoller } from "@/workers/hn-poller";
import { rePriceIfInserted } from "@/lib/cron-helpers";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  const auth = req.headers.get("authorization");
  if (auth !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const summary = await runHNPoller();
    const trigger = await rePriceIfInserted(summary);
    console.log("[cron/hn]", summary, trigger);
    return NextResponse.json({ ok: true, summary, ...trigger });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[cron/hn] failed", err);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
