import { db, schema } from "@/db/client";
import { eq, and, isNotNull } from "drizzle-orm";

/**
 * Tracks GitHub commit cadence per company. We use the unauthenticated
 * GitHub API which has a 60 req/hr limit — fine for the small subset of
 * companies that have a github_repo set.
 *
 * For each tracked company with a github_repo set:
 *   - Fetch /repos/{owner}/{repo}/stats/participation (weekly commit counts
 *     for last 52 weeks). Free, returns "all" + "owner".
 *   - Compute current_week vs trailing_avg.
 *   - If current_week is anomalously high (sudden burst) OR low (silence
 *     after activity), insert an event.
 *
 * Companies without a github_repo set are skipped. Population of that
 * column is a future task (could be inferred via GitHub search).
 */

const UA = "spm-github-cadence/0.1";

type Participation = {
  all: number[]; // last 52 weeks, oldest first
  owner: number[];
};

export type GHCadenceSummary = {
  candidates: number;
  fetched: number;
  inserted: number;
  errors: number;
  durationMs: number;
};

const PER_REPO_DELAY_MS = 1500;
const MAX_REPOS_PER_RUN = 30;

export async function runGitHubCadencePoller(): Promise<GHCadenceSummary> {
  const start = Date.now();

  const cands = await db
    .select({ id: schema.companies.id, name: schema.companies.name, githubRepo: schema.companies.githubRepo })
    .from(schema.companies)
    .where(and(eq(schema.companies.status, "active"), isNotNull(schema.companies.githubRepo)))
    .limit(MAX_REPOS_PER_RUN);

  let fetched = 0;
  let inserted = 0;
  let errors = 0;

  for (const c of cands) {
    if (!c.githubRepo) continue;
    try {
      const url = `https://api.github.com/repos/${c.githubRepo}/stats/participation`;
      const res = await fetch(url, {
        headers: { "user-agent": UA, accept: "application/vnd.github+json" },
      });
      if (!res.ok) {
        errors += 1;
        if (res.status === 403) {
          // rate-limited; bail
          break;
        }
        continue;
      }
      const data = (await res.json()) as Participation;
      fetched += 1;
      const all = data.all ?? [];
      if (all.length < 8) continue;
      const currentWeek = all[all.length - 1] ?? 0;
      const last8 = all.slice(-9, -1);
      const avg = last8.reduce((a, b) => a + b, 0) / Math.max(last8.length, 1);

      let signalText: string | null = null;
      if (avg >= 3 && currentWeek >= avg * 2) {
        signalText = `[GitHub] ${c.githubRepo}: commit BURST this week — ${currentWeek} commits vs trailing-8-week avg ${avg.toFixed(1)}`;
      } else if (avg >= 5 && currentWeek === 0) {
        signalText = `[GitHub] ${c.githubRepo}: commit SILENCE — 0 commits this week after avg ${avg.toFixed(1)}/wk`;
      } else if (avg >= 2 && currentWeek <= avg * 0.2 && avg > 0) {
        signalText = `[GitHub] ${c.githubRepo}: commits dropped to ${currentWeek} (avg ${avg.toFixed(1)})`;
      }

      if (signalText) {
        const sourceId = `${c.githubRepo}:week-${all.length}`;
        const ins = await db
          .insert(schema.rawEvents)
          .values({
            sourceId,
            source: "github_cadence",
            companyId: c.id,
            ts: new Date(),
            url: `https://github.com/${c.githubRepo}/graphs/contributors`,
            text: signalText,
            score: currentWeek,
            meta: { current_week: currentWeek, trailing_avg: avg, repo: c.githubRepo },
          })
          .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
          .returning({ id: schema.rawEvents.id });
        inserted += ins.length;
      }
    } catch {
      errors += 1;
    }
    await new Promise((r) => setTimeout(r, PER_REPO_DELAY_MS));
  }

  return { candidates: cands.length, fetched, inserted, errors, durationMs: Date.now() - start };
}
