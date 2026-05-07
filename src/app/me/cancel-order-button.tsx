"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function CancelOrderButton({ id }: { id: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function cancel() {
    setBusy(true);
    try {
      await fetch(`/api/orders/${id}/cancel`, { method: "POST" });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return <button className="btn" onClick={cancel} disabled={busy}>{busy ? "..." : "Cancel"}</button>;
}
