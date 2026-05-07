import { NextResponse } from "next/server";
import { db, schema } from "@/db/client";
import { and, eq, desc } from "drizzle-orm";
import { z } from "zod";
import { getSessionUserId } from "@/lib/auth";
import { enforceRateLimit } from "@/lib/rate-limit";
import { checkSameOrigin } from "@/lib/csrf";

export const dynamic = "force-dynamic";

const body = z.object({
  targetKind: z.enum(["market", "company"]),
  targetId: z.string().min(1).max(120),
  action: z.enum(["add", "remove"]),
});

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ items: [] });
  const items = await db
    .select()
    .from(schema.watchlist)
    .where(eq(schema.watchlist.userId, userId))
    .orderBy(desc(schema.watchlist.createdAt));
  return NextResponse.json({ items });
}

export async function POST(req: Request) {
  if (!checkSameOrigin(req)) return NextResponse.json({ error: "bad origin" }, { status: 403 });
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "not logged in" }, { status: 401 });

  const limited = await enforceRateLimit({ key: `watch:user:${userId}`, max: 60, windowSec: 60 });
  if (limited) return limited;

  let parsed;
  try { parsed = body.parse(await req.json()); }
  catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "bad request" }, { status: 400 });
  }

  if (parsed.action === "add") {
    await db
      .insert(schema.watchlist)
      .values({ userId, targetKind: parsed.targetKind, targetId: parsed.targetId })
      .onConflictDoNothing();
    return NextResponse.json({ ok: true, watching: true });
  }

  await db
    .delete(schema.watchlist)
    .where(and(
      eq(schema.watchlist.userId, userId),
      eq(schema.watchlist.targetKind, parsed.targetKind),
      eq(schema.watchlist.targetId, parsed.targetId),
    ));
  return NextResponse.json({ ok: true, watching: false });
}
