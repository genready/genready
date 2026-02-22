#!/bin/bash
set -e

APP_DIR="/home/petko/genready-ai"
ENV_FILE="${APP_DIR}/.env"

echo "=== GenReady Deploy ==="
cd "$APP_DIR"

# Check .env exists
if [ ! -f "$ENV_FILE" ]; then
  echo "❌ .env file not found. Copy and configure it first:"
  echo "   cp .env.example .env && nano .env"
  exit 1
fi

# Pull latest
echo "📥 Pulling latest code..."
git pull origin main || echo "⚠️  Git pull failed (read-only key?), continuing with local code..."

# Install dependencies
echo "📦 Installing dependencies..."
npm ci --production=false 2>&1 | tail -5

# Build
echo "🔨 Building..."
npm run build 2>&1 | tail -10

# Push DB schema
echo "🗄️  Pushing database schema..."
npx drizzle-kit push 2>&1 | tail -5

# Restart with PM2
echo "🔄 Restarting app..."
pm2 describe genready > /dev/null 2>&1 && pm2 reload genready || pm2 start dist/index.js --name genready --env production -i 2
pm2 save

echo ""
echo "✅ Deploy complete!"
echo "   Status: pm2 status"
echo "   Logs:   pm2 logs genready"
echo "   Monitor: pm2 monit"
