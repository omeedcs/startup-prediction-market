import { db, schema } from "@/db/client";
import { eq, sql } from "drizzle-orm";

/**
 * Auto-discovery: find an existing company by domain or name, or create
 * a new shell row with `source = 'autodiscovered'`. Used by pollers that
 * surface launches/announcements from non-curated sources (PH, Show HN,
 * GitHub trending, BetaList, etc.).
 *
 * The bar for inserting is intentionally low — let the live agent and
 * classifier prune later. We just want the company in the table so
 * subsequent events can attach.
 */

export type DiscoverySource = "autodiscovered" | "ph" | "show-hn" | "betalist" | "gh-trending";

export type DiscoverInput = {
  name: string;
  url?: string | null;
  description?: string | null;
  /** Why we found it. Used for the discoveredUrl provenance. */
  discoveredUrl?: string | null;
  /** Where the discovery happened (sets companies.source). */
  origin?: DiscoverySource;
};

const TLD_SKIP = new Set([
  "github.com", "x.com", "twitter.com", "linkedin.com", "youtube.com",
  "facebook.com", "instagram.com", "medium.com", "substack.com",
  "tiktok.com", "discord.com", "discord.gg", "patreon.com",
  "ycombinator.com", "news.ycombinator.com", "producthunt.com",
  "betalist.com", "indiehackers.com", "reddit.com", "google.com",
  "apple.com", "microsoft.com", "amazon.com", "meta.com",
  "vercel.app", "netlify.app", "pages.dev", "wordpress.com",
  "notion.site", "carrd.co", "webflow.io", "framer.website",
]);

function extractDomain(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    if (TLD_SKIP.has(host)) return null;
    return host;
  } catch {
    return null;
  }
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/['']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

function makeId(name: string, domain: string | null): string {
  const slug = slugify(name);
  if (domain) {
    const dslug = slugify(domain.replace(/\.[a-z]+$/, ""));
    return `auto-${dslug || slug}`.slice(0, 64);
  }
  return `auto-${slug}`.slice(0, 64);
}

/**
 * Resolve an entry to a company id. If the company doesn't exist, create
 * a shell row. Returns null if the entry is unusable (no domain + no name).
 */
export async function findOrCreateCompany(
  input: DiscoverInput,
): Promise<{ id: string; created: boolean } | null> {
  const name = input.name?.trim();
  if (!name || name.length < 2 || name.length > 80) return null;

  const domain = extractDomain(input.url);

  // 1. existing by domain (strongest signal)
  if (domain) {
    const byDomain = await db
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .where(eq(schema.companies.domain, domain))
      .limit(1);
    if (byDomain.length > 0 && byDomain[0]) return { id: byDomain[0].id, created: false };
  }

  // 2. existing by case-insensitive name
  const byName = await db
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .where(sql`lower(${schema.companies.name}) = lower(${name})`)
    .limit(1);
  if (byName.length > 0 && byName[0]) return { id: byName[0].id, created: false };

  // 3. need a website to take the company seriously enough to insert
  if (!domain) return null;

  const id = makeId(name, domain);
  const inserted = await db
    .insert(schema.companies)
    .values({
      id,
      name,
      status: "active",
      url: input.url ?? `https://${domain}`,
      domain,
      description: input.description ?? null,
      source: input.origin ?? "autodiscovered",
      discoveredAt: new Date(),
      discoveredUrl: input.discoveredUrl ?? input.url ?? null,
    })
    .onConflictDoNothing({ target: schema.companies.id })
    .returning({ id: schema.companies.id });

  if (inserted.length > 0 && inserted[0]) {
    return { id: inserted[0].id, created: true };
  }
  // Race: someone else inserted it. Fetch.
  const [existing] = await db
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .where(eq(schema.companies.id, id))
    .limit(1);
  return existing ? { id: existing.id, created: false } : null;
}
