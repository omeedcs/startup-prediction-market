"use client";

import { useEffect, useState } from "react";
import { SplitFlap } from "./split-flap";

type Mkt = {
  id: string;
  title: string;
  companyId: string | null;
  companyName: string | null;
  priceYes: number;
  priceYesDelta24h: number;
  volume: number;
  volume24h: number;
  history: number[];
};

export function LiveMarkets({ initial }: { initial: Mkt[] }) {
  const [markets, setMarkets] = useState<Mkt[]>(initial);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch("/api/markets/live", { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { markets: Mkt[] };
        if (!cancelled) setMarkets(j.markets);
      } catch {
        /* swallow */
      }
    }
    const id = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  return (
    <table className="market-table">
      <thead>
        <tr>
          <th>Market</th>
          <th>Company</th>
          <th>YES</th>
          <th>24h Δ</th>
          <th>Trend</th>
          <th>Volume</th>
        </tr>
      </thead>
      <tbody>
        {markets.map((m) => (
          <tr key={m.id}>
            <td><a href={`/markets/${m.id}`}>{m.title}</a></td>
            <td>
              {m.companyId ? (
                <a href={`/companies/${m.companyId}`}>{m.companyName ?? m.companyId}</a>
              ) : "—"}
            </td>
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
  const W = 120;
  const H = 28;
  const stepX = W / (values.length - 1);
  const points = values
    .map((v, i) => `${(i * stepX).toFixed(1)},${(H - v * H).toFixed(1)}`)
    .join(" ");
  const last = values[values.length - 1] ?? 0.5;
  const first = values[0] ?? 0.5;
  const up = last >= first;
  return (
    <svg width={W} height={H} style={{ display: "block" }}>
      <polyline
        fill="none"
        stroke={up ? "var(--yes)" : "var(--no)"}
        strokeWidth={1.2}
        strokeLinejoin="round"
        points={points}
      />
      <polygon
        fill={up ? "rgba(22, 163, 74, 0.10)" : "rgba(220, 38, 38, 0.10)"}
        points={`0,${H} ${points} ${W},${H}`}
      />
    </svg>
  );
}
