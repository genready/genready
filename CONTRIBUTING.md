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

**Prerequisites:** Node.js 26, PostgreSQL (local, Docker or Neon) with an
empty database, npm. Python 3 is optional (the content extractor sidecar).

1. Fork and clone the repository.
2. `npm install`
3. `cp .env.example .env`. In `.env`, set `DATABASE_URL` and
   `APP_BASE_URL=http://localhost:5000`. No key is needed.
4. `npm run dev` creates the tables and starts the app on
   http://localhost:5000. This is a self-hosted copy.
5. In a second terminal, `npm run doctor` shows what works, what is missing
   and what to do next. The text extractor and the browser are optional here.

`npm run dev` and `npm run doctor` use the file `.env` only when it has the
line `SELF_HOSTED=1`, as `.env.example` does. So a `.env` with the settings of
a cloud server never starts a second server on its database.

To work on the cloud version (pricing, billing, the blog), use another empty
database, and give the settings in the terminal:

```bash
export DATABASE_URL=postgresql://user:password@localhost:5432/genready_cloud
npm run db:push
SELF_HOSTED=0 npm run dev
```

Do not mix the two versions in one database.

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

## Database tests

Files named `*.db.test.ts` need a real Postgres. They run only with
`WP_DB_TESTS=1`, so `npm run test:coverage` skips them. CI runs all of them on
Postgres 16 in the job "Database tests (plain Postgres)", also for pull
requests from forks.

The tests write and delete rows. Use a database that only the tests use, on a
Postgres 13 or newer, never production and never a database with your own
data. The user in the address needs the rights CREATEDB (some tests make
temporary databases named `genready_migrate_test_*` and delete them) and
CREATEROLE (two tests make a second user and delete it, and skip with a note
without this right). A superuser has both. To run the tests, copy these lines
into one terminal, in the folder of the repository, and change the address if
your server is not this one:

```bash
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/genready_test
psql postgresql://postgres:postgres@localhost:5432/postgres -c 'CREATE DATABASE genready_test'
npx tsx scripts/migrate-selfhost.ts
printf '%s' 'postgresql://postgres:postgres@localhost:5432/genready_test' > ~/.genready-e2e-db
WP_DB_TESTS=1 npx vitest run .db.test.ts --no-file-parallelism
```

Stop at the first line that prints an error. The lines do the following:

1. The first line sets the address of the test database. The second line
   makes the empty database. If you have no `psql`, make it in another way.
2. The third line makes the tables as a self-hosted copy gets them.
3. The fourth line writes the same address, as text, in `~/.genready-e2e-db`.
   This replaces the file. The tests stop when `DATABASE_URL` is not the
   address in that file, so they cannot run on another database by mistake.
4. The last line runs all files one at a time. Some of them share rows that
   are global, so they must not run together.

A new `*.db.test.ts` file in any folder runs without a change of the workflow.

## Changing the database schema

After a change in `shared/schemas/`:

1. Run `npm run db:generate` in a terminal. If you renamed a column,
   drizzle-kit asks if the column is new or renamed. Answer the question.
   CI has no terminal and fails at that question.
2. Read the new file in `migrations/selfhost/` and commit it with the change.
3. Do not use `ADD VALUE` (`ALTER TYPE`) or `CONCURRENTLY` in these files.
   They run in one transaction. A test fails if one is there.

CI fails when a schema change has no file, or when the files give another
database than `drizzle-kit push`. To run that check yourself, set
`DATABASE_URL` to a server whose user may create databases, then run
`scripts/check-selfhost-schema.sh`.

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
- Never hardcode secrets. Add new settings to `.env.example`, or
  to `.env.cloud.example` when only genready.ai uses them.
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
