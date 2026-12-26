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

You need git, Docker and Node.js 26. The scripts do not run in PowerShell or `cmd`, so on Windows use [WSL](https://learn.microsoft.com/windows/wsl/install) for git, Node.js and all commands here.

First get the code:

```bash
git clone https://github.com/genready/genready.git
cd genready
```

Then three commands start GenReady:

<!-- test: dev -->

```bash
docker run --name genready-dev-db -d -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=genready postgres:16-alpine
npm ci
SELF_HOSTED=1 APP_BASE_URL=http://localhost:5000 DATABASE_URL=postgresql://postgres:postgres@localhost:5432/genready npm run dev
```

The first command starts an empty PostgreSQL that only your computer can reach. `npm ci` installs the packages and downloads Chromium. The last command makes the tables and starts the server with hot reload.

Open http://localhost:5000 and create the first account, which becomes the admin. You need no API key.

If something does not work:

- An error names port 5432: another PostgreSQL uses it. Run `docker rm -f -v genready-dev-db`, then write `127.0.0.1:5433:5432` in the first command and `localhost:5433` in the third one.
- On a Mac, the page does not open or shows an error 403: AirPlay Receiver can use port 5000. Add `PORT=5050` to the third command and change the address to `http://localhost:5050`.

### Keep the settings in a file

With a file `.env`, `npm run dev` alone is enough:

```bash
cp .env.example .env
```

In `.env`, set `DATABASE_URL` and `APP_BASE_URL` to the values of the third command. If you added `PORT=5050`, write it there too. Keep the line `SELF_HOSTED=1`: without it, GenReady does not use this file. So a `.env` with the settings of a cloud server never starts a second server on its database.

In a second terminal, see what works and what is missing. This command needs the file `.env`:

```bash
npm run doctor
```

### The database

It keeps its data when you stop it.

```bash
# Stop it, and start it again
docker stop genready-dev-db
docker start genready-dev-db

# Delete it with all data
docker rm -f -v genready-dev-db
```

### What works without the browser and without Python

Both are off after the three commands. Accounts, sites, scans, scores, the API and MCP work without them. Two things are different:

- Without the browser, scans do not see what JavaScript adds to a page.
- Without Python, GenReady reads the text of a page in a simpler way (with Readability), so a score can differ.

### Optional: the browser

Write `PLAYWRIGHT_ENABLED=true` into `.env` and start GenReady again. `npm ci` already downloaded Chromium. On Linux it also needs packages of the system. On Debian and Ubuntu, this command installs them (it can ask for your password):

```bash
npx playwright install --with-deps --only-shell chromium
```

The same browser makes the PDF file of a report, also when the setting is off.

### Optional: the text extractor

You need Python 3.10 or newer. On Debian and Ubuntu, also install the package `python3-venv`. In the folder of the repository:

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

## Tests of the documents

`<!-- test: name -->` above a code block means that GitHub runs these commands. `scripts/docs-test.mjs` reads them from the page, so there is no second list to change.

| What                                                              | Where it runs                                                          |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Links and headings of all Markdown files                          | `npm test`. It does not open links to other sites                      |
| Commands with a marker in the README, install, upgrade and backup | The workflow "Docs test" for a change of these pages, and "Stack test" |
| The three commands in [Run it from a clone](#run-it-from-a-clone) | The workflow "Docs test" for a change of these pages                   |

With Docker and Node.js 26, you can run the commands of the guide on your own computer. The test uses its own names, port and volumes:

```bash
node scripts/stack-test.mjs --docs
```

The Compose file and the images of a change are not published yet. So the test takes both from the repository, and its output says which commands it changed.

### Before a release

This part is for maintainers. GitHub's macOS and Windows computers do not have Docker Desktop, so a person does this check by hand, on one Mac and one Windows computer. Use a release candidate, and computers that never had GenReady.

1. After the first release candidate, make the packages `genready` and `extractor` public in the package settings on GitHub. A new package is private.
2. Follow [Install GenReady](self-host/install.md) from the top, with the commands for your system. Copy each command from the page. For a release candidate, two things are different:
   - In the download address, write `releases/download/v0.1.0-rc.1` in place of `releases/latest/download`.
   - Before the start command, write `GENREADY_VERSION=0.1.0-rc.1` into `.env`. On Windows, use the `Add-Content` command of the page, because a file made with `>` can have the wrong encoding.
3. Write down the size of the download and the time of the first start. Compare them with the page.
4. Create the account and scan a public page. Check that the report opens.
5. Run the `doctor` command of the page. The parts under "What GenReady needs" must be OK.
6. Change the port with the command of the page, start again, and open the new address.
7. Make a backup and restore it with [Back up and restore](self-host/backup.md). On Windows, use the two PowerShell commands for the folder.
8. Run `docker compose pull` and the start command from [Upgrade GenReady](self-host/upgrade.md). Your account and report must still be there.
9. Restart the computer, open Docker Desktop, and open GenReady again.
10. Remove GenReady with the last commands of the install page.

After a full release, start the workflow "Docs test" by hand on GitHub. It then downloads the released file and images, and runs each command word for word.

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
