import Link from "next/link";
import { notFound } from "next/navigation";
import { db, schema } from "@/db/client";
import { eq, desc, sql } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { fmtPct, fmtBal, fmtRel } from "@/lib/format";

export const dynamic = "force-dynamic";

const KIND_LABELS: Record<string, string> = {
  death_pool: "Death pool",
  cohort: "Cohort",
  demo_day: "Demo Day futures",
  bracket: "Bracket",
};

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [group] = await db
    .select()
    .from(schema.marketGroups)
    .where(eq(schema.marketGroups.id, id))
    .limit(1);

  if (!group) return notFound();

  const rows = await db
    .select({
      id: schema.markets.id,
      title: schema.markets.title,
      status: schema.markets.status,
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
      volume: schema.markets.volume,
      closesAt: schema.markets.closesAt,
      resolvedAt: schema.markets.resolvedAt,
      companyId: schema.markets.companyId,
      companyName: schema.companies.name,
      traderCount: sql<number>`(
        select count(distinct user_id) from "trades"
        where "trades"."market_id" = ${schema.markets.id}
      )`.as("trader_count"),
    })
    .from(schema.markets)
    .leftJoin(schema.companies, eq(schema.markets.companyId, schema.companies.id))
    .where(eq(schema.markets.groupId, id))
    .orderBy(desc(schema.markets.volume));

  const totalVolume = rows.reduce((sum, r) => sum + (r.volume ?? 0), 0);
  const totalTraders = rows.reduce((sum, r) => sum + Number(r.traderCount ?? 0), 0);
  const openCount = rows.filter((r) => r.status === "open").length;
  const resolvedYes = rows.filter((r) => r.status === "resolved_yes").length;
  const resolvedNo = rows.filter((r) => r.status === "resolved_no").length;

  const kindLabel = KIND_LABELS[group.kind] ?? group.kind;

  return (
    <>
      <p className="muted">
        <Link href="/markets">← markets</Link>
        {" · "}<span className="pill">{kindLabel}</span>
      </p>

      <h1 style={{ fontSize: 22, color: "var(--fg)", textTransform: "none", letterSpacing: 0 }}>
        {group.title}
      </h1>

      {group.description && <p className="muted" style={{ maxWidth: 720 }}>{group.description}</p>}

      <div className="kv" style={{ marginTop: 16 }}>
        <span className="k">Status</span>
        <span className="v">{group.status}</span>
        <span className="k">Markets</span>
        <span className="v tabular">{rows.length} ({openCount} open, {resolvedYes} YES, {resolvedNo} NO)</span>
        <span className="k">Total volume</span>
        <span className="v tabular">{fmtBal(totalVolume)}p</span>
        <span className="k">Total traders</span>
        <span className="v tabular">{totalTraders}</span>
        <span className="k">Closes</span>
        <span className="v">{group.closesAt ? new Date(group.closesAt).toISOString() : "no close"}</span>
      </div>

      {group.resolutionCriteria && (
        <>
          <h2 style={{ marginTop: 24 }}>Resolution</h2>
          <p className="muted">{group.resolutionCriteria}</p>
        </>
      )}

      <h2 style={{ marginTop: 24 }}>Leaderboard — by YES probability</h2>
      {rows.length === 0 ? (
        <p className="muted">No markets in this group yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Market</th>
              <th>Company</th>
              <th>YES</th>
              <th>Volume</th>
              <th>Traders</th>
              <th>Status</th>
              <th>Closes</th>
            </tr>
          </thead>
          <tbody>
            {[...rows]
              .sort((a, b) => priceYes(b.qYes, b.qNo, b.bParam) - priceYes(a.qYes, a.qNo, a.bParam))
              .map((r) => {
                const p = priceYes(r.qYes, r.qNo, r.bParam);
                const isResolved = r.status.startsWith("resolved");
                return (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/markets/${r.id}`}>{r.title}</Link>
                    </td>
                    <td className="muted">
                      {r.companyId ? (
                        <Link href={`/companies/${r.companyId}`}>{r.companyName ?? r.companyId}</Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="tabular">
                      <span className={p > 0.5 ? "yes" : "no"}>{fmtPct(p)}</span>
                    </td>
                    <td className="tabular">{fmtBal(r.volume)}p</td>
                    <td className="tabular">{Number(r.traderCount ?? 0)}</td>
                    <td>
                      <span className={`badge ${
                        r.status === "resolved_yes" ? "yes" :
                        r.status === "resolved_no" ? "no" :
                        r.status === "open" ? "" : "muted"
                      }`}>{r.status.replace("_", " ")}</span>
                    </td>
                    <td className="muted">
                      {r.resolvedAt ? `resolved ${fmtRel(r.resolvedAt)}` :
                       r.closesAt ? fmtRel(r.closesAt) : "—"}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      )}
    </>
  );
}
