"use client";

import { useEffect, useState } from "react";

type TickerItem = {
  kind: "trade" | "event" | "market";
  label: string;
  detail: string;
  href: string;
  delta?: number;
  ts: string;
};

export function Ticker() {
  const [items, setItems] = useState<TickerItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch("/api/ticker", { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { items: TickerItem[] };
        if (!cancelled) setItems(j.items);
      } catch {
        /* swallow */
      }
    }
    load();
    const id = setInterval(load, 4000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (items.length === 0) {
    return (
      <div className="ticker">
        <div className="ticker-track" style={{ animationDuration: "0s" }}>
          <span className="ticker-item muted">awaiting signal…</span>
        </div>
      </div>
    );
  }

  // Duplicate so the loop is seamless.
  const doubled = [...items, ...items];

  return (
    <div className="ticker">
      <div className="ticker-track" style={{ animationDuration: `${Math.max(40, items.length * 4)}s` }}>
        {doubled.map((it, i) => (
          <a key={i} href={it.href} className="ticker-item">
            <span className={`ticker-kind ticker-kind-${it.kind}`}>{it.kind.toUpperCase()}</span>
            <span className="ticker-label">{it.label}</span>
            <span className="ticker-detail">{it.detail}</span>
            {it.delta !== undefined && (
              <span className={it.delta >= 0 ? "ticker-up" : "ticker-down"}>
                {it.delta >= 0 ? "▲" : "▼"} {Math.abs(it.delta).toFixed(2)}%
              </span>
            )}
          </a>
        ))}
      </div>
    </div>
  );
}
