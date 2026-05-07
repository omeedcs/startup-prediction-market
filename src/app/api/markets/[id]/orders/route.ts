import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUserId } from "@/lib/auth";
import { createOrder } from "@/lib/limit-orders";
import { enforceRateLimit } from "@/lib/rate-limit";
import { checkSameOrigin } from "@/lib/csrf";

const body = z.object({
  orderType: z.enum(["limit_buy", "limit_sell", "stop_loss", "take_profit"]),
  side: z.enum(["buy_yes", "buy_no", "sell_yes", "sell_no"]),
  shares: z.number().positive().finite(),
  triggerPrice: z.number().min(0).max(1),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!checkSameOrigin(req)) return NextResponse.json({ error: "bad origin" }, { status: 403 });
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const limited = await enforceRateLimit({ key: `orders:user:${userId}`, max: 30, windowSec: 60 });
  if (limited) return limited;
  const { id } = await ctx.params;
  let parsed;
  try { parsed = body.parse(await req.json()); }
  catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "bad request" }, { status: 400 });
  }
  try {
    const order = await createOrder({ userId, marketId: id, ...parsed });
    return NextResponse.json({ ok: true, order });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
