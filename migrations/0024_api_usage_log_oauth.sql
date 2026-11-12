-- A call made with an OAuth token (the WordPress plugin's "Connect to
-- GenReady", an MCP connector) is logged with a null api_key_id. The token is
-- not a row of api_keys, so the column cannot hold its id. Before this change
-- such calls were not logged at all, so they used no monthly API credits.
--
-- Safe while the old code runs: it never writes a null here.
-- Rollback: delete the rows with a null api_key_id, then SET NOT NULL again.
--
-- DDL below is idempotent and mirrors the Drizzle schema in shared/schemas/.
-- In production the schema is applied by `drizzle-kit push`.

ALTER TABLE api_usage_log ALTER COLUMN api_key_id DROP NOT NULL;
