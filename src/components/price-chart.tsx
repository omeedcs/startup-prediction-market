"use client";

import { useEffect, useState } from "react";

type Point = { ts: string; priceYes: number };

export function PriceChart({ marketId, height = 260 }: { marketId: string; height?: number }) {
  const [points, setPoints] = useState<Point[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch(`/api/markets/${marketId}/history`, { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { points: Point[] };
        if (!cancelled) setPoints(j.points);
      } catch {
        /* swallow */
      }
    }
    load();
    const id = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [marketId]);

  if (!points) {
    return <div className="muted" style={{ padding: 24 }}>loading chart…</div>;
  }
  if (points.length < 2) {
    return (
      <div className="muted" style={{ padding: 24 }}>
        Not enough trades yet to plot. Trade a few times — chart updates live every 5s.
      </div>
    );
  }

  const W = 920;
  const H = height;
  const PAD_L = 36;
  const PAD_R = 12;
  const PAD_T = 16;
  const PAD_B = 24;
  const innerW = W - PAD_L - PAD_R;
  const innerH = H - PAD_T - PAD_B;

  const xs = points.map((p) => new Date(p.ts).getTime());
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const xRange = maxX - minX || 1;

  const ys = points.map((p) => p.priceYes);
  const minY = 0;
  const maxY = 1;

  const path = points
    .map((p, i) => {
      const x = PAD_L + ((new Date(p.ts).getTime() - minX) / xRange) * innerW;
      const y = PAD_T + innerH - ((p.priceYes - minY) / (maxY - minY)) * innerH;
      return `${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");

  const last = ys[ys.length - 1] ?? 0;
  const first = ys[0] ?? 0;
  const trendUp = last >= first;
  const stroke = trendUp ? "var(--yes)" : "var(--no)";
  const fill = trendUp ? "rgba(22, 163, 74, 0.10)" : "rgba(220, 38, 38, 0.10)";

  // Y-axis labels: 0%, 25%, 50%, 75%, 100%
  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const xTicks = 5;

  return (
    <div className="panel" style={{ padding: 0, overflow: "hidden" }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="none" style={{ display: "block" }}>
        {/* grid */}
        {yTicks.map((t) => {
          const y = PAD_T + innerH - t * innerH;
          return (
            <g key={t}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke="var(--border-soft)" strokeWidth={0.5} />
              <text x={PAD_L - 6} y={y + 3} fontSize={10} fill="var(--muted-2)" textAnchor="end" fontFamily="ui-monospace">
                {(t * 100).toFixed(0)}%
              </text>
            </g>
          );
        })}
        {Array.from({ length: xTicks }).map((_, i) => {
          const x = PAD_L + (i / (xTicks - 1)) * innerW;
          const t = new Date(minX + (i / (xTicks - 1)) * xRange);
          return (
            <g key={i}>
              <line x1={x} x2={x} y1={PAD_T} y2={H - PAD_B} stroke="var(--border-soft)" strokeWidth={0.5} />
              <text
                x={x}
                y={H - 8}
                fontSize={9}
                fill="var(--muted-2)"
                textAnchor="middle"
                fontFamily="ui-monospace"
              >
                {t.toISOString().slice(5, 16).replace("T", " ")}
              </text>
            </g>
          );
        })}
        {/* fill area */}
        <path
          d={`${path} L${PAD_L + innerW},${PAD_T + innerH} L${PAD_L},${PAD_T + innerH} Z`}
          fill={fill}
        />
        {/* line */}
        <path d={path} fill="none" stroke={stroke} strokeWidth={1.5} strokeLinejoin="round" />
        {/* last point */}
        {(() => {
          const lastP = points[points.length - 1];
          if (!lastP) return null;
          const x = PAD_L + ((new Date(lastP.ts).getTime() - minX) / xRange) * innerW;
          const y = PAD_T + innerH - ((lastP.priceYes - minY) / (maxY - minY)) * innerH;
          return (
            <>
              <circle cx={x} cy={y} r={3} fill={stroke} />
              <text
                x={x + 6}
                y={y - 6}
                fontSize={11}
                fill={stroke}
                fontFamily="ui-monospace"
                style={{ fontWeight: 600 }}
              >
                {(lastP.priceYes * 100).toFixed(1)}%
              </text>
            </>
          );
        })()}
      </svg>
    </div>
  );
}
