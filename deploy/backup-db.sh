#!/usr/bin/env bash
# =============================================================================
# GenReady AI — Database Backup Script
# =============================================================================
# Performs a pg_dump of the Neon Postgres database and stores timestamped
# backup files in /home/petko/backups/genready/.  Only the 7 most recent
# daily backups are kept; older ones are automatically deleted.
#
# Usage:
#   bash /home/petko/genready-ai/deploy/backup-db.sh
#
# Scheduled via OpenClaw cron at 03:00 UTC daily:
#   openclaw cron add --name "db-backup" --cron "0 3 * * *" \
#     --session isolated \
#     --message "Run the database backup script: bash /home/petko/genready-ai/deploy/backup-db.sh" \
#     --no-deliver
#
# =============================================================================
# NEON POINT-IN-TIME RECOVERY (PITR)
# -----------------------------------------------------------------------------
# Neon Postgres provides built-in Point-in-Time Recovery on all paid plans:
#   • Write-Ahead Log (WAL) is continuously streamed; Neon retains it for your
#     plan's history window (7–30 days depending on plan tier).
#   • You can restore to any second within that window via the Neon Console
#     (Project → Branches → "Restore" button) or via the Neon API/CLI:
#       neon branches restore <branch-id> --timestamp "2025-01-15T03:00:00Z"
#   • PITR is separate from these pg_dump backups and complements them —
#     pg_dump gives you a portable, offline snapshot you fully control.
#   • See: https://neon.tech/docs/introduction/point-in-time-recovery
# =============================================================================

set -euo pipefail

# ── Ensure pg_dump is on PATH (Homebrew libpq) ──────────────────────────────
if ! command -v pg_dump &>/dev/null; then
  export PATH="/home/linuxbrew/.linuxbrew/opt/libpq/bin:$PATH"
fi

ENV_FILE="/home/petko/genready-ai/.env"
BACKUP_DIR="/home/petko/backups/genready"
KEEP_DAYS=7  # Number of daily backups to retain
TIMESTAMP=$(date +"%Y-%m-%d_%H-%M-%S")
BACKUP_FILE="${BACKUP_DIR}/genready_${TIMESTAMP}.dump"

# ── Resolve DATABASE_URL ─────────────────────────────────────────────────────
if [[ -z "${DATABASE_URL:-}" ]]; then
  if [[ -f "$ENV_FILE" ]]; then
    # shellcheck disable=SC2046
    export $(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -1 | xargs)
  fi
fi

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "[backup] ERROR: DATABASE_URL is not set and could not be read from $ENV_FILE" >&2
  exit 1
fi

# ── Ensure backup directory exists ───────────────────────────────────────────
mkdir -p "$BACKUP_DIR"

# ── Run pg_dump ───────────────────────────────────────────────────────────────
echo "[backup] Starting backup → $BACKUP_FILE"
pg_dump \
  --format=custom \
  --compress=9 \
  --no-password \
  "$DATABASE_URL" \
  --file="$BACKUP_FILE"

echo "[backup] Backup complete: $(du -sh "$BACKUP_FILE" | cut -f1)"

# ── Prune old backups (keep newest KEEP_DAYS files) ──────────────────────────
BACKUP_COUNT=$(ls -1 "${BACKUP_DIR}"/genready_*.dump 2>/dev/null | wc -l)
if [[ "$BACKUP_COUNT" -gt "$KEEP_DAYS" ]]; then
  EXCESS=$(( BACKUP_COUNT - KEEP_DAYS ))
  echo "[backup] Pruning $EXCESS old backup(s) (keeping newest $KEEP_DAYS)..."
  ls -1t "${BACKUP_DIR}"/genready_*.dump | tail -n "$EXCESS" | xargs rm -f
fi

echo "[backup] Done. Backups in $BACKUP_DIR:"
ls -lh "${BACKUP_DIR}"/genready_*.dump 2>/dev/null || echo "  (none)"
