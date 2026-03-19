# Contributing to GenReady

Thanks for contributing! Here's how to do it well.

## Getting Started

**Prerequisites:** Node.js 20+, PostgreSQL (or Neon), npm

1. Fork and clone the repo
2. `npm install`
3. Copy `.env.example` to `.env` and fill in your values
4. `npm run db:push` to set up the database
5. `npm run dev` to start developing

See [README.md](./README.md) for full setup details.

## Development Workflow

1. Branch from `main` — always
2. Use descriptive feature branches: `feat/add-report-export`, `fix/login-redirect`
3. Commit often with small, focused commits
4. Keep your branch up to date with `main`

## Commit Messages

We use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add PDF export for reports
fix: resolve auth redirect loop
refactor: extract report scoring to service
docs: update API documentation
test: add coverage for article repository
chore: upgrade vite to v6
```

## Code Style

ESLint and Prettier are configured. Before committing:

```bash
npm run lint:fix
npm run format
```

To check without auto-fixing:

```bash
npm run lint
npm run format:check
```

## Project Conventions

The codebase follows a clear layered architecture:

| What | Where |
|------|-------|
| API routes | `server/routes/` — Express Routers, one per domain |
| Data access | `server/repositories/` — all DB queries live here |
| Business logic | `server/services/` — orchestration between routes and repos |
| Auth & security | `server/middleware/` |
| Shared types/schemas | `shared/schemas/` — domain-specific schema files |
| Frontend | `client/` — React + Vite |
| Tests | `server/tests/` or co-located next to the code |
| Deployment | `deploy/` |

**When adding a new feature:**
- Route → `server/routes/yourFeature.ts` (Express Router)
- DB queries → `server/repositories/yourFeatureRepository.ts`
- Logic → `server/services/yourFeatureService.ts`
- Types → `shared/schemas/yourFeature.ts`

## Testing

We use Vitest. Write tests for new features and bug fixes.

```bash
npm test              # run all tests
npm run test:watch    # watch mode
npm run test:coverage # with coverage report
```

**Run `npm test` before pushing.** CI will catch failures, but save yourself the round-trip.

## Pull Request Process

1. Run the full quality check locally:
   ```bash
   npm run check    # TypeScript type check
   npm test         # tests pass
   npm run lint     # no lint errors
   ```
2. Push your branch and open a PR against `main`
3. Write a clear PR description:
   - **What** changed
   - **Why** it changed
   - **How** it works
   - Reference related issues (`Closes #123`)
4. Wait for CI (type check + tests) to pass
5. Request review

## Don'ts

- **Don't commit `.env`** — it's in `.gitignore` for a reason
- **Don't skip tests** — if it's worth building, it's worth testing
- **Don't push directly to `main`** — always use a PR
- **Don't leave `console.log` debugging in production code**
- **Don't submit huge PRs** — break large changes into reviewable chunks

## Questions?

Open an issue or start a discussion. We're happy to help.
