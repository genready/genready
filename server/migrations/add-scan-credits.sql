-- Scan credit system tables and columns
-- Run against the Neon Postgres database

-- 1. New table: scan_credits (tracks bonus credit grants for registered users)
CREATE TABLE IF NOT EXISTS scan_credits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,        -- positive = grant, negative = usage
  source TEXT NOT NULL,            -- 'monthly_reset', 'admin_grant', 'link_copy_share'
  note TEXT,                       -- optional admin note
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ           -- null = never expires
);

CREATE INDEX IF NOT EXISTS idx_scan_credits_user_id ON scan_credits(user_id);
CREATE INDEX IF NOT EXISTS idx_scan_credits_expires ON scan_credits(expires_at);

-- 2. New table: anonymous_scans (tracks anonymous users by IP+UA fingerprint)
CREATE TABLE IF NOT EXISTS anonymous_scans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint_hash TEXT UNIQUE NOT NULL,  -- SHA256(IP + UserAgent)
  scan_count INTEGER NOT NULL DEFAULT 0,
  last_scan_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. New columns on users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_scan_limit INTEGER DEFAULT 10;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_share_reward_at TIMESTAMPTZ;
