#!/bin/bash
# Deploys or rolls back genready.ai on the server.
#
#   bash deploy/release.sh deploy     build, update the schema, go live
#   bash deploy/release.sh build      only build in the stage folder
#   bash deploy/release.sh rollback   go back to the release before this one
#
# The install and the build run in a stage folder, so a failed or stopped build
# never touches the live site. `mv --exchange` then swaps node_modules and dist
# with the live ones in one step each, and the stage holds the old release.
# (2026-09-21: a stopped `npm ci` in the live folder took the site down.)
set -euo pipefail

APP_DIR="${APP_DIR:-/home/petko/genready-ai}"
# On the same file system as APP_DIR, for `mv --exchange` and the hard links.
STAGE_DIR="${STAGE_DIR:-/home/petko/genready-stage}"
HEALTH_URL="${HEALTH_URL:-http://localhost:5000/health}"
CHECK_TRIES="${CHECK_TRIES:-30}"
MIN_FREE_GB="${MIN_FREE_GB:-3}"
# Present only while the stage holds a release that worked.
ROLLBACK_READY="$STAGE_DIR/.rollback-ready"

# Non-interactive SSH shells do not read ~/.bashrc, which puts pm2 on PATH.
export PATH="$PATH:$HOME/.npm-global/bin"

fail() {
  echo "$1" >&2
  exit 1
}

lock() {
  exec 9> "$STAGE_DIR.lock"
  flock -n 9 || fail "Another deploy or rollback is running."
}

# Without the lock (9>&-): the first pm2 call can start the PM2 daemon, which
# would hold the lock for as long as it runs.
pm2() {
  command pm2 "$@" 9>&-
}

build() (
  free_kb=$(df --output=avail -k "$(dirname "$STAGE_DIR")" | tail -n 1)
  [ "$free_kb" -ge $((MIN_FREE_GB * 1024 * 1024)) ] ||
    fail "Refusing to build: less than $MIN_FREE_GB GB of disk is free."

  # The marker goes first: a run that stops here leaves half a release.
  rm -f "$ROLLBACK_READY"
  # rm removes the links below, never the folders behind them.
  rm -rf "$STAGE_DIR"
  mkdir "$STAGE_DIR"
  # Git tracks a file in attached_assets/uploads, and that folder is a link here.
  git -C "$APP_DIR" archive HEAD -- . ':(exclude)attached_assets/uploads' | tar -x -C "$STAGE_DIR"

  cd "$STAGE_DIR"
  # The prerender step needs these: a missing image can keep a page busy.
  mkdir -p attached_assets "$APP_DIR/uploads" "$APP_DIR/attached_assets/uploads"
  ln -s "$APP_DIR/.env" .env
  ln -s "$APP_DIR/uploads" uploads
  ln -s "$APP_DIR/attached_assets/uploads" attached_assets/uploads

  npm ci --production=false
  # The stage has no .git. The errors that the server stores name this commit.
  GENREADY_COMMIT=$(git -C "$APP_DIR" rev-parse --short=8 HEAD)
  export GENREADY_COMMIT
  npm run build

  # Open browser tabs still ask for the files of older builds. Add the live
  # asset files that this build does not have, as hard links with their dates,
  # and delete the ones that are too old.
  if [ -d "$APP_DIR/dist/public/assets" ]; then
    cp -al --update=none "$APP_DIR/dist/public/assets/." dist/public/assets/
    node scripts/prune-assets.cjs
  fi
)

push_schema() (
  cd "$STAGE_DIR"
  # drizzle-kit push exits 0 even when it fails to load the schema
  # ("Error: ...") or Postgres refuses a statement ("error: ...")
  # (2026-12-05 to 12-06: a test file in shared/schemas/ broke every
  # push, and a restart into code that needed a new column took
  # sign-in down). Stop before the restart when it prints an error
  # or exits with another code; the old process keeps running on
  # the old schema. The pattern allows white space and terminal codes
  # before the word.
  push_status=0
  npx drizzle-kit push 2>&1 | tee drizzle-push.log || push_status=$?
  if [ "$push_status" -ne 0 ] || grep -qiE '^([[:space:]]|[[:cntrl:]][[][0-9;]*[A-Z])*error' drizzle-push.log; then
    echo "Refusing to restart: drizzle-kit push failed. See the log above."
    exit 1
  fi
)

# Swaps the stage and the live release. A second call swaps them back.
exchange() {
  # A new server has no release yet, and mv needs both folders.
  mkdir -p "$APP_DIR/node_modules" "$APP_DIR/dist"
  local folder
  for folder in node_modules dist; do
    mv --exchange --no-copy -T "$STAGE_DIR/$folder" "$APP_DIR/$folder"
  done
}

# `pm2 reload <name>` reuses the environment PM2 cached when the process was
# first started: it does NOT read ecosystem.config.cjs or .env again. A rotated
# secret or a new variable would silently not reach production, which has
# already cost us a rejected webhook secret and an undelivered alert address.
# The ecosystem file with --update-env builds the environment from .env on every
# deploy. startOrRestart also starts a process that does not exist yet.
# The exit code proves nothing (it is 0 for a release that crashes), so is_live
# decides.
restart() {
  (cd "$APP_DIR" && pm2 startOrRestart ecosystem.config.cjs --only genready --update-env) || true
}

app_pid() {
  pm2 pid genready | tail -n 1 || true
}

healthy() {
  curl -sf --max-time 10 "$HEALTH_URL" 2> /dev/null | grep -q '"status":"ok"'
}

# is_live <old pid>: a new process answers twice, 5 seconds apart. A release
# that crashes and starts again has another process id each time.
is_live() {
  local try pid
  for ((try = 0; try < CHECK_TRIES; try++)); do
    pid=$(app_pid)
    if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && [ "$pid" != "$1" ] && healthy &&
      sleep 5 && healthy && [ "$(app_pid)" = "$pid" ]; then
      return 0
    fi
    sleep 2
  done
  return 1
}

# Puts the release of the stage live, or goes back to the one that runs now.
# Do not call `exchange` inside an `if`: bash then ignores a failed mv.
go_live() {
  local old_pid
  rm -f "$ROLLBACK_READY"
  old_pid=$(app_pid)
  exchange
  restart
  if is_live "$old_pid"; then
    pm2 save
    touch "$ROLLBACK_READY"
    return
  fi

  echo "The new release does not answer. Going back to the one before it." >&2
  old_pid=$(app_pid)
  exchange
  restart
  is_live "$old_pid" ||
    fail "THE SITE MAY BE DOWN: the release before it does not answer either."
  pm2 save
  fail "The release before it is live again. See: pm2 logs genready"
}

case "${1:-}" in
  deploy)
    lock
    build
    push_schema
    go_live
    echo "✅ Deploy complete at $(date)"
    ;;
  build)
    lock
    build
    ;;
  rollback)
    lock
    [ -e "$ROLLBACK_READY" ] || fail "No release to go back to: the last deploy did not complete."
    go_live
    echo "✅ Rollback complete at $(date)"
    ;;
  *)
    fail "Usage: bash deploy/release.sh deploy | build | rollback"
    ;;
esac
