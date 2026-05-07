CREATE TYPE "public"."group_kind" AS ENUM('death_pool', 'cohort', 'demo_day', 'bracket');--> statement-breakpoint
CREATE TYPE "public"."limit_order_status" AS ENUM('open', 'filled', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."limit_order_type" AS ENUM('limit_buy', 'limit_sell', 'stop_loss', 'take_profit');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "limit_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"market_id" text NOT NULL,
	"order_type" "limit_order_type" NOT NULL,
	"side" "trade_side" NOT NULL,
	"shares" double precision NOT NULL,
	"trigger_price" double precision NOT NULL,
	"status" "limit_order_status" DEFAULT 'open' NOT NULL,
	"expires_at" timestamp with time zone,
	"filled_at" timestamp with time zone,
	"filled_trade_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "market_groups" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" "group_kind" NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"resolution_criteria" text,
	"closes_at" timestamp with time zone,
	"status" text DEFAULT 'open' NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "share_borrows" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"market_id" text NOT NULL,
	"side" text NOT NULL,
	"shares_borrowed" double precision NOT NULL,
	"shares_repaid" double precision DEFAULT 0 NOT NULL,
	"proceeds" double precision NOT NULL,
	"accrued_interest" double precision DEFAULT 0 NOT NULL,
	"hourly_rate" double precision DEFAULT 0.0005 NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "watchlist" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "github_repo" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "sec_cik" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "lever_slug" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "greenhouse_slug" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "pricing_hash" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "pricing_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "dns_hash" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "dns_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "group_id" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "limit_orders" ADD CONSTRAINT "limit_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "limit_orders" ADD CONSTRAINT "limit_orders_market_id_markets_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "share_borrows" ADD CONSTRAINT "share_borrows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "share_borrows" ADD CONSTRAINT "share_borrows_market_id_markets_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "watchlist" ADD CONSTRAINT "watchlist_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "limit_orders_status_market_idx" ON "limit_orders" USING btree ("status","market_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "limit_orders_user_idx" ON "limit_orders" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "market_groups_kind_status_idx" ON "market_groups" USING btree ("kind","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "share_borrows_user_open_idx" ON "share_borrows" USING btree ("user_id","closed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "share_borrows_market_idx" ON "share_borrows" USING btree ("market_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "watchlist_unique" ON "watchlist" USING btree ("user_id","target_kind","target_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watchlist_user_idx" ON "watchlist" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "markets_group_idx" ON "markets" USING btree ("group_id");