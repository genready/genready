# GenReady — AI Readiness Analyzer

GenReady analyzes websites for their readiness to be cited by AI search engines (Perplexity, ChatGPT, Google AI Overviews) and used by AI agents. It evaluates structured data, crawlability, content quality, and rendering behavior to produce an actionable AI readiness score.

**Live:** [genready.ai](https://genready.ai)

## Features

- **AI Readiness Scoring** — Overall score with category breakdowns and actionable recommendations
- **Schema.org Analysis** — Detects and validates structured data (JSON-LD, Microdata, RDFa)
- **Crawlability Analysis** — Checks robots.txt, meta robots, canonical tags, sitemap presence
- **Content Density Analysis** — Evaluates content-to-noise ratio, readability, and extraction quality
- **JS Rendering Gap Detection** — Compares raw HTML vs. Playwright-rendered DOM to detect content hidden behind JavaScript
- **MCP Server** — [Model Context Protocol](https://modelcontextprotocol.io/) server for AI agents to interact with GenReady programmatically
- **REST API v1** — Full API with API key authentication, rate limiting, and webhook delivery
- **Webhook System** — Real-time notifications when analyses complete, with encrypted secrets and retry logic

## Architecture

```
Client (React SPA)
    ↓
Express API Server (:5000)
    ├── Analysis Engine
    │     ├── Content Extraction (trafilatura sidecar)
    │     ├── Schema.org Parser
    │     ├── Crawlability Checker
    │     └── JS Renderer (Playwright)
    ├── AI Scoring (Claude / Gemini / Groq)
    ├── REST API v1 + Webhooks
    └── PostgreSQL (Neon)

MCP Server (standalone, stdio transport)
    └── Connects to REST API v1
```

## Tech Stack

| Layer      | Technologies                                                   |
| ---------- | -------------------------------------------------------------- |
| Frontend   | React, Vite, TypeScript, TailwindCSS, Radix UI, TanStack Query |
| Backend    | Express.js, TypeScript, Drizzle ORM                            |
| Database   | PostgreSQL (Neon serverless)                                   |
| AI         | Anthropic Claude, Google Gemini, Groq                          |
| Browser    | Playwright (headless Chromium for JS rendering analysis)       |
| Extraction | Python trafilatura sidecar service                             |
| Auth       | JWT, Google OAuth, Cloudflare Turnstile                        |
| Deployment | PM2 (cluster mode), Caddy (auto-HTTPS), GitHub Actions CI/CD   |

## Prerequisites

- **Node.js** 26
- **PostgreSQL** (or a [Neon](https://neon.tech) serverless database)
- **Python 3** with `trafilatura` — for the content extraction sidecar
- **Playwright system dependencies**, for JS rendering analysis (see [Playwright](#optional-playwright-js-rendering))

## Getting Started

```bash
# Clone
git clone https://github.com/AISyLab/genready-ai.git
cd genready-ai

# Install dependencies
npm install

# Set up environment variables
cp .env.example .env
# Edit .env: set DATABASE_URL to an empty database, and APP_BASE_URL=http://localhost:5000

# Start the development server. It creates the tables.
npm run dev

# In a second terminal: see what works and what is missing
npm run doctor
```

Both commands use `.env` only when it has the line `SELF_HOSTED=1`, as `.env.example` does.

The dev server runs at `http://localhost:5000` with hot reload for both client and server.

### Optional: Playwright (JS rendering)

```bash
# Install system dependencies (Ubuntu/Debian)
sudo apt-get install -y libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 \
  libatspi2.0-0t64 libxcomposite1 libxdamage1 libxext6 libxfixes3 \
  libxrandr2 libgbm1 libasound2t64 libnspr4 libpango-1.0-0 libcairo2 \
  libxcb1 libx11-6 libxcursor1 libxi6 libxtst6 libxss1 libxkbcommon0 \
  fonts-liberation

# Install Chromium
npx playwright install chromium

# Enable in .env
PLAYWRIGHT_ENABLED=true
```

### Optional: Trafilatura Sidecar

The Python extraction service runs separately (managed by PM2 in production). See the extractor configuration in `.env.example`.

## Scripts

| Command           | Description                                                    |
| ----------------- | -------------------------------------------------------------- |
| `npm run dev`     | Start development server with hot reload                       |
| `npm run build`   | Build for production (Vite client + server bundle + prerender) |
| `npm run start`   | Start production server                                        |
| `npm run doctor`  | Check the setup of a self-hosted copy                          |
| `npm run check`   | TypeScript type checking                                       |
| `npm run db:push` | Push Drizzle schema changes to database                        |

## Project Structure

```
├── client/              # React frontend (Vite)
│   ├── src/
│   │   ├── components/  # UI components
│   │   ├── hooks/       # Custom React hooks
│   │   ├── pages/       # Route pages
│   │   └── lib/         # Utilities
│   └── public/          # Static assets
├── server/              # Express backend
│   ├── routes/          # API route handlers
│   ├── services/        # Business logic (analysis, AI scoring)
│   ├── middleware/       # Auth, rate limiting, security
│   ├── workers/         # Background job processing
│   ├── config/          # Configuration
│   ├── lib/             # Shared libraries
│   └── utils/           # Utility functions
├── shared/              # Shared types and schemas (client + server)
├── mcp-server/          # MCP server (standalone package)
│   └── src/             # Tools, API client, formatter
├── deploy/              # Deployment scripts and docs
├── migrations/          # Drizzle database migrations
└── scripts/             # Build and utility scripts
```

## API Documentation

- **Interactive docs:** [`/api-docs`](https://genready.ai/api-docs) — REST API v1 reference
- **MCP docs:** [`/mcp-docs`](https://genready.ai/mcp-docs) — MCP server setup and usage
- **Spec:** See [`API-MCP-SPEC.md`](./API-MCP-SPEC.md) for the full API and MCP specification

## Environment Variables

See [`.env.example`](./.env.example) for all settings. None is needed for a start with Docker. Key categories:

| Category         | Variables                                                                  |
| ---------------- | -------------------------------------------------------------------------- |
| **Database**     | `DATABASE_URL`                                                             |
| **Auth**         | `JWT_SECRET`, `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| **AI Providers** | `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`                      |
| **Email**        | `RESEND_API_KEY`, `MAIL_FROM`, `APP_BASE_URL`                              |
| **Extraction**   | `EXTRACTOR_URL`, `EXTRACTOR_TIMEOUT_MS`                                    |
| **Playwright**   | `PLAYWRIGHT_ENABLED`, `PLAYWRIGHT_MAX_PAGES`, `PLAYWRIGHT_TIMEOUT_MS`      |
| **Security**     | IP blocking, threat scoring, CORS, Turnstile                               |
| **Webhooks**     | `WEBHOOK_ENCRYPTION_KEY`                                                   |

## Deployment

Production runs on PM2 (fork mode, one instance) behind Caddy (auto-HTTPS). Do not use cluster mode: the startup jobs are not cluster-safe.

```
Internet → Caddy (HTTPS) → PM2 (one process) → Node.js :5000 → Neon Postgres
```

See [`deploy/README.md`](./deploy/README.md) for the full deployment guide, including:

- First-time server setup (`deploy/setup-server.sh`)
- Deploys through GitHub Actions (`.github/workflows/deploy.yml`)
- Database backup (`deploy/backup-db.sh`)

## Docker

Build and start your own copy from this folder: the app, PostgreSQL 16 and the text extractor. You need Docker Compose 2.24 or newer. A `.env` file is optional.

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --wait --wait-timeout 300
```

Open `http://localhost:3030` and create the first account, which becomes the admin. Only your own computer can open this address. The app makes its tables at the start.

```bash
# Read the messages of the app
docker compose -p genready-dev logs -f app

# Check the setup: what works, what is missing, and what to do next
docker compose -p genready-dev exec app node dist/cli.js doctor

# Stop it and keep the data
docker compose -p genready-dev down
```

To use another port, put `GENREADY_PORT=3031` in `.env` and run the first command again. The comments in `docker-compose.yml` explain the other values.

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md). Report security problems as described in [SECURITY.md](./SECURITY.md), not in public issues.

## License

- Server and web app, except the agency features: [GNU AGPL-3.0](./LICENSE). If you run a changed version as a network service, you must offer its source code to the users of that service.
- Agency features (team seats, clients, client logins and client reports), which we publish in `server/ee/`, `client/src/ee/` and `shared/ee/`: [GenReady Agency Features License](./server/ee/LICENSE). You can read, change and test this code. To use the features in production you need a written agreement with us: kris@genready.ai.
- MCP server (`mcp-server/`) and integrations (`integrations/`): MIT. See the `LICENSE` file in each directory.
- Contributions: under the [CLA](./CLA.md).

With the agency features off, you can run GenReady in production and for paid work without an agreement with us. The AGPL still applies, and a service or fork that you offer to others needs its own name (see [TRADEMARK.md](./TRADEMARK.md)). The details are in [LICENSING.md](./LICENSING.md).

Copyright (c) 2026 Super Easy EOOD (Супер Изи ЕООД), Bulgaria. The GenReady name and logo are trademarks. See [TRADEMARK.md](./TRADEMARK.md).
