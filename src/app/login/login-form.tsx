"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function LoginForm() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "login failed");
      router.push("/me");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="panel" style={{ maxWidth: 420, marginTop: 16 }}>
      <label className="stack">
        <span className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.08 }}>
          Username (3-20 chars, a-z 0-9 _)
        </span>
        <input
          autoFocus
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="e.g. tbpn_obsessive"
        />
      </label>
      {error && <div className="error" style={{ marginTop: 8 }}>{error}</div>}
      <button type="submit" className="btn primary" style={{ marginTop: 12 }} disabled={submitting}>
        {submitting ? "logging in…" : "log in"}
      </button>
    </form>
  );
}
