import Link from "next/link";

export const metadata = { title: "Terms of Service — spm" };

export default function TermsPage() {
  return (
    <article style={{ maxWidth: 760 }}>
      <p className="muted"><Link href="/">← home</Link></p>
      <h1>Terms of Service</h1>
      <p className="muted">Last updated 2026-05-07.</p>

      <h2>1. What this is</h2>
      <p>
        spm (&quot;startup prediction market&quot;) is a play-money prediction-market platform.
        Users trade contracts representing the probability of outcomes related to startups, founders, accelerators, and the broader tech industry.
        <strong> No real money changes hands.</strong> All balances are denominated in non-redeemable play points (&quot;p&quot;).
      </p>

      <h2>2. No financial product, no advice</h2>
      <p>
        Nothing on spm is a security, a derivative, an offering, or a regulated financial product.
        Prices on spm are not predictions, recommendations, or investment advice.
        Markets exist for entertainment and information aggregation only.
        Do not make real-world financial, legal, or business decisions based on this site.
      </p>

      <h2>3. Eligibility</h2>
      <p>
        You must be at least 18 years old to use spm. By creating an account you certify that you are 18+.
        We do not knowingly collect personal information from minors.
      </p>

      <h2>4. Account &amp; conduct</h2>
      <ul>
        <li>One account per person. Sock-puppet accounts will be removed and balances confiscated.</li>
        <li>Do not impersonate other people, companies, or organizations.</li>
        <li>Do not exploit market mechanics with automated trading at scale or via shared accounts.</li>
        <li>Do not post or generate content that is defamatory, harassing, illegal, or that infringes others&apos; rights.</li>
        <li>Resolution decisions by spm operators are final.</li>
      </ul>

      <h2>5. AI-generated markets and summaries</h2>
      <p>
        Many markets and narrative summaries on spm are generated automatically from public web signal
        (HackerNews, Reddit, ProductHunt, SEC EDGAR, news feeds, etc.) and may be wrong, stale, or out of context.
        We surface them as data points, not statements of fact.
        If a generated market or summary materially misstates a fact about a real person or company,
        contact us at <a href="mailto:legal@spm.example">legal@spm.example</a> for removal.
      </p>

      <h2>6. Takedown / DMCA</h2>
      <p>
        To request removal of content (including markets that name an individual or business),
        email <a href="mailto:legal@spm.example">legal@spm.example</a> with
        (a) a description of the content,
        (b) the URL,
        (c) why it should be removed,
        (d) your contact info.
        We aim to respond within 5 business days.
      </p>

      <h2>7. No warranty</h2>
      <p>
        spm is provided AS-IS, without warranties of any kind. We make no guarantees about uptime, data accuracy, or fitness for any purpose.
        We may modify, suspend, reset balances on, or shut down the service at any time without notice.
      </p>

      <h2>8. Limitation of liability</h2>
      <p>
        To the maximum extent permitted by law, spm and its operators are not liable for any direct, indirect, incidental, or consequential damages
        arising out of your use of the service. Since the service involves no real money, no claim for monetary damages arising from in-app activity will be honored.
      </p>

      <h2>9. Changes</h2>
      <p>
        We may update these terms. Material changes will be reflected by updating the date above. Continued use after changes constitutes acceptance.
      </p>

      <h2>10. Governing law</h2>
      <p>
        These terms are governed by the laws of the State of Delaware, USA, without regard to conflict-of-laws principles.
      </p>

      <p className="muted" style={{ marginTop: 32 }}>
        Questions: <a href="mailto:legal@spm.example">legal@spm.example</a>
      </p>
    </article>
  );
}
