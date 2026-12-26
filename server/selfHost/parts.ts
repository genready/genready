/**
 * The parts of GenReady, for the setup check (doctor.ts). A clone can do
 * without the text extractor and the browser. In Docker they belong to the
 * app, so there it is a mistake when they do not work. Every check only
 * reads. The database, the extractor and the browser are loaded inside their
 * check: a wrong setting stops only this one.
 */
import type { Pool } from '../dbTypes';
import { checkDatabaseUrl } from './databaseUrl';
import { hasSecrets, inDocker, secretsFolder } from './secrets';
import { OK, type CheckResult } from './serviceRequests';
import { codeOf, connectProblem, StartError } from './startErrors';

export interface PartResult extends CheckResult {
  name: string;
  /** Never `wrong`: GenReady works without it. */
  optional: boolean;
}

const TIME_LIMIT_MS = 20_000;

const missing = (message: string): CheckResult => ({ state: 'missing', message });
const wrong = (message: string): CheckResult => ({ state: 'wrong', message });

/** An error that nobody expected gives only its code: its text can hold the address of the database. */
async function resultOf(run: () => Promise<CheckResult>): Promise<CheckResult> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<CheckResult>((resolve) => {
    const text = `It did not answer in ${TIME_LIMIT_MS / 1000} seconds. Start GenReady again, then run the check again.`;
    timer = setTimeout(() => resolve(wrong(text)), TIME_LIMIT_MS);
  });
  try {
    return await Promise.race([run(), limit]);
  } catch (err) {
    if (err instanceof StartError) return wrong(err.message);
    const code = codeOf(err);
    return wrong(`The check failed${code && ` (${code})`}. Look at the messages of GenReady.`);
  } finally {
    clearTimeout(timer);
  }
}

async function check(
  name: string,
  run: () => Promise<CheckResult>,
  optional = false,
): Promise<PartResult> {
  const result = await resultOf(run);
  const state = optional && result.state === 'wrong' ? 'missing' : result.state;
  return { ...result, name, optional, state };
}

async function checkConnection(pool: Pool): Promise<CheckResult> {
  await pool.query('SELECT 1').catch((err: unknown) => {
    throw connectProblem(err).error;
  });
  return OK;
}

async function checkTables(pool: Pool): Promise<CheckResult> {
  const { countMissingUpdates } = await import('./migrate');
  const count = await countMissingUpdates(pool);
  if (count === 0) return OK;
  return missing(
    `${count} updates of the tables are missing. Start GenReady: the start makes them.`,
  );
}

async function checkDatabase(): Promise<PartResult[]> {
  let pool: Pool | undefined;
  const database = await check('Database', async () => {
    if (!process.env.DATABASE_URL?.trim()) {
      return missing(
        'Set DATABASE_URL to the address of your Postgres database, for example postgresql://user:password@host:5432/database.',
      );
    }
    checkDatabaseUrl();
    ({ pool } = await import('../db'));
    return checkConnection(pool);
  });
  const tables: PartResult =
    pool && database.state === 'OK'
      ? await check('Tables', () => checkTables(pool!))
      : {
          name: 'Tables',
          optional: false,
          state: 'not checked',
          message: 'First correct the database, then run the check again.',
        };
  // Not awaited: with a connection that hangs, it would wait too.
  void pool?.end().catch(() => {});
  return [database, tables];
}

async function checkSecrets(): Promise<CheckResult> {
  if (hasSecrets(secretsFolder())) return OK;
  return missing('Start GenReady: the first start makes the file secrets.json.');
}

async function checkExtractor(): Promise<CheckResult> {
  const { checkExtractorHealth } = await import('../services/extractorService');
  if (await checkExtractorHealth()) return OK;
  return wrong(
    `It does not answer. Without it, scans read the text of a page in a simpler way. ${
      inDocker()
        ? 'Look at its messages with: docker compose logs extractor'
        : 'Install the packages in requirements-extractor.txt, start it with "uvicorn scripts.extractor:app --port 5001", and check EXTRACTOR_URL.'
    }`,
  );
}

async function checkBrowser(): Promise<CheckResult> {
  const { isBrowserEnabled, launchChromium } = await import('../services/browserRenderer');
  const without = 'Without it, scans do not see what JavaScript adds to a page.';
  if (!isBrowserEnabled()) return missing(`Set PLAYWRIGHT_ENABLED=true. ${without}`);
  try {
    await (await launchChromium()).close();
    return OK;
  } catch {
    // Its error is long and shows paths of this computer.
    return wrong(
      `The browser does not start. ${without} ${
        inDocker()
          ? 'Check that Docker has enough memory, then download the image again with: docker compose pull'
          : 'Install it with: npx playwright install --with-deps --only-shell chromium'
      }`,
    );
  }
}

/** In this order. Each one has a result, also when another one fails. */
export async function checkParts(): Promise<PartResult[]> {
  const inClone = !inDocker();
  const [database, ...others] = await Promise.all([
    checkDatabase(),
    check('Secrets', checkSecrets),
    check('Text extractor', checkExtractor, inClone),
    check('Browser', checkBrowser, inClone),
  ]);
  return [...database, ...others];
}
