-- Brand accent colour for white-label PDFs, and the client a domain's reports
-- are prepared for. Branding lives on the account holder's user row because no
-- organization entity exists yet; see
-- docs/superpowers/specs/2026-09-12-white-label-pdf-reports-design.md
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "brand_color" varchar(9);
ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS "client_name" varchar(120);
