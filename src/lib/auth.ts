import { cookies } from "next/headers";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { db, schema } from "@/db/client";
import { eq } from "drizzle-orm";
import { env } from "@/lib/env";

const SESSION_COOKIE = "spm_session";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

function sign(payload: string): string {
  return createHmac("sha256", env.SESSION_SECRET).update(payload).digest("hex");
}

function pack(userId: string): string {
  const sig = sign(userId);
  return `${userId}.${sig}`;
}

function unpack(value: string | undefined): string | null {
  if (!value) return null;
  const idx = value.lastIndexOf(".");
  if (idx === -1) return null;
  const userId = value.slice(0, idx);
  const sig = value.slice(idx + 1);
  const expected = sign(userId);
  const a = Buffer.from(sig, "hex");
  const b = Buffer.from(expected, "hex");
  if (a.length !== b.length) return null;
  return timingSafeEqual(a, b) ? userId : null;
}

export async function getSessionUserId(): Promise<string | null> {
  const c = await cookies();
  return unpack(c.get(SESSION_COOKIE)?.value);
}

export async function getSessionUser() {
  const id = await getSessionUserId();
  if (!id) return null;
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, id)).limit(1);
  return user ?? null;
}

/**
 * Reserved usernames — high-profile founders, executives, accelerators,
 * generic platform terms. Anyone trying these names is squatting; deny.
 */
const RESERVED_USERNAMES = new Set([
  // platform
  "admin", "administrator", "root", "system", "spm", "official",
  "support", "help", "staff", "moderator", "mod", "team", "info",
  "anonymous", "anon", "test", "null", "undefined", "guest",
  "api", "app", "www", "mail", "email",
  // accelerators / firms
  "yc", "ycombinator", "ycomb", "techstars", "antler", "spc",
  "a16z", "sequoia", "kleiner", "khosla", "founders", "f50", "f500",
  "neo", "pioneer", "hf0",
  // notable people who get impersonated
  "samaltman", "sama", "paulg", "pg", "jessica", "garry", "harj",
  "elonmusk", "elon", "muskelon", "satyanadella", "satya",
  "sundarpichai", "sundar", "tim", "timcook", "zuck", "zuckerberg",
  "jeff", "bezos", "jeffbezos", "bill", "billgates", "gates",
  "satoshi", "vitalik", "buterin",
]);

export async function loginOrCreate(rawUsername: string) {
  const username = rawUsername.trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]{2,19}$/.test(username)) {
    throw new Error("usernames must start with a letter, 3-20 chars, a-z, 0-9, underscore");
  }
  if (RESERVED_USERNAMES.has(username)) {
    throw new Error("that username is reserved");
  }
  // Block "admin"-like patterns
  if (/^(admin|mod|staff|support|root|sys)/.test(username)) {
    throw new Error("that username is reserved");
  }

  const existing = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.username, username))
    .limit(1);

  let userId: string;
  if (existing.length > 0 && existing[0]) {
    userId = existing[0].id;
  } else {
    userId = randomBytes(8).toString("hex");
    await db.insert(schema.users).values({ id: userId, username, balance: 1000 });
  }

  const c = await cookies();
  c.set(SESSION_COOKIE, pack(userId), {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return userId;
}

export async function logout() {
  const c = await cookies();
  c.delete(SESSION_COOKIE);
}

function adminUsernames(): Set<string> {
  const raw = env.ADMIN_USERNAMES ?? "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isAdminUsername(username: string | null | undefined): boolean {
  if (!username) return false;
  return adminUsernames().has(username.toLowerCase());
}

export async function getSessionAdmin() {
  const user = await getSessionUser();
  if (!user) return null;
  return isAdminUsername(user.username) ? user : null;
}
