import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";

/**
 * Polls SEC EDGAR's "current filings" Atom feed for Form D (private offering).
 * Form D often leaks fundraises days before TechCrunch picks them up.
 *
 * Atom feed entries have title format:
 *   "D - <Entity Name> (<CIK>) (Filer)"
 *   "D/A - <Entity Name> (<CIK>) (Filer)"   (amendment)
 *
 * Match against companies by normalized name (suffixes stripped).
 */

const FEED_URL =
  "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=D&output=atom&count=40";
const UA = "spm-edgar/0.2 (contact: spm@example.com)";

const TITLE_RE = /^(D(?:\/A)?)\s*-\s*(.+?)\s*\((\d+)\)/;
const SUFFIX_RE =
  /(inc|llc|corp|corporation|ltd|company|co|limited|holdings|technologies|labs|ai|capital|fund|partners|management|group|llp|lp)$/;

type Filing = {
  guid: string;
  entityName: string;
  cik: string;
  isAmendment: boolean;
  filedAt: string;
  url: string;
};

export type SECSummary = {
  fetched: number;
  matched: number;
  inserted: number;
  errors: string[];
  durationMs: number;
};

function htmlDecode(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'");
}

function parseFilings(xml: string): Filing[] {
  const out: Filing[] = [];
  const matches = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g);
  for (const m of matches) {
    const block = m[1] ?? "";
    const guid = block.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim();
    const titleRaw = block.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1]?.trim();
    const link = block.match(/<link[^>]*href="([^"]+)"/)?.[1]?.trim();
    const updated = block.match(/<updated>([\s\S]*?)<\/updated>/)?.[1]?.trim();
    if (!guid || !titleRaw) continue;

    const decoded = htmlDecode(titleRaw);
    const parsed = decoded.match(TITLE_RE);
    if (!parsed) continue;
    const form = parsed[1] ?? "D";
    const entity = (parsed[2] ?? "").trim();
    const cik = parsed[3] ?? "";
    if (!entity) continue;

    out.push({
      guid,
      entityName: entity,
      cik,
      isAmendment: form === "D/A",
      filedAt: updated ?? new Date().toISOString(),
      url: link ?? guid,
    });
  }
  return out;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export async function runSECEdgarPoller(): Promise<SECSummary> {
  const start = Date.now();
  const errors: string[] = [];

  let filings: Filing[] = [];
  try {
    const res = await fetch(FEED_URL, {
      headers: { "user-agent": UA, accept: "application/atom+xml,application/xml" },
    });
    if (!res.ok) throw new Error(`sec-edgar ${res.status}`);
    const xml = await res.text();
    filings = parseFilings(xml);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
    return { fetched: 0, matched: 0, inserted: 0, errors, durationMs: Date.now() - start };
  }

  if (filings.length === 0) {
    return { fetched: 0, matched: 0, inserted: 0, errors, durationMs: Date.now() - start };
  }

  const allActive = await db
    .select({ id: schema.companies.id, name: schema.companies.name, secCik: schema.companies.secCik })
    .from(schema.companies)
    .where(eq(schema.companies.status, "active"));

  const byNorm: Record<string, string> = {};
  const byCik: Record<string, string> = {};
  for (const c of allActive) {
    byNorm[normalize(c.name)] = c.id;
    byNorm[normalize(c.id)] = c.id;
    const stripped = normalize(c.name).replace(SUFFIX_RE, "");
    if (stripped) byNorm[stripped] = c.id;
    if (c.secCik) byCik[c.secCik.replace(/^0+/, "")] = c.id;
  }

  let matched = 0;
  let inserted = 0;

  for (const f of filings) {
    const norm = normalize(f.entityName);
    const stripped = norm.replace(SUFFIX_RE, "");
    const cikKey = f.cik.replace(/^0+/, "");
    const companyId = byCik[cikKey] ?? byNorm[norm] ?? byNorm[stripped];
    if (!companyId) continue;
    matched += 1;

    const ins = await db
      .insert(schema.rawEvents)
      .values({
        sourceId: f.guid,
        source: "sec",
        companyId,
        ts: new Date(f.filedAt),
        url: f.url,
        text: `[SEC EDGAR] ${f.entityName} filed Form ${f.isAmendment ? "D/A (amended)" : "D"} — private offering`,
        score: null,
        meta: { entityName: f.entityName, cik: f.cik, isAmendment: f.isAmendment },
      })
      .onConflictDoNothing({ target: [schema.rawEvents.source, schema.rawEvents.sourceId] })
      .returning({ id: schema.rawEvents.id });
    inserted += ins.length;
  }

  return {
    fetched: filings.length,
    matched,
    inserted,
    errors,
    durationMs: Date.now() - start,
  };
}
