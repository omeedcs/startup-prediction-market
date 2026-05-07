ALTER TABLE "event_classifications" ADD COLUMN "relevance" double precision;--> statement-breakpoint
ALTER TABLE "event_classifications" ADD COLUMN "category" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_classifications_relevance_idx" ON "event_classifications" USING btree ("relevance");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_classifications_category_idx" ON "event_classifications" USING btree ("category");