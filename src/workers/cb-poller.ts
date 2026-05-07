import { db, schema } from "@/db/client";
import { and, eq, isNotNull } from "drizzle-orm";
import { env } from "@/lib/env";

/**
 * Polls Crunchbase for funding events on tracked companies.
 *
 * Crunchbase Lite API endpoint: GET /api/v4/entities/organizations/:slug
 * Each tracked company needs a `crunchbase_slug`. The YC poller does NOT
 * fill this; we either set it manually in the seed or build a small
 * "match by name" pass later.
 *
 * Strategy: per-company GET, extract last_funding_round_announced_on.
 * Insert a raw_event when announced_on is newer than the most recent
 * cb event we've seen for that company.
 */

type CBOrgResponse = {
  properties?: {
    identifier?: { value?: string };
    last_funding_round_announced_on?: string | null;
    last_funding_total?: { value_usd?: number | null } | null;
    last_funding_type?: string | null;
    name?: string;
    short_description?: string | null;
    website_url?: string | null;
  };
};

export type CBPollSummary = {
  companyCount: number;
  fetched: number;
  inserted: number;
  errors: { companyId: string; error: string }[];
  skipped: boolean;
  durationMs: number;
};

const PER_COMPANY_DELAY_MS = 500;

export async function runCBPoller(): Promise<CBPollSummary> {
  const start = Date.now();
  if (!env.CRUNCHBASE_API_KEY) {
    return {
      companyCount: 0,
      fetched: 0,
      inserted: 0,
      errors: [],
      skipped: true,
      durationMs: Date.now() - start,
    };
  }

  const active = await db
    .select()
    .from(schema.companies)
    .where(and(eq(schema.companies.status, "active"), isNotNull(schema.companies.crunchbaseSlug)));

  let fetched = 0;
  let inserted = 0;
  const errors: CBPollSummary["errors"] = [];

  for (const company of active) {
    if (!company.crunchbaseSlug) continue;
    try {
      const url = `https://api.crunchbase.com/api/v4/entities/organizations/${encodeURIComponent(
        company.crunchbaseSlug,
      )}?card_ids=funding_rounds&field_ids=last_funding_round_announced_on,last_funding_total,last_funding_type,name,short_description,website_url`;
      const res = await fetch(url, {
        headers: { "x-cb-user-key": env.CRUNCHBASE_API_KEY ?? "" },
      });
      if (!res.ok) throw new Error(`cb ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as CBOrgResponse;
      fetched += 1;

      const announced = data.properties?.last_funding_round_announced_on;
      if (!announced) continue;

      const sourceId = `${company.crunchbaseSlug}:${announced}`;
      const inserted1 = await db
        .insert(schema.rawEvents)
        .values({
          sourceId,
          source: "crunchbase",
          companyId: company.id,
          ts: new Date(announced),
          url: `https://www.crunchbase.com/organization/${company.crunchbaseSlug}`,
          text: `Last funding: ${data.properties?.last_funding_type ?? "unknown"} on ${announced}${
            data.properties?.last_funding_total?.value_usd
              ? ` ($${data.properties.last_funding_total.value_usd.toLocaleString()})`
              : ""
          }`,
          score: null,
          meta: {
            type: data.properties?.last_funding_type ?? null,
            total_usd: data.properties?.last_funding_total?.value_usd ?? null,
          },
        })
        .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
        .returning({ id: schema.rawEvents.id });
      inserted += inserted1.length;
    } catch (err) {
      errors.push({
        companyId: company.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await new Promise((r) => setTimeout(r, PER_COMPANY_DELAY_MS));
  }

  return {
    companyCount: active.length,
    fetched,
    inserted,
    errors,
    skipped: false,
    durationMs: Date.now() - start,
  };
}
