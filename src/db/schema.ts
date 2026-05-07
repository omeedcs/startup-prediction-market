import {
  pgTable,
  text,
  timestamp,
  serial,
  jsonb,
  index,
  integer,
  uniqueIndex,
  doublePrecision,
  pgEnum,
  bigserial,
  boolean,
} from "drizzle-orm/pg-core";

export const marketStatus = pgEnum("market_status", [
  "open",
  "closed",
  "resolved_yes",
  "resolved_no",
  "resolved_invalid",
]);

export const tradeSide = pgEnum("trade_side", ["buy_yes", "buy_no", "sell_yes", "sell_no"]);

export const limitOrderStatus = pgEnum("limit_order_status", [
  "open",
  "filled",
  "cancelled",
  "expired",
]);

export const limitOrderType = pgEnum("limit_order_type", [
  "limit_buy",
  "limit_sell",
  "stop_loss",
  "take_profit",
]);

export const groupKind = pgEnum("group_kind", ["death_pool", "cohort", "demo_day", "bracket"]);

export const batches = pgTable("batches", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  demoDayDate: timestamp("demo_day_date", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const companies = pgTable(
  "companies",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    batchId: text("batch_id").references(() => batches.id),
    status: text("status").notNull().default("active"),
    url: text("url"),
    description: text("description"),
    twitterHandle: text("twitter_handle"),
    crunchbaseSlug: text("crunchbase_slug"),
    githubRepo: text("github_repo"),
    secCik: text("sec_cik"),
    leverSlug: text("lever_slug"),
    greenhouseSlug: text("greenhouse_slug"),
    aliases: jsonb("aliases").$type<string[]>().default([]).notNull(),
    deadAt: timestamp("dead_at", { withTimezone: true }),
    deadReason: text("dead_reason"),
    websiteHash: text("website_hash"),
    websiteCheckedAt: timestamp("website_checked_at", { withTimezone: true }),
    pricingHash: text("pricing_hash"),
    pricingCheckedAt: timestamp("pricing_checked_at", { withTimezone: true }),
    dnsHash: text("dns_hash"),
    dnsCheckedAt: timestamp("dns_checked_at", { withTimezone: true }),
    /* provenance */
    source: text("source").notNull().default("yc"),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }),
    discoveredUrl: text("discovered_url"),
    /* enriched */
    domain: text("domain"),
    ogTitle: text("og_title"),
    ogDescription: text("og_description"),
    ogImage: text("og_image"),
    enrichedAt: timestamp("enriched_at", { withTimezone: true }),
    /* aggregates */
    totalRaisedUsd: doublePrecision("total_raised_usd"),
    lastRoundType: text("last_round_type"),
    lastRoundAt: timestamp("last_round_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    byStatus: index("companies_status_idx").on(t.status),
    byBatch: index("companies_batch_idx").on(t.batchId),
    bySource: index("companies_source_idx").on(t.source),
    byDomain: index("companies_domain_idx").on(t.domain),
  }),
);

/**
 * Structured funding rounds extracted from classified raw_events
 * (verdict suggests/resolves a fundraise) and from external scrapers.
 */
export const fundingRounds = pgTable(
  "funding_rounds",
  {
    id: serial("id").primaryKey(),
    companyId: text("company_id")
      .references(() => companies.id, { onDelete: "cascade" })
      .notNull(),
    roundType: text("round_type"),
    amountUsd: doublePrecision("amount_usd"),
    announcedAt: timestamp("announced_at", { withTimezone: true }),
    leadInvestor: text("lead_investor"),
    investors: jsonb("investors").$type<string[]>().default([]).notNull(),
    valuationUsd: doublePrecision("valuation_usd"),
    sourceEventId: integer("source_event_id").references(() => rawEvents.id, {
      onDelete: "set null",
    }),
    sourceUrl: text("source_url"),
    extractor: text("extractor"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    byCompany: index("funding_rounds_company_idx").on(t.companyId, t.announcedAt),
    bySourceEvent: uniqueIndex("funding_rounds_source_event_unique").on(t.sourceEventId),
  }),
);

export const rawEvents = pgTable(
  "raw_events",
  {
    id: serial("id").primaryKey(),
    sourceId: text("source_id").notNull(),
    source: text("source").notNull(),
    companyId: text("company_id").references(() => companies.id),
    ts: timestamp("ts", { withTimezone: true }).notNull(),
    url: text("url"),
    text: text("text"),
    score: integer("score"),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    ingestedAt: timestamp("ingested_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    sourceIdUnique: uniqueIndex("raw_events_source_id_unique").on(t.source, t.sourceId),
    byCompanyTs: index("raw_events_company_ts_idx").on(t.companyId, t.ts),
    bySourceTs: index("raw_events_source_ts_idx").on(t.source, t.ts),
  }),
);

export const eventClassifications = pgTable(
  "event_classifications",
  {
    id: serial("id").primaryKey(),
    rawEventId: integer("raw_event_id")
      .references(() => rawEvents.id, { onDelete: "cascade" })
      .notNull(),
    companyId: text("company_id").references(() => companies.id),
    verdict: text("verdict").notNull(),
    confidence: doublePrecision("confidence").notNull(),
    relevance: doublePrecision("relevance"),
    category: text("category"),
    reason: text("reason"),
    suggestedMarketTitle: text("suggested_market_title"),
    model: text("model").notNull(),
    classifiedAt: timestamp("classified_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    byEvent: uniqueIndex("event_classifications_event_unique").on(t.rawEventId, t.model),
    byVerdict: index("event_classifications_verdict_idx").on(t.verdict),
    byRelevance: index("event_classifications_relevance_idx").on(t.relevance),
    byCategory: index("event_classifications_category_idx").on(t.category),
  }),
);

export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    username: text("username").notNull(),
    balance: doublePrecision("balance").notNull().default(1000),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    usernameUnique: uniqueIndex("users_username_unique").on(t.username),
  }),
);

export const markets = pgTable(
  "markets",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").references(() => companies.id),
    groupId: text("group_id"),
    title: text("title").notNull(),
    description: text("description"),
    resolutionCriteria: text("resolution_criteria"),
    category: text("category"),
    closesAt: timestamp("closes_at", { withTimezone: true }),
    resolvesAt: timestamp("resolves_at", { withTimezone: true }),
    status: marketStatus("status").notNull().default("open"),
    bParam: doublePrecision("b_param").notNull().default(100),
    qYes: doublePrecision("q_yes").notNull().default(0),
    qNo: doublePrecision("q_no").notNull().default(0),
    volume: doublePrecision("volume").notNull().default(0),
    autoGenerated: boolean("auto_generated").notNull().default(false),
    autoGenSource: text("auto_gen_source"),
    trendingScore: doublePrecision("trending_score").notNull().default(0),
    trendingScoreUpdatedAt: timestamp("trending_score_updated_at", { withTimezone: true }),
    createdBy: text("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    agentSummary: text("agent_summary"),
    agentSummaryUpdatedAt: timestamp("agent_summary_updated_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archiveReason: text("archive_reason"),
    resolvedBy: text("resolved_by").references(() => users.id),
    resolutionNote: text("resolution_note"),
    resolutionPayout: doublePrecision("resolution_payout"),
  },
  (t) => ({
    byCompany: index("markets_company_idx").on(t.companyId),
    byStatus: index("markets_status_idx").on(t.status),
    byClosesAt: index("markets_closes_at_idx").on(t.closesAt),
    byTrending: index("markets_trending_idx").on(t.trendingScore),
    byCategory: index("markets_category_idx").on(t.category),
    byGroup: index("markets_group_idx").on(t.groupId),
  }),
);

export const positions = pgTable(
  "positions",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    marketId: text("market_id")
      .references(() => markets.id, { onDelete: "cascade" })
      .notNull(),
    yesShares: doublePrecision("yes_shares").notNull().default(0),
    noShares: doublePrecision("no_shares").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    userMarketUnique: uniqueIndex("positions_user_market_unique").on(t.userId, t.marketId),
    byMarket: index("positions_market_idx").on(t.marketId),
  }),
);

export const trades = pgTable(
  "trades",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    marketId: text("market_id")
      .references(() => markets.id, { onDelete: "cascade" })
      .notNull(),
    side: tradeSide("side").notNull(),
    shares: doublePrecision("shares").notNull(),
    cost: doublePrecision("cost").notNull(),
    priceYesBefore: doublePrecision("price_yes_before").notNull(),
    priceYesAfter: doublePrecision("price_yes_after").notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    byMarket: index("trades_market_idx").on(t.marketId, t.executedAt),
    byUser: index("trades_user_idx").on(t.userId, t.executedAt),
  }),
);

export const watchlist = pgTable(
  "watchlist",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    targetKind: text("target_kind").notNull(),
    targetId: text("target_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    unique: uniqueIndex("watchlist_unique").on(t.userId, t.targetKind, t.targetId),
    byUser: index("watchlist_user_idx").on(t.userId, t.createdAt),
  }),
);

export const limitOrders = pgTable(
  "limit_orders",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    marketId: text("market_id")
      .references(() => markets.id, { onDelete: "cascade" })
      .notNull(),
    orderType: limitOrderType("order_type").notNull(),
    side: tradeSide("side").notNull(),
    shares: doublePrecision("shares").notNull(),
    triggerPrice: doublePrecision("trigger_price").notNull(),
    status: limitOrderStatus("status").notNull().default("open"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    filledAt: timestamp("filled_at", { withTimezone: true }),
    filledTradeId: integer("filled_trade_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    byStatusMarket: index("limit_orders_status_market_idx").on(t.status, t.marketId),
    byUser: index("limit_orders_user_idx").on(t.userId, t.createdAt),
  }),
);

export const shareBorrows = pgTable(
  "share_borrows",
  {
    id: serial("id").primaryKey(),
    userId: text("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    marketId: text("market_id")
      .references(() => markets.id, { onDelete: "cascade" })
      .notNull(),
    side: text("side").notNull(),
    sharesBorrowed: doublePrecision("shares_borrowed").notNull(),
    sharesRepaid: doublePrecision("shares_repaid").notNull().default(0),
    proceeds: doublePrecision("proceeds").notNull(),
    accruedInterest: doublePrecision("accrued_interest").notNull().default(0),
    hourlyRate: doublePrecision("hourly_rate").notNull().default(0.0005),
    openedAt: timestamp("opened_at", { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
  },
  (t) => ({
    byUserOpen: index("share_borrows_user_open_idx").on(t.userId, t.closedAt),
    byMarket: index("share_borrows_market_idx").on(t.marketId),
  }),
);

export const marketGroups = pgTable(
  "market_groups",
  {
    id: text("id").primaryKey(),
    kind: groupKind("kind").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    resolutionCriteria: text("resolution_criteria"),
    closesAt: timestamp("closes_at", { withTimezone: true }),
    status: text("status").notNull().default("open"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    byKindStatus: index("market_groups_kind_status_idx").on(t.kind, t.status),
  }),
);

export type Company = typeof companies.$inferSelect;
export type NewCompany = typeof companies.$inferInsert;
export type RawEvent = typeof rawEvents.$inferSelect;
export type NewRawEvent = typeof rawEvents.$inferInsert;
export type Market = typeof markets.$inferSelect;
export type NewMarket = typeof markets.$inferInsert;
export type User = typeof users.$inferSelect;
export type Position = typeof positions.$inferSelect;
export type Trade = typeof trades.$inferSelect;
export type EventClassification = typeof eventClassifications.$inferSelect;
export type Watchlist = typeof watchlist.$inferSelect;
export type LimitOrder = typeof limitOrders.$inferSelect;
export type ShareBorrow = typeof shareBorrows.$inferSelect;
export type MarketGroup = typeof marketGroups.$inferSelect;
export type FundingRound = typeof fundingRounds.$inferSelect;
export type NewFundingRound = typeof fundingRounds.$inferInsert;

/**
 * Sliding-window rate limit buckets. One row per (key, window_start). The
 * `key` is e.g. "trade:user:abc123" or "auth:ip:1.2.3.4". A bucket is the
 * truncated unix-second of the current window. Old buckets are GC'd by a
 * cron sweep.
 */
export const rateLimitBuckets = pgTable(
  "rate_limit_buckets",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => ({
    pk: uniqueIndex("rate_limit_buckets_pk").on(t.key, t.windowStart),
    byWindow: index("rate_limit_buckets_window_idx").on(t.windowStart),
  }),
);

/**
 * LLM token-spend ledger. One row per worker call; aggregated by date in
 * the budget check. Used to enforce SPM_LLM_DAILY_USD_CAP.
 */
export const llmCalls = pgTable(
  "llm_calls",
  {
    id: serial("id").primaryKey(),
    worker: text("worker").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    estUsd: doublePrecision("est_usd").notNull().default(0),
    ok: boolean("ok").notNull().default(true),
    error: text("error"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    byDate: index("llm_calls_date_idx").on(t.occurredAt),
    byWorker: index("llm_calls_worker_idx").on(t.worker, t.occurredAt),
  }),
);
