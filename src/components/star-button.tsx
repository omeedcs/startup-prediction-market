"use client";

import { useState } from "react";

type Props = {
  targetKind: "market" | "company";
  targetId: string;
  initialWatching: boolean;
  className?: string;
};

export function StarButton({ targetKind, targetId, initialWatching, className }: Props) {
  const [watching, setWatching] = useState(initialWatching);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    if (busy) return;
    setBusy(true);
    const next = !watching;
    setWatching(next);
    try {
      const r = await fetch("/api/watchlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetKind, targetId, action: next ? "add" : "remove" }),
      });
      if (!r.ok) {
        // revert
        setWatching(!next);
      }
    } catch {
      setWatching(!next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`star-btn ${watching ? "starred" : ""} ${className ?? ""}`}
      onClick={toggle}
      title={watching ? "Remove from watchlist" : "Add to watchlist"}
      disabled={busy}
      aria-pressed={watching}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill={watching ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="1.4"
        aria-hidden
      >
        <path d="M3.5 1.5h7a1 1 0 0 1 1 1v10l-4.5-2.5L2.5 12.5v-10a1 1 0 0 1 1-1z" />
      </svg>
    </button>
  );
}
