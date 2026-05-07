import Link from "next/link";
import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

function batchSortKey(id: string): number {
  // Order: most recent first. W26 > S25 > W25 > S24 > ...
  const m = id.match(/^([WS])(\d{2})$/);
  if (!m) return 0;
  const season = m[1] === "W" ? 0 : 1; // W comes before S in same year
  const year = Number(m[2]);
  return year * 10 + (1 - season);
}

export default async function BatchesPage() {
  const batches = await db
    .select({
      id: schema.batches.id,
      name: schema.batches.name,
      demoDayDate: schema.batches.demoDayDate,
      activeCount: sql<number>`(SELECT count(*)::int FROM "companies" WHERE "companies"."batch_id" = "batches"."id" AND "companies"."status" = 'active')`,
      totalCount: sql<number>`(SELECT count(*)::int FROM "companies" WHERE "companies"."batch_id" = "batches"."id")`,
      events24h: sql<number>`(SELECT count(*)::int FROM "raw_events" re JOIN "companies" c ON c.id = re.company_id WHERE c.batch_id = "batches"."id" AND re.ts >= NOW() - INTERVAL '24 hours')`,
    })
    .from(schema.batches);

  const sorted = [...batches].sort((a, b) => batchSortKey(b.id) - batchSortKey(a.id));

  return (
    <>
      <h1>Batches</h1>
      <p className="muted">YC company batches, most recent first. Click a batch to see all its companies.</p>

      <div className="grid-3-eq" style={{ marginTop: 16 }}>
        {sorted.map((b) => (
          <Link
            key={b.id}
            href={`/companies?batch=${b.id}`}
            className="panel"
            style={{ textDecoration: "none", color: "inherit", display: "block" }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
              <div style={{ fontSize: 22, color: "var(--accent)", fontWeight: 700, letterSpacing: "0.04em" }}>{b.id}</div>
              <div className="muted-2 tabular" style={{ fontSize: 11 }}>{b.totalCount} total</div>
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{b.name}</div>
            <div style={{ display: "flex", gap: 16, marginTop: 12 }}>
              <div className="kv stack" style={{ gap: 0 }}>
                <span className="k">active</span>
                <span className="v tabular" style={{ fontSize: 18 }}>{b.activeCount}</span>
              </div>
              <div className="kv stack" style={{ gap: 0 }}>
                <span className="k">24h events</span>
                <span className="v tabular" style={{ fontSize: 18, color: b.events24h > 0 ? "var(--accent)" : "var(--muted-2)" }}>
                  {b.events24h}
                </span>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
