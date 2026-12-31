CREATE TABLE "account_history" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"kind" varchar(24) NOT NULL,
	"from_plan" varchar(20),
	"to_plan" varchar(20),
	"trial" boolean,
	"paid" boolean,
	"detail" varchar(32),
	"account_age_days" integer,
	"days_on_plan" integer,
	"finished_scans" integer,
	"internal" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT NOW() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_history" ADD CONSTRAINT "account_history_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_account_history_user" ON "account_history" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_account_history_kind_created" ON "account_history" USING btree ("kind","created_at");