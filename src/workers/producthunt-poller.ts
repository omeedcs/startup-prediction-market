import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";
import { findOrCreateCompany } from "@/lib/company-discovery";

/**
 * Polls ProductHunt's daily Atom feed for product launches mentioning
 * tracked YC companies. Free, no auth, real launch signal.
 *
 * NOTE: ProductHunt's /feed is ATOM, not RSS — entries use <entry> with
 * <id>, <title>, <link href=...>, <published>, <content type="html">.
 */

const PH_FEED = "https://www.producthunt.com/feed";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type PHEntry = {
  guid: string;
  title: string;
  link: string;
  description: string;
  pubDate: string;
};

export type PHSummary = {
  fetched: number;
  inserted: number;
  matchedCompanies: number;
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
    .replace(/<[^>]+>/g, "");
}

function parseAtomEntries(xml: string): PHEntry[] {
  const out: PHEntry[] = [];
  const matches = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g);
  for (const m of matches) {
    const block = m[1] ?? "";
    const id = block.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim();
    const title = block.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1]?.trim();
    const link = block.match(/<link[^>]*href="([^"]+)"/)?.[1]?.trim();
    const content = block.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1]?.trim();
    const summary = block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1]?.trim();
    const published = block.match(/<published>([\s\S]*?)<\/published>/)?.[1]?.trim();
    const updated = block.match(/<updated>([\s\S]*?)<\/updated>/)?.[1]?.trim();
    if (!id || !title) continue;
    out.push({
      guid: id,
      title: htmlDecode(title),
      link: link ?? id,
      description: htmlDecode(content ?? summary ?? ""),
      pubDate: published ?? updated ?? "",
    });
  }
  return out;
}

export async function runProductHuntPoller(): Promise<PHSummary> {
  const start = Date.now();
  const errors: string[] = [];

  let entries: PHEntry[] = [];
  try {
    const res = await fetch(PH_FEED, {
      headers: { "user-agent": UA, accept: "application/atom+xml,application/xml,text/xml" },
    });
    if (!res.ok) throw new Error(`producthunt ${res.status}`);
    const xml = await res.text();
    entries = parseAtomEntries(xml);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return { fetched: 0, inserted: 0, matchedCompanies: 0, errors, durationMs: Date.now() - start };
  }

  if (entries.length === 0) {
    return { fetched: 0, inserted: 0, matchedCompanies: 0, errors, durationMs: Date.now() - start };
  }

  const allActive = await db
    .select({ id: schema.companies.id, name: schema.companies.name })
    .from(schema.companies)
    .where(eq(schema.companies.status, "active"));
  const candidates: Array<{ id: string; pattern: RegExp }> = [];
  for (const c of allActive) {
    if (c.name.length <= 3) continue;
    const escaped = c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    candidates.push({ id: c.id, pattern: new RegExp(`\\b${escaped}\\b`, "i") });
  }

  let inserted = 0;
  let discovered = 0;
  const matchedCos = new Set<string>();

  for (const item of entries) {
    const haystack = `${item.title}\n${item.description}`;
    let matched = false;
    for (const cand of candidates) {
      if (cand.pattern.test(haystack)) {
        matched = true;
        matchedCos.add(cand.id);
        const sourceId = `${item.guid}#${cand.id}`;
        const ins = await db
          .insert(schema.rawEvents)
          .values({
            sourceId,
            source: "producthunt",
            companyId: cand.id,
            ts: item.pubDate ? new Date(item.pubDate) : new Date(),
            url: item.link,
            text: item.title,
            score: null,
            meta: { description: item.description.slice(0, 500) },
          })
          .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
          .returning({ id: schema.rawEvents.id });
        inserted += ins.length;
      }
    }

    // Auto-discovery path: launch with a homepage URL but no matching
    // company in the table. Create a shell row and attach the event.
    if (!matched && item.link) {
      const co = await findOrCreateCompany({
        name: item.title.split(/[—–·:|]/)[0]?.trim() ?? item.title.slice(0, 60),
        url: item.link,
        description: item.description.slice(0, 240),
        discoveredUrl: item.link,
        origin: "ph",
      });
      if (co) {
        if (co.created) discovered += 1;
        const ins = await db
          .insert(schema.rawEvents)
          .values({
            sourceId: `${item.guid}#${co.id}`,
            source: "producthunt",
            companyId: co.id,
            ts: item.pubDate ? new Date(item.pubDate) : new Date(),
            url: item.link,
            text: item.title,
            score: null,
            meta: { description: item.description.slice(0, 500), discovered: co.created },
          })
          .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
          .returning({ id: schema.rawEvents.id });
        inserted += ins.length;
      }
    }
  }

  return {
    fetched: entries.length,
    inserted,
    matchedCompanies: matchedCos.size,
    errors: discovered > 0 ? [...errors, `discovered ${discovered} new companies`] : errors,
    durationMs: Date.now() - start,
  };
}
