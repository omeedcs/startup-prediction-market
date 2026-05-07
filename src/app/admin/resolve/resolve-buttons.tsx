"use client";

import { useState } from "react";

type Outcome = "yes" | "no" | "invalid";

export function ResolveButtons({ marketId }: { marketId: string }) {
  const [busy, setBusy] = useState<Outcome | null>(null);
  const [done, setDone] = useState<{ outcome: Outcome; payout: number; positions: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function resolve(outcome: Outcome) {
    if (busy) return;
    const note = window.prompt(`Resolution note (optional) for ${outcome.toUpperCase()}:`, "");
    if (note === null) return; // user cancelled
    if (!window.confirm(`Resolve as ${outcome.toUpperCase()}? This pays out positions and cannot be undone.`)) return;
    setBusy(outcome);
    setErr(null);
    try {
      const r = await fetch(`/api/admin/resolve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ marketId, outcome, note: note || undefined }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error?.message ?? j.error ?? "failed");
      setDone({
        outcome,
        payout: j.totalPayoutPoints ?? 0,
        positions: j.positionsPaid ?? 0,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  if (done) {
    return (
      <span className="muted-2" style={{ fontSize: 11 }}>
        ✓ {done.outcome.toUpperCase()} · {done.positions} pos · {done.payout.toFixed(0)}p paid
      </span>
    );
  }

  return (
    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
      <button
        type="button"
        onClick={() => resolve("yes")}
        disabled={busy !== null}
        className="badge yes"
        style={{ cursor: "pointer", fontSize: 11, padding: "4px 8px" }}
      >
        {busy === "yes" ? "…" : "YES"}
      </button>
      <button
        type="button"
        onClick={() => resolve("no")}
        disabled={busy !== null}
        className="badge no"
        style={{ cursor: "pointer", fontSize: 11, padding: "4px 8px" }}
      >
        {busy === "no" ? "…" : "NO"}
      </button>
      <button
        type="button"
        onClick={() => resolve("invalid")}
        disabled={busy !== null}
        className="badge"
        style={{ cursor: "pointer", fontSize: 11, padding: "4px 8px" }}
      >
        {busy === "invalid" ? "…" : "INVALID"}
      </button>
      {err && <span className="no" style={{ fontSize: 10, marginLeft: 6 }}>{err}</span>}
    </div>
  );
}
