import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  // Pull top movers by 24h event count, with 7-bucket hourly histogram
  const result = await db.execute(sql`
    WITH top_co AS (
      SELECT
        c.id, c.name, c.batch_id,
        COUNT(*) FILTER (WHERE re.ts >= NOW() - INTERVAL '1 hour') AS events_1h,
        COUNT(*) FILTER (WHERE re.ts >= NOW() - INTERVAL '24 hours') AS events_24h
      FROM companies c
      JOIN raw_events re ON re.company_id = c.id
      WHERE c.status = 'active'
        AND re.ts >= NOW() - INTERVAL '24 hours'
      GROUP BY c.id, c.name, c.batch_id
      ORDER BY events_24h DESC, events_1h DESC
      LIMIT 12
    ),
    buckets AS (
      SELECT
        c.id AS company_id,
        bucket,
        COUNT(re.id) AS n
      FROM top_co c
      CROSS JOIN generate_series(0, 11) AS bucket
      LEFT JOIN raw_events re
        ON re.company_id = c.id
        AND re.ts >= NOW() - (INTERVAL '2 hours' * (bucket + 1))
        AND re.ts <  NOW() - (INTERVAL '2 hours' * bucket)
      GROUP BY c.id, bucket
    )
    SELECT
      tc.id, tc.name, tc.batch_id, tc.events_1h, tc.events_24h,
      ARRAY_AGG(b.n ORDER BY b.bucket DESC) AS spark
    FROM top_co tc
    JOIN buckets b ON b.company_id = tc.id
    GROUP BY tc.id, tc.name, tc.batch_id, tc.events_1h, tc.events_24h
    ORDER BY tc.events_24h DESC, tc.events_1h DESC
  `);

  const movers = (result as unknown as Array<{
    id: string;
    name: string;
    batch_id: string | null;
    events_1h: string | number;
    events_24h: string | number;
    spark: string[] | number[];
  }>).map((r) => ({
    companyId: r.id,
    companyName: r.name,
    batchId: r.batch_id,
    events1h: Number(r.events_1h),
    events24h: Number(r.events_24h),
    spark: (r.spark as Array<string | number>).map((n) => Number(n)),
  }));

  return NextResponse.json({ movers });
}
