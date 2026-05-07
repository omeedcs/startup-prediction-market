import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runAllPortfolios } from "@/workers/portfolio-poller";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // On Vercel cron, force-disable Playwright (chromium binary doesn't ship
  // in serverless functions). Static fetches still run.
  if (process.env.VERCEL === "1") process.env.SPM_DISABLE_PLAYWRIGHT = "1";
  try {
    const summaries = await runAllPortfolios();
    return NextResponse.json({ ok: true, summaries });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
