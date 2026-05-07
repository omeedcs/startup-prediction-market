import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";

/**
 * Scrapes the YC Graveyard (https://ycgraveyard.iamwillwang.com) — a public
 * tracker of dead YC startups maintained by Will Wang.
 *
 * The site is built with Astro 4.x. The full company list is server-rendered
 * inside an <astro-island props="..."> element using Astro's tuple-typed
 * serialization (every value is [type_id, payload], where type_id 0 = scalar
 * and 1 = array).
 *
 * Parsing:
 *   1. Fetch the homepage HTML (~7MB).
 *   2. Pull out the props="..." attribute.
 *   3. HTML-decode (&quot; → ", etc).
 *   4. JSON.parse the props blob.
 *   5. Recursively unwrap the [type_id, payload] tuples.
 *   6. Extract { name, slug, batch, status, website, one_liner } per entry.
 *
 * Each match against our companies (by slug, then by lowercased name)
 * marks them inactive and inserts a `graveyard` raw_event so downstream
 * markets can resolve.
 */

const GRAVEYARD_URL = "https://ycgraveyard.iamwillwang.com/";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type GraveyardEntry = {
  name: string;
  slug?: string;
  batch?: string;
  status?: string;
  website?: string;
  one_liner?: string;
  former_names?: string[];
};

export type GraveyardSummary = {
  fetched: number;
  matched: number;
  marked_dead: number;
  events_inserted: number;
  errors: string[];
  durationMs: number;
};

function htmlDecode(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Recursively unwrap Astro's [type_id, payload] format.
 * 0 = passthrough scalar, 1 = array, 3 = Date, others = various.
 */
function unwrapAstro(value: unknown): unknown {
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === "number") {
    const [type, payload] = value as [number, unknown];
    if (type === 0) return unwrapAstro(payload);
    if (type === 1 && Array.isArray(payload)) return payload.map(unwrapAstro);
    if (type === 3 && typeof payload === "string") return new Date(payload);
    // For other types, just return raw payload
    return payload;
  }
  if (Array.isArray(value)) {
    return value.map(unwrapAstro);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = unwrapAstro(v);
    }
    return out;
  }
  return value;
}

function extractAstroProps(html: string): unknown | null {
  // Find astro-island with companies
  const match = html.match(/<astro-island[^>]*\sprops="([^"]*?\bcompanies\b[^"]*)"/);
  if (!match || !match[1]) return null;
  try {
    const decoded = htmlDecode(match[1]);
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function parseEntries(props: unknown): GraveyardEntry[] {
  const unwrapped = unwrapAstro(props) as Record<string, unknown>;
  const companies = (unwrapped.companies ?? []) as Array<Record<string, unknown>>;
  const entries: GraveyardEntry[] = [];
  for (const c of companies) {
    if (typeof c !== "object" || c === null) continue;
    const name = c.name as string | undefined;
    if (typeof name !== "string") continue;
    entries.push({
      name,
      slug: c.slug as string | undefined,
      batch: c.batch as string | undefined,
      status: c.status as string | undefined,
      website: c.website as string | undefined,
      one_liner: c.one_liner as string | undefined,
      former_names: (c.former_names as string[] | undefined) ?? [],
    });
  }
  return entries;
}

export async function runGraveyardPoller(): Promise<GraveyardSummary> {
  const start = Date.now();
  const errors: string[] = [];
  let entries: GraveyardEntry[] = [];

  try {
    const res = await fetch(GRAVEYARD_URL, {
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
    });
    if (!res.ok) throw new Error(`graveyard ${res.status}`);
    const html = await res.text();
    const props = extractAstroProps(html);
    if (!props) {
      errors.push("could not extract astro-island props");
      return { fetched: 0, matched: 0, marked_dead: 0, events_inserted: 0, errors, durationMs: Date.now() - start };
    }
    entries = parseEntries(props);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return { fetched: 0, matched: 0, marked_dead: 0, events_inserted: 0, errors, durationMs: Date.now() - start };
  }

  if (entries.length === 0) {
    errors.push("0 entries parsed — site shape may have changed");
    return { fetched: 0, matched: 0, marked_dead: 0, events_inserted: 0, errors, durationMs: Date.now() - start };
  }

  // Build name → company.id index
  const allCompanies = await db
    .select({ id: schema.companies.id, name: schema.companies.name })
    .from(schema.companies);
  const byKey: Record<string, string> = {};
  for (const c of allCompanies) {
    byKey[normalize(c.name)] = c.id;
    byKey[normalize(c.id)] = c.id;
  }

  let matched = 0;
  let markedDead = 0;
  let eventsInserted = 0;

  for (const entry of entries) {
    // Try slug first (these match YC's slug format), then name, then former names
    const tries: string[] = [
      entry.slug ?? "",
      entry.name,
      ...(entry.former_names ?? []),
    ].filter(Boolean);
    let companyId: string | undefined;
    for (const t of tries) {
      const key = normalize(t);
      if (byKey[key]) {
        companyId = byKey[key];
        break;
      }
    }
    if (!companyId) continue;
    matched += 1;

    const deadAt = new Date();

    // Mark inactive (preserve original status if already inactive)
    const updated = await db
      .update(schema.companies)
      .set({
        status: "inactive",
        deadAt,
        deadReason: entry.one_liner ?? `Listed on YC Graveyard (${entry.status ?? "Inactive"})`,
        updatedAt: new Date(),
      })
      .where(sql`${schema.companies.id} = ${companyId} AND ${schema.companies.status} != 'inactive'`)
      .returning({ id: schema.companies.id });
    if (updated.length > 0) markedDead += 1;

    // Insert a shutdown event
    const sourceId = `graveyard:${companyId}`;
    const ins = await db
      .insert(schema.rawEvents)
      .values({
        sourceId,
        source: "graveyard",
        companyId,
        ts: deadAt,
        url: entry.website ?? GRAVEYARD_URL,
        text: `[YC Graveyard] ${entry.name}: ${entry.one_liner ?? "(no description)"}`.trim(),
        score: null,
        meta: {
          batch: entry.batch ?? null,
          status: entry.status ?? null,
          slug: entry.slug ?? null,
        },
      })
      .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
      .returning({ id: schema.rawEvents.id });
    eventsInserted += ins.length;
  }

  return {
    fetched: entries.length,
    matched,
    marked_dead: markedDead,
    events_inserted: eventsInserted,
    errors,
    durationMs: Date.now() - start,
  };
}
