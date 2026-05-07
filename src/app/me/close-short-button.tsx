"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function CloseShortButton({ id }: { id: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function close() {
    setBusy(true);
    try {
      const r = await fetch(`/api/borrows/${id}/close`, { method: "POST" });
      if (!r.ok) { const j = await r.json(); alert(j.error ?? "close failed"); }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return <button className="btn primary" onClick={close} disabled={busy}>{busy ? "..." : "Close"}</button>;
}
