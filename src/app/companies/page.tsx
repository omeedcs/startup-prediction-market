import Link from "next/link";
import { db, schema } from "@/db/client";
import { sql, eq, and, ilike, or, gte, inArray } from "drizzle-orm";
import { Sparkline } from "@/components/sparkline";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 200;

export default async function CompaniesPage({
  searchParams,
}: {
  searchParams: Promise<{ batch?: string; q?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const batch = sp.batch?.trim() || null;
  const q = sp.q?.trim() || null;
  const page = Math.max(1, Number(sp.page) || 1);
  const offset = (page - 1) * PAGE_SIZE;

  const conditions = [eq(schema.companies.status, "active")];
  if (batch) conditions.push(eq(schema.companies.batchId, batch));
  if (q) {
    conditions.push(
      or(
        ilike(schema.companies.name, `%${q}%`),
        ilike(schema.companies.id, `%${q}%`),
        ilike(schema.companies.description, `%${q}%`),
      )!,
    );
  }

  const eventCountSql = sql<number>`(SELECT count(*)::int FROM "raw_events" WHERE "raw_events"."company_id" = "companies"."id")`;
  const events24hSql = sql<number>`(SELECT count(*)::int FROM "raw_events" WHERE "raw_events"."company_id" = "companies"."id" AND "raw_events"."ts" >= NOW() - INTERVAL '24 hours')`;
  const marketCountSql = sql<number>`(SELECT count(*)::int FROM "markets" WHERE "markets"."company_id" = "companies"."id")`;

  const rows = await db
    .select({
      id: schema.companies.id,
      name: schema.companies.name,
      batchId: schema.companies.batchId,
      status: schema.companies.status,
      url: schema.companies.url,
      description: schema.companies.description,
      source: schema.companies.source,
      totalRaisedUsd: schema.companies.totalRaisedUsd,
      eventCount: eventCountSql,
      events24h: events24hSql,
      marketCount: marketCountSql,
    })
    .from(schema.companies)
    .where(and(...conditions))
    .orderBy(sql`${eventCountSql} DESC, ${schema.companies.name} ASC`)
    .limit(PAGE_SIZE + 1)
    .offset(offset);

  const hasMore = rows.length > PAGE_SIZE;
  const visible = rows.slice(0, PAGE_SIZE);

  // 7-day daily event count buckets per company, computed in JS from a single SELECT.
  const sparkMap: Record<string, number[]> = {};
  if (visible.length > 0) {
    const ids = visible.map((r) => r.id);
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const events = await db
      .select({
        companyId: schema.rawEvents.companyId,
        ts: schema.rawEvents.ts,
      })
      .from(schema.rawEvents)
      .where(
        and(inArray(schema.rawEvents.companyId, ids), gte(schema.rawEvents.ts, sevenDaysAgo)),
      );
    // Bucket by day-since-now (0..6, 0 = oldest of the 7 days).
    const now = Date.now();
    for (const id of ids) sparkMap[id] = Array(7).fill(0);
    for (const e of events) {
      if (!e.companyId) continue;
      const dayAgo = Math.floor((now - new Date(e.ts).getTime()) / (24 * 60 * 60 * 1000));
      if (dayAgo < 0 || dayAgo > 6) continue;
      const bucket = 6 - dayAgo; // newest day on the right
      const arr = sparkMap[e.companyId];
      if (arr) arr[bucket] = (arr[bucket] ?? 0) + 1;
    }
  }

  // Batch filter pills
  const allBatches = await db
    .select({
      id: schema.batches.id,
      count: sql<number>`(SELECT count(*)::int FROM "companies" WHERE "companies"."batch_id" = "batches"."id" AND "companies"."status" = 'active')`,
    })
    .from(schema.batches)
    .orderBy(sql`${schema.batches.id} DESC`)
    .limit(60);

  return (
    <>
      <h1>Companies</h1>
      <p className="muted">
        {batch ? `Filtered to batch ${batch}.` : `Active YC companies.`}{" "}
        Sorted by lifetime event count.
      </p>

      <form method="GET" style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}>
        <input
          name="q"
          placeholder="search by name or slug…"
          defaultValue={q ?? ""}
          style={{ flex: 1, maxWidth: 300 }}
        />
        {batch && <input type="hidden" name="batch" value={batch} />}
        <button type="submit" className="btn">Search</button>
        {(q || batch) && (
          <Link href="/companies" className="btn">Clear</Link>
        )}
      </form>

      <div className="row-wrap" style={{ marginTop: 12 }}>
        {allBatches.filter((b) => b.count > 0).slice(0, 30).map((b) => (
          <Link
            key={b.id}
            href={`/companies?batch=${b.id}`}
            className={`batch-pill ${batch === b.id ? "active" : ""}`}
          >
            {b.id} <span className="muted-2">{b.count}</span>
          </Link>
        ))}
      </div>

      <table style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>Company</th>
            <th>Source</th>
            <th>1-line</th>
            <th>Raised</th>
            <th>7d trend</th>
            <th>24h</th>
            <th>Total</th>
            <th>Markets</th>
            <th>Site</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/companies/${r.id}`}>{r.name}</Link></td>
              <td><span className={`badge source-${r.source ?? "yc"}`}>{r.source ?? "yc"}</span></td>
              <td className="muted" style={{ maxWidth: 300, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {r.description ?? "—"}
              </td>
              <td className="tabular accent-amber">
                {r.totalRaisedUsd
                  ? r.totalRaisedUsd >= 1e9 ? `$${(r.totalRaisedUsd / 1e9).toFixed(1)}B`
                  : r.totalRaisedUsd >= 1e6 ? `$${(r.totalRaisedUsd / 1e6).toFixed(1)}M`
                  : r.totalRaisedUsd >= 1e3 ? `$${(r.totalRaisedUsd / 1e3).toFixed(0)}K`
                  : `$${r.totalRaisedUsd.toFixed(0)}`
                  : ""}
              </td>
              <td><Sparkline values={sparkMap[r.id] ?? []} width={80} height={22} /></td>
              <td className="tabular">{r.events24h}</td>
              <td className="tabular muted">{r.eventCount}</td>
              <td className="tabular">{r.marketCount}</td>
              <td>{r.url ? <a href={r.url} target="_blank" rel="noreferrer">link</a> : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "center" }}>
        {page > 1 && (
          <Link
            className="btn"
            href={`/companies?${new URLSearchParams({ ...(q ? { q } : {}), ...(batch ? { batch } : {}), page: String(page - 1) })}`}
          >
            ← prev
          </Link>
        )}
        <span className="muted" style={{ alignSelf: "center" }}>
          page {page}
        </span>
        {hasMore && (
          <Link
            className="btn"
            href={`/companies?${new URLSearchParams({ ...(q ? { q } : {}), ...(batch ? { batch } : {}), page: String(page + 1) })}`}
          >
            next →
          </Link>
        )}
      </div>
    </>
  );
}
