import { db, schema } from "@/db/client";
import { and, eq, isNull, or, sql } from "drizzle-orm";

/**
 * Visits a company homepage and extracts OG meta + Twitter handle.
 * Stores og_title, og_description, og_image, twitter_handle, domain
 * on the company. Caches via enriched_at; re-runs every 30 days.
 *
 * Concurrency: simple in-process queue. Per-domain throttle handled
 * by limiting batch size. Use AbortController with 8s timeout.
 */

const UA = "spm-enricher/0.1 (+https://spm.app; contact: spm@example.com)";
const BATCH_SIZE = 30;
const STALE_DAYS = 30;
const FETCH_TIMEOUT_MS = 8000;

export type EnrichSummary = {
  considered: number;
  fetched: number;
  enriched: number;
  failed: number;
  durationMs: number;
};

function decode(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function pickMeta(html: string, name: string): string | null {
  const patterns = [
    new RegExp(`<meta\\s+(?:[^>]*\\s)?property=["']${name}["'][^>]*content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta\\s+(?:[^>]*\\s)?name=["']${name}["'][^>]*content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta\\s+(?:[^>]*\\s)?content=["']([^"']+)["'][^>]*\\s(?:name|property)=["']${name}["']`, "i"),
  ];
  for (const p of patterns) {
    const m = html.match(p);
    if (m && m[1]) return decode(m[1]).trim().slice(0, 500);
  }
  return null;
}

function pickTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m || !m[1]) return null;
  return decode(m[1]).trim().slice(0, 200);
}

function pickTwitterHandle(html: string): string | null {
  // Look for twitter:site meta first, then any twitter.com/x.com link
  const meta = pickMeta(html, "twitter:site");
  if (meta) {
    const m = meta.match(/@?([a-zA-Z0-9_]{1,15})/);
    if (m && m[1]) return m[1];
  }
  const link = html.match(/(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]{1,15})(?:[?\/"#]|$)/);
  if (link && link[1] && !["share", "intent", "home"].includes(link[1])) return link[1];
  return null;
}

function extractDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

async function fetchOnce(url: string): Promise<string | null> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
      signal: ctrl.signal,
      redirect: "follow",
    });
    clearTimeout(t);
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") ?? "";
    if (!ct.includes("html")) return null;
    // Cap at 256 KB for safety
    const buf = await res.arrayBuffer();
    return new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, 262144));
  } catch {
    return null;
  }
}

export async function runWebsiteEnricher(): Promise<EnrichSummary> {
  const start = Date.now();

  // Pick companies with a URL but missing/stale enrichment.
  const staleCutoff = new Date(Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000);

  const candidates = await db
    .select({
      id: schema.companies.id,
      name: schema.companies.name,
      url: schema.companies.url,
      enrichedAt: schema.companies.enrichedAt,
      domain: schema.companies.domain,
    })
    .from(schema.companies)
    .where(
      and(
        eq(schema.companies.status, "active"),
        sql`${schema.companies.url} IS NOT NULL`,
        or(
          isNull(schema.companies.enrichedAt),
          sql`${schema.companies.enrichedAt} < ${staleCutoff.toISOString()}::timestamptz`,
        ),
      ),
    )
    .limit(BATCH_SIZE);

  let fetched = 0;
  let enriched = 0;
  let failed = 0;

  for (const c of candidates) {
    if (!c.url) continue;
    const html = await fetchOnce(c.url);
    if (!html) {
      failed += 1;
      // Mark enrichedAt anyway to back off on failures
      await db
        .update(schema.companies)
        .set({ enrichedAt: new Date() })
        .where(eq(schema.companies.id, c.id));
      continue;
    }
    fetched += 1;

    const ogTitle = pickMeta(html, "og:title") ?? pickTitle(html);
    const ogDescription = pickMeta(html, "og:description") ?? pickMeta(html, "description");
    const ogImage = pickMeta(html, "og:image");
    const twitter = pickTwitterHandle(html);
    const domain = c.domain ?? extractDomain(c.url);

    await db
      .update(schema.companies)
      .set({
        ogTitle: ogTitle ?? null,
        ogDescription: ogDescription ?? null,
        ogImage: ogImage ?? null,
        domain: domain ?? null,
        twitterHandle: twitter ?? undefined, // don't clobber if null
        enrichedAt: new Date(),
      })
      .where(eq(schema.companies.id, c.id));

    enriched += 1;
  }

  return {
    considered: candidates.length,
    fetched,
    enriched,
    failed,
    durationMs: Date.now() - start,
  };
}
