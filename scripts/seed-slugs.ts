import { db, schema } from "@/db/client";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";

/**
 * Seed slug fields (github_repo, greenhouse_slug, lever_slug) for the top
 * companies by volume + recent signal. Uses HEAD/GET probes.
 *
 * Run: bun run seed:slugs [--limit N] [--all]
 */

const args = process.argv.slice(2);
const limitArg = args.find((a) => a.startsWith("--limit="));
const LIMIT = limitArg ? Number(limitArg.split("=")[1]) : 100;
const ALL = args.includes("--all");

const UA = "spm-slug-seeder/0.1 (contact: spm@example.com)";

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/['']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function variants(name: string, id: string): string[] {
  const base = slugify(name);
  const compact = base.replace(/-/g, "");
  const idSlug = slugify(id);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of [base, compact, idSlug, idSlug.replace(/-/g, "")]) {
    if (v && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

async function probe(url: string, method: "HEAD" | "GET" = "HEAD"): Promise<number> {
  try {
    const res = await fetch(url, {
      method,
      headers: { "user-agent": UA, accept: "*/*" },
      redirect: "manual",
    });
    return res.status;
  } catch {
    return 0;
  }
}

async function probeGreenhouse(slug: string): Promise<boolean> {
  // Greenhouse public job board API
  const status = await probe(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=false`, "GET");
  return status === 200;
}

async function probeLever(slug: string): Promise<boolean> {
  const status = await probe(`https://api.lever.co/v0/postings/${slug}?mode=json&limit=1`, "GET");
  return status === 200;
}

async function probeGithubOrg(slug: string): Promise<string | null> {
  // GitHub returns 200 for both org and user. Use unauthenticated; it's rate-limited
  // to 60/hr per IP, but we throttle below.
  const status = await probe(`https://api.github.com/orgs/${slug}`, "GET");
  if (status === 200) return slug;
  const userStatus = await probe(`https://api.github.com/users/${slug}`, "GET");
  if (userStatus === 200) return slug;
  return null;
}

async function main() {
  const where = ALL
    ? undefined
    : and(
        eq(schema.companies.status, "active"),
        or(
          isNull(schema.companies.githubRepo),
          isNull(schema.companies.greenhouseSlug),
          isNull(schema.companies.leverSlug),
        ),
      );

  // Rank by recent event volume; fall back to alphabetical so we cover well-known names first.
  const rows = await db
    .select({
      id: schema.companies.id,
      name: schema.companies.name,
      githubRepo: schema.companies.githubRepo,
      greenhouseSlug: schema.companies.greenhouseSlug,
      leverSlug: schema.companies.leverSlug,
      eventCount: sql<number>`(
        select count(*) from "raw_events"
        where "raw_events"."company_id" = ${schema.companies.id}
      )`.as("event_count"),
    })
    .from(schema.companies)
    .where(where)
    .orderBy(desc(sql`event_count`), schema.companies.name)
    .limit(LIMIT);

  console.log(`probing ${rows.length} companies (limit=${LIMIT})…`);

  let ghHits = 0;
  let grHits = 0;
  let lvHits = 0;
  let probes = 0;

  for (const c of rows) {
    const v = variants(c.name, c.id);

    let gh = c.githubRepo;
    let gr = c.greenhouseSlug;
    let lv = c.leverSlug;

    if (!gh) {
      for (const slug of v) {
        probes += 1;
        const found = await probeGithubOrg(slug);
        if (found) {
          gh = found;
          ghHits += 1;
          break;
        }
        await new Promise((r) => setTimeout(r, 700));
      }
    }

    if (!gr) {
      for (const slug of v) {
        probes += 1;
        if (await probeGreenhouse(slug)) {
          gr = slug;
          grHits += 1;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    if (!lv) {
      for (const slug of v) {
        probes += 1;
        if (await probeLever(slug)) {
          lv = slug;
          lvHits += 1;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    if (gh !== c.githubRepo || gr !== c.greenhouseSlug || lv !== c.leverSlug) {
      await db
        .update(schema.companies)
        .set({ githubRepo: gh, greenhouseSlug: gr, leverSlug: lv })
        .where(eq(schema.companies.id, c.id));
      console.log(
        `[${c.id}] ${c.name} → gh=${gh ?? "—"} gr=${gr ?? "—"} lv=${lv ?? "—"}`,
      );
    }
  }

  console.log(
    `done. probes=${probes} github=${ghHits} greenhouse=${grHits} lever=${lvHits}`,
  );
  process.exit(0);
}

await main();
