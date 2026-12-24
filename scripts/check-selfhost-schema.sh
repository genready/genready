#!/usr/bin/env bash
# Checks migrations/selfhost, the tables of self-hosted copies:
#   1. `npm run db:generate` has nothing to add, so no schema change lacks its file.
#   2. The files give the same database as `drizzle-kit push`, which the cloud uses.
# DATABASE_URL names a Postgres server (13 or newer) whose user may create
# databases. The check makes two temporary ones and deletes them. It changes
# nothing in the database that the address names.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DATABASE_URL:?Set DATABASE_URL to a Postgres server for tests. Never use production.}"

files() { find migrations/selfhost -type f -exec sha256sum {} + | sort -k2; }
before=$(files)
npm run --silent db:generate </dev/null >/dev/null
if [ "$before" != "$(files)" ]; then
  echo "A schema change has no file in migrations/selfhost. Run 'npm run db:generate' and commit the new files." >&2
  exit 1
fi
echo "migrations/selfhost is complete."

npx tsx scripts/check-selfhost-schema.ts
