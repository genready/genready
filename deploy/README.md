# GenReady Deployment Guide

## Architecture

```
Internet → Caddy (auto-HTTPS) → PM2 (fork mode, 1 instance) → Node.js :5000
                                                              ↓
                                                         Neon Postgres
```

## Server (example: the GenReady VPS)

- **OS:** Ubuntu 24.04, 7.6GB RAM, 75GB disk
- **Node:** 26, as in `engines` of `package.json`
- **Process manager:** PM2 (fork mode, 1 instance; startup jobs are not cluster-safe)
- **Reverse proxy:** Caddy (auto-HTTPS via Let's Encrypt)
- **Database:** Neon Postgres (serverless)

## First-Time Setup

### 1. Install server dependencies (requires sudo)

```bash
sudo bash deploy/setup-server.sh
```

This installs Caddy, configures the reverse proxy, and sets up PM2 startup.

### 2. Configure environment

```bash
# The second file has the settings that only the cloud uses. Its SELF_HOSTED=0 wins.
cat .env.example .env.cloud.example > .env
nano .env
# Fill in: DATABASE_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, API keys, POLAR_*
# JWT_SECRET, CSRF_SECRET, SESSION_SECRET: make each one with openssl rand -hex 32
```

### 3. Point DNS

Point `genready.ai` and `www.genready.ai` A records to `<server-ip>`.
Caddy will auto-provision HTTPS certificates once DNS propagates.

### 4. Deploy

Set the secrets below, then push to `main` or run the **Deploy GenReady** workflow by hand (Actions tab, "Run workflow").
It installs, builds, updates the database schema and starts the app under PM2.

## GitHub Actions CI/CD

Pushes to `main` automatically deploy. The deploy job reads these secrets from the `production` environment on GitHub (Settings, Environments):

| Secret           | Value                             |
| ---------------- | --------------------------------- |
| `SERVER_HOST`    | `<server-ip>`                     |
| `SERVER_USER`    | `petko`                           |
| `SERVER_SSH_KEY` | SSH private key with write access |
| `SERVER_PORT`    | `22` (optional)                   |
| `DATABASE_URL`   | Address of the database           |

The database tests read one more secret, `E2E_DATABASE_URL`: the address of a test database, never the production one. That job does not use the `production` environment, so set it as a repository secret. Without it the job skips the tests and passes.

## Commands

```bash
# Status
pm2 status

# Logs
pm2 logs genready

# Restart
pm2 reload genready

# Monitor
pm2 monit

# Manual deploy (from any machine with the GitHub CLI)
gh workflow run deploy.yml --ref main
```

## How a deploy works

`deploy/release.sh` does the work on the server:

1. It installs and builds in a stage folder, `/home/petko/genready-stage`. The live site does not change.
2. It updates the database schema.
3. It exchanges `node_modules` and `dist` of the stage and of the live folder. The stage then holds the old release.
4. It restarts the app and checks `/health`. If the new release does not answer, the script exchanges the folders again, restarts, and the workflow fails.

It needs `mv --exchange` (GNU coreutils 9.5 or later) and 3 GB of free disk.

## Rollback

```bash
bash deploy/release.sh rollback
```

This starts the release before the present one, without a build. The same command again returns to the newer one.

- The stage holds one release. You cannot go back two releases.
- No rollback is possible during a build, or after a deploy that failed or was stopped.
- A rollback restores `node_modules` and `dist`. It does not restore the source files, `.env` or the database schema.
- Revert the commit on `main` too, or the next deploy brings it back.
