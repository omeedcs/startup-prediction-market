import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { db, schema } from "@/db/client";

type CompaniesSeed = {
  batches: Array<{ id: string; name: string; demoDayDate?: string }>;
  companies: Array<{
    id: string;
    name: string;
    batchId: string;
    url?: string;
    twitterHandle?: string;
    aliases?: string[];
    description?: string;
  }>;
};

type MarketsSeed = {
  users: Array<{ id: string; username: string; balance: number }>;
  markets: Array<{
    id: string;
    companyId: string;
    title: string;
    description?: string;
    resolutionCriteria?: string;
    closesAt?: string;
    bParam?: number;
  }>;
};

async function main() {
  const cwd = process.cwd();
  const companiesPath = resolve(cwd, "data/seed-companies.json");
  const marketsPath = resolve(cwd, "data/seed-markets.json");

  const companiesSeed = JSON.parse(await readFile(companiesPath, "utf-8")) as CompaniesSeed;
  const marketsSeed = JSON.parse(await readFile(marketsPath, "utf-8")) as MarketsSeed;

  console.log(
    `Seeding ${companiesSeed.batches.length} batches, ` +
      `${companiesSeed.companies.length} companies, ` +
      `${marketsSeed.users.length} users, ` +
      `${marketsSeed.markets.length} markets...`,
  );

  await db
    .insert(schema.batches)
    .values(
      companiesSeed.batches.map((b) => ({
        id: b.id,
        name: b.name,
        demoDayDate: b.demoDayDate ? new Date(b.demoDayDate) : null,
      })),
    )
    .onConflictDoNothing();

  await db
    .insert(schema.companies)
    .values(
      companiesSeed.companies.map((c) => ({
        id: c.id,
        name: c.name,
        batchId: c.batchId,
        url: c.url ?? null,
        twitterHandle: c.twitterHandle ?? null,
        description: c.description ?? null,
        aliases: c.aliases ?? [],
        status: "active" as const,
      })),
    )
    .onConflictDoNothing();

  await db
    .insert(schema.users)
    .values(
      marketsSeed.users.map((u) => ({
        id: u.id,
        username: u.username,
        balance: u.balance,
      })),
    )
    .onConflictDoNothing();

  await db
    .insert(schema.markets)
    .values(
      marketsSeed.markets.map((m) => ({
        id: m.id,
        companyId: m.companyId,
        title: m.title,
        description: m.description ?? null,
        resolutionCriteria: m.resolutionCriteria ?? null,
        closesAt: m.closesAt ? new Date(m.closesAt) : null,
        bParam: m.bParam ?? 100,
        createdBy: "demo_house",
      })),
    )
    .onConflictDoNothing();

  console.log("Seed complete.");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
