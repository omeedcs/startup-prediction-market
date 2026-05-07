ALTER TABLE "companies" ADD COLUMN "dead_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "dead_reason" text;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "category" text;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "auto_generated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "auto_gen_source" text;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "trending_score" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "trending_score_updated_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "markets_trending_idx" ON "markets" USING btree ("trending_score");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "markets_category_idx" ON "markets" USING btree ("category");