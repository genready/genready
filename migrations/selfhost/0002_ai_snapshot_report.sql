ALTER TABLE "ai_snapshots" ADD COLUMN "report_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_snapshots" ADD COLUMN "notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_snapshots" ADD CONSTRAINT "ai_snapshots_report_id_analysis_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."analysis_reports"("id") ON DELETE set null ON UPDATE no action;