import { pickDriver } from '../dbDriver';
import { StartError } from './startErrors';

/** server/db.ts checks it too, but there a mistake ends in a stack trace. */
export function checkDatabaseUrl(): void {
  const url = process.env.DATABASE_URL;
  if (!url?.trim()) {
    throw new StartError(
      'DATABASE_URL is not set. Set it to the address of your Postgres database, for example postgresql://user:password@host:5432/database, then start GenReady again.',
    );
  }
  try {
    pickDriver(url, process.env.DATABASE_DRIVER);
  } catch (err) {
    // Its sentences are for the user, and none shows the address.
    throw new StartError((err as Error).message);
  }
}
