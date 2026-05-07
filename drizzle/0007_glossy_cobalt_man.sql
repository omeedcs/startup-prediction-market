CREATE TABLE IF NOT EXISTS "funding_rounds" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"round_type" text,
	"amount_usd" double precision,
	"announced_at" timestamp with time zone,
	"lead_investor" text,
	"investors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"valuation_usd" double precision,
	"source_event_id" integer,
	"source_url" text,
	"extractor" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "source" text DEFAULT 'yc' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "discovered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "discovered_url" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "domain" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "og_title" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "og_description" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "og_image" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "enriched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "total_raised_usd" double precision;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "last_round_type" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "last_round_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "funding_rounds" ADD CONSTRAINT "funding_rounds_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "funding_rounds" ADD CONSTRAINT "funding_rounds_source_event_id_raw_events_id_fk" FOREIGN KEY ("source_event_id") REFERENCES "public"."raw_events"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "funding_rounds_company_idx" ON "funding_rounds" USING btree ("company_id","announced_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "funding_rounds_source_event_unique" ON "funding_rounds" USING btree ("source_event_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_source_idx" ON "companies" USING btree ("source");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_domain_idx" ON "companies" USING btree ("domain");