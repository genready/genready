# ── Stage 1: Dependencies ──────────────────────────────────────────────────
FROM node:26-slim AS deps

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --ignore-scripts && \
    # Separate dev deps layer for build stage
    cp -R node_modules /prod_modules && \
    npm ci --ignore-scripts

# ── Stage 2: Build ─────────────────────────────────────────────────────────
FROM node:26-slim AS build

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npm run build

# ── Stage 3: Production ───────────────────────────────────────────────────
FROM node:26-slim AS production

# Playwright system dependencies (Chromium)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 \
    libxcomposite1 libxdamage1 libxext6 libxfixes3 libxrandr2 libgbm1 \
    libasound2t64 libnspr4 libpango-1.0-0 libcairo2 libxcb1 libx11-6 \
    libxcursor1 libxi6 libxtst6 libxss1 libxkbcommon0 fonts-liberation \
    ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy production dependencies
COPY --from=deps /prod_modules ./node_modules

# Copy built application
COPY --from=build /app/dist ./dist

# Copy files needed at runtime (package.json for "type": "module", etc.)
COPY package.json ./

# License texts: the AGPL, the licensing note and the agency features license
COPY LICENSE LICENSING.md ./
COPY server/ee/LICENSE ./server/ee/LICENSE

# Install Playwright Chromium browser
RUN npx playwright install chromium

# Non-root user
RUN groupadd -r genready && useradd -r -g genready -m genready && \
    chown -R genready:genready /app
USER genready

ENV NODE_ENV=production
ENV PORT=5000
# The server listens on loopback by default. A container must listen on all interfaces.
ENV HOST=0.0.0.0

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -f http://localhost:5000/api/health || exit 1

CMD ["node", "dist/index.js"]
