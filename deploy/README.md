# GenReady Deployment Guide

## Architecture

```
Internet → Caddy (auto-HTTPS) → PM2 (fork mode, 1 instance) → Node.js :5000
                                                              ↓
                                                         Neon Postgres
```

## Server (example: the GenReady VPS)

- **OS:** Ubuntu 24.04, 7.6GB RAM, 75GB disk
- **Node:** v22+ (v25.6.1 installed)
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
cp .env.example .env
nano .env
# Fill in: DATABASE_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, API keys
# JWT_SECRET, CSRF_SECRET, SESSION_SECRET are already generated
```

### 3. Point DNS

Point `genready.ai` and `www.genready.ai` A records to `<server-ip>`.
Caddy will auto-provision HTTPS certificates once DNS propagates.

### 4. Deploy

Set the secrets below, then push to `main` or run the **Deploy GenReady** workflow by hand (Actions tab, "Run workflow").
It installs, builds, updates the database schema and starts the app under PM2.

## GitHub Actions CI/CD

Pushes to `main` automatically deploy. Set these GitHub repo secrets:

| Secret           | Value                             |
| ---------------- | --------------------------------- |
| `SERVER_HOST`    | `<server-ip>`                     |
| `SERVER_USER`    | `petko`                           |
| `SERVER_SSH_KEY` | SSH private key with write access |
| `SERVER_PORT`    | `22` (optional)                   |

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

## Rollback

```bash
git log --oneline -10          # Find commit to rollback to
git checkout <commit>           # Checkout that commit
npm run build                   # Rebuild
pm2 reload genready             # Restart
```
