/**
 * What a user reads when the database of a self-hosted copy stops the start.
 * People post these sentences on a public page, so none of them repeats the
 * text of an error that can hold the address, the password or the data of a row.
 */
const ISSUES = 'https://github.com/genready/genready/issues';

/** Its message is written for the user. */
export class StartError extends Error {}

/** An error of Postgres and the place in migrations/selfhost where it happened. */
export class StatementError extends Error {
  constructor(
    readonly update: string,
    readonly statement: number,
    readonly reason: unknown,
  ) {
    super('A statement of an update failed.');
  }
}

/** A value for DATABASE_URL in docker-compose.yml wins over the one in .env. */
const SET_ADDRESS =
  'Set DATABASE_URL to its address (with Docker Compose: in docker-compose.yml, if the file sets it there, else in .env), then start GenReady again.';

export const EXISTING_TABLES = `The database already has tables with names that GenReady uses, or the migration record of another program. Nothing was changed. If you restored a backup: restore the complete backup, with the schema "drizzle", into a new, empty database. If the tables come from "npm run db:push" or from another program: keep that database, your data is in it, and make a new, empty one. ${SET_ADDRESS}`;
export const NEWER_VERSION = `The database was updated by a newer version of GenReady. Nothing was changed. Start that version or a newer one. To go back to this version, restore a complete backup from before the update into a new, empty database. ${SET_ADDRESS}`;
export const FILES_MISSING =
  'The folder migrations/selfhost is missing or not complete. It must be next to the folder dist. Install this version of GenReady again.';
export const OTHER_SEARCH_PATH =
  'The tables are ready in the schema "public", but the connections of GenReady do not find them, because the search_path of the database user or of the database leads to another schema. Set it to public, for example with ALTER ROLE your_user SET search_path = public, then start GenReady again.';

/** The Neon driver gives the event of its WebSocket, with the error inside. */
function innerError(err: unknown): {
  code?: unknown;
  message?: unknown;
  severity?: unknown;
  syscall?: unknown;
  path?: unknown;
} {
  const inner = (err as { error?: unknown } | null)?.error;
  return (inner instanceof Error ? inner : err) ?? {};
}

/** The code of an error, only when it looks like one (ECONNREFUSED, 42501). */
export function codeOf(err: unknown): string {
  const code = String(innerError(err).code ?? '');
  return /^[A-Z0-9_]{4,40}$/.test(code) ? code : '';
}

interface ConnectProblem {
  code?: RegExp;
  /** For an error without a code, or with a code that means many things. */
  text?: RegExp;
  /** True when the problem can go away while the server waits. */
  wait?: true;
  reason: string;
  advice: string;
}

const CHECK_CONTAINER =
  'With Docker Compose, check that the db container runs (docker compose ps). Then start GenReady again.';
const NO_VERIFY =
  'sslmode=no-verify also works, but the certificate is then not checked, so use it only in a network that you trust.';
const NO_DATABASE = {
  reason: 'the database that DATABASE_URL names does not exist',
  advice: 'Create it or correct the name, then start GenReady again.',
};

/** The first one that fits wins. */
const CONNECT_PROBLEMS: ConnectProblem[] = [
  {
    code: /^28P01$/,
    reason: 'the server refused the user name or password in DATABASE_URL',
    advice:
      'Correct them, then start GenReady again. With Docker Compose the database keeps the password of its first start, also when you change POSTGRES_PASSWORD in .env later. Set POSTGRES_PASSWORD to the first password again, or delete the line if you added it after the first start: your data stays.',
  },
  {
    text: /client password must be/i,
    reason: 'the server asks for a password, but DATABASE_URL has no password',
    advice:
      'Write the address as postgresql://user:password@host:5432/database, then start GenReady again.',
  },
  {
    code: /^28000$/,
    reason: 'the server does not accept this user from this computer',
    advice: `Check the user name in DATABASE_URL and the file pg_hba.conf of the server. If the server accepts only encrypted connections, add ?sslmode=verify-full to the address. ${NO_VERIFY} Then start GenReady again.`,
  },
  { code: /^3D000$/, ...NO_DATABASE },
  // PgBouncer uses 08P01 for most of its errors.
  { code: /^08P01$/, text: /no such database/i, ...NO_DATABASE },
  {
    code: /^08P01$/,
    wait: true,
    reason: 'the connection pooler refused the connection or does not reach the database behind it',
    advice: 'Check the log of the pooler and that the database runs, then start GenReady again.',
  },
  {
    code: /^42501$/,
    reason: 'the user in DATABASE_URL may not connect to this database',
    advice:
      'Give it the right with GRANT CONNECT ON DATABASE your_database TO your_user, then start GenReady again.',
  },
  {
    code: /CERT|^UNABLE_TO_/,
    reason: 'GenReady cannot check the certificate of the server',
    advice: `If your provider gives you a certificate file, add sslrootcert=/path/to/file to DATABASE_URL. ${NO_VERIFY} Then start GenReady again.`,
  },
  {
    text: /does not support SSL/i,
    reason: 'DATABASE_URL asks for encryption, but the server has no encrypted connections',
    advice:
      'Turn on TLS on the server. If the server is on this computer or in the same private network, you can use sslmode=disable in the address: the connection is then not encrypted. Then start GenReady again.',
  },
  {
    code: /^53100$/,
    reason: 'the disk of the database is full',
    advice: 'Make free space on that disk, then start GenReady again.',
  },
  {
    code: /^53300$/,
    wait: true,
    reason: 'the server has too many open connections',
    advice: 'Stop other programs that use it, or raise max_connections, then start GenReady again.',
  },
  {
    code: /^57P03$/,
    wait: true,
    reason: 'the server is still starting or does not accept connections now',
    advice: 'Look in the log of the database, then start GenReady again.',
  },
  {
    // ENOENT: the socket file of a server on this computer is not there.
    code: /^(ECONNREFUSED|ENOENT)$/,
    wait: true,
    reason: 'nothing answers at the host and port in DATABASE_URL',
    advice: `Check that the database runs and that both are right. ${CHECK_CONTAINER}`,
  },
  {
    code: /^(ENOTFOUND|EAI_AGAIN)$/,
    wait: true,
    reason: 'the host name in DATABASE_URL is not known',
    advice: `Check the host name and the network. ${CHECK_CONTAINER}`,
  },
  {
    code: /^(ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)$/,
    wait: true,
    reason: 'the host in DATABASE_URL did not answer in time',
    advice: 'Check the host, the port and the firewall, then start GenReady again.',
  },
  {
    text: /timeout/i,
    wait: true,
    reason: 'the host in DATABASE_URL did not answer in time',
    advice: 'Check the host, the port and the firewall, then start GenReady again.',
  },
  {
    code: /^(ECONNRESET|EPIPE)$/,
    wait: true,
    reason: 'the server closed the connection',
    advice:
      'Check that a Postgres server runs at the host and port in DATABASE_URL and look in its log, then start GenReady again.',
  },
  {
    text: /connection terminated/i,
    wait: true,
    reason: 'the server closed the connection',
    advice:
      'Check that a Postgres server runs at the host and port in DATABASE_URL and look in its log, then start GenReady again.',
  },
];
const UNKNOWN_PROBLEM: ConnectProblem = {
  wait: true,
  reason: 'the connection failed with an error that GenReady does not know',
  advice:
    'Check that the database runs, look in its log, and check DATABASE_URL, then start GenReady again.',
};

/**
 * `pg` reads the certificate files that the address names. Docker makes a
 * folder (EISDIR) when the file of a mount does not exist. Only the path is
 * shown, not the rest of the address.
 */
function fileProblem(err: unknown): ConnectProblem | undefined {
  const { syscall, path } = innerError(err);
  if (syscall !== 'open' && syscall !== 'read') return undefined;
  if (!/^(ENOENT|EACCES|EISDIR)$/.test(codeOf(err))) return undefined;
  const file = typeof path === 'string' ? `the file "${path}"` : 'a file';
  return {
    reason: `GenReady cannot read ${file} that sslrootcert, sslcert or sslkey in DATABASE_URL names`,
    advice:
      'Correct the path, and check that it is a file that GenReady may read. With Docker the file must exist inside the container, so mount it there. Then start GenReady again.',
  };
}

/** Why a connection failed, and if it makes sense to try again. */
export function connectProblem(err: unknown): { wait: boolean; error: StartError } {
  const code = codeOf(err);
  const text = String(innerError(err).message ?? '');
  const { reason, advice, wait } =
    fileProblem(err) ??
    CONNECT_PROBLEMS.find(
      (problem) =>
        (!problem.code || problem.code.test(code)) && (!problem.text || problem.text.test(text)),
    ) ??
    UNKNOWN_PROBLEM;
  const shownCode = code && ` (${code})`;
  return {
    wait: wait === true,
    error: new StartError(
      `GenReady could not connect to the database: ${reason}${shownCode}. ${advice}`,
    ),
  };
}

const UPDATE_PROBLEMS: Record<string, string> = {
  '42501':
    'The user in DATABASE_URL does not have the rights for this update. Nothing was changed. The user needs the right to create schemas and tables in this database, and must own the tables that GenReady made. After a restore as another user, the tables belong to that user. Make the user in DATABASE_URL the owner of the database and of these tables, or use the user that owns them, then start GenReady again. (42501)',
  '53100':
    'The disk of the database is full. The update is undone and your data did not change. Make free space on that disk, then start GenReady again. (53100)',
  '55P03':
    'Another program keeps the database locked, for example a second copy of GenReady that updates it. Nothing was changed. Wait until it is done or stop it, then start GenReady again. (55P03)',
  '25006':
    'The database is read-only, so GenReady cannot make its tables. Nothing was changed. Put the address of the main server in DATABASE_URL, not of a replica, or turn off default_transaction_read_only, then start GenReady again. (25006)',
  '3F000':
    'The database has no schema "public", where GenReady keeps its tables. Nothing was changed. Create it with CREATE SCHEMA public, then start GenReady again. (3F000)',
};

/** Why the update failed. The transaction is undone in every case. */
export function updateProblem(err: unknown): StartError {
  if (err instanceof StartError) return err;
  const cause = innerError(err instanceof StatementError ? err.reason : err);
  const code = codeOf(cause);
  if (UPDATE_PROBLEMS[code]) return new StartError(UPDATE_PROBLEMS[code]);
  // Only an error that Postgres sent has a severity. Classes 08 and 57P mean
  // that the connection or the database stopped.
  if (!cause.severity || /^(08|57P)/.test(code)) {
    return new StartError(
      `The connection to the database broke during the update${code && ` (${code})`}. Check that the database runs, then start GenReady again. An update that was not complete is undone.`,
    );
  }
  if (!(err instanceof StatementError)) {
    return new StartError(
      `The database refused the update (${code}). Nothing was changed. Look in the log of the database. If that does not help, report the code at ${ISSUES}.`,
    );
  }
  // Class 42 names objects of the schema. Others, such as 22P02, quote a value.
  const text = code.startsWith('42') ? `: ${String(cause.message)}` : '';
  return new StartError(
    `The database update "${err.update}" failed at statement ${err.statement} (${code}${text}). Everything was undone and your data did not change. If you had an older version of GenReady, start that one again. Report the code and the name of the update at ${ISSUES}.`,
  );
}
