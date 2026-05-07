"use client";

import { useEffect, useRef, useState } from "react";
import { priceYes, priceNo } from "@/lib/lmsr";
import { SplitFlap } from "./split-flap";

type Props = {
  marketId: string;
  initial: { qYes: number; qNo: number; bParam: number; volume: number; status: string };
};

type State = { qYes: number; qNo: number; bParam: number; volume: number; status: string };

/**
 * The big YES/NO/Volume header. Subscribes to /api/markets/[id]/stream (SSE)
 * for sub-2s updates and falls back to 5s polling if EventSource fails.
 */
export function LivePriceHeader({ marketId, initial }: Props) {
  const [state, setState] = useState<State>(initial);
  const [live, setLive] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let cancelled = false;
    let es: EventSource | null = null;
    let pollId: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const merge = (next: Partial<State>) => {
      if (cancelled) return;
      setState((prev) => ({ ...prev, ...next }));
    };

    const startPolling = () => {
      if (pollId) return;
      const tick = async () => {
        try {
          const r = await fetch(`/api/markets/${marketId}/state`, { cache: "no-store" });
          if (!r.ok) return;
          const j = (await r.json()) as State;
          merge(j);
        } catch { /* swallow */ }
      };
      pollId = setInterval(tick, 5000);
    };

    const connect = () => {
      try {
        es = new EventSource(`/api/markets/${marketId}/stream`);
      } catch {
        startPolling();
        return;
      }

      es.addEventListener("state", (ev) => {
        try {
          const j = JSON.parse((ev as MessageEvent).data) as State;
          merge(j);
          if (!cancelled) setLive(true);
        } catch { /* ignore */ }
      });

      es.addEventListener("error", () => {
        if (cancelled) return;
        setLive(false);
        if (es) {
          es.close();
          es = null;
        }
        startPolling();
        reconnectTimer = setTimeout(() => {
          if (cancelled) return;
          if (pollId) { clearInterval(pollId); pollId = null; }
          connect();
        }, 8000);
      });
    };

    connect();

    return () => {
      cancelled = true;
      if (es) es.close();
      if (pollId) clearInterval(pollId);
      if (reconnectTimer) clearTimeout(reconnectTimer);
    };
  }, [marketId]);

  const py = priceYes(state.qYes, state.qNo, state.bParam);
  const pn = priceNo(state.qYes, state.qNo, state.bParam);
  const yesStr = `${(py * 100).toFixed(1)}%`;
  const noStr = `${(pn * 100).toFixed(1)}%`;
  const volStr = `${state.volume.toFixed(0)}p`;

  return (
    <div className="grid-4" style={{ marginTop: 12 }}>
      <div className="panel">
        <div className="kv">
          <span className="k">YES</span>
          {live && <span className="muted-2" style={{ fontSize: 9, marginLeft: 6 }}>● live</span>}
        </div>
        <div style={{ marginTop: 6 }}>
          <SplitFlap value={yesStr} className="size-xl tone-yes" />
        </div>
      </div>
      <div className="panel">
        <div className="kv"><span className="k">NO</span></div>
        <div style={{ marginTop: 6 }}>
          <SplitFlap value={noStr} className="size-xl tone-no" />
        </div>
      </div>
      <div className="panel">
        <div className="kv"><span className="k">Volume</span></div>
        <div style={{ marginTop: 6 }}>
          <SplitFlap value={volStr} className="size-xl" />
        </div>
      </div>
      <div className="panel">
        <div className="kv"><span className="k">Status</span></div>
        <div style={{ fontSize: 14, color: "var(--fg)", marginTop: 10 }}>
          <span className={`badge ${state.status === "resolved_yes" ? "yes" : state.status === "resolved_no" ? "no" : ""}`}>
            {state.status.replace("_", " ")}
          </span>
        </div>
        <div className="muted-2" style={{ fontSize: 11, marginTop: 6 }}>
          b={state.bParam} · qY={state.qYes.toFixed(0)} · qN={state.qNo.toFixed(0)}
        </div>
      </div>
    </div>
  );
}
