import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";

/**
 * Polls GitHub Trending and Daily/Weekly trending repos and matches against
 * tracked YC companies (by name in repo full_name, owner, or description).
 *
 * GitHub doesn't expose trending as an API. We use a community-maintained
 * mirror at https://github-trending.now.sh / https://gh-trending-api.herokuapp.com/
 * Since those proxies tend to be flaky, we fall back to scraping
 * github.com/trending (HTML).
 *
 * Strategy: pull HTML, regex out repo names ("owner/name"), description,
 * and stars. Cross-match against company names with word boundary.
 */

const TRENDING_URL = "https://github.com/trending";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type GHRepo = {
  fullName: string;
  description: string;
  stars: string;
  url: string;
};

export type GHTrendingSummary = {
  fetched: number;
  inserted: number;
  matchedCompanies: number;
  errors: string[];
  durationMs: number;
};

function parseTrending(html: string): GHRepo[] {
  const repos: GHRepo[] = [];
  // Each repo block contains <h2 class="...lh-condensed"><a href="/owner/name"...>
  const matches = html.matchAll(
    /<h2[^>]*class="[^"]*lh-condensed[^"]*"[^>]*>\s*<a[^>]*href="\/([^"\/]+\/[^"\/]+?)"[\s\S]*?<\/h2>([\s\S]*?)(?=<article|<\/article>)/g,
  );
  for (const m of matches) {
    const fullName = m[1] ?? "";
    const block = m[2] ?? "";
    const description = (block.match(/<p[^>]*class="col-9[^"]*"[^>]*>\s*([\s\S]*?)<\/p>/)?.[1] ?? "")
      .replace(/<[^>]+>/g, "")
      .trim();
    const stars = (block.match(/star[^"]*"[^>]*>\s*([\d,.]+)/)?.[1] ?? "").trim();
    if (!fullName) continue;
    repos.push({
      fullName,
      description,
      stars,
      url: `https://github.com/${fullName}`,
    });
  }
  return repos;
}

export async function runGitHubTrendingPoller(): Promise<GHTrendingSummary> {
  const start = Date.now();
  const errors: string[] = [];

  let repos: GHRepo[] = [];
  try {
    const res = await fetch(TRENDING_URL, {
      headers: { "user-agent": UA, accept: "text/html" },
    });
    if (!res.ok) throw new Error(`github ${res.status}`);
    const html = await res.text();
    repos = parseTrending(html);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return { fetched: 0, inserted: 0, matchedCompanies: 0, errors, durationMs: Date.now() - start };
  }

  if (repos.length === 0) {
    return { fetched: 0, inserted: 0, matchedCompanies: 0, errors, durationMs: Date.now() - start };
  }

  const allActive = await db
    .select({ id: schema.companies.id, name: schema.companies.name })
    .from(schema.companies)
    .where(eq(schema.companies.status, "active"));
  const candidates: Array<{ id: string; pattern: RegExp; namePattern: RegExp }> = [];
  for (const c of allActive) {
    if (c.name.length <= 3) continue;
    const escaped = c.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // Match in description (word boundary) OR repo owner being exactly the company id
    candidates.push({
      id: c.id,
      pattern: new RegExp(`\\b${escaped}\\b`, "i"),
      namePattern: new RegExp(`^${c.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\/`, "i"),
    });
  }

  let inserted = 0;
  const matchedCos = new Set<string>();

  for (const repo of repos) {
    for (const cand of candidates) {
      const ownerMatch = cand.namePattern.test(repo.fullName);
      const descMatch = cand.pattern.test(repo.description);
      if (!ownerMatch && !descMatch) continue;
      matchedCos.add(cand.id);
      const sourceId = `gh:${repo.fullName}#${cand.id}`;
      const ins = await db
        .insert(schema.rawEvents)
        .values({
          sourceId,
          source: "github",
          companyId: cand.id,
          ts: new Date(),
          url: repo.url,
          text: `[GitHub Trending] ${repo.fullName} — ${repo.description}`,
          score: parseInt(repo.stars.replace(/[^0-9]/g, ""), 10) || null,
          meta: { full_name: repo.fullName, stars: repo.stars },
        })
        .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
        .returning({ id: schema.rawEvents.id });
      inserted += ins.length;
    }
  }

  return {
    fetched: repos.length,
    inserted,
    matchedCompanies: matchedCos.size,
    errors,
    durationMs: Date.now() - start,
  };
}
