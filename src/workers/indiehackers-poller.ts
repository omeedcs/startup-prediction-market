import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";

/**
 * Polls Indie Hackers' main RSS feed (https://www.indiehackers.com/feed.xml)
 * for posts mentioning tracked YC companies. Indie Hackers has the most
 * detailed founder commentary on early-stage startup outcomes.
 */

const IH_FEED = "https://www.indiehackers.com/feed.xml";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type IHItem = {
  guid: string;
  title: string;
  link: string;
  description: string;
  pubDate: string;
};

export type IHSummary = {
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

function parseItems(xml: string): IHItem[] {
  const items: IHItem[] = [];
  const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);
  for (const m of matches) {
    const block = m[1] ?? "";
    const guid = block.match(/<guid[^>]*>([\s\S]*?)<\/guid>/)?.[1]?.trim();
    const title = block.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.trim();
    const link = block.match(/<link>([\s\S]*?)<\/link>/)?.[1]?.trim();
    const description = block.match(/<description>([\s\S]*?)<\/description>/)?.[1]?.trim();
    const pubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1]?.trim();
    if (!guid || !title) continue;
    items.push({
      guid: htmlDecode(guid),
      title: htmlDecode(title),
      link: htmlDecode(link ?? guid),
      description: htmlDecode(description ?? ""),
      pubDate: pubDate ?? "",
    });
  }
  return items;
}

export async function runIndieHackersPoller(): Promise<IHSummary> {
  const start = Date.now();
  const errors: string[] = [];

  let items: IHItem[] = [];
  try {
    const res = await fetch(IH_FEED, {
      headers: { "user-agent": UA, accept: "application/rss+xml,application/xml,text/xml" },
    });
    if (!res.ok) throw new Error(`indiehackers ${res.status}`);
    const xml = await res.text();
    items = parseItems(xml);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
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
  const matchedCos = new Set<string>();

  for (const item of items) {
    const haystack = `${item.title}\n${item.description}`;
    for (const cand of candidates) {
      if (cand.pattern.test(haystack)) {
        matchedCos.add(cand.id);
        const sourceId = `${item.guid}#${cand.id}`;
        const ins = await db
          .insert(schema.rawEvents)
          .values({
            sourceId,
            source: "indiehackers",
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
  }

  return {
    fetched: items.length,
    inserted,
    matchedCompanies: matchedCos.size,
    errors,
    durationMs: Date.now() - start,
  };
}
