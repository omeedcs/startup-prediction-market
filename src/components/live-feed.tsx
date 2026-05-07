"use client";

import { useEffect, useState } from "react";

type Event = {
  id: number;
  source: string;
  ts: string;
  url: string | null;
  text: string | null;
  companyId: string | null;
  companyName: string | null;
  score: number | null;
  relevance?: number | null;
  category?: string | null;
  verdict?: string | null;
};

function fmtRel(d: string) {
  const diff = Date.now() - new Date(d).getTime();
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

const DRAMA_CATS = new Set(["controversy", "shutdown"]);
const HEAT_CATS = new Set(["fundraise", "launch", "acquisition"]);

function classify(e: Event): "drama" | "heat" | "neutral" {
  if (e.category && DRAMA_CATS.has(e.category)) return "drama";
  if (e.category && HEAT_CATS.has(e.category)) return "heat";
  return "neutral";
}

type Filter = "all" | "drama" | "heat";

export function LiveFeed({
  initial,
  source,
  companyId,
  limit = 30,
  showFilters = false,
}: {
  initial: Event[];
  source?: string;
  companyId?: string;
  limit?: number;
  showFilters?: boolean;
}) {
  const [events, setEvents] = useState<Event[]>(initial);
  const [enteringIds, setEnteringIds] = useState<Set<number>>(new Set());
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [minIntensity, setMinIntensity] = useState(0);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    async function load() {
      try {
        const params = new URLSearchParams({ limit: String(limit) });
        if (source) params.set("source", source);
        if (companyId) params.set("companyId", companyId);
        if (filter !== "all") params.set("filter", filter);
        if (search.trim()) params.set("q", search.trim());
        if (minIntensity > 0) params.set("minScore", String(minIntensity));
        if (showRaw) params.set("raw", "1");
        const r = await fetch(`/api/feed/recent?${params}`, { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { events: Event[] };
        if (cancelled) return;
        setEvents((prev) => {
          const prevIds = new Set(prev.map((e) => e.id));
          const newOnes = j.events.filter((e) => !prevIds.has(e.id));
          if (newOnes.length > 0) {
            const ids = new Set(newOnes.map((e) => e.id));
            setEnteringIds(ids);
            setTimeout(() => setEnteringIds(new Set()), 800);
          }
          return j.events;
        });
      } catch { /* swallow */ }
    }
    if (search.trim()) {
      timer = setTimeout(load, 300);
    } else {
      load();
    }
    const id = setInterval(load, 5000);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      clearInterval(id);
    };
  }, [source, companyId, limit, filter, search, minIntensity, showRaw]);

  return (
    <div>
      {showFilters && (
        <div className="feed-filters">
          <div className="feed-filter-row">
            <button className={`pill ${filter === "all" ? "active" : ""}`} onClick={() => setFilter("all")}>All</button>
            <button className={`pill drama ${filter === "drama" ? "active" : ""}`} onClick={() => setFilter("drama")}>Drama</button>
            <button className={`pill heat ${filter === "heat" ? "active" : ""}`} onClick={() => setFilter("heat")}>Heat</button>
            <button
              className={`pill ${showRaw ? "active" : ""}`}
              onClick={() => setShowRaw((v) => !v)}
              title="Show all events including low-relevance / IRRELEVANT"
              style={{ marginLeft: "auto" }}
            >
              {showRaw ? "raw" : "relevant"}
            </button>
          </div>
          <div className="feed-filter-row">
            <input
              type="search"
              placeholder="search ALL events server-side…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: 1, minWidth: 200 }}
            />
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--muted)" }}>
              min ↑ score
              <input
                type="range"
                min={0}
                max={100}
                value={minIntensity}
                onChange={(e) => setMinIntensity(Number(e.target.value))}
                style={{ width: 100 }}
              />
              <span className="tabular" style={{ color: "var(--fg)", width: 24 }}>{minIntensity}</span>
            </label>
          </div>
        </div>
      )}

      {events.length === 0 ? (
        <p className="muted">No events match.</p>
      ) : (
        <ul className="bare">
          {events.map((e) => {
            const cls = classify(e);
            return (
              <li
                key={e.id}
                className={`feed-item ${enteringIds.has(e.id) ? "entering" : ""} feed-${cls}`}
              >
                <div className="feed-meta">
                  <span className={`badge source-${e.source}`}>{e.source}</span>
                  {cls === "drama" && <span className="feed-tag-drama">{e.category}</span>}
                  {cls === "heat" && <span className="feed-tag-heat">{e.category}</span>}
                  {cls === "neutral" && e.category && e.category !== "other" && (
                    <span className="muted-2" style={{ fontSize: 10 }}>{e.category}</span>
                  )}
                  <span>{fmtRel(e.ts)}</span>
                  {e.companyId && (
                    <a href={`/companies/${e.companyId}`} className="muted">
                      {e.companyName ?? e.companyId}
                    </a>
                  )}
                  {e.score != null && e.score > 0 && (
                    <span className="muted-2 tabular">+{e.score}</span>
                  )}
                  {typeof e.relevance === "number" && (
                    <span
                      className="muted-2 tabular"
                      title="classifier relevance × source weight"
                      style={{ fontSize: 10 }}
                    >
                      r{(e.relevance * 100).toFixed(0)}
                    </span>
                  )}
                </div>
                <div className="feed-text">
                  {e.url ? (
                    <a href={e.url} target="_blank" rel="noreferrer">
                      {(e.text ?? e.url).slice(0, 280)}
                    </a>
                  ) : (
                    (e.text ?? "").slice(0, 280)
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
