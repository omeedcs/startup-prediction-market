import Link from "next/link";
import { db, schema } from "@/db/client";
import { inArray, asc, sql } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { fmtPct, fmtRel } from "@/lib/format";
import { Sparkline } from "@/components/sparkline";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;

const SORT_LABELS: Record<string, string> = {
  trending: "Trending",
  volume: "Volume",
  newest: "Newest",
  closing: "Closing soon",
  price_high: "YES → high",
  price_low: "YES → low",
};
const SORT_SQL: Record<string, string> = {
  trending: "m.trending_score DESC, m.volume DESC, m.id ASC",
  volume: "m.volume DESC, m.trending_score DESC, m.id ASC",
  newest: "m.created_at DESC, m.id ASC",
  closing: "m.closes_at ASC NULLS LAST, m.id ASC",
  price_high: "(m.q_yes - m.q_no) / m.b_param DESC, m.id ASC",
  price_low: "(m.q_yes - m.q_no) / m.b_param ASC, m.id ASC",
};

const CATEGORIES = ["fundraise", "shutdown", "acquisition", "press", "controversy", "launch", "leadership", "product"];

export default async function MarketsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    category?: string;
    sort?: string;
    page?: string;
    source?: string;
  }>;
}) {
  const sp = await searchParams;
  const q = sp.q?.trim() || null;
  const category = sp.category?.trim() || null;
  const source = sp.source?.trim() || null;
  const sort = sp.sort && sp.sort in SORT_SQL ? sp.sort : "trending";
  const page = Math.max(1, Number(sp.page) || 1);
  const offset = (page - 1) * PAGE_SIZE;

  // Build raw WHERE — values are escaped via sql.placeholder via fragments below
  const whereFragments: ReturnType<typeof sql>[] = [sql`m.status = 'open'`];
  if (category) whereFragments.push(sql`AND m.category = ${category}`);
  if (source) whereFragments.push(sql`AND m.auto_gen_source = ${source}`);
  if (q) {
    const like = `%${q}%`;
    whereFragments.push(sql`AND (m.title ILIKE ${like} OR c.name ILIKE ${like})`);
  }
  const whereSql = sql.join(whereFragments, sql` `);
  const orderBySql = sql.raw(SORT_SQL[sort] ?? SORT_SQL.trending!);

  const result = await db.execute(sql`
    SELECT m.id, m.title, m.status, m.q_yes, m.q_no, m.b_param, m.volume, m.trending_score,
      m.closes_at, m.category, m.auto_gen_source, m.company_id,
      c.name AS company_name, c.batch_id
    FROM markets m
    LEFT JOIN companies c ON c.id = m.company_id
    WHERE ${whereSql}
    ORDER BY ${orderBySql}
    LIMIT ${PAGE_SIZE + 1}
    OFFSET ${offset}
  `);

  const rows = (result as unknown as Array<{
    id: string;
    title: string;
    status: string;
    q_yes: number;
    q_no: number;
    b_param: number;
    volume: number;
    trending_score: number;
    closes_at: Date | null;
    category: string | null;
    auto_gen_source: string | null;
    company_id: string | null;
    company_name: string | null;
    batch_id: string | null;
  }>).map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    qYes: Number(r.q_yes),
    qNo: Number(r.q_no),
    bParam: Number(r.b_param),
    volume: Number(r.volume),
    trendingScore: Number(r.trending_score),
    closesAt: r.closes_at,
    category: r.category,
    autoGenSource: r.auto_gen_source,
    companyId: r.company_id,
    companyName: r.company_name,
    batchId: r.batch_id,
  }));

  const hasMore = rows.length > PAGE_SIZE;
  const visible = rows.slice(0, PAGE_SIZE);

  // Sparkline prices
  const ids = visible.map((r) => r.id);
  const priceMap: Record<string, number[]> = {};
  if (ids.length > 0) {
    const recent = await db
      .select({
        marketId: schema.trades.marketId,
        priceYes: schema.trades.priceYesAfter,
      })
      .from(schema.trades)
      .where(inArray(schema.trades.marketId, ids))
      .orderBy(asc(schema.trades.executedAt));
    for (const t of recent) {
      if (!priceMap[t.marketId]) priceMap[t.marketId] = [];
      priceMap[t.marketId]!.push(t.priceYes);
    }
    for (const k of Object.keys(priceMap)) {
      priceMap[k] = priceMap[k]!.slice(-30);
    }
  }

  // Total count
  const countResult = await db.execute(sql`
    SELECT count(*)::int AS n
    FROM markets m
    LEFT JOIN companies c ON c.id = m.company_id
    WHERE ${whereSql}
  `);
  const total = Number(((countResult as unknown as Array<{ n: number }>)[0])?.n ?? 0);

  function url(params: Record<string, string | undefined>) {
    const out = new URLSearchParams();
    const merged = { q, category, source, sort, ...params };
    for (const [k, v] of Object.entries(merged)) {
      if (v != null && v !== "" && !(k === "sort" && v === "trending")) out.set(k, String(v));
    }
    const s = out.toString();
    return `/markets${s ? `?${s}` : ""}`;
  }

  return (
    <>
      <h1>Markets</h1>
      <p className="muted">
        {total.toLocaleString()} matching markets · sorted by <strong>{SORT_LABELS[sort]}</strong>
      </p>

      <form method="GET" style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <input
          name="q"
          placeholder="search markets, companies…"
          defaultValue={q ?? ""}
          style={{ flex: 1, minWidth: 240, maxWidth: 360 }}
        />
        <select name="sort" defaultValue={sort}>
          {Object.entries(SORT_LABELS).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </select>
        {category && <input type="hidden" name="category" value={category} />}
        {source && <input type="hidden" name="source" value={source} />}
        <button type="submit" className="btn">Apply</button>
        {(q || category || source || sort !== "trending") && (
          <Link href="/markets" className="btn">Clear</Link>
        )}
      </form>

      <div className="row-wrap" style={{ marginTop: 12 }}>
        <Link href={url({ category: undefined })} className={`batch-pill ${!category ? "active" : ""}`}>all categories</Link>
        {CATEGORIES.map((c) => (
          <Link key={c} href={url({ category: c })} className={`batch-pill ${category === c ? "active" : ""}`}>{c}</Link>
        ))}
      </div>

      <div className="row-wrap" style={{ marginTop: 6 }}>
        <Link href={url({ source: undefined })} className={`batch-pill ${!source ? "active" : ""}`}>all sources</Link>
        <Link href={url({ source: "heuristic" })} className={`batch-pill ${source === "heuristic" ? "active" : ""}`}>heuristic</Link>
        <Link href={url({ source: "claude" })} className={`batch-pill ${source === "claude" ? "active" : ""}`}>claude</Link>
      </div>

      <table className="market-table" style={{ marginTop: 16 }}>
        <thead>
          <tr>
            <th>Market</th>
            <th>Company</th>
            <th>Cat</th>
            <th>Score</th>
            <th>YES</th>
            <th>Trend</th>
            <th>Volume</th>
            <th>Closes</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((m) => {
            const p = priceYes(m.qYes, m.qNo, m.bParam);
            const spark = priceMap[m.id] ?? [];
            return (
              <tr key={m.id}>
                <td><Link href={`/markets/${m.id}`}>{m.title}</Link></td>
                <td>
                  {m.companyId ? (
                    <Link href={`/companies/${m.companyId}`}>{m.companyName ?? m.companyId}</Link>
                  ) : "—"}
                  {m.batchId && <span className="muted-2 tabular" style={{ marginLeft: 6, fontSize: 11 }}>{m.batchId}</span>}
                </td>
                <td>{m.category ? <span className="badge">{m.category}</span> : <span className="muted-2">—</span>}</td>
                <td className="tabular accent">{m.trendingScore.toFixed(1)}</td>
                <td>
                  <span className="price-bar"><span style={{ width: `${(p * 100).toFixed(1)}%` }} /></span>{" "}
                  <span className="tabular">{fmtPct(p)}</span>
                </td>
                <td><Sparkline values={spark} width={100} height={26} /></td>
                <td className="tabular">{m.volume.toFixed(0)}p</td>
                <td className="muted">{m.closesAt ? fmtRel(m.closesAt) : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div style={{ display: "flex", gap: 8, marginTop: 16, justifyContent: "center", alignItems: "center" }}>
        {page > 1 && <Link className="btn" href={url({ page: String(page - 1) })}>← prev</Link>}
        <span className="muted">page {page} of {Math.max(1, Math.ceil(total / PAGE_SIZE))}</span>
        {hasMore && <Link className="btn" href={url({ page: String(page + 1) })}>next →</Link>}
      </div>
    </>
  );
}
