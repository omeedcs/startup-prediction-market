import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { processLimitOrders } from "@/lib/limit-orders";
import { accrueShortInterest } from "@/lib/short";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const orders = await processLimitOrders();
    const interest = await accrueShortInterest();
    return NextResponse.json({ ok: true, orders, interest });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
