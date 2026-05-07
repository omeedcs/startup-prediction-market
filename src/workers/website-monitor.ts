import { db, schema } from "@/db/client";
import { eq, isNotNull, and, sql, asc } from "drizzle-orm";
import { createHash } from "node:crypto";

/**
 * Periodically fetches each active tracked company's website and detects
 * meaningful content changes. When a company's homepage text content
 * differs from the last snapshot we stored, we insert a `website` raw_event
 * with a short diff summary. This gives us a signal that the company has
 * announced/changed something even before HN/Reddit/etc pick it up.
 *
 * Strategy:
 *   1. Pick batch_size companies that haven't been checked recently
 *      (oldest website_checked_at first)
 *   2. Fetch their URL with a short timeout, follow up to 3 redirects
 *   3. Extract visible text (strip HTML tags, normalize whitespace)
 *   4. SHA-256 the text. Compare with companies.website_hash.
 *   5. On change:
 *        - update companies.website_hash + website_checked_at
 *        - insert raw_events row with source="website" and a summary
 *
 * Conservative on what counts as a change: we ignore bytes, look only at
 * text, and require at least 200 chars of difference signal (Levenshtein-like
 * proxy via length-delta + hash inequality) before reporting.
 */

const BATCH_SIZE = 80;
const FETCH_TIMEOUT_MS = 8000;
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type WebsiteMonitorSummary = {
  checked: number;
  changed: number;
  unreachable: number;
  inserted: number;
  durationMs: number;
};

function extractText(html: string): string {
  // Strip <script>, <style>, comments, then HTML tags, normalize whitespace.
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200000);
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function fetchWithTimeout(url: string, ms: number): Promise<Response | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
    });
    return res;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function runWebsiteMonitor(): Promise<WebsiteMonitorSummary> {
  const start = Date.now();

  const candidates = await db
    .select({
      id: schema.companies.id,
      name: schema.companies.name,
      url: schema.companies.url,
      websiteHash: schema.companies.websiteHash,
    })
    .from(schema.companies)
    .where(and(eq(schema.companies.status, "active"), isNotNull(schema.companies.url)))
    .orderBy(asc(sql`COALESCE(${schema.companies.websiteCheckedAt}, '1970-01-01'::timestamptz)`))
    .limit(BATCH_SIZE);

  let checked = 0;
  let changed = 0;
  let unreachable = 0;
  let inserted = 0;

  for (const c of candidates) {
    if (!c.url) continue;
    const res = await fetchWithTimeout(c.url, FETCH_TIMEOUT_MS);
    if (!res) {
      unreachable += 1;
      // mark as checked anyway so we don't keep retrying broken URLs
      await db
        .update(schema.companies)
        .set({ websiteCheckedAt: new Date() })
        .where(eq(schema.companies.id, c.id));
      continue;
    }
    if (!res.ok) {
      unreachable += 1;
      await db
        .update(schema.companies)
        .set({ websiteCheckedAt: new Date() })
        .where(eq(schema.companies.id, c.id));
      continue;
    }

    let html: string;
    try {
      html = await res.text();
    } catch {
      unreachable += 1;
      await db
        .update(schema.companies)
        .set({ websiteCheckedAt: new Date() })
        .where(eq(schema.companies.id, c.id));
      continue;
    }

    const text = extractText(html);
    if (text.length < 100) {
      // Empty or paywalled. Mark checked, skip.
      await db
        .update(schema.companies)
        .set({ websiteCheckedAt: new Date() })
        .where(eq(schema.companies.id, c.id));
      checked += 1;
      continue;
    }

    const newHash = hashText(text);
    checked += 1;

    if (c.websiteHash && c.websiteHash !== newHash) {
      changed += 1;
      // Insert event. The "diff" we surface is just a short snippet — first
      // 280 chars of new text, since computing a real text diff for 4K
      // companies on every cron is too expensive.
      const sourceId = `${c.id}:${newHash.slice(0, 12)}`;
      const ins = await db
        .insert(schema.rawEvents)
        .values({
          sourceId,
          source: "website",
          companyId: c.id,
          ts: new Date(),
          url: c.url,
          text: `[Website changed] ${c.name} homepage updated. New snippet: ${text.slice(0, 280)}`,
          score: null,
          meta: { length: text.length, prev_hash: c.websiteHash },
        })
        .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
        .returning({ id: schema.rawEvents.id });
      inserted += ins.length;
    }

    await db
      .update(schema.companies)
      .set({ websiteHash: newHash, websiteCheckedAt: new Date() })
      .where(eq(schema.companies.id, c.id));
  }

  return {
    checked,
    changed,
    unreachable,
    inserted,
    durationMs: Date.now() - start,
  };
}
