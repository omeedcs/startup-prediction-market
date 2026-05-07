"use client";

import { useEffect, useState } from "react";
import { SplitFlap } from "./split-flap";

type Stats = {
  companies: number;
  events: number;
  events1h: number;
  events24h: number;
  markets: number;
  trades: number;
  trades24h: number;
};

export function LiveStats({ initial }: { initial: Stats }) {
  const [stats, setStats] = useState<Stats>(initial);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch("/api/stats", { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as Stats;
        if (!cancelled) setStats(j);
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
    <div className="grid-stat">
      <Stat label="Companies tracked" value={stats.companies} />
      <Stat label="Events / 1h" value={stats.events1h} accent />
      <Stat label="Events / 24h" value={stats.events24h} />
      <Stat label="Open markets" value={stats.markets} />
      <Stat label="Total events" value={stats.events} />
      <Stat label="Trades / 24h" value={stats.trades24h} accent />
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div className="stat-cell">
      <div className="stat-label">{label}</div>
      <div className="stat-value">
        <SplitFlap
          value={value.toLocaleString()}
          className={`size-lg ${accent ? "" : "tone-fg"}`}
        />
      </div>
    </div>
  );
}
