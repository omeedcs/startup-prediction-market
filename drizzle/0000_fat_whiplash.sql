CREATE TYPE "public"."market_status" AS ENUM('open', 'closed', 'resolved_yes', 'resolved_no', 'resolved_invalid');--> statement-breakpoint
CREATE TYPE "public"."trade_side" AS ENUM('buy_yes', 'buy_no', 'sell_yes', 'sell_no');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "batches" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"demo_day_date" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "companies" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"batch_id" text,
	"status" text DEFAULT 'active' NOT NULL,
	"url" text,
	"description" text,
	"twitter_handle" text,
	"crunchbase_slug" text,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_classifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"raw_event_id" integer NOT NULL,
	"company_id" text,
	"verdict" text NOT NULL,
	"confidence" double precision NOT NULL,
	"reason" text,
	"suggested_market_title" text,
	"model" text NOT NULL,
	"classified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "markets" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text,
	"title" text NOT NULL,
	"description" text,
	"resolution_criteria" text,
	"closes_at" timestamp with time zone,
	"resolves_at" timestamp with time zone,
	"status" "market_status" DEFAULT 'open' NOT NULL,
	"b_param" double precision DEFAULT 100 NOT NULL,
	"q_yes" double precision DEFAULT 0 NOT NULL,
	"q_no" double precision DEFAULT 0 NOT NULL,
	"volume" double precision DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "positions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"market_id" text NOT NULL,
	"yes_shares" double precision DEFAULT 0 NOT NULL,
	"no_shares" double precision DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "raw_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"source" text NOT NULL,
	"company_id" text,
	"ts" timestamp with time zone NOT NULL,
	"url" text,
	"text" text,
	"score" integer,
	"meta" jsonb,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "trades" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"market_id" text NOT NULL,
	"side" "trade_side" NOT NULL,
	"shares" double precision NOT NULL,
	"cost" double precision NOT NULL,
	"price_yes_before" double precision NOT NULL,
	"price_yes_after" double precision NOT NULL,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "users" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"balance" double precision DEFAULT 1000 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "companies" ADD CONSTRAINT "companies_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "event_classifications" ADD CONSTRAINT "event_classifications_raw_event_id_raw_events_id_fk" FOREIGN KEY ("raw_event_id") REFERENCES "public"."raw_events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "event_classifications" ADD CONSTRAINT "event_classifications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "markets" ADD CONSTRAINT "markets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "markets" ADD CONSTRAINT "markets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "positions" ADD CONSTRAINT "positions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "positions" ADD CONSTRAINT "positions_market_id_markets_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "raw_events" ADD CONSTRAINT "raw_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "trades" ADD CONSTRAINT "trades_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "trades" ADD CONSTRAINT "trades_market_id_markets_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_status_idx" ON "companies" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_batch_idx" ON "companies" USING btree ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "event_classifications_event_unique" ON "event_classifications" USING btree ("raw_event_id","model");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_classifications_verdict_idx" ON "event_classifications" USING btree ("verdict");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "markets_company_idx" ON "markets" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "markets_status_idx" ON "markets" USING btree ("status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "markets_closes_at_idx" ON "markets" USING btree ("closes_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "positions_user_market_unique" ON "positions" USING btree ("user_id","market_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "positions_market_idx" ON "positions" USING btree ("market_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "raw_events_source_id_unique" ON "raw_events" USING btree ("source","source_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "raw_events_company_ts_idx" ON "raw_events" USING btree ("company_id","ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "raw_events_source_ts_idx" ON "raw_events" USING btree ("source","ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trades_market_idx" ON "trades" USING btree ("market_id","executed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "trades_user_idx" ON "trades" USING btree ("user_id","executed_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "users_username_unique" ON "users" USING btree ("username");