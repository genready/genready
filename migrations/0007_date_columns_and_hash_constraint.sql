-- Convert date text columns to timestamptz
ALTER TABLE analysis_reports
  ALTER COLUMN content_published_date TYPE timestamptz USING content_published_date::timestamptz;

ALTER TABLE analysis_reports
  ALTER COLUMN content_last_updated_date TYPE timestamptz USING content_last_updated_date::timestamptz;

-- Constrain content_hash to varchar(64) (SHA-256 hex is always 64 chars)
ALTER TABLE analysis_reports
  ALTER COLUMN content_hash TYPE varchar(64);
