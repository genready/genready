import { registerHooks } from 'node:module';
import { defineConfig } from 'drizzle-kit';
import { pickDriver } from './server/dbDriver';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL, ensure the database is provisioned');
}

// drizzle-kit has no setting for the driver: it takes `pg` as soon as that
// package is installed. Hide `pg` from it for a Neon address, so that it uses
// the same driver as the server.
if (pickDriver(process.env.DATABASE_URL, process.env.DATABASE_DRIVER) === 'neon') {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'pg') throw new Error('Not used for a Neon address.');
      return nextResolve(specifier, context);
    },
  });
}

export default defineConfig({
  out: './migrations',
  schema: './shared/schemas/*.ts',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
