CREATE TABLE "app_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"session_id" varchar(64),
	"event_type" varchar(50) NOT NULL,
	"event_data" jsonb,
	"ip_address" varchar(45),
	"user_agent" varchar(500),
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app_events" ADD CONSTRAINT "app_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_app_events_user_id" ON "app_events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_app_events_session_id" ON "app_events" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "idx_app_events_event_type" ON "app_events" USING btree ("event_type");--> statement-breakpoint
CREATE INDEX "idx_app_events_created_at" ON "app_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "idx_app_events_type_created" ON "app_events" USING btree ("event_type","created_at");
