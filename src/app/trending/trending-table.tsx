"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { SplitFlap } from "@/components/split-flap";

type Mkt = {
  id: string;
  title: string;
  category: string | null;
  autoGenSource: string | null;
  companyId: string | null;
  companyName: string | null;
  batchId: string | null;
  priceYes: number;
  priceYesDelta24h: number;
  volume: number;
  trendingScore: number;
  history: number[];
};

export function TrendingTable({ initial }: { initial: Mkt[] }) {
  const [markets, setMarkets] = useState<Mkt[]>(initial);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch("/api/markets/trending", { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { markets: Mkt[] };
        if (!cancelled) setMarkets(j.markets);
      } catch { /* swallow */ }
    }
    const id = setInterval(load, 8000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  return (
    <table className="market-table" style={{ marginTop: 12 }}>
      <thead>
        <tr>
          <th>#</th>
          <th>Score</th>
          <th>Market</th>
          <th>Company</th>
          <th>Cat</th>
          <th>Source</th>
          <th>YES</th>
          <th>24h Δ</th>
          <th>Trend</th>
          <th>Volume</th>
        </tr>
      </thead>
      <tbody>
        {markets.map((m, i) => (
          <tr key={m.id}>
            <td className="muted tabular">{i + 1}</td>
            <td>
              <SplitFlap value={m.trendingScore.toFixed(1)} className="size-sm" />
            </td>
            <td><Link href={`/markets/${m.id}`}>{m.title}</Link></td>
            <td>
              {m.companyId ? (
                <Link href={`/companies/${m.companyId}`}>{m.companyName ?? m.companyId}</Link>
              ) : "—"}
              {m.batchId && <span className="muted-2 tabular" style={{ marginLeft: 6, fontSize: 11 }}>{m.batchId}</span>}
            </td>
            <td>{m.category ? <span className="badge">{m.category}</span> : ""}</td>
            <td>{m.autoGenSource ? <span className={`badge source-${m.autoGenSource}`}>{m.autoGenSource}</span> : <span className="muted-2" style={{ fontSize: 10 }}>seed</span>}</td>
            <td>
              <SplitFlap value={`${(m.priceYes * 100).toFixed(1)}%`} className="size-sm" />
            </td>
            <td className={m.priceYesDelta24h >= 0 ? "yes" : "no"}>
              <span className="tabular">
                {m.priceYesDelta24h >= 0 ? "▲" : "▼"} {Math.abs(m.priceYesDelta24h * 100).toFixed(1)}pp
              </span>
            </td>
            <td><Mini values={m.history} /></td>
            <td className="tabular">{m.volume.toFixed(0)}p</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Mini({ values }: { values: number[] }) {
  if (values.length < 2) {
    return <svg width={120} height={28}><line x1={0} x2={120} y1={14} y2={14} stroke="var(--border)" /></svg>;
  }
  const W = 120; const H = 28;
  const stepX = W / (values.length - 1);
  const points = values.map((v, i) => `${(i * stepX).toFixed(1)},${(H - v * H).toFixed(1)}`).join(" ");
  const last = values[values.length - 1] ?? 0.5;
  const first = values[0] ?? 0.5;
  const up = last >= first;
  return (
    <svg width={W} height={H} style={{ display: "block" }}>
      <polyline fill="none" stroke={up ? "var(--yes)" : "var(--no)"} strokeWidth={1.2} strokeLinejoin="round" points={points} />
      <polygon fill={up ? "rgba(22, 163, 74, 0.10)" : "rgba(220, 38, 38, 0.10)"} points={`0,${H} ${points} ${W},${H}`} />
    </svg>
  );
}
