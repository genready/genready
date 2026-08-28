#!/usr/bin/env bash
#
# Weekly help-content drift check, for crontab.
#
# This is the PRIMARY detector. It runs the drift check directly, with no model
# call involved, so it keeps working when API usage is exhausted - which is what
# has been failing the OpenClaw agent jobs. Its log is the record.
#
# The OpenClaw job is secondary: it reads this log and reports in plain
# language. If that cannot run, detection still happened and the log still says
# what changed.
#
# Read-only. It never writes to the database and never re-seeds.
#
# Crontab entry:
#   17 6 * * 1 /home/petko/genready-ai/scripts/help-drift-cron.sh
set -uo pipefail

REPO="/home/petko/genready-ai"
LOG="$REPO/logs/help-drift.log"
STATUS="$REPO/logs/help-drift-latest.txt"
BASE_URL="${BASE_URL:-https://genready.ai}"

mkdir -p "$(dirname "$LOG")"
cd "$REPO" || exit 1

STAMP="$(date -u '+%Y-%m-%d %H:%M:%S UTC')"

# --strict exits non-zero when drift or untracked articles are found, which is
# what makes this a check rather than a log dump.
OUTPUT="$(BASE_URL="$BASE_URL" npx tsx scripts/help-content-drift.ts --strict --verbose 2>&1)"
CODE=$?

{
  echo "===== $STAMP  (exit $CODE)"
  echo "$OUTPUT"
  echo
} >> "$LOG"

# Latest result on its own, so the OpenClaw job and any human can read the
# current state without parsing an ever-growing log.
{
  echo "checked_at: $STAMP"
  echo "exit_code: $CODE"
  echo "drift_found: $([ $CODE -ne 0 ] && echo yes || echo no)"
  echo "---"
  echo "$OUTPUT"
} > "$STATUS"

# Keep the log from growing without bound: retain the last 2000 lines.
if [ -f "$LOG" ] && [ "$(wc -l < "$LOG")" -gt 2000 ]; then
  tail -n 2000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

exit $CODE
