import { db, schema } from "@/db/client";
import { eq, and, isNotNull, or, sql } from "drizzle-orm";

/**
 * Polls public job-board APIs for tracked YC companies.
 *
 * Two free sources:
 *   - Greenhouse:  https://boards-api.greenhouse.io/v1/boards/{slug}/jobs
 *     Companies set greenhouse_slug.
 *   - Lever:       https://api.lever.co/v0/postings/{slug}?mode=json
 *     Companies set lever_slug.
 *
 * For each company, we fetch the current open jobs count and compare to
 * what we last saw (stored in raw_events meta). Sudden hiring sprees,
 * mass-deletions, or new role types are signal.
 *
 * To populate slugs initially: a one-shot script can guess the slug
 * (often == company name lowercased) and verify with a HEAD request.
 * For now we only run for companies that have explicit slugs.
 */

const UA = "spm-jobs/0.1";
const PER_REPO_DELAY_MS = 800;

type JobSummary = {
  count: number;
  titles: string[];
};

export type JobsSummary = {
  candidates: number;
  fetched: number;
  inserted: number;
  errors: number;
  durationMs: number;
};

async function fetchGreenhouse(slug: string): Promise<JobSummary | null> {
  try {
    const r = await fetch(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`, {
      headers: { "user-agent": UA, accept: "application/json" },
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { jobs?: Array<{ title: string }> };
    const jobs = j.jobs ?? [];
    return { count: jobs.length, titles: jobs.map((x) => x.title).slice(0, 8) };
  } catch {
    return null;
  }
}

async function fetchLever(slug: string): Promise<JobSummary | null> {
  try {
    const r = await fetch(`https://api.lever.co/v0/postings/${slug}?mode=json`, {
      headers: { "user-agent": UA, accept: "application/json" },
    });
    if (!r.ok) return null;
    const arr = (await r.json()) as Array<{ text: string }>;
    return { count: arr.length, titles: arr.map((x) => x.text).slice(0, 8) };
  } catch {
    return null;
  }
}

async function getLastSnapshot(companyId: string, source: string): Promise<number | null> {
  const rows = await db.execute(sql`
    SELECT meta FROM raw_events
    WHERE company_id = ${companyId} AND source = ${source}
    ORDER BY ts DESC LIMIT 1
  `);
  const r = (rows as unknown as Array<{ meta: Record<string, unknown> | null }>)[0];
  if (!r || !r.meta) return null;
  const c = (r.meta as Record<string, unknown>).count;
  return typeof c === "number" ? c : null;
}

export async function runJobsPoller(): Promise<JobsSummary> {
  const start = Date.now();

  const cands = await db
    .select({
      id: schema.companies.id,
      name: schema.companies.name,
      gh: schema.companies.greenhouseSlug,
      lv: schema.companies.leverSlug,
    })
    .from(schema.companies)
    .where(and(
      eq(schema.companies.status, "active"),
      or(isNotNull(schema.companies.greenhouseSlug), isNotNull(schema.companies.leverSlug)),
    ));

  let fetched = 0;
  let inserted = 0;
  let errors = 0;

  for (const c of cands) {
    try {
      // Greenhouse
      if (c.gh) {
        const snap = await fetchGreenhouse(c.gh);
        if (snap) {
          fetched += 1;
          const prev = await getLastSnapshot(c.id, "greenhouse");
          const delta = prev != null ? snap.count - prev : 0;
          // Always log a snapshot daily; signal-y events when delta is meaningful
          const isSurge = prev != null && Math.abs(delta) >= Math.max(2, prev * 0.2);
          if (prev == null || isSurge) {
            const text = prev == null
              ? `[Jobs:greenhouse] ${c.name}: ${snap.count} open roles`
              : delta > 0
                ? `[Jobs:greenhouse] ${c.name}: HIRING SPREE — ${snap.count} open roles (+${delta})`
                : `[Jobs:greenhouse] ${c.name}: postings DELETED — ${snap.count} (was ${prev})`;
            const sourceId = `${c.gh}:${snap.count}:${new Date().toISOString().slice(0, 10)}`;
            const ins = await db
              .insert(schema.rawEvents)
              .values({
                sourceId,
                source: "greenhouse",
                companyId: c.id,
                ts: new Date(),
                url: `https://boards.greenhouse.io/${c.gh}`,
                text,
                score: snap.count,
                meta: { count: snap.count, prev, delta, sample_titles: snap.titles },
              })
              .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
              .returning({ id: schema.rawEvents.id });
            inserted += ins.length;
          }
        }
        await new Promise((r) => setTimeout(r, PER_REPO_DELAY_MS));
      }
      // Lever
      if (c.lv) {
        const snap = await fetchLever(c.lv);
        if (snap) {
          fetched += 1;
          const prev = await getLastSnapshot(c.id, "lever");
          const delta = prev != null ? snap.count - prev : 0;
          const isSurge = prev != null && Math.abs(delta) >= Math.max(2, prev * 0.2);
          if (prev == null || isSurge) {
            const text = prev == null
              ? `[Jobs:lever] ${c.name}: ${snap.count} open roles`
              : delta > 0
                ? `[Jobs:lever] ${c.name}: HIRING SPREE — ${snap.count} open roles (+${delta})`
                : `[Jobs:lever] ${c.name}: postings DELETED — ${snap.count} (was ${prev})`;
            const sourceId = `${c.lv}:${snap.count}:${new Date().toISOString().slice(0, 10)}`;
            const ins = await db
              .insert(schema.rawEvents)
              .values({
                sourceId,
                source: "lever",
                companyId: c.id,
                ts: new Date(),
                url: `https://jobs.lever.co/${c.lv}`,
                text,
                score: snap.count,
                meta: { count: snap.count, prev, delta, sample_titles: snap.titles },
              })
              .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
              .returning({ id: schema.rawEvents.id });
            inserted += ins.length;
          }
        }
        await new Promise((r) => setTimeout(r, PER_REPO_DELAY_MS));
      }
    } catch {
      errors += 1;
    }
  }

  return { candidates: cands.length, fetched, inserted, errors, durationMs: Date.now() - start };
}
