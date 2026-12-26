# Development

This page is for people who change the code. To use GenReady, read the [self-host guide](self-host/README.md).

[CONTRIBUTING.md](../CONTRIBUTING.md) has the steps for a pull request, the checks, the database tests and the changes of the database schema.

## Architecture

```
Browser (React app)            AI agents and scripts
        ↓                              ↓
Express server (:5000)
    ├── Pages, rendered on the server (server/ssr/)
    ├── REST API (/api/v1) and webhooks
    ├── MCP server (/mcp)
    └── Analysis engine
          ├── Text of the page (trafilatura, or Readability without it)
          ├── Structured data (JSON-LD, Microdata, RDFa)
          ├── Crawlability (robots.txt, meta tags, sitemap, firewall)
          ├── Browser, to see what JavaScript adds (Playwright)
          └── AI text, optional (Gemini, Groq, OpenAI or Anthropic)
        ↓
PostgreSQL
```

The package in `mcp-server/` is for programs that can only start a local command. It sends each request to `/mcp`.

## Tech stack

| Layer          | Technologies                                                    |
| -------------- | --------------------------------------------------------------- |
| Web app        | React, Vite, TypeScript, Tailwind CSS, Radix UI, TanStack Query |
| Server         | Express, TypeScript, Drizzle ORM                                |
| Database       | PostgreSQL. genready.ai uses Neon                               |
| Browser        | Playwright with Chromium                                        |
| Text of a page | Python service with trafilatura                                 |
| Sign-in        | JWT, Google OAuth, Cloudflare Turnstile                         |

## Run it from a clone

You need Node.js 26 and an empty PostgreSQL database.

```bash
git clone https://github.com/genready/genready.git
cd genready
npm install
cp .env.example .env
```

In `.env`, set `DATABASE_URL` to the address of your database, and `APP_BASE_URL=http://localhost:5000`. Keep the line `SELF_HOSTED=1`: without it, the commands below do not use this file. Then start the server:

```bash
npm run dev
```

It makes the tables and runs at http://localhost:5000, with hot reload. In a second terminal, see what works and what is missing:

```bash
npm run doctor
```

### Optional: the browser

GenReady uses a browser to see what JavaScript adds to a page. Install Chromium with the system packages that it needs:

```bash
npx playwright install --with-deps --only-shell chromium
```

Then write `PLAYWRIGHT_ENABLED=true` into `.env`.

### Optional: the text extractor

Without this service, GenReady reads the text of a page in a simpler way. You need Python 3. In the folder of the repository:

```bash
python3 -m venv ../genready-extractor
../genready-extractor/bin/pip install -r requirements-extractor.txt
../genready-extractor/bin/uvicorn scripts.extractor:app --port 5001
```

GenReady looks for it at `http://127.0.0.1:5001`. For another address, set `EXTRACTOR_URL`.

## Build the Docker images from a clone

This starts the app, PostgreSQL 16 and the text extractor. You need Docker Compose 2.24 or newer. A `.env` file is optional.

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --wait --wait-timeout 300
```

Open http://localhost:3030 and create the first account, which becomes the admin. To use another port, put `GENREADY_PORT=3031` in `.env` and run the command again.

```bash
# Read the messages of the app
docker compose -p genready-dev logs -f app

# Check the setup
docker compose -p genready-dev exec app node dist/cli.js doctor

# Stop it and keep the data
docker compose -p genready-dev down
```

## Scripts

| Command               | Description                                              |
| --------------------- | -------------------------------------------------------- |
| `npm run dev`         | Start the development server with hot reload             |
| `npm run doctor`      | Check the setup of a self-hosted copy                    |
| `npm run check`       | Check the types                                          |
| `npm test`            | Run the tests                                            |
| `npm run build`       | Build genready.ai: web app, server and prerendered pages |
| `npm run build:image` | Build what the Docker image needs                        |
| `npm run start`       | Start the built server                                   |
| `npm run db:generate` | Write a migration after a change in `shared/schemas/`    |

## Folders

```
├── client/              # Web app (React, Vite)
│   ├── src/
│   │   ├── components/  # UI components
│   │   ├── hooks/       # React hooks
│   │   ├── pages/       # Pages
│   │   ├── ee/          # Agency features, own license
│   │   └── lib/         # Utilities
│   └── public/          # Static files
├── server/              # Express server
│   ├── routes/          # API routes
│   ├── services/        # Business logic (analysis, AI)
│   ├── workers/         # Scans in the background
│   ├── jobs/            # Scheduled jobs
│   ├── mcp/             # MCP server at /mcp
│   ├── ssr/             # Server-side rendering
│   ├── selfHost/        # What only a self-hosted copy does
│   ├── middleware/      # Rate limits, security
│   └── ee/              # Agency features, own license
├── shared/              # Types and schemas of the web app and the server
├── mcp-server/          # MCP package for local commands
├── integrations/        # GitHub Action and Claude Code plugin
├── migrations/          # Database migrations. selfhost/ is for self-hosted copies
├── e2e/                 # Playwright tests
├── deploy/              # Deployment of genready.ai
├── docs/                # Guides
└── scripts/             # Tools
```

## API and MCP

- [REST API](https://genready.ai/docs/api): the reference. Your copy has the same page at `/docs/api`.
- [MCP](https://genready.ai/docs/mcp): setup and tools. Your copy has the same page at `/docs/mcp`.
- [API-MCP-SPEC.md](../API-MCP-SPEC.md): the first design. Parts of it are out of date.

## Settings

[`.env.example`](../.env.example) lists the settings of a self-hosted copy. [`.env.cloud.example`](../.env.cloud.example) has the ones that only genready.ai uses.

## How genready.ai runs

```
Internet → Caddy (HTTPS) → PM2 (one process) → Node.js :5000 → Neon Postgres
```

A push to `main` deploys it. Do not use the cluster mode of PM2: the jobs at the start must run in one process only. [deploy/README.md](../deploy/README.md) has the details.
