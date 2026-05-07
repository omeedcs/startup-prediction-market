import Link from "next/link";
import { redirect } from "next/navigation";
import { db, schema } from "@/db/client";
import { and, desc, eq, sql } from "drizzle-orm";
import { getSessionUser, isAdminUsername } from "@/lib/auth";
import { fmtRel } from "@/lib/format";
import { ResolveButtons } from "./resolve-buttons";

export const dynamic = "force-dynamic";

export default async function AdminResolvePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const me = await getSessionUser();
  if (!me) redirect("/login?return=/admin/resolve");
  if (!isAdminUsername(me.username)) {
    return (
      <>
        <h1>Admin · resolve</h1>
        <p className="muted">
          Forbidden — your username (<code>{me.username}</code>) is not in <code>ADMIN_USERNAMES</code>.
        </p>
      </>
    );
  }

  const sp = await searchParams;
  const q = sp.q?.trim() || null;

  // 1. Suggestion queue: events with classifier verdict = RESOLVES_MARKET on
  //    companies that still have open markets.
  const suggestions = await db
    .select({
      eventId: schema.rawEvents.id,
      eventText: schema.rawEvents.text,
      eventUrl: schema.rawEvents.url,
      eventTs: schema.rawEvents.ts,
      eventSource: schema.rawEvents.source,
      verdict: schema.eventClassifications.verdict,
      confidence: schema.eventClassifications.confidence,
      reason: schema.eventClassifications.reason,
      suggestedTitle: schema.eventClassifications.suggestedMarketTitle,
      companyId: schema.rawEvents.companyId,
      companyName: schema.companies.name,
    })
    .from(schema.eventClassifications)
    .innerJoin(schema.rawEvents, eq(schema.eventClassifications.rawEventId, schema.rawEvents.id))
    .leftJoin(schema.companies, eq(schema.rawEvents.companyId, schema.companies.id))
    .where(
      and(
        eq(schema.eventClassifications.verdict, "RESOLVES_MARKET"),
        sql`${schema.eventClassifications.confidence} >= 0.6`,
      ),
    )
    .orderBy(desc(schema.eventClassifications.classifiedAt))
    .limit(40);

  const companyIds = Array.from(new Set(suggestions.map((s) => s.companyId).filter(Boolean) as string[]));

  type OpenMarket = {
    id: string;
    title: string;
    companyId: string | null;
    qYes: number;
    qNo: number;
    bParam: number;
    volume: number;
  };

  let openMarketsByCompany: Record<string, OpenMarket[]> = {};
  if (companyIds.length > 0) {
    const ms = await db
      .select({
        id: schema.markets.id,
        title: schema.markets.title,
        companyId: schema.markets.companyId,
        qYes: schema.markets.qYes,
        qNo: schema.markets.qNo,
        bParam: schema.markets.bParam,
        volume: schema.markets.volume,
      })
      .from(schema.markets)
      .where(
        and(
          eq(schema.markets.status, "open"),
          sql`${schema.markets.companyId} IN (${sql.join(companyIds.map((id) => sql`${id}`), sql`,`)})`,
        ),
      );
    for (const m of ms) {
      if (!m.companyId) continue;
      const list = openMarketsByCompany[m.companyId] ?? [];
      list.push(m);
      openMarketsByCompany[m.companyId] = list;
    }
  }

  // 2. Manual search: any open market by title or company name
  const manualResults = q
    ? await db
        .select({
          id: schema.markets.id,
          title: schema.markets.title,
          status: schema.markets.status,
          volume: schema.markets.volume,
          companyId: schema.markets.companyId,
          companyName: schema.companies.name,
        })
        .from(schema.markets)
        .leftJoin(schema.companies, eq(schema.markets.companyId, schema.companies.id))
        .where(
          and(
            eq(schema.markets.status, "open"),
            sql`(${schema.markets.title} ILIKE ${"%" + q + "%"} OR ${schema.companies.name} ILIKE ${"%" + q + "%"})`,
          ),
        )
        .orderBy(desc(schema.markets.volume))
        .limit(40)
    : [];

  return (
    <>
      <h1>Admin · resolve</h1>
      <p className="muted">
        Pay out positions, cancel limit orders, settle shorts. Logged in as <strong>{me.username}</strong>.
      </p>

      <h2 style={{ marginTop: 24 }}>Suggested resolutions</h2>
      <p className="muted">
        Events the classifier flagged as <code>RESOLVES_MARKET</code> with confidence ≥ 0.6.
      </p>

      {suggestions.length === 0 ? (
        <p className="muted">Nothing in the queue.</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {suggestions.map((s) => {
            const opens = (s.companyId && openMarketsByCompany[s.companyId]) || [];
            return (
              <div
                key={s.eventId}
                style={{
                  border: "1px solid var(--border)",
                  padding: 12,
                  background: "var(--bg-2)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
                  <div style={{ flex: 1 }}>
                    <div className="muted-2" style={{ fontSize: 11 }}>
                      <span className="pill">{s.eventSource}</span>{" "}
                      {s.companyId && s.companyName && (
                        <>
                          · <Link href={`/companies/${s.companyId}`}>{s.companyName}</Link>
                        </>
                      )}{" "}
                      · conf {(s.confidence * 100).toFixed(0)}% · {fmtRel(s.eventTs)}
                    </div>
                    <div style={{ marginTop: 6 }}>{s.eventText}</div>
                    {s.reason && (
                      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                        <em>{s.reason}</em>
                      </div>
                    )}
                    {s.eventUrl && (
                      <div style={{ fontSize: 11, marginTop: 4 }}>
                        <a href={s.eventUrl} target="_blank" rel="noopener noreferrer" className="muted">
                          source
                        </a>
                      </div>
                    )}
                  </div>
                </div>

                {opens.length === 0 ? (
                  <p className="muted-2" style={{ fontSize: 12, marginTop: 8 }}>No open markets on this company.</p>
                ) : (
                  <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div className="muted-2" style={{ fontSize: 11 }}>OPEN MARKETS ON THIS COMPANY:</div>
                    {opens.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          padding: 8,
                          border: "1px solid var(--border)",
                          background: "var(--bg)",
                        }}
                      >
                        <div style={{ flex: 1 }}>
                          <Link href={`/markets/${m.id}`}>{m.title}</Link>
                          <div className="muted-2" style={{ fontSize: 10, marginTop: 2 }}>
                            volume {m.volume.toFixed(0)}p · qY={m.qYes.toFixed(0)} qN={m.qNo.toFixed(0)}
                          </div>
                        </div>
                        <ResolveButtons marketId={m.id} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <h2 style={{ marginTop: 32 }}>Manual resolution</h2>
      <form method="get" style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <input
          type="search"
          name="q"
          placeholder="search open markets by title or company"
          defaultValue={q ?? ""}
          style={{ flex: 1 }}
        />
        <button type="submit">search</button>
      </form>

      {q && manualResults.length === 0 && (
        <p className="muted" style={{ marginTop: 12 }}>No open markets match.</p>
      )}
      {manualResults.length > 0 && (
        <table style={{ marginTop: 12 }}>
          <thead>
            <tr><th>Market</th><th>Company</th><th>Volume</th><th>Resolve</th></tr>
          </thead>
          <tbody>
            {manualResults.map((m) => (
              <tr key={m.id}>
                <td><Link href={`/markets/${m.id}`}>{m.title}</Link></td>
                <td className="muted">
                  {m.companyId ? (
                    <Link href={`/companies/${m.companyId}`}>{m.companyName ?? m.companyId}</Link>
                  ) : "—"}
                </td>
                <td className="tabular">{m.volume.toFixed(0)}p</td>
                <td><ResolveButtons marketId={m.id} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
