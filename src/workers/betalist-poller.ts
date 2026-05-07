import { db, schema } from "@/db/client";
import { findOrCreateCompany } from "@/lib/company-discovery";

/**
 * Polls BetaList's RSS feed of new launches. Each entry is a curated
 * pre/early-launch product with a homepage. We auto-create company rows
 * for any homepage we don't already track.
 */

const FEED_URL = "https://betalist.com/feed";
const UA = "spm-betalist/0.1 (contact: spm@example.com)";

type Entry = {
  guid: string;
  title: string;
  link: string;
  description: string;
  pubDate: string;
};

export type BetaListSummary = {
  fetched: number;
  discovered: number;
  inserted: number;
  errors: string[];
  durationMs: number;
};

function htmlDecode(s: string): string {
  return s
    .replace(/<!\[CDATA\[/g, "")
    .replace(/\]\]>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseRss(xml: string): Entry[] {
  const out: Entry[] = [];
  const items = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  for (const m of items) {
    const block = m[1] ?? "";
    const guid = block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/)?.[1]?.trim();
    const title = block.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1]?.trim();
    const link = block.match(/<link>([\s\S]*?)<\/link>/)?.[1]?.trim();
    const description = block.match(/<description[^>]*>([\s\S]*?)<\/description>/)?.[1]?.trim();
    const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]?.trim();
    if (!title || !link) continue;
    out.push({
      guid: guid ?? link,
      title: htmlDecode(title),
      link,
      description: htmlDecode(description ?? ""),
      pubDate: pubDate ?? "",
    });
  }
  return out;
}

/**
 * BetaList items link to /post-slug pages, not the company homepage.
 * We need to fetch the post page and extract the outbound homepage link.
 * Returns null on failure; we still create the event, just without a
 * domain.
 */
async function resolveHomepage(postUrl: string): Promise<string | null> {
  try {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(postUrl, {
      headers: { "user-agent": UA, accept: "text/html" },
      signal: ctrl.signal,
      redirect: "follow",
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    const html = await res.text();
    // BetaList puts the company homepage as a "Visit" or canonical-looking outbound.
    // Look for <a class="visit"... or rel="external"... or first non-betalist outbound.
    const visit = html.match(/<a[^>]*(?:class="[^"]*visit[^"]*"|rel="external")[^>]*href="(https?:\/\/[^"]+)"/i);
    if (visit && visit[1]) return visit[1];
    const m = html.match(/href="(https?:\/\/(?!(?:www\.)?betalist\.com)[^"]+)"/i);
    return m && m[1] ? m[1] : null;
  } catch {
    return null;
  }
}

export async function runBetaListPoller(): Promise<BetaListSummary> {
  const start = Date.now();
  const errors: string[] = [];

  let entries: Entry[] = [];
  try {
    const res = await fetch(FEED_URL, {
      headers: { "user-agent": UA, accept: "application/rss+xml,application/xml,text/xml" },
    });
    if (!res.ok) throw new Error(`betalist ${res.status}`);
    const xml = await res.text();
    entries = parseRss(xml);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return { fetched: 0, discovered: 0, inserted: 0, errors, durationMs: Date.now() - start };
  }

  let discovered = 0;
  let inserted = 0;

  for (const item of entries) {
    const homepage = await resolveHomepage(item.link);
    const co = await findOrCreateCompany({
      name: item.title.split(/[—–·:|]/)[0]?.trim() ?? item.title.slice(0, 60),
      url: homepage ?? item.link,
      description: item.description.slice(0, 240),
      discoveredUrl: item.link,
      origin: "betalist",
    });
    if (!co) continue;
    if (co.created) discovered += 1;

    const ins = await db
      .insert(schema.rawEvents)
      .values({
        sourceId: `betalist:${item.guid}`,
        source: "betalist",
        companyId: co.id,
        ts: item.pubDate ? new Date(item.pubDate) : new Date(),
        url: item.link,
        text: item.title,
        score: null,
        meta: { description: item.description.slice(0, 500), homepage },
      })
      .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
      .returning({ id: schema.rawEvents.id });
    inserted += ins.length;
  }

  return {
    fetched: entries.length,
    discovered,
    inserted,
    errors,
    durationMs: Date.now() - start,
  };
}
