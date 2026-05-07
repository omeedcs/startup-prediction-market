"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type Candle = { t: string; o: number; h: number; l: number; c: number; v: number; trades: number };
type Event = { id: number; ts: string; source: string; text: string | null; url: string | null };

const TIMEFRAMES = ["1m", "5m", "15m", "1h", "4h", "1d", "1w"] as const;
type Timeframe = (typeof TIMEFRAMES)[number];

const SOURCE_COLORS: Record<string, string> = {
  hackernews: "#ff7a2e",
  hn: "#ff7a2e",
  reddit: "#ff5a4a",
  bluesky: "#6cb3f5",
  bsky: "#6cb3f5",
  techcrunch: "#f6c84c",
  tc: "#f6c84c",
  producthunt: "#ff6322",
  ph: "#ff6322",
  github: "#c2c8da",
  gh: "#c2c8da",
  graveyard: "#9d6bff",
  website: "#4a8df0",
  tavily: "#f6c84c",
  news: "#f6c84c",
  x: "#d8dde6",
  crunchbase: "#4a8df0",
  cb: "#4a8df0",
  sec: "#4a8df0",
  jobs: "#9d6bff",
  yc: "#ff4400",
};

export function CandlestickChart({ marketId }: { marketId: string }) {
  const [tf, setTf] = useState<Timeframe>("1h");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [hover, setHover] = useState<{ x: number; y: number; idx: number } | null>(null);
  const [hoverEvent, setHoverEvent] = useState<Event | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch(`/api/markets/${marketId}/candles?tf=${tf}`, { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { candles: Candle[]; events: Event[] };
        if (cancelled) return;
        setCandles(j.candles);
        setEvents(j.events);
      } catch { /* swallow */ }
    }
    load();
    const id = setInterval(load, 5000);
    return () => { cancelled = true; clearInterval(id); };
  }, [marketId, tf]);

  // Layout
  const W = 1100;
  const H = 380;
  const VOL_H = 70;
  const PRICE_H = H - VOL_H - 28;
  const PAD_L = 48;
  const PAD_R = 14;
  const PAD_T = 12;
  const PAD_B = 24;
  const innerW = W - PAD_L - PAD_R;
  const priceTop = PAD_T;
  const priceBottom = priceTop + PRICE_H;
  const volTop = priceBottom + 12;
  const volBottom = volTop + VOL_H;

  const minMax = useMemo(() => {
    if (candles.length === 0) return { min: 0, max: 1 };
    let lo = 1, hi = 0;
    for (const c of candles) {
      if (c.l < lo) lo = c.l;
      if (c.h > hi) hi = c.h;
    }
    // Add 5% padding so candles aren't pasted to the edges
    const pad = Math.max(0.02, (hi - lo) * 0.1);
    return { min: Math.max(0, lo - pad), max: Math.min(1, hi + pad) };
  }, [candles]);

  const maxVol = useMemo(() => {
    let m = 0;
    for (const c of candles) if (c.v > m) m = c.v;
    return Math.max(m, 1);
  }, [candles]);

  // Map functions
  const N = candles.length;
  const stepX = N > 0 ? innerW / Math.max(N, 1) : 0;
  const candleW = Math.max(1, stepX * 0.7);

  function priceY(p: number) {
    const range = minMax.max - minMax.min || 1;
    return priceBottom - ((p - minMax.min) / range) * PRICE_H;
  }
  function volY(v: number) {
    return volBottom - (v / maxVol) * VOL_H;
  }
  function candleX(i: number) {
    return PAD_L + i * stepX + stepX / 2;
  }

  // Map events to nearest candle index by timestamp
  const eventDots = useMemo(() => {
    if (candles.length === 0) return [];
    const candleTs = candles.map((c) => new Date(c.t).getTime());
    return events
      .map((e) => {
        const t = new Date(e.ts).getTime();
        let bestI = -1;
        let bestDist = Infinity;
        for (let i = 0; i < candleTs.length; i++) {
          const ts = candleTs[i];
          if (ts === undefined) continue;
          const d = Math.abs(ts - t);
          if (d < bestDist) {
            bestDist = d;
            bestI = i;
          }
        }
        return { e, idx: bestI };
      })
      .filter((x) => x.idx >= 0);
  }, [candles, events]);

  function onMouseMove(ev: React.MouseEvent<SVGSVGElement>) {
    const rect = (ev.target as SVGElement).ownerSVGElement?.getBoundingClientRect();
    if (!rect || candles.length === 0) return;
    const xRel = ((ev.clientX - rect.left) / rect.width) * W;
    const yRel = ((ev.clientY - rect.top) / rect.height) * H;
    if (xRel < PAD_L || xRel > W - PAD_R) {
      setHover(null);
      return;
    }
    const i = Math.max(0, Math.min(candles.length - 1, Math.floor((xRel - PAD_L) / stepX)));
    setHover({ x: xRel, y: yRel, idx: i });
  }

  function onMouseLeave() { setHover(null); setHoverEvent(null); }

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const dataYTicks = useMemo(() => {
    const r = minMax.max - minMax.min;
    const step = r > 0.5 ? 0.1 : r > 0.2 ? 0.05 : 0.02;
    const out: number[] = [];
    for (let v = Math.ceil(minMax.min / step) * step; v <= minMax.max; v += step) {
      out.push(Number(v.toFixed(3)));
    }
    return out.length > 8 ? out.filter((_, i) => i % 2 === 0) : out;
  }, [minMax]);

  const hoverCandle = hover ? candles[hover.idx] : null;

  return (
    <div ref={containerRef} className="panel" style={{ padding: 0, overflow: "hidden", position: "relative" }}>
      {/* Toolbar */}
      <div className="chart-toolbar">
        <div className="chart-tf">
          {TIMEFRAMES.map((t) => (
            <button
              key={t}
              className={`chart-tf-btn ${t === tf ? "active" : ""}`}
              onClick={() => setTf(t)}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="chart-meta muted-2">
          {candles.length} candles · {events.length} events overlaid
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        preserveAspectRatio="none"
        style={{ display: "block", cursor: "crosshair" }}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
      >
        {/* Y grid + labels — price */}
        {dataYTicks.map((t) => {
          const y = priceY(t);
          if (y < priceTop - 1 || y > priceBottom + 1) return null;
          return (
            <g key={`yt-${t}`}>
              <line x1={PAD_L} x2={W - PAD_R} y1={y} y2={y} stroke="var(--border-soft)" strokeWidth={0.5} />
              <text x={PAD_L - 6} y={y + 3} fontSize={10} fill="var(--muted-2)" textAnchor="end" fontFamily="ui-monospace">
                {(t * 100).toFixed(0)}%
              </text>
            </g>
          );
        })}

        {/* X tick labels */}
        {(() => {
          const ticks = 6;
          const out = [];
          for (let i = 0; i < ticks; i++) {
            const k = Math.floor((i / (ticks - 1)) * (candles.length - 1));
            const c = candles[k];
            if (!c) continue;
            const x = candleX(k);
            out.push(
              <g key={`xt-${i}`}>
                <line x1={x} x2={x} y1={priceTop} y2={volBottom} stroke="var(--border-soft)" strokeWidth={0.5} />
                <text
                  x={x}
                  y={H - 6}
                  fontSize={9}
                  fill="var(--muted-2)"
                  textAnchor="middle"
                  fontFamily="ui-monospace"
                >
                  {new Date(c.t).toISOString().slice(5, 16).replace("T", " ")}
                </text>
              </g>,
            );
          }
          return out;
        })()}

        {/* Volume bars */}
        {candles.map((c, i) => {
          const x = candleX(i);
          const top = volY(c.v);
          const w = Math.max(1, candleW);
          const up = c.c >= c.o;
          return (
            <rect
              key={`vol-${i}`}
              x={x - w / 2}
              y={top}
              width={w}
              height={Math.max(0.5, volBottom - top)}
              fill={up ? "rgba(47, 178, 122, 0.55)" : "rgba(226, 101, 102, 0.55)"}
            />
          );
        })}

        {/* Candles */}
        {candles.map((c, i) => {
          const x = candleX(i);
          const yO = priceY(c.o);
          const yC = priceY(c.c);
          const yH = priceY(c.h);
          const yL = priceY(c.l);
          const up = c.c >= c.o;
          const color = up ? "var(--yes)" : "var(--no)";
          const bodyTop = Math.min(yO, yC);
          const bodyH = Math.max(1, Math.abs(yO - yC));
          return (
            <g key={`c-${i}`}>
              {/* wick */}
              <line x1={x} x2={x} y1={yH} y2={yL} stroke={color} strokeWidth={1} />
              {/* body */}
              <rect
                x={x - candleW / 2}
                y={bodyTop}
                width={candleW}
                height={bodyH}
                fill={up ? "rgba(47, 178, 122, 0.85)" : "rgba(226, 101, 102, 0.85)"}
                stroke={color}
                strokeWidth={0.6}
              />
            </g>
          );
        })}

        {/* Event overlay markers */}
        {eventDots.map(({ e, idx }) => {
          const x = candleX(idx);
          const y = priceTop + 6;
          const fill = SOURCE_COLORS[e.source] ?? "var(--accent)";
          return (
            <g
              key={`e-${e.id}`}
              onMouseEnter={() => setHoverEvent(e)}
              onMouseLeave={() => setHoverEvent(null)}
              style={{ cursor: "pointer" }}
            >
              <line x1={x} x2={x} y1={y + 4} y2={priceBottom} stroke={fill} strokeWidth={0.5} strokeDasharray="2 3" opacity={0.35} />
              <circle cx={x} cy={y} r={3.2} fill={fill} stroke="#000" strokeWidth={0.6} />
            </g>
          );
        })}

        {/* Crosshair */}
        {hover && hoverCandle && (
          <g pointerEvents="none">
            <line x1={hover.x} x2={hover.x} y1={priceTop} y2={volBottom} stroke="var(--accent)" strokeWidth={0.5} strokeDasharray="3 3" opacity={0.7} />
            {hover.y >= priceTop && hover.y <= priceBottom && (
              <line x1={PAD_L} x2={W - PAD_R} y1={hover.y} y2={hover.y} stroke="var(--accent)" strokeWidth={0.5} strokeDasharray="3 3" opacity={0.5} />
            )}
            {/* crosshair price tag */}
            {hover.y >= priceTop && hover.y <= priceBottom && (() => {
              const r = minMax.max - minMax.min || 1;
              const px = minMax.min + ((priceBottom - hover.y) / PRICE_H) * r;
              return (
                <g>
                  <rect x={W - PAD_R - 50} y={hover.y - 8} width={48} height={16} fill="var(--accent)" />
                  <text x={W - PAD_R - 4} y={hover.y + 4} fontSize={11} fill="#000" textAnchor="end" fontFamily="ui-monospace" style={{ fontWeight: 700 }}>
                    {(px * 100).toFixed(2)}%
                  </text>
                </g>
              );
            })()}
          </g>
        )}

        {/* Volume axis label */}
        <text x={PAD_L - 6} y={volBottom} fontSize={9} fill="var(--muted-2)" textAnchor="end" fontFamily="ui-monospace">vol</text>
      </svg>

      {/* Hover tooltip */}
      {hover && hoverCandle && (
        <div className="chart-tooltip" style={{ left: `min(calc(${(hover.x / W) * 100}% + 8px), calc(100% - 220px))`, top: 12 }}>
          <div className="muted-2" style={{ fontSize: 10 }}>{new Date(hoverCandle.t).toISOString().slice(0, 16).replace("T", " ")} UTC · {tf}</div>
          <div className="tt-row"><span className="tt-k">O</span><span className="tt-v tabular">{(hoverCandle.o * 100).toFixed(2)}%</span></div>
          <div className="tt-row"><span className="tt-k">H</span><span className="tt-v tabular yes">{(hoverCandle.h * 100).toFixed(2)}%</span></div>
          <div className="tt-row"><span className="tt-k">L</span><span className="tt-v tabular no">{(hoverCandle.l * 100).toFixed(2)}%</span></div>
          <div className="tt-row"><span className="tt-k">C</span><span className="tt-v tabular accent">{(hoverCandle.c * 100).toFixed(2)}%</span></div>
          <div className="tt-row"><span className="tt-k">Vol</span><span className="tt-v tabular">{hoverCandle.v.toFixed(0)}p</span></div>
          <div className="tt-row"><span className="tt-k">N</span><span className="tt-v tabular">{hoverCandle.trades}</span></div>
        </div>
      )}

      {hoverEvent && (
        <div className="chart-event-tooltip">
          <div className="muted-2" style={{ fontSize: 10 }}>{hoverEvent.source} · {new Date(hoverEvent.ts).toISOString().slice(0, 16).replace("T", " ")} UTC</div>
          <div className="tt-event-text">
            {hoverEvent.url ? (
              <a href={hoverEvent.url} target="_blank" rel="noreferrer">{(hoverEvent.text ?? hoverEvent.url).slice(0, 220)}</a>
            ) : (
              (hoverEvent.text ?? "").slice(0, 220)
            )}
          </div>
        </div>
      )}
    </div>
  );
}
