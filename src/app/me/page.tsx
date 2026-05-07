import Link from "next/link";
import { redirect } from "next/navigation";
import { db, schema } from "@/db/client";
import { desc, eq, and, isNull } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { priceYes } from "@/lib/lmsr";
import { fmtBal, fmtPct, fmtRel } from "@/lib/format";
import { CancelOrderButton } from "./cancel-order-button";
import { CloseShortButton } from "./close-short-button";

export const dynamic = "force-dynamic";

export default async function MePage() {
  const me = await getSessionUser();
  if (!me) redirect("/login");

  const positions = await db
    .select({
      marketId: schema.positions.marketId,
      yesShares: schema.positions.yesShares,
      noShares: schema.positions.noShares,
      title: schema.markets.title,
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
      status: schema.markets.status,
    })
    .from(schema.positions)
    .innerJoin(schema.markets, eq(schema.positions.marketId, schema.markets.id))
    .where(eq(schema.positions.userId, me.id));

  const trades = await db
    .select({
      id: schema.trades.id,
      side: schema.trades.side,
      shares: schema.trades.shares,
      cost: schema.trades.cost,
      priceYesAfter: schema.trades.priceYesAfter,
      executedAt: schema.trades.executedAt,
      marketId: schema.trades.marketId,
      title: schema.markets.title,
    })
    .from(schema.trades)
    .innerJoin(schema.markets, eq(schema.trades.marketId, schema.markets.id))
    .where(eq(schema.trades.userId, me.id))
    .orderBy(desc(schema.trades.executedAt))
    .limit(50);

  const openOrders = await db
    .select({
      id: schema.limitOrders.id,
      orderType: schema.limitOrders.orderType,
      side: schema.limitOrders.side,
      shares: schema.limitOrders.shares,
      triggerPrice: schema.limitOrders.triggerPrice,
      expiresAt: schema.limitOrders.expiresAt,
      createdAt: schema.limitOrders.createdAt,
      marketId: schema.limitOrders.marketId,
      title: schema.markets.title,
    })
    .from(schema.limitOrders)
    .innerJoin(schema.markets, eq(schema.limitOrders.marketId, schema.markets.id))
    .where(and(eq(schema.limitOrders.userId, me.id), eq(schema.limitOrders.status, "open")))
    .orderBy(desc(schema.limitOrders.createdAt));

  const openShorts = await db
    .select({
      id: schema.shareBorrows.id,
      side: schema.shareBorrows.side,
      sharesBorrowed: schema.shareBorrows.sharesBorrowed,
      proceeds: schema.shareBorrows.proceeds,
      accruedInterest: schema.shareBorrows.accruedInterest,
      hourlyRate: schema.shareBorrows.hourlyRate,
      openedAt: schema.shareBorrows.openedAt,
      marketId: schema.shareBorrows.marketId,
      title: schema.markets.title,
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
    })
    .from(schema.shareBorrows)
    .innerJoin(schema.markets, eq(schema.shareBorrows.marketId, schema.markets.id))
    .where(and(eq(schema.shareBorrows.userId, me.id), isNull(schema.shareBorrows.closedAt)))
    .orderBy(desc(schema.shareBorrows.openedAt));

  // Watchlist (markets only — companies join handled via simple split)
  const watchedRows = await db
    .select()
    .from(schema.watchlist)
    .where(eq(schema.watchlist.userId, me.id))
    .orderBy(desc(schema.watchlist.createdAt));
  const watchedMarkets = watchedRows.filter((w) => w.targetKind === "market").map((w) => w.targetId);
  const watchedCompanies = watchedRows.filter((w) => w.targetKind === "company").map((w) => w.targetId);

  let watchedMarketDetails: Array<{
    id: string; title: string; qYes: number; qNo: number; bParam: number; volume: number; status: string;
  }> = [];
  if (watchedMarkets.length > 0) {
    watchedMarketDetails = await db
      .select({
        id: schema.markets.id,
        title: schema.markets.title,
        qYes: schema.markets.qYes,
        qNo: schema.markets.qNo,
        bParam: schema.markets.bParam,
        volume: schema.markets.volume,
        status: schema.markets.status,
      })
      .from(schema.markets)
      .where(eq(schema.markets.id, watchedMarkets[0]!))
      .limit(0);
    // re-do as IN clause
    const all = await Promise.all(watchedMarkets.map((id) =>
      db.select({
        id: schema.markets.id,
        title: schema.markets.title,
        qYes: schema.markets.qYes,
        qNo: schema.markets.qNo,
        bParam: schema.markets.bParam,
        volume: schema.markets.volume,
        status: schema.markets.status,
      }).from(schema.markets).where(eq(schema.markets.id, id)).limit(1)
    ));
    watchedMarketDetails = all.flatMap((rows) => rows);
  }

  let watchedCompanyDetails: Array<{ id: string; name: string; batchId: string | null }> = [];
  if (watchedCompanies.length > 0) {
    const all = await Promise.all(watchedCompanies.map((id) =>
      db.select({ id: schema.companies.id, name: schema.companies.name, batchId: schema.companies.batchId })
        .from(schema.companies).where(eq(schema.companies.id, id)).limit(1)
    ));
    watchedCompanyDetails = all.flatMap((rows) => rows);
  }

  return (
    <>
      <h1>{me.username}</h1>
      <div className="grid-4" style={{ marginTop: 8 }}>
        <Stat label="Balance" value={fmtBal(me.balance)} accent />
        <Stat label="Open positions" value={String(positions.length)} />
        <Stat label="Open orders" value={String(openOrders.length)} />
        <Stat label="Open shorts" value={String(openShorts.length)} />
      </div>

      {/* WATCHLIST */}
      <h2 style={{ marginTop: 24 }}>Watchlist</h2>
      {watchedMarketDetails.length === 0 && watchedCompanyDetails.length === 0 ? (
        <p className="muted">Star markets or companies to watch them here.</p>
      ) : (
        <>
          {watchedMarketDetails.length > 0 && (
            <table>
              <thead><tr><th>Market</th><th>YES</th><th>Volume</th><th>Status</th></tr></thead>
              <tbody>
                {watchedMarketDetails.map((m) => {
                  const p = priceYes(m.qYes, m.qNo, m.bParam);
                  return (
                    <tr key={m.id}>
                      <td><Link href={`/markets/${m.id}`}>{m.title}</Link></td>
                      <td className="tabular">{fmtPct(p)}</td>
                      <td className="tabular">{m.volume.toFixed(0)}p</td>
                      <td><span className="badge">{m.status.replace("_", " ")}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {watchedCompanyDetails.length > 0 && (
            <table style={{ marginTop: 12 }}>
              <thead><tr><th>Company</th><th>Batch</th></tr></thead>
              <tbody>
                {watchedCompanyDetails.map((c) => (
                  <tr key={c.id}>
                    <td><Link href={`/companies/${c.id}`}>{c.name}</Link></td>
                    <td className="muted">{c.batchId ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {/* OPEN ORDERS */}
      <h2 style={{ marginTop: 24 }}>Open limit / stop orders</h2>
      {openOrders.length === 0 ? (
        <p className="muted">No open orders.</p>
      ) : (
        <table>
          <thead>
            <tr><th>Type</th><th>Market</th><th>Side</th><th>Shares</th><th>Trigger</th><th>Expires</th><th></th></tr>
          </thead>
          <tbody>
            {openOrders.map((o) => (
              <tr key={o.id}>
                <td><span className="badge">{o.orderType.replace("_", " ")}</span></td>
                <td><Link href={`/markets/${o.marketId}`}>{o.title}</Link></td>
                <td><span className={`badge ${o.side.includes("yes") ? "yes" : "no"}`}>{o.side.replace("_", " ")}</span></td>
                <td className="tabular">{o.shares.toFixed(2)}</td>
                <td className="tabular">{(o.triggerPrice * 100).toFixed(1)}%</td>
                <td className="muted">{o.expiresAt ? fmtRel(o.expiresAt) : "no expiry"}</td>
                <td><CancelOrderButton id={o.id} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* OPEN SHORTS */}
      <h2 style={{ marginTop: 24 }}>Open shorts</h2>
      {openShorts.length === 0 ? (
        <p className="muted">No open shorts.</p>
      ) : (
        <table>
          <thead>
            <tr><th>Market</th><th>Side</th><th>Shares</th><th>Proceeds</th><th>Accrued interest</th><th>Open since</th><th></th></tr>
          </thead>
          <tbody>
            {openShorts.map((s) => (
              <tr key={s.id}>
                <td><Link href={`/markets/${s.marketId}`}>{s.title}</Link></td>
                <td><span className={`badge ${s.side === "yes" ? "yes" : "no"}`}>short {s.side}</span></td>
                <td className="tabular">{s.sharesBorrowed.toFixed(2)}</td>
                <td className="tabular">{s.proceeds.toFixed(2)}p</td>
                <td className="tabular no">{s.accruedInterest.toFixed(2)}p</td>
                <td className="muted">{fmtRel(s.openedAt)}</td>
                <td><CloseShortButton id={s.id} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* POSITIONS */}
      <h2 style={{ marginTop: 24 }}>Positions</h2>
      {positions.length === 0 ? (
        <p className="muted">No open positions. <Link href="/markets">Browse markets.</Link></p>
      ) : (
        <table>
          <thead>
            <tr><th>Market</th><th>YES shares</th><th>NO shares</th><th>YES px</th><th>Status</th><th>Share</th></tr>
          </thead>
          <tbody>
            {positions.map((p) => {
              const px = priceYes(p.qYes, p.qNo, p.bParam);
              const cardUrl = `/api/og/position?marketId=${encodeURIComponent(p.marketId)}&userId=${encodeURIComponent(me.id)}`;
              return (
                <tr key={p.marketId}>
                  <td><Link href={`/markets/${p.marketId}`}>{p.title}</Link></td>
                  <td className="tabular yes">{p.yesShares.toFixed(2)}</td>
                  <td className="tabular no">{p.noShares.toFixed(2)}</td>
                  <td className="tabular">{fmtPct(px)}</td>
                  <td><span className="badge">{p.status.replace("_", " ")}</span></td>
                  <td>
                    <a href={cardUrl} target="_blank" rel="noopener noreferrer" className="muted" style={{ fontSize: 11 }}>
                      card
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <h2 style={{ marginTop: 24 }}>Trade history</h2>
      {trades.length === 0 ? (
        <p className="muted">No trades yet.</p>
      ) : (
        <table>
          <thead>
            <tr><th>When</th><th>Market</th><th>Side</th><th>Shares</th><th>Cost</th><th>YES→</th></tr>
          </thead>
          <tbody>
            {trades.map((t) => (
              <tr key={t.id}>
                <td className="muted">{fmtRel(t.executedAt)}</td>
                <td><Link href={`/markets/${t.marketId}`}>{t.title}</Link></td>
                <td><span className={`badge ${t.side.includes("yes") ? "yes" : "no"}`}>{t.side.replace("_", " ")}</span></td>
                <td className="tabular">{t.shares.toFixed(2)}</td>
                <td className="tabular">{fmtBal(t.cost)}</td>
                <td className="tabular">{fmtPct(t.priceYesAfter)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="panel">
      <div className="kv"><span className="k">{label}</span></div>
      <div style={{ fontSize: 22, color: accent ? "var(--accent)" : "var(--fg)", marginTop: 4 }} className="tabular">
        {value}
      </div>
    </div>
  );
}
