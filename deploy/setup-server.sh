#!/bin/bash
set -e

echo "=== GenReady Production Setup ==="
echo "Run this script with: sudo bash deploy/setup-server.sh"
echo ""

# Check if running as root
if [ "$EUID" -ne 0 ]; then
  echo "Please run with sudo"
  exit 1
fi

# 1. Install Caddy (reverse proxy with auto-HTTPS)
echo "📦 Installing Caddy..."
apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list > /dev/null
apt-get update -qq
apt-get install -y caddy
echo "✅ Caddy installed"

# 2. Configure Caddy
echo "📝 Configuring Caddy..."
DOMAIN="${GENREADY_DOMAIN:-genready.ai}"
cat > /etc/caddy/Caddyfile << EOF
${DOMAIN}, www.${DOMAIN} {
    reverse_proxy localhost:5000

    header {
        X-Frame-Options "SAMEORIGIN"
        X-Content-Type-Options "nosniff"
        Referrer-Policy "strict-origin-when-cross-origin"
        -Server
    }

    encode gzip zstd

    log {
        output file /var/log/caddy/genready-access.log
        format json
    }
}
EOF
mkdir -p /var/log/caddy
echo "✅ Caddy configured for ${DOMAIN}"

# 3. Set up PM2 as systemd service
echo "📝 Setting up PM2 startup..."
env PATH=$PATH:/home/petko/.npm-global/bin pm2 startup systemd -u petko --hp /home/petko
echo "✅ PM2 startup configured"

# 4. Enable and start Caddy
systemctl enable caddy
systemctl restart caddy
echo "✅ Caddy started"

echo ""
echo "=== Setup Complete ==="
echo "Next steps:"
echo "1. Point DNS for ${DOMAIN} → $(hostname -I | awk '{print $1}')"
echo "2. Run: su - petko -c 'cd /home/petko/genready-ai && bash deploy/deploy.sh'"
echo "3. Caddy will auto-provision HTTPS once DNS is live"
