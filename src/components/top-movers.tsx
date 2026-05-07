"use client";

import { useEffect, useState } from "react";

type Mover = {
  companyId: string;
  companyName: string;
  batchId: string | null;
  events1h: number;
  events24h: number;
  spark: number[];
};

export function TopMovers({ initial }: { initial: Mover[] }) {
  const [movers, setMovers] = useState<Mover[]>(initial);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch("/api/companies/top-movers", { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { movers: Mover[] };
        if (!cancelled) setMovers(j.movers);
      } catch {
        /* swallow */
      }
    }
    const id = setInterval(load, 8000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (movers.length === 0) {
    return <p className="muted">No movement yet. Run pollers to ingest signal.</p>;
  }

  return (
    <ul className="bare">
      {movers.map((m) => (
        <li key={m.companyId} className="mover-row">
          <a href={`/companies/${m.companyId}`} className="mover-name">{m.companyName}</a>
          {m.batchId && <span className="muted-2 mover-batch">{m.batchId}</span>}
          <Bars values={m.spark} />
          <span className="mover-stat tabular">
            <span className="muted">1h</span> {m.events1h}
          </span>
          <span className="mover-stat tabular">
            <span className="muted">24h</span> {m.events24h}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Bars({ values }: { values: number[] }) {
  const W = 80;
  const H = 22;
  const max = Math.max(...values, 1);
  const barW = W / Math.max(values.length, 1) - 1;
  return (
    <svg width={W} height={H} style={{ display: "block" }}>
      {values.map((v, i) => {
        const h = (v / max) * H;
        return (
          <rect
            key={i}
            x={i * (barW + 1)}
            y={H - h}
            width={barW}
            height={h}
            fill={v > 0 ? "var(--accent)" : "var(--border)"}
          />
        );
      })}
    </svg>
  );
}
