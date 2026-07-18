#!/bin/bash
# genready health watchdog
# Restarts the app if it stops serving HTTP, regardless of cause
# (hung boot, dead listener, wedged event loop). PM2 alone can't detect
# these because a hung process never *exits*, so it stays "online" forever.
#
# Installed as a per-minute cron. Checks /health twice (5s apart) before
# acting, so a brief GC pause or an in-progress deploy does not trigger a
# needless restart.

set -u

URL="http://localhost:5000/health"
LOG="/home/petko/genready-ai/logs/watchdog.log"
PM2="/home/petko/.npm-global/bin/pm2"

check() {
  curl -sf --max-time 10 "$URL" 2>/dev/null | grep -q '"status":"ok"'
}

# Healthy on first try — the common case, exit quietly.
if check; then
  exit 0
fi

# One failure could be a transient blip. Confirm before restarting.
sleep 5
if check; then
  exit 0
fi

ts="$(date -u +%FT%TZ)"
echo "$ts  health check FAILED twice ($URL) — restarting genready" >> "$LOG"
"$PM2" restart genready >> "$LOG" 2>&1
echo "$ts  restart issued (exit $?)" >> "$LOG"
