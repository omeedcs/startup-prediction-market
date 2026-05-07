import { NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/auth";
import { cancelOrder } from "@/lib/limit-orders";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "not logged in" }, { status: 401 });
  const { id } = await ctx.params;
  const orderId = Number(id);
  if (!Number.isFinite(orderId)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  try {
    await cancelOrder({ userId, orderId });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
