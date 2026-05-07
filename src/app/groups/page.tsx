import Link from "next/link";
import { db, schema } from "@/db/client";
import { desc, sql } from "drizzle-orm";
import { fmtBal, fmtRel } from "@/lib/format";

export const dynamic = "force-dynamic";

const KIND_LABELS: Record<string, string> = {
  death_pool: "Death pool",
  cohort: "Cohort",
  demo_day: "Demo Day futures",
  bracket: "Bracket",
};

export default async function GroupsIndex() {
  const rows = await db
    .select({
      id: schema.marketGroups.id,
      kind: schema.marketGroups.kind,
      title: schema.marketGroups.title,
      status: schema.marketGroups.status,
      closesAt: schema.marketGroups.closesAt,
      marketCount: sql<number>`(
        select count(*) from "markets"
        where "markets"."group_id" = ${schema.marketGroups.id}
      )`.as("market_count"),
      totalVolume: sql<number>`(
        select coalesce(sum(volume), 0) from "markets"
        where "markets"."group_id" = ${schema.marketGroups.id}
      )`.as("total_volume"),
    })
    .from(schema.marketGroups)
    .orderBy(desc(sql`total_volume`), desc(schema.marketGroups.createdAt));

  return (
    <>
      <h1>Market groups</h1>
      <p className="muted">Death pools, cohorts, Demo Day futures — markets that resolve as a slate.</p>

      {rows.length === 0 ? (
        <p className="muted" style={{ marginTop: 16 }}>No groups yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Group</th>
              <th>Kind</th>
              <th>Markets</th>
              <th>Volume</th>
              <th>Status</th>
              <th>Closes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/groups/${r.id}`}>{r.title}</Link></td>
                <td><span className="pill">{KIND_LABELS[r.kind] ?? r.kind}</span></td>
                <td className="tabular">{Number(r.marketCount ?? 0)}</td>
                <td className="tabular">{fmtBal(Number(r.totalVolume ?? 0))}p</td>
                <td className="muted">{r.status}</td>
                <td className="muted">{r.closesAt ? fmtRel(r.closesAt) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
