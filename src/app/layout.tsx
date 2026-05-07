import type { ReactNode } from "react";
import Link from "next/link";
import { Inter, JetBrains_Mono } from "next/font/google";
import { getSessionUser, isAdminUsername } from "@/lib/auth";
import { Ticker } from "@/components/ticker";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata = {
  title: "spm — startup prediction market",
  description: "Prediction markets for the startup universe. Play money v0.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const me = await getSessionUser();
  const isAdmin = isAdminUsername(me?.username);
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable}`}>
      <body>
        <Ticker />
        <header className="topbar">
          <Link href="/" className="brand">spm</Link>
          <nav>
            <Link href="/trending">Trending</Link>
            <Link href="/markets">Markets</Link>
            <Link href="/groups">Groups</Link>
            <Link href="/companies">Companies</Link>
            <Link href="/batches">Batches</Link>
            <Link href="/leaderboard">Leaderboard</Link>
            <Link href="/feed">Live feed</Link>
            <Link href="/drama" style={{ color: "var(--violet)" }}>Drama</Link>
            {isAdmin && <Link href="/admin/resolve" style={{ color: "var(--orange)" }}>Admin</Link>}
          </nav>
          <span className="spacer" />
          <span className="muted" style={{ fontSize: 11 }}>
            <span className="pulse" />LIVE
          </span>
          {me ? (
            <span className="me">
              <Link href="/me"><strong>{me.username}</strong></Link>{" "}
              · <span className="tabular">{me.balance.toFixed(2)}p</span>
            </span>
          ) : (
            <Link href="/login">Login</Link>
          )}
        </header>
        <div className="shell">
          <main>{children}</main>
          <footer style={{
            borderTop: "1px solid var(--border)",
            marginTop: 64,
            padding: "24px 0",
            color: "var(--muted-2)",
            fontSize: 11,
            display: "flex",
            gap: 16,
            flexWrap: "wrap",
          }}>
            <span>spm · play money · no real wagers · 18+</span>
            <span className="spacer" style={{ flex: 1 }} />
            <Link href="/legal/terms" style={{ color: "var(--muted)" }}>Terms</Link>
            <Link href="/legal/privacy" style={{ color: "var(--muted)" }}>Privacy</Link>
            <a href="mailto:legal@spm.example" style={{ color: "var(--muted)" }}>Takedown</a>
          </footer>
        </div>
      </body>
    </html>
  );
}
