ALTER TABLE "analysis_reports" ADD COLUMN "content_hash" text;
--> statement-breakpoint
CREATE INDEX "idx_analysis_reports_url_content_hash" ON "analysis_reports" USING btree ("url","content_hash");
