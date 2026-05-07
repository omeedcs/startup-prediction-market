import { NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/auth";
import { closeShort } from "@/lib/short";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const { id } = await ctx.params;
  const borrowId = Number(id);
  if (!Number.isFinite(borrowId)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  try {
    const r = await closeShort({ userId, borrowId });
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
