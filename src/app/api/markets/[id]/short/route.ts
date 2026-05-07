import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUserId } from "@/lib/auth";
import { openShort } from "@/lib/short";
import { enforceRateLimit } from "@/lib/rate-limit";
import { checkSameOrigin } from "@/lib/csrf";

const body = z.object({
  side: z.enum(["yes", "no"]),
  shares: z.number().positive().finite(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!checkSameOrigin(req)) return NextResponse.json({ error: "bad origin" }, { status: 403 });
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const limited = await enforceRateLimit({ key: `short:user:${userId}`, max: 30, windowSec: 60 });
  if (limited) return limited;
  const { id } = await ctx.params;
  let parsed;
  try { parsed = body.parse(await req.json()); }
  catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "bad request" }, { status: 400 });
  }
  try {
    const result = await openShort({ userId, marketId: id, ...parsed });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
