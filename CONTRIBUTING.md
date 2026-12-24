# Contributing to GenReady

Thanks for your interest. Bug reports, ideas and pull requests are welcome.

## Before you start

- **Bugs and ideas:** open an issue. For a larger change, open an issue
  first so we can agree on the approach before you write the code.
- **Security problems:** do not open an issue. Follow [SECURITY.md](./SECURITY.md).
- **Questions:** use GitHub Discussions.

## Contributor License Agreement

Before we can merge your first pull request, you sign the
[GenReady CLA](./CLA.md). The CLA bot posts a comment on your pull request
with the exact text to reply. You sign once, and it covers all your later
contributions.

Why: most of GenReady is AGPL-3.0, but the agency features in `server/ee/`,
`client/src/ee/` and `shared/ee/` have a commercial license. The CLA lets us
use your contribution in both. You keep the copyright in your work.

## Development setup

**Prerequisites:** Node.js 26, PostgreSQL (local, Docker or Neon),
npm. Python 3 is optional (the content extractor sidecar).

1. Fork and clone the repository.
2. `npm install`
3. `cp .env.example .env` and set at least `DATABASE_URL`, `JWT_SECRET`,
   `SESSION_SECRET` and one AI provider key.
4. `npm run db:push` creates the database schema.
5. `npm run dev` starts the app on http://localhost:5000.

See [README.md](./README.md) for the architecture and the full list of
environment variables.

## Checks

CI runs these four checks on every pull request. Run them before you push:

```bash
npm run check          # TypeScript, app code
npm run check:tests    # TypeScript, test code
npm run lint:ci        # ESLint errors (warnings are known debt)
npm run test:coverage  # Vitest with coverage thresholds
```

The pre-commit hook runs ESLint on staged files and the type check. If
[gitleaks](https://github.com/gitleaks/gitleaks) is installed, it also
scans the staged changes for secrets. CI always runs gitleaks.

Rules for the checks:

- Lint errors stay at zero. Do not turn a rule off to make an error go
  away. Fix the code.
- Coverage thresholds only go up. Add tests for new code.
- Timing tests must pass on slow CI runners. Test a cap with a smaller
  value than the real one, not with a tight time budget.

## Code conventions

| What                  | Where                                                  |
| --------------------- | ------------------------------------------------------ |
| API routes            | `server/routes/` (one Express router per domain)       |
| Data access           | `server/repositories/` (Drizzle, no raw SQL in routes) |
| Business logic        | `server/services/`                                     |
| Auth and security     | `server/middleware/`                                   |
| Server-side render    | `server/ssr/`                                          |
| Shared types, schemas | `shared/`                                              |
| Web app               | `client/src/` (React, wouter, TanStack Query)          |
| MCP server            | `mcp-server/`                                          |
| Tests                 | co-located `*.test.ts` or `server/tests/`              |

- Validate input with Zod at the boundaries.
- Never hardcode secrets. Add new settings to `.env.example`.
- No em dashes in `client/` and `shared/` copy. The pre-commit hook
  replaces them.
- Public pages are rendered on the server. Code that runs during render
  must not touch `window`, `document` or `localStorage`. Read the
  "Server-side rendering" section in [CLAUDE.md](./CLAUDE.md) before you
  change a public page.

## Commits and pull requests

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add PDF export for reports
fix: keep the login redirect inside the app
test: cover the robots.txt parser limits
```

1. Branch from `main`.
2. Keep the pull request small and about one thing.
3. Describe what changed, why, and how you tested it. Link the issue
   (`Closes #123`).
4. Wait for CI. A maintainer approves the workflow run for first-time
   contributors.
5. A maintainer reviews and merges. A merge to `main` deploys
   genready.ai.

## License

By contributing, you agree that your contributions are licensed under the
license of the directory you change, and under the terms of the
[CLA](./CLA.md):

- `server/ee/`, `client/src/ee/` and `shared/ee/`, and code copied from
  them: the [GenReady Agency Features License](./server/ee/LICENSE)
- `mcp-server/` and `integrations/`: MIT
- everything else: AGPL-3.0 ([LICENSE](./LICENSE)), with the additional
  permission in [LICENSING.md](./LICENSING.md)
