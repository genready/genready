# The app image of a self-hosted GenReady (docker-compose.yml). The cloud does not use it.
# The Debian release is fixed, because the packages for the browser depend on it.
FROM node:26-trixie-slim AS base
WORKDIR /app

# ── The packages that the server needs at run time ─────────────────────────
FROM base AS modules
COPY package.json package-lock.json ./
# npm writes the version of GenReady into that file. Without it, the packages are the
# same as in the last release, and an upgrade does not download them again.
RUN npm ci --omit=dev --ignore-scripts && rm node_modules/.package-lock.json

# ── Build ──────────────────────────────────────────────────────────────────
FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build:image

# ── The image. What changes with every release comes last, so an upgrade
# downloads little. ────────────────────────────────────────────────────────
FROM base AS production
LABEL org.opencontainers.image.source=https://github.com/genready/genready

# curl is for the health check. The server uses pkill (procps) to end a browser that hangs.
RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates curl procps && \
    rm -rf /var/lib/apt/lists/*

# The browser goes to a folder that every user can read. --only-shell leaves out
# the browser with a window. --with-deps installs the libraries that Playwright
# lists for this Debian release, on amd64 and arm64, and fonts for other scripts.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN --mount=type=bind,from=modules,source=/app/node_modules/playwright-core,target=/tmp/playwright-core \
    node /tmp/playwright-core/cli.js install --with-deps --only-shell chromium && \
    rm -rf /var/lib/apt/lists/*

# The sign-in page shows a picture from here, and the server writes here too.
COPY attached_assets/uploads ./attached_assets/uploads

# The folders that the server writes to. Each has a volume in docker-compose.yml,
# and a new volume gets the owner of the folder. cache has none: it holds PDF files
# that the server can make again.
RUN mkdir -p secrets data uploads attached_assets/uploads cache && \
    chown -R node:node secrets data uploads attached_assets cache && \
    chmod 700 secrets

COPY --from=modules /app/node_modules ./node_modules
COPY LICENSE LICENSING.md ./
COPY server/ee/LICENSE ./server/ee/LICENSE
COPY migrations/selfhost ./migrations/selfhost
COPY package.json ./
COPY --from=build /app/dist ./dist

# HOST: a container must listen on all its addresses. docker-compose.yml decides
# who can open the port.
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5000 \
    SELF_HOSTED=1 SSR_ROUTES=* PLAYWRIGHT_ENABLED=true

# The user of the Node image. Its number (1000) stays the same, so the files in the
# volumes keep their owner after an upgrade.
USER node
EXPOSE 5000

# The server answers /health before its pages are ready. This picture comes last.
# The first start can wait 60 seconds for the database, then it makes the tables.
HEALTHCHECK --interval=10s --timeout=5s --start-period=180s --retries=5 \
    CMD ["curl", "-fsS", "-o", "/dev/null", "http://127.0.0.1:5000/favicon.png"]

CMD ["node", "dist/index.js"]
