import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

// Load .env.local then .env if not already in process.env.
// Next.js loads these for app code; this is a no-op there.
// CLI scripts (tsx scripts/*) and drizzle-kit need this.
function loadEnv(filename: string) {
  const p = resolve(process.cwd(), filename);
  if (!existsSync(p)) return;
  for (const rawLine of readFileSync(p, "utf-8").split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

loadEnv(".env.local");
loadEnv(".env");

const schema = z.object({
  DATABASE_URL: z.string().url(),
  CRON_SECRET: z.string().min(16),
  SESSION_SECRET: z.string().min(16),
  TAVILY_API_KEY: z.string().optional(),
  X_BEARER_TOKEN: z.string().optional(),
  CRUNCHBASE_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  ADMIN_USERNAMES: z.string().optional(),
  /** Hard daily spend cap for LLM calls in USD. Default $5/day. */
  SPM_LLM_DAILY_USD_CAP: z.coerce.number().nonnegative().default(5),
  /** Sentry DSN, optional. */
  SENTRY_DSN: z.string().optional(),
  NEXT_PUBLIC_SITE_URL: z.string().url().default("http://localhost:3000"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment variables:");
  console.error(parsed.error.flatten().fieldErrors);
  throw new Error("Environment validation failed. See errors above.");
}

export const env = parsed.data;
