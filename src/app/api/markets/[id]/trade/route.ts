import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUserId } from "@/lib/auth";
import { executeTrade } from "@/lib/trade";
import { enforceRateLimit, getClientIp } from "@/lib/rate-limit";
import { checkSameOrigin } from "@/lib/csrf";
import { reportError } from "@/lib/observability";

const body = z.object({
  side: z.enum(["buy_yes", "buy_no", "sell_yes", "sell_no"]),
  shares: z.number().positive().finite(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!checkSameOrigin(req)) return NextResponse.json({ error: "bad origin" }, { status: 403 });

  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "not logged in" }, { status: 401 });

  // 30 trades / 60s per user, 60 trades / 60s per IP
  const limited = await enforceRateLimit({ key: `trade:user:${userId}`, max: 30, windowSec: 60 });
  if (limited) return limited;
  const ipLimit = await enforceRateLimit({
    key: `trade:ip:${getClientIp(req)}`, max: 60, windowSec: 60,
  });
  if (ipLimit) return ipLimit;

  const { id } = await ctx.params;
  let parsed;
  try {
    parsed = body.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "bad request" },
      { status: 400 },
    );
  }

  try {
    const result = await executeTrade({
      userId,
      marketId: id,
      side: parsed.side,
      shares: parsed.shares,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    reportError(err, { route: "trade", userId, marketId: id });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
