import { db, schema } from "@/db/client";
import { sql } from "drizzle-orm";

/**
 * Pulls the YC company directory from the open-source mirror at
 * https://yc-oss.github.io/api/companies/all.json (community-maintained,
 * derived from ycombinator.com/companies). Free, real, no auth required.
 *
 * Falls back to scraping ycombinator.com/companies if the mirror is down.
 * For v0 we only use the mirror.
 *
 * Upserts companies + batches. Idempotent. Run weekly.
 */

const MIRROR_URL = "https://yc-oss.github.io/api/companies/all.json";

type YCCompany = {
  id: number;
  name: string;
  slug: string;
  former_names?: string[] | null;
  small_logo_thumb_url?: string | null;
  website?: string | null;
  all_locations?: string | null;
  long_description?: string | null;
  one_liner?: string | null;
  team_size?: number | null;
  industry?: string | null;
  subindustry?: string | null;
  launched_at?: number | null;
  tags?: string[] | null;
  status?: string | null; // "Active" | "Acquired" | "Public" | "Inactive"
  industries?: string[] | null;
  regions?: string[] | null;
  stage?: string | null;
  app_video_public?: boolean | null;
  demo_day_video_public?: boolean | null;
  app_answers?: unknown;
  question_answers?: boolean;
  url?: string | null;
  api?: string | null;
  isHiring?: boolean | null;
  nonprofit?: boolean | null;
  batch?: string | null;
};

export type YCPollSummary = {
  fetched: number;
  inserted: number;
  updated: number;
  batchesUpserted: number;
  errors: string[];
  durationMs: number;
};

function normalizeStatus(s: string | null | undefined): string {
  if (!s) return "active";
  const v = s.toLowerCase();
  if (v.includes("acquired")) return "acquired";
  if (v.includes("public")) return "public";
  if (v.includes("inactive") || v.includes("dead")) return "inactive";
  return "active";
}

function slugifyBatch(b: string | null | undefined): string {
  if (!b) return "unknown";
  return b.replace(/\s+/g, "").toUpperCase();
}

export async function runYCPoller(): Promise<YCPollSummary> {
  const start = Date.now();
  const errors: string[] = [];

  let companies: YCCompany[] = [];
  try {
    const res = await fetch(MIRROR_URL, {
      headers: { "user-agent": "spm-yc-poller/0.0.1" },
    });
    if (!res.ok) throw new Error(`mirror ${res.status}`);
    companies = (await res.json()) as YCCompany[];
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return { fetched: 0, inserted: 0, updated: 0, batchesUpserted: 0, errors, durationMs: Date.now() - start };
  }

  // Build the unique batch list.
  const batchIds = new Set<string>();
  for (const c of companies) {
    batchIds.add(slugifyBatch(c.batch));
  }
  await db
    .insert(schema.batches)
    .values(
      Array.from(batchIds).map((id) => ({
        id,
        name: id,
      })),
    )
    .onConflictDoNothing();

  let inserted = 0;
  let updated = 0;

  // Chunk inserts to keep parameter counts reasonable.
  const CHUNK = 200;
  for (let i = 0; i < companies.length; i += CHUNK) {
    const chunk = companies.slice(i, i + CHUNK);
    const rows = chunk.map((c) => ({
      id: c.slug,
      name: c.name,
      batchId: slugifyBatch(c.batch),
      status: normalizeStatus(c.status),
      url: c.website ?? c.url ?? null,
      description: c.one_liner ?? c.long_description ?? null,
      twitterHandle: null,
      crunchbaseSlug: null,
      aliases: c.former_names ?? [],
      updatedAt: new Date(),
    }));

    const result = await db
      .insert(schema.companies)
      .values(rows)
      .onConflictDoUpdate({
        target: schema.companies.id,
        set: {
          name: sql`excluded.name`,
          batchId: sql`excluded.batch_id`,
          status: sql`excluded.status`,
          url: sql`excluded.url`,
          description: sql`excluded.description`,
          aliases: sql`excluded.aliases`,
          updatedAt: sql`excluded.updated_at`,
        },
      })
      .returning({ id: schema.companies.id });

    inserted += result.length;
  }

  return {
    fetched: companies.length,
    inserted,
    updated,
    batchesUpserted: batchIds.size,
    errors,
    durationMs: Date.now() - start,
  };
}
