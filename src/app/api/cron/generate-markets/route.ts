import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { runHeuristicGenerator } from "@/workers/heuristic-market-generator";
import { runAIProposer } from "@/workers/ai-market-proposer";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const heuristic = await runHeuristicGenerator({ maxCompanies: 4500 });
    const ai = await runAIProposer();
    return NextResponse.json({ ok: true, heuristic, ai });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
