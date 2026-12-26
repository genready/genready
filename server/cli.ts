/**
 * The command line of a self-hosted copy: `node dist/cli.js <command>`.
 * Everything that reads the environment or the database is imported inside a
 * command, after the check of the mode.
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isSelfHosted } from './selfHost/mode';
import { codeOf, connectProblem, StartError } from './selfHost/startErrors';

interface Output {
  out(line: string): void;
  err(line: string): void;
}

interface Command {
  /** The names of its arguments. All are required. */
  args: string[];
  help: string;
  /** Gives back the exit code. */
  run(args: string[], output: Output): Promise<number>;
}

const COMMANDS = new Map<string, Command>([
  [
    'doctor',
    {
      args: [],
      help: 'checks the setup: what works, what is missing, and what to do next',
      run: async (_args, { out }) => {
        // The messages of the server would stand between the lines of the result.
        process.env.LOG_LEVEL = 'silent';
        const { runDoctor } = await import('./selfHost/doctor');
        return runDoctor(out);
      },
    },
  ],
  [
    'reset-password',
    {
      args: ['email'],
      help: 'prints a link that sets a new password',
      run: ([email], { out }) =>
        withDatabase(async () => {
          const { resetPassword } = await import('./selfHost/resetPassword');
          const link = await resetPassword(email);
          out('Open this link to set a new password. It works once and ends after 1 hour.');
          out(link);
          return 0;
        }),
    },
  ],
]);

function usage(): string {
  const lines = [...COMMANDS].map(
    ([name, { args, help }]) => `  ${[name, ...args.map((a) => `<${a}>`)].join(' ')}  ${help}`,
  );
  return ['Commands:', ...lines].join('\n');
}

async function withDatabase(work: () => Promise<number>): Promise<number> {
  if (!process.env.DATABASE_URL?.trim()) {
    throw new StartError('DATABASE_URL is not set. Run this command where GenReady itself runs.');
  }
  // First: it brings the secrets and the address of this copy to the environment.
  await import('./selfHost/boot');
  const { pool } = await import('./db');
  try {
    await pool.query('SELECT 1').catch((err: unknown) => {
      throw connectProblem(err).error;
    });
    return await work();
  } finally {
    await pool.end();
  }
}

/** The text of an unknown error can hold a token or the address of the database. */
function explain(err: unknown): string {
  if (err instanceof StartError) return err.message;
  const code = codeOf(err) || codeOf((err as { cause?: unknown } | null)?.cause);
  return `The command failed${code && ` (${code})`}. Check that GenReady itself starts, then try again.`;
}

/** Returns the exit code. */
export async function runCli(argv: string[], output: Output): Promise<number> {
  if (!isSelfHosted()) {
    output.err('This command works only in a self-hosted copy of GenReady (SELF_HOSTED=1).');
    if (!['', '0'].includes(process.env.SELF_HOSTED?.trim() ?? '')) {
      output.err('SELF_HOSTED has a value that is not 1. Set SELF_HOSTED=1.');
    }
    return 1;
  }
  const [name = '', ...args] = argv;
  const command = COMMANDS.get(name);
  if (!command || args.length !== command.args.length) {
    output.err(usage());
    return 1;
  }
  try {
    return await command.run(args, output);
  } catch (err) {
    output.err(explain(err));
    return 1;
  }
}

// Not when a test imports this file.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runCli(process.argv.slice(2), { out: console.log, err: console.error });
  // A connection that hangs must not keep the command open.
  setTimeout(() => process.exit(), 3_000).unref();
}
