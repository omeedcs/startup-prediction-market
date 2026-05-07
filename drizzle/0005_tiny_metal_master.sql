ALTER TABLE "markets" ADD COLUMN "resolved_by" text;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "resolution_note" text;--> statement-breakpoint
ALTER TABLE "markets" ADD COLUMN "resolution_payout" double precision;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "markets" ADD CONSTRAINT "markets_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
