import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionAdmin } from "@/lib/auth";
import { executeResolve } from "@/lib/resolve";
import { enforceRateLimit } from "@/lib/rate-limit";
import { checkSameOrigin } from "@/lib/csrf";
import { reportError } from "@/lib/observability";

const Body = z.object({
  marketId: z.string().min(1),
  outcome: z.enum(["yes", "no", "invalid"]),
  note: z.string().max(500).optional(),
});

export async function POST(req: Request) {
  if (!checkSameOrigin(req)) return NextResponse.json({ error: "bad origin" }, { status: 403 });
  const admin = await getSessionAdmin();
  if (!admin) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  // 5 resolutions per admin per minute is plenty.
  const limited = await enforceRateLimit({ key: `resolve:admin:${admin.id}`, max: 5, windowSec: 60 });
  if (limited) return limited;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const result = await executeResolve({
      marketId: parsed.data.marketId,
      outcome: parsed.data.outcome,
      resolvedByUserId: admin.id,
      note: parsed.data.note,
    });
    return NextResponse.json(result);
  } catch (err) {
    reportError(err, { route: "admin/resolve", admin: admin.id, body: parsed.data });
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
