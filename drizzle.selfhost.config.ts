import { defineConfig } from 'drizzle-kit';

/**
 * The schema updates of self-hosted copies. Only for `npm run db:generate`,
 * which needs no database. server/selfHost/migrate.ts applies the files at
 * start. The cloud uses drizzle.config.ts and `drizzle-kit push`.
 */
export default defineConfig({
  out: './migrations/selfhost',
  schema: './shared/schemas/*.ts',
  dialect: 'postgresql',
});
