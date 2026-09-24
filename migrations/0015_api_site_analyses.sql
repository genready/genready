-- Site analyses an agent can start through the API.
--
-- Two nullable columns on an existing table: nothing is rewritten, and a run
-- started from the dashboard leaves both null and behaves exactly as before.
--
-- api_key_id is what a regression webhook is delivered against. Until now a
-- site run had no key to deliver to, which is why finding.regressed only ever
-- fired for page reports.
--
-- auto_curation holds the curation to apply when discovery finishes, for runs
-- with no human to ask. See server/services/siteAnalysis/autoCurate.ts.
ALTER TABLE "site_analyses"
  ADD COLUMN IF NOT EXISTS "api_key_id" uuid REFERENCES "api_keys"("id") ON DELETE SET NULL;

ALTER TABLE "site_analyses"
  ADD COLUMN IF NOT EXISTS "auto_curation" jsonb;
