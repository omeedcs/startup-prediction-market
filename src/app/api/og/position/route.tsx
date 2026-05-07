import { ImageResponse } from "next/og";
import { db, schema } from "@/db/client";
import { and, desc, eq } from "drizzle-orm";
import { priceYes } from "@/lib/lmsr";
import { enforceRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const limited = await enforceRateLimit({
    key: `og:ip:${getClientIp(req)}`, max: 30, windowSec: 60,
  });
  if (limited) return limited;

  const url = new URL(req.url);
  const marketId = url.searchParams.get("marketId");
  const userId = url.searchParams.get("userId");

  if (!marketId || !userId) {
    return new Response("missing marketId or userId", { status: 400 });
  }

  const [market] = await db
    .select({
      id: schema.markets.id,
      title: schema.markets.title,
      qYes: schema.markets.qYes,
      qNo: schema.markets.qNo,
      bParam: schema.markets.bParam,
      companyName: schema.companies.name,
    })
    .from(schema.markets)
    .leftJoin(schema.companies, eq(schema.markets.companyId, schema.companies.id))
    .where(eq(schema.markets.id, marketId))
    .limit(1);

  if (!market) return new Response("market not found", { status: 404 });

  const [user] = await db
    .select({ id: schema.users.id, username: schema.users.username })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);

  if (!user) return new Response("user not found", { status: 404 });

  const [pos] = await db
    .select()
    .from(schema.positions)
    .where(and(eq(schema.positions.userId, userId), eq(schema.positions.marketId, marketId)))
    .limit(1);

  const trades = await db
    .select({
      side: schema.trades.side,
      shares: schema.trades.shares,
      cost: schema.trades.cost,
    })
    .from(schema.trades)
    .where(and(eq(schema.trades.marketId, marketId), eq(schema.trades.userId, userId)))
    .orderBy(desc(schema.trades.executedAt))
    .limit(200);

  const yesShares = pos?.yesShares ?? 0;
  const noShares = pos?.noShares ?? 0;

  let netCost = 0;
  for (const t of trades) {
    if (t.side === "buy_yes" || t.side === "buy_no") netCost += t.cost;
    else netCost -= t.cost;
  }

  const p = priceYes(market.qYes, market.qNo, market.bParam);
  const markValue = yesShares * p + noShares * (1 - p);
  const pnl = markValue - netCost;
  const pnlPct = netCost > 0 ? (pnl / netCost) * 100 : 0;

  const isLong = yesShares >= noShares;
  const sideLabel = isLong ? "YES" : "NO";
  const sideShares = isLong ? yesShares : noShares;
  const sideColor = isLong ? "#2fb27a" : "#e26566";
  const pnlColor = pnl >= 0 ? "#2fb27a" : "#e26566";
  const pnlSign = pnl >= 0 ? "+" : "";

  const fmtNum = (n: number, d = 2) =>
    n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: "#07090f",
          color: "#e6e9f2",
          fontFamily: "ui-monospace, monospace",
          padding: 56,
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0, left: 0, right: 0,
            height: 4,
            background: `linear-gradient(90deg, ${sideColor} 0%, ${sideColor} ${Math.round(p * 100)}%, #1f2433 ${Math.round(p * 100)}%, #1f2433 100%)`,
            display: "flex",
          }}
        />

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{
              fontSize: 28, fontWeight: 700, letterSpacing: -0.5,
              color: "#e6e9f2", display: "flex",
            }}>spm</div>
            <div style={{ fontSize: 14, color: "#8089a0", display: "flex" }}>
              startup prediction market
            </div>
          </div>
          <div style={{
            display: "flex", alignItems: "center", gap: 8,
            fontSize: 14, color: "#8089a0",
          }}>
            <div style={{ width: 8, height: 8, borderRadius: 4, background: "#2fb27a", display: "flex" }} />
            LIVE
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 28 }}>
          <div style={{ fontSize: 16, color: "#8089a0", display: "flex" }}>
            @{user.username} {market.companyName ? `· ${market.companyName}` : ""}
          </div>
          <div style={{
            fontSize: 36, fontWeight: 600, lineHeight: 1.15,
            color: "#e6e9f2", display: "flex", maxWidth: 1080,
          }}>
            {market.title.length > 90 ? market.title.slice(0, 87) + "…" : market.title}
          </div>
        </div>

        <div style={{
          display: "flex",
          gap: 24,
          padding: "20px 24px",
          border: "1px solid #1f2433",
          borderRadius: 8,
          background: "#0d111a",
          marginBottom: 24,
        }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <div style={{ fontSize: 12, color: "#8089a0", letterSpacing: 0.5, textTransform: "uppercase", display: "flex" }}>
              Position
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 4 }}>
              <div style={{ fontSize: 32, fontWeight: 700, color: sideColor, display: "flex" }}>{sideLabel}</div>
              <div style={{ fontSize: 20, color: "#e6e9f2", display: "flex" }}>{fmtNum(sideShares, 1)} shares</div>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <div style={{ fontSize: 12, color: "#8089a0", letterSpacing: 0.5, textTransform: "uppercase", display: "flex" }}>
              YES price
            </div>
            <div style={{ fontSize: 32, fontWeight: 700, color: "#e6e9f2", marginTop: 4, display: "flex" }}>
              {(p * 100).toFixed(1)}¢
            </div>
          </div>
        </div>

        <div style={{
          display: "flex",
          gap: 24,
          padding: "20px 24px",
          border: `1px solid ${pnlColor}33`,
          borderRadius: 8,
          background: `${pnlColor}0d`,
          marginBottom: "auto",
        }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <div style={{ fontSize: 12, color: "#8089a0", letterSpacing: 0.5, textTransform: "uppercase", display: "flex" }}>
              P&L
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginTop: 4 }}>
              <div style={{ fontSize: 48, fontWeight: 800, color: pnlColor, display: "flex" }}>
                {pnlSign}{fmtNum(pnl, 2)}p
              </div>
              <div style={{ fontSize: 24, color: pnlColor, display: "flex" }}>
                ({pnlSign}{fmtNum(pnlPct, 1)}%)
              </div>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", flex: 1, alignItems: "flex-end" }}>
            <div style={{ fontSize: 12, color: "#8089a0", letterSpacing: 0.5, textTransform: "uppercase", display: "flex" }}>
              Mark value
            </div>
            <div style={{ fontSize: 32, fontWeight: 700, color: "#e6e9f2", marginTop: 4, display: "flex" }}>
              {fmtNum(markValue, 2)}p
            </div>
          </div>
        </div>

        <div style={{
          display: "flex", justifyContent: "space-between",
          marginTop: 24, fontSize: 14, color: "#8089a0",
          borderTop: "1px solid #1f2433", paddingTop: 16,
        }}>
          <div style={{ display: "flex" }}>play money · v0</div>
          <div style={{ display: "flex" }}>spm.app/markets/{market.id}</div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
    },
  );
}
