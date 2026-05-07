ALTER TABLE "markets" ADD COLUMN "agent_summary" text;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "agent_summary_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "archive_reason" text;