-- Finding state across scans, so an agent resuming in a new session knows what
-- it already fixed and what came back. Identity is the fingerprint from
-- server/services/findings/fingerprint.ts; see
-- docs/superpowers/specs/2026-09-14-agent-fix-loop-design.md (ADR-6).
--
-- One table on purpose. A finding_events history table was cut until the
-- endpoint that reads it exists, so nothing here is written without a reader.
CREATE TABLE IF NOT EXISTS "findings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "owner_key" varchar(300) NOT NULL,
  "fingerprint" varchar(80) NOT NULL,
  "target_key" varchar(80) NOT NULL,
  "rule_id" varchar(80) NOT NULL,
  "metric" varchar(120) NOT NULL,
  "category" varchar(24) NOT NULL,
  "severity" varchar(16) NOT NULL,
  "status" varchar(16) NOT NULL DEFAULT 'open',
  "reason" text,
  "ignored_until" timestamptz,
  "scope_level" varchar(16) NOT NULL DEFAULT 'page',
  "primary_url" text,
  "first_seen_at" timestamptz NOT NULL DEFAULT NOW(),
  "last_seen_at" timestamptz NOT NULL DEFAULT NOW(),
  "last_verified_at" timestamptz,
  "last_seen_report_id" uuid,
  "updated_by_api_key_id" uuid REFERENCES "api_keys"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT NOW()
);

-- One row per problem per owner: the reconciler upserts on this, and its
-- leading (user_id, owner_key) also serves a whole-owner read.
CREATE UNIQUE INDEX IF NOT EXISTS "uq_findings_owner_fingerprint"
  ON "findings" ("user_id", "owner_key", "fingerprint");

-- The reconciler's hot path: everything known about the page being scanned.
CREATE INDEX IF NOT EXISTS "idx_findings_owner_target"
  ON "findings" ("user_id", "owner_key", "target_key");
