import { db, schema } from "@/db/client";
import { desc, sql } from "drizzle-orm";
import { fmtBal } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function LeaderboardPage() {
  const tradeCountSql = sql<number>`(SELECT count(*)::int FROM "trades" WHERE "trades"."user_id" = "users"."id")`;
  const volumeSql = sql<number>`COALESCE((SELECT SUM(ABS("trades"."cost")) FROM "trades" WHERE "trades"."user_id" = "users"."id"), 0)`;

  const rows = await db
    .select({
      id: schema.users.id,
      username: schema.users.username,
      balance: schema.users.balance,
      tradeCount: tradeCountSql,
      volume: volumeSql,
    })
    .from(schema.users)
    .orderBy(desc(schema.users.balance))
    .limit(50);

  return (
    <>
      <h1>Leaderboard</h1>
      <p className="muted">Top traders by play-money balance. Everyone starts at 1000p.</p>
      <table style={{ marginTop: 12 }}>
        <thead>
          <tr><th>#</th><th>User</th><th>Balance</th><th>Trades</th><th>Volume</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id}>
              <td className="muted tabular">{i + 1}</td>
              <td>{r.username}</td>
              <td className="tabular" style={{ color: r.balance > 1000 ? "var(--yes)" : r.balance < 1000 ? "var(--no)" : "var(--fg)" }}>
                {fmtBal(r.balance)}
              </td>
              <td className="tabular">{r.tradeCount}</td>
              <td className="tabular">{fmtBal(Number(r.volume) || 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
