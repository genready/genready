# GenReady — AI Readiness Analyzer

Analyzes websites for readiness to be cited by AI search engines (Perplexity, ChatGPT) and used by AI agents. Production: https://genready.ai

## Stack & Layout

TypeScript throughout. Express server + Vite/React SPA + Drizzle ORM on Postgres. `server/db.ts` picks the driver from `DATABASE_URL`: Neon serverless for `*.neon.tech` hosts (production), `pg` for every other host. `DATABASE_DRIVER` overrides it. Import types from `server/dbTypes.ts`. Never add a top-level `await` to a server module: the esbuild bundle then hangs at start.

- `server/` — Express API, services, jobs, auth. Tests in `server/tests/` and colocated `*.test.ts`
- `server/ssr/` — server-side rendering: route table, prefetch, document shell, HTML cache, middleware
- `client/src/` — React SPA (wouter, TanStack Query, Radix/shadcn, Tailwind). Two entries: `entry-client.tsx` (hydrates) and `entry-server.tsx` (renders to string)
- `shared/` — types/schemas shared between server and client. `pageMeta.ts` is the single source of page titles and canonicals
- `mcp-server/` — MCP server exposing the analyzer to agents
- `scripts/` — ops and build tooling (prerender, watchdog, seeds)
- `e2e/` — Playwright specs. `ssr` and `accessibility` run against production after each deploy (`.github/workflows/post-deploy-smoke.yml`). The others need a login or a report ID and run by hand. The domain specs start at `/dashboard/domains` and open the site `hdrobots.com` of the e2e test database (`openFixtureDomain` in `e2e/fixtures.ts`). Run them against a local server on that database, never against production. The `server/tests/*.db.test.ts` files need `WP_DB_TESTS=1` and the e2e test database. CI runs them after the unit tests when the `E2E_DATABASE_URL` secret is set

## App routes

- The signed-in app has one layout, `client/src/layouts/dashboard-layout.tsx`, with flat routes: an absolute path for each page, no nested router. `client/src/lib/app-paths.ts` has the paths and the list of prefixes that go to this layout (`usesAppLayout`). A new page needs its route there, its path in `shared/appRoutes.ts`, and its prefix in `NOINDEX_PREFIXES` of `server/static.ts`.
- Two pages of the app also have a public address with the public header, for people who do not own the item: `/report/:id` (app: `/dashboard/report/:id`) and `/domains/:id` (app: `/dashboard/domains/:id`). The public address sends the owner to the app and keeps the query. A page report is open to anyone with the link. A site report is private until its owner creates a link (`domains.shared_at`, `server/utils/siteReportAccess.ts`).
- The sidebar lists up to 10 sites and 10 page scans below their entries (`client/src/components/app-sidebar/sidebar-lists.tsx`). Its width on a desktop is the choice of the person (`resizable-sidebar.tsx` there, limits in `client/src/lib/sidebar-width.ts`). The rules for which list is open and which items it shows are in `client/src/lib/sidebar-lists.ts`.
- Each part of a site has its own address, `/dashboard/domains/:id/:part` (`shared/siteParts.ts`). Each tab of a page report has `?tab=` (`client/src/lib/report-tabs.ts`).
- `/help`, its articles, `/docs/api`, `/docs/mcp` and `/support` share one frame, `client/src/components/docs-shell.tsx`, with one index (`docs-index.tsx`). A new page of docs goes into that index. `/docs/mcp#chatgpt`, `#claude` and `#hermes` have the steps for the agents that the home page names (`client/src/lib/agents.ts`).
- The admin panel has its own layout (`client/src/components/admin/admin-layout.tsx`). Each section has an address, `/admin/:section`, and each tab of the analytics too, `/admin/analytics/:tab`. Both lists are in `client/src/lib/admin-nav.ts`. A new number goes into the tab of its subject (`components/admin/analytics.tsx`), and only the open tab loads its data. Each number there is for the period of the address (`?range=`, `shared/analyticsPeriod.ts`), so its service takes a `Period` (`server/utils/analyticsPeriod.ts`). The source in the address filters the numbers too (`client/src/lib/analytics-source.ts`): `?origin=` is where an account started, `?source=` is where a visitor came from. Each scan has the place where somebody started it (`scanChannel` in `server/services/accountInsights.ts`). A scan of a site of the team (`@domain` in `INTERNAL_ACCOUNTS`) is never one of a real user. `shared/accountOrigins.ts` has the list of where an account started and where it works. The names of search engines, AI assistants and social sites that send visitors are in `server/utils/trafficSource.ts`.
- The texts say "site". Addresses, API fields and table names say "domain".

## Commands

- `npm run dev`: dev server (tsx, port 5000). It uses `.env` only when the file has `SELF_HOSTED=1` (`server/selfHost/envFile.ts`), so it never starts a second server on the database of a cloud `.env`. For the cloud version, give the settings in the shell
- `npm run doctor`: checks the setup of a self-hosted copy (`server/selfHost/doctor.ts`). The optional services are only in `server/selfHost/services.ts`
- `npm run check` — typecheck (tsc)
- `npm run lint` — ESLint full output; `npm run lint:ci` — errors only (CI gate)
- `npm test` — vitest; `npm run test:coverage` — with coverage thresholds
- `npm run build` — vite build + SSR bundle (`dist/server/entry-server.js`) + server bundle + prerender
- `npm run build:image`: the same without prerender, for the Docker image of a self-hosted copy (`Dockerfile`, `docker-compose.yml`). The cloud does not use Docker. It writes to `dist/` too, so the next rule also counts for it
- **`npm run build` writes to the same `dist/` the live PM2 process serves from.** A local verification build replaces production's client bundle, and a watchdog restart would then load it. Build to a scratch `--outDir` on this host, or rebuild from `origin/main` afterwards. A deploy does not build there (see Production). Open browser tabs still ask for the hashed files of older builds, so those must stay: the build does not empty `dist/public` (`emptyOutDir: false`), and `scripts/prune-assets.cjs` deletes unused asset files after 7 days. Prerender stops the build only when more than half of the pages fail.

- `node scripts/stack-test.mjs`: tests a complete self-hosted copy in Docker (start, first account, scan, restart, wrong settings, `doctor`, backup and restore, upgrade). It needs Docker, so it does not run on the production host. `.github/workflows/stack-test.yml` runs it on `main`, for a release and for pull requests that touch Docker, the schema or the server start. It is not a required check
- `<!-- test: name -->` above a code block in `README.md`, `docs/self-host/` or `docs/development.md`: CI runs these commands. `scripts/docs-test.mjs` reads them, `scripts/stack-docs.mjs` and `scripts/stack-backup.mjs` run them. For a pull request that changes only these pages, `.github/workflows/docs-test.yml` does it. `scripts/docs-test.test.ts` checks the links and headings of all Markdown files

## Quality gates

- **Pre-commit** (husky, `core.hooksPath=.husky`): em-dash fix → `lint-staged` (eslint `--fix --quiet` on staged files) → `tsc`. Non-fixable ESLint _errors_ in staged files block the commit.
- **CI** (`.github/workflows/deploy.yml`): five parallel jobs: tests with coverage thresholds, lint and types, all database tests on a local Postgres, a small set on the Neon driver, and the full build. Every night `neon-nightly.yml` runs all database tests on Neon. Deploys to prod on push to `main` — a push to main IS a production deploy.
- **Lint policy:** errors must stay at zero; warnings are tracked debt (~48k, mostly prettier/`no-explicit-any`), cleaned incrementally as files are touched. Don't downgrade rules to make errors pass; fix the code.
- **Coverage ratchet** (vitest.config.ts): thresholds sit just below the current baseline (~68% statements as of 2026-11-26). Raise them when coverage grows; never lower them.

## Production (do not break these)

- Runs on this host under **PM2, fork mode, single instance**, behind Caddy → `localhost:5000`. Config: `ecosystem.config.cjs`.
- **A deploy runs `deploy/release.sh`.** It installs and builds in `/home/petko/genready-stage`, pushes the schema, exchanges `node_modules` and `dist` with the live ones, restarts, and goes back if `/health` does not answer. `bash deploy/release.sh rollback` returns to the release before. Limits: `deploy/README.md`. Never delete files behind the links in the stage (`.env`, `uploads`, `attached_assets/uploads`): they are the live ones.
- **Never scale to cluster/multiple instances**: startup jobs (scheduled scans, cleanup, verification recheck) are not cluster-safe and would double-execute.
- Health check is **`/health`** (real JSON route; `/api/health` is an alias). Unknown paths return **404**: an unknown `/api/*` path gets a JSON `NOT_FOUND` envelope, and any other path the client router has no page for gets the SPA shell with status 404. The list of client routes lives in `shared/appRoutes.ts`; `shared/appRoutes.test.ts` fails if it drifts from `App.tsx` or `dashboard-layout.tsx`. A missing or unpublished article also answers 404 (SSR sets `res.locals.ssrNotFound`).
- **Mark your browser before you open the live site.** A browser that is not Playwright opens `https://genready.ai/internal-browser?set=on` first, or its visits count as customers. Playwright is recognized by its user agent (`server/services/traffic.ts`).
- `/assets` is served before the routers, from the `.br` and `.gz` files that the build writes (`server/assets.ts`).
- The heap limit (`node_args`) in `ecosystem.config.cjs` must stay well below `max_memory_restart`.
- A per-minute watchdog cron (petko's crontab, not in repo) curls `/health` and restarts PM2 on failure. `wait_ready: true` in ecosystem guards against silent boot hangs.
- Article publication check: the slug must appear in `GET /api/articles`. The den blog repo (`~/den`) is a separate content store — publishing there does NOT reach production.

## Releases for self-hosting

- A tag `vX.Y.Z` on `main` starts `.github/workflows/release.yml`: all tests, both images on amd64 and arm64, the stack test, then the images on `ghcr.io/genready` and a GitHub Release. It never deploys the cloud.
- `X.Y.Z` must be the version in `package.json`. The example on `/bot` shows the same version, and a test compares them. After a release, a change that needs a new one also raises both.
- `vX.Y.Z-rc.N` is a release candidate: a pre-release that never becomes `latest`. A patch of an older line does not become `latest` either. The version in `package.json` stays `X.Y.Z`.
- `.github/release-notes.md` is the upgrade text of every release. GitHub adds the list of pull requests.

## Server-side rendering

Live since 2026-08-06. Every public route is rendered on the server so crawlers that do not execute JavaScript (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot) receive complete HTML. The design notes are internal. This section and `server/ssr/` are the reference.

- **Controlled by `SSR_ROUTES` in `ecosystem.config.cjs`**, currently `'*'` (all routes). It is declared _after_ the dotenv spread, so the value in that file wins over `.env` and is what production runs. Deploy runs `pm2 startOrRestart ... --update-env`, so editing that line and pushing IS the rollout control. `server/tests/ecosystemConfig.test.ts` rejects any value that is not a documented rollout step or that names a route which does not exist.
- **Which routes:** the table in `server/ssr/routes.ts`. Authenticated app routes are deliberately excluded and carry `X-Robots-Tag: noindex, nofollow` via `server/static.ts`. Never add an app route to the SSR table.
- **Failure is always soft.** Any unmatched route, disabled route, non-GET, missing resource, or thrown render calls `next()` and falls through to `serveStatic`. It must never 500. If you change `server/ssr/middleware.ts`, preserve that.
- **Rendered HTML is cached in-process** (`server/ssr/htmlCache.ts`, bounded LRU). Caddy has no cache module, so this is the only thing between traffic and a synchronous `renderToString` on the single shared process. **SSR output must be identical for every viewer** — never render auth-dependent markup on an SSR route, it gets cached and served to everyone.
- **Each write of an article calls `articleChanged`** (`server/utils/articlePages.ts`). It purges the cached list and all article pages of the category (each shows other articles), and removes the prerendered file of an article that is deleted, unpublished or has a new address. Without the purge, an edit takes up to 15 minutes to appear. The sitemap reads the database for each request. The app starts no second server and never restarts itself for an article: a restart ends running scans. Only when `SSR_ROUTES` does not have the route, `scripts/prerender.cjs --page` renders the page in the background, and the process then serves the new file.
- **Build-time prerendering is still running and still serves as the fallback**, one layer below SSR: SSR throws → `next()` → `serveStatic` finds a prerendered file → only then the empty SPA shell. Its output is otherwise shadowed and goes stale after each build. Retiring it means deleting `scripts/prerender.cjs`, its build step, `server/utils/prerender.ts`, and `server/prerenderedPages.ts` with its use in `server/static.ts`.
- **Every page is its own chunk, but SSR'd pages must use `splitRoute`, never plain `React.lazy()`.** `entry-server.tsx` uses synchronous `renderToString`, which cannot await a dynamic import and silently emits an empty Suspense placeholder. `splitRoute` (`client/src/lib/split-route.tsx`) pages are listed in `SPLIT_ROUTES` in `App.tsx`; `entry-server.tsx` and `entry-client.tsx` load the current route's chunk before rendering/hydrating, so both sides render the page synchronously and match. `client/src/app-lazy-routes.test.ts` fails if an SSR route is plain-lazy or missing from `SPLIT_ROUTES`. Auth-gated pages may use `React.lazy`. The SSR document adds `modulepreload` hints for the page's chunks from the Vite manifest.
- **Anything rendered on the server must not touch `window`, `document`, or `localStorage` at module scope or during render.** Effects and event handlers are fine. A text from the clock (the year in the footer) needs `suppressHydrationWarning` on its element: bots have a fixed clock, and one different text makes React draw the whole page again. vitest runs `environment: 'node'`, so importing or rendering a module in a test reproduces the SSR condition exactly.

### Is a page SSR or prerendered?

Two mutually exclusive markers, so a single request answers it:

```bash
curl -s https://genready.ai/pricing | grep -c '__QUERY_STATE__'   # 1 = server-rendered
curl -s https://genready.ai/pricing | grep -c 'x-prerendered'     # 1 = build-time prerender
```

`__QUERY_STATE__` is the dehydrated query state, emitted only by `server/ssr/document.ts`. `x-prerendered` is a meta tag injected only by `scripts/prerender.cjs`. Neither present means the empty SPA shell — which for a public page is a bug.

To check what a non-JS crawler actually receives, `curl` the URL and look for real content:

```bash
curl -s https://genready.ai/pricing | grep -c '<h1'               # 0 = crawler sees nothing
curl -s https://genready.ai/pricing | grep -o 'rel="canonical" href="[^"]*"'
```

## Conventions

- No em dashes in client/shared copy (pre-commit auto-replaces with hyphens).
- A new analytics event needs its name and its fields in `shared/analyticsEvents.ts`, and a question that it answers. A fact that a table has already gets no event. A field is never a scanned address or free text: the server drops every field that the catalog does not name.
- `account_history` is what stays of an account after 12 months and after its deletion. A new way to sign up, to change a plan or to delete an account also calls `server/services/accountHistory.ts`. The numbers of the admin page and of the Monday email come from `accountInsights.ts` and `weekNumbers.ts` there.
- Validation with Zod at boundaries; Drizzle for all DB access (no raw SQL in routes).
- A step of a scan that reads the page uses `readPage(html)` and must not change the tree: all steps share it. A step that removes or changes elements uses `copyPage(html, selector)` (`server/utils/pageTree.ts`). `server/tests/sharedPageTree.test.ts` checks both, and that long steps have `await giveTurn()` between them.
- Scans of very large pages run one at a time (`server/workers/largePages.ts`). A normal scan never waits for one, but the long steps of a page just below that size can wait for the second process (next line).
- The long steps of such a scan (`server/workers/analysis/pageSteps.ts`) run in a second process (`pageProcess.ts`, in the build `dist/pageProcess.js`), one at a time, with a limit for memory and time. At a limit the scan takes the simple text. Keep `pageSteps.ts` free of logger, database and state. It is a process and not a worker thread, because threads share the memory settings of the app.
- Secrets via `.env` (gitignored; see `.env.example` for the variables, and `.env.cloud.example` for the ones that only the cloud uses). Never hardcode keys.
