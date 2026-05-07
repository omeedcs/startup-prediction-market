import Link from "next/link";

export const metadata = { title: "Privacy Policy — spm" };

export default function PrivacyPage() {
  return (
    <article style={{ maxWidth: 760 }}>
      <p className="muted"><Link href="/">← home</Link></p>
      <h1>Privacy Policy</h1>
      <p className="muted">Last updated 2026-05-07.</p>

      <h2>1. What we collect from you</h2>
      <ul>
        <li><strong>Username</strong> you choose at signup. No email or password is required for v0.</li>
        <li><strong>Session cookie</strong> (HMAC-signed). Used only to keep you logged in. SameSite=lax, HttpOnly.</li>
        <li><strong>Trade activity</strong> — markets you bet on, shares, costs, timestamps. This is publicly visible on leaderboards and per-market trade tables.</li>
        <li><strong>IP address</strong> for rate limiting and abuse prevention. Not stored long-term, not sold.</li>
      </ul>

      <h2>2. What we collect about third parties</h2>
      <p>
        We crawl public web content (HackerNews, Reddit, ProductHunt, GitHub, news feeds, SEC filings, company homepages, accelerator portfolios)
        to surface signal and generate markets. This content is publicly available.
        If your business or name appears and you want it removed, email <a href="mailto:legal@spm.example">legal@spm.example</a>.
      </p>

      <h2>3. What we do NOT collect</h2>
      <ul>
        <li>No email, phone number, or address (v0 has no real-money or KYC flow).</li>
        <li>No payment information.</li>
        <li>No third-party trackers or advertising pixels.</li>
      </ul>

      <h2>4. Cookies</h2>
      <p>
        We use one cookie (<code>spm_session</code>) for authentication. No analytics cookies, no advertising cookies.
      </p>

      <h2>5. How we share data</h2>
      <p>We do not sell your data. We share data with:</p>
      <ul>
        <li><strong>Anthropic</strong> (Claude API) for event classification and AI-generated market narratives. Inputs are public web text, not your personal data.</li>
        <li><strong>Vercel</strong> (hosting). Standard infrastructure logging applies.</li>
        <li><strong>Postgres</strong> (your data is stored in our database).</li>
        <li><strong>Law enforcement</strong> only when legally compelled.</li>
      </ul>

      <h2>6. Data retention</h2>
      <p>
        Account data persists as long as the account is active. You can delete your account by emailing <a href="mailto:legal@spm.example">legal@spm.example</a>;
        we will delete your username, balance, and watchlist within 30 days. Trade history is retained in anonymized form for market integrity.
      </p>

      <h2>7. Children</h2>
      <p>
        spm is not directed at users under 18. We do not knowingly collect data from minors. If you become aware a minor is using the site, contact us.
      </p>

      <h2>8. Your rights</h2>
      <p>
        Depending on your jurisdiction (EEA, UK, California), you may have rights to access, correct, delete, or export your data.
        Email <a href="mailto:legal@spm.example">legal@spm.example</a> with your request.
      </p>

      <h2>9. Changes</h2>
      <p>
        We may update this policy. The date above reflects the last update.
      </p>

      <p className="muted" style={{ marginTop: 32 }}>
        Questions: <a href="mailto:legal@spm.example">legal@spm.example</a>
      </p>
    </article>
  );
}
