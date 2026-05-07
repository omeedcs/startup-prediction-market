import { NextResponse } from "next/server";
import { loginOrCreate } from "@/lib/auth";
import { enforceRateLimit, getClientIp } from "@/lib/rate-limit";
import { checkSameOrigin } from "@/lib/csrf";
import { z } from "zod";

const body = z.object({ username: z.string() });

export async function POST(req: Request) {
  if (!checkSameOrigin(req)) return NextResponse.json({ error: "bad origin" }, { status: 403 });

  // Aggressive: 10 signups/logins per IP per minute, 30/hour.
  const m = await enforceRateLimit({ key: `auth:ip:${getClientIp(req)}`, max: 10, windowSec: 60 });
  if (m) return m;
  const h = await enforceRateLimit({ key: `auth:ip-h:${getClientIp(req)}`, max: 30, windowSec: 3600 });
  if (h) return h;

  let parsed;
  try {
    parsed = body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "username required" }, { status: 400 });
  }
  try {
    const userId = await loginOrCreate(parsed.username);
    return NextResponse.json({ ok: true, userId });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    );
  }
}
