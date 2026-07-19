# GenReady — AI Readiness Analyzer

Analyzes websites for readiness to be cited by AI search engines (Perplexity, ChatGPT) and used by AI agents. Production: https://genready.ai

## Stack & Layout

TypeScript throughout. Express server + Vite/React SPA + Drizzle ORM on Postgres (Neon serverless driver).

- `server/` — Express API, services, jobs, auth. Tests in `server/tests/` and colocated `*.test.ts`
- `client/src/` — React SPA (wouter, TanStack Query, Radix/shadcn, Tailwind)
- `shared/` — types/schemas shared between server and client
- `mcp-server/` — MCP server exposing the analyzer to agents
- `scripts/` — ops and build tooling (prerender, watchdog, seeds)
- `e2e/` — Playwright specs (not yet in CI)

## Commands

- `npm run dev` — dev server (tsx, port 5000)
- `npm run check` — typecheck (tsc)
- `npm run lint` — ESLint full output; `npm run lint:ci` — errors only (CI gate)
- `npm test` — vitest; `npm run test:coverage` — with coverage thresholds
- `npm run build` — vite build + server bundle + prerender

## Quality gates

- **Pre-commit** (husky, `core.hooksPath=.husky`): em-dash fix → `lint-staged` (eslint `--fix --quiet` on staged files) → `tsc`. Non-fixable ESLint _errors_ in staged files block the commit.
- **CI** (`.github/workflows/deploy.yml`): typecheck → `lint:ci` → tests with coverage thresholds. Deploys to prod on push to `main` — a push to main IS a production deploy.
- **Lint policy:** errors must stay at zero; warnings are tracked debt (~48k, mostly prettier/`no-explicit-any`), cleaned incrementally as files are touched. Don't downgrade rules to make errors pass; fix the code.
- **Coverage ratchet** (vitest.config.ts): thresholds sit just below the current baseline (~22% as of 2026-07-19). Raise them when coverage grows; never lower them.

## Production (do not break these)

- Runs on this host under **PM2, fork mode, single instance**, behind Caddy → `localhost:5000`. Config: `ecosystem.config.cjs`.
- **Never scale to cluster/multiple instances**: startup jobs (scheduled scans, cleanup, verification recheck) are not cluster-safe and would double-execute.
- Health check is **`/health`** (real JSON route). `/api/health` and any unknown path return the SPA shell with HTTP 200 — **a 200 is never proof a route/page exists**.
- A per-minute watchdog cron (petko's crontab, not in repo) curls `/health` and restarts PM2 on failure. `wait_ready: true` in ecosystem guards against silent boot hangs.
- Article publication check: the slug must appear in `GET /api/articles`. The den blog repo (`~/den`) is a separate content store — publishing there does NOT reach production.

## Conventions

- No em dashes in client/shared copy (pre-commit auto-replaces with hyphens).
- Validation with Zod at boundaries; Drizzle for all DB access (no raw SQL in routes).
- Secrets via `.env` (gitignored; see `.env.example` for the full variable list). Never hardcode keys.
