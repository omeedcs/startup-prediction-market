import { db, schema } from "@/db/client";
import { eq, sql } from "drizzle-orm";
import { renderHTML, closeBrowser } from "@/lib/render";

/**
 * Generic accelerator-portfolio scraper.
 *
 * Two-stage fetch: static GET first (fast), then Playwright render if
 * the static parse yields nothing. Each source provides its own
 * extraction strategy because layouts differ.
 *
 * Upserts companies with a `source` tag. Dedups by domain, then by
 * lower-cased name, before inserting.
 */

const UA = "spm-portfolio/0.2 (contact: spm@example.com)";

export type PortfolioSource =
  | "techstars"
  | "antler"
  | "spc"
  | "hf0"
  | "neo"
  | "pioneer"
  | "500global";

export type PortfolioEntry = {
  name: string;
  url?: string | null;
  description?: string | null;
};

export type PortfolioSummary = {
  source: PortfolioSource;
  fetched: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: string[];
  durationMs: number;
};

// ---- shared helpers ----

function slugifyId(source: PortfolioSource, name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/['']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${source}-${slug}`.slice(0, 64);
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

async function safeFetch(url: string): Promise<string | null> {
  try {
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 15_000);
    const res = await fetch(url, {
      headers: { "user-agent": UA, accept: "text/html,application/json" },
      signal: ctrl.signal,
      redirect: "follow",
    });
    clearTimeout(timeout);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
}

const SOCIAL_HOSTS = new Set([
  "twitter.com", "x.com", "linkedin.com", "youtube.com", "youtu.be",
  "instagram.com", "facebook.com", "tiktok.com", "github.com",
  "medium.com", "substack.com", "discord.com", "discord.gg",
  "crunchbase.com", "angel.co", "wellfound.com", "producthunt.com",
  "ycombinator.com", "news.ycombinator.com",
]);

/**
 * Extract candidate (name, url) pairs from rendered HTML by walking all
 * outbound anchor tags and using their inner text as the name. Filters
 * social/blocklist hosts and self-host. Per-card layout differences are
 * handled by the regex used to anchor on each card.
 */
function extractOutboundLinks(
  html: string,
  selfHost: string,
): PortfolioEntry[] {
  const out: PortfolioEntry[] = [];
  const seenByDomain = new Map<string, PortfolioEntry>();
  const re = /<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of html.matchAll(re)) {
    const url = m[1] ?? "";
    const inner = stripTags(m[2] ?? "");
    const domain = extractDomain(url);
    if (!domain) continue;
    if (SOCIAL_HOSTS.has(domain)) continue;
    if (domain === selfHost || domain.endsWith(`.${selfHost}`)) continue;
    if (!inner || inner.length < 2 || inner.length > 60) continue;
    if (!/[A-Za-z]/.test(inner)) continue;
    const existing = seenByDomain.get(domain);
    if (existing) {
      // Prefer longer/cleaner names
      if (inner.length > (existing.name?.length ?? 0)) existing.name = inner;
      continue;
    }
    const entry: PortfolioEntry = { name: inner, url };
    seenByDomain.set(domain, entry);
    out.push(entry);
  }
  return out;
}

// ---- per-source fetchers ----

async function fetchTechstars(): Promise<PortfolioEntry[]> {
  // 1. try the static __NEXT_DATA__ blob if present
  const staticHtml = await safeFetch("https://www.techstars.com/portfolio");
  const tryNextData = (html: string): PortfolioEntry[] => {
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m || !m[1]) return [];
    try {
      const json = JSON.parse(m[1]) as unknown;
      const items: PortfolioEntry[] = [];
      function walk(v: unknown, depth = 0) {
        if (depth > 8 || !v) return;
        if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
        else if (typeof v === "object") {
          const o = v as Record<string, unknown>;
          const name = typeof o.name === "string" ? o.name : typeof o.companyName === "string" ? o.companyName : null;
          const url = typeof o.website === "string" ? o.website : typeof o.url === "string" ? o.url : null;
          if (name && url && /^https?:\/\//.test(url) && name.length < 120) {
            items.push({ name, url, description: typeof o.description === "string" ? o.description : null });
          }
          for (const k of Object.keys(o)) walk(o[k], depth + 1);
        }
      }
      walk(json);
      const seen = new Set<string>();
      return items.filter((e) => {
        const k = e.name.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).slice(0, 5000);
    } catch {
      return [];
    }
  };

  if (staticHtml) {
    const fromNext = tryNextData(staticHtml);
    if (fromNext.length > 0) return fromNext;
  }

  // 2. JS render with autoscroll + outbound-link extraction
  const rendered = await renderHTML("https://www.techstars.com/portfolio", {
    waitFor: "a[href^='http']",
    autoScroll: true,
    settleMs: 1500,
  });
  if (!rendered) return [];
  return extractOutboundLinks(rendered, "techstars.com");
}

async function fetchAntler(): Promise<PortfolioEntry[]> {
  const rendered = await renderHTML("https://www.antler.co/portfolio", {
    waitFor: "a[href^='http']",
    autoScroll: true,
    settleMs: 1500,
  });
  if (!rendered) {
    const html = await safeFetch("https://www.antler.co/portfolio");
    if (!html) return [];
    return extractOutboundLinks(html, "antler.co");
  }
  return extractOutboundLinks(rendered, "antler.co");
}

async function fetchSPC(): Promise<PortfolioEntry[]> {
  const rendered = await renderHTML("https://www.southparkcommons.com/companies", {
    waitFor: "a[href^='http']",
    autoScroll: true,
    settleMs: 1500,
  });
  const html = rendered ?? (await safeFetch("https://www.southparkcommons.com/companies"));
  if (!html) return [];
  return extractOutboundLinks(html, "southparkcommons.com");
}

async function fetchHF0(): Promise<PortfolioEntry[]> {
  const candidates = ["https://www.hf0.com/portfolio", "https://www.hf0.com/"];
  for (const u of candidates) {
    const rendered = await renderHTML(u, { waitFor: "a[href^='http']", settleMs: 1200 });
    const html = rendered ?? (await safeFetch(u));
    if (!html) continue;
    const out = extractOutboundLinks(html, "hf0.com");
    if (out.length > 0) return out;
  }
  return [];
}

async function fetchNeo(): Promise<PortfolioEntry[]> {
  const rendered = await renderHTML("https://neo.com/companies", {
    waitFor: "a[href^='http']",
    autoScroll: true,
    settleMs: 1500,
  });
  const html = rendered ?? (await safeFetch("https://neo.com/companies"));
  if (!html) return [];
  return extractOutboundLinks(html, "neo.com");
}

async function fetchPioneer(): Promise<PortfolioEntry[]> {
  const candidates = ["https://pioneer.app/winners", "https://pioneer.app/"];
  for (const u of candidates) {
    const rendered = await renderHTML(u, { waitFor: "a[href^='http']", autoScroll: true, settleMs: 1500 });
    const html = rendered ?? (await safeFetch(u));
    if (!html) continue;
    const out = extractOutboundLinks(html, "pioneer.app");
    if (out.length > 0) return out;
  }
  return [];
}

async function fetch500Global(): Promise<PortfolioEntry[]> {
  const candidates = ["https://500.co/companies", "https://500.co/portfolio"];
  for (const u of candidates) {
    const rendered = await renderHTML(u, { waitFor: "a[href^='http']", autoScroll: true, settleMs: 1800 });
    const html = rendered ?? (await safeFetch(u));
    if (!html) continue;
    const out = extractOutboundLinks(html, "500.co");
    if (out.length > 0) return out;
  }
  return [];
}

const FETCHERS: Record<PortfolioSource, () => Promise<PortfolioEntry[]>> = {
  techstars: fetchTechstars,
  antler: fetchAntler,
  spc: fetchSPC,
  hf0: fetchHF0,
  neo: fetchNeo,
  pioneer: fetchPioneer,
  "500global": fetch500Global,
};

// ---- upsert path ----

async function upsertEntry(
  source: PortfolioSource,
  entry: PortfolioEntry,
): Promise<"inserted" | "updated" | "skipped"> {
  const id = slugifyId(source, entry.name);
  const domain = extractDomain(entry.url);

  if (domain) {
    const existingByDomain = await db
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(eq(schema.companies.domain, domain))
      .limit(1);
    if (existingByDomain.length > 0) return "skipped";
  }

  const existingByName = await db
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .where(sql`lower(${schema.companies.name}) = lower(${entry.name})`)
    .limit(1);
  if (existingByName.length > 0) return "skipped";

  const inserted = await db
    .insert(schema.companies)
    .values({
      id,
      name: entry.name,
      status: "active",
      url: entry.url ?? null,
      description: entry.description ?? null,
      domain,
      source,
      discoveredAt: new Date(),
      discoveredUrl: entry.url ?? null,
    })
    .onConflictDoNothing({ target: schema.companies.id })
    .returning({ id: schema.companies.id });

  return inserted.length > 0 ? "inserted" : "skipped";
}

// ---- public entry points ----

export async function runPortfolioPoller(source: PortfolioSource): Promise<PortfolioSummary> {
  const start = Date.now();
  const fetcher = FETCHERS[source];
  const errors: string[] = [];
  let entries: PortfolioEntry[] = [];

  try {
    entries = await fetcher();
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (const entry of entries) {
    if (!entry.name || entry.name.length < 2) {
      skipped += 1;
      continue;
    }
    try {
      const result = await upsertEntry(source, entry);
      if (result === "inserted") inserted += 1;
      else if (result === "updated") updated += 1;
      else skipped += 1;
    } catch (err) {
      errors.push(`${entry.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    source,
    fetched: entries.length,
    inserted,
    updated,
    skipped,
    errors,
    durationMs: Date.now() - start,
  };
}

export async function runAllPortfolios(): Promise<PortfolioSummary[]> {
  const sources: PortfolioSource[] = ["techstars", "antler", "spc", "hf0", "neo", "pioneer", "500global"];
  const results: PortfolioSummary[] = [];
  try {
    for (const s of sources) {
      results.push(await runPortfolioPoller(s));
    }
  } finally {
    // Always clean up the shared chromium instance so the process can exit.
    await closeBrowser();
  }
  return results;
}
