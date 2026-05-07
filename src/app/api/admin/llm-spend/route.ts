import { NextResponse } from "next/server";
import { getSessionAdmin } from "@/lib/auth";
import { getDailySpend } from "@/lib/llm-budget";
import { db } from "@/db/client";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await getSessionAdmin();
  if (!admin) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const totals = await getDailySpend();
  const byWorker = await db.execute(sql`
    SELECT worker,
      COUNT(*)::int AS calls,
      SUM(input_tokens)::int AS input_tokens,
      SUM(output_tokens)::int AS output_tokens,
      SUM(est_usd)::float AS spent
    FROM llm_calls
    WHERE occurred_at >= NOW() - INTERVAL '24 hours'
    GROUP BY worker
    ORDER BY spent DESC
  `);

  return NextResponse.json({ totals, byWorker });
}
