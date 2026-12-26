import { Link } from 'wouter';

const COMMAND = 'node dist/cli.js reset-password <email>';

/** "Forgot password" of a self-hosted copy that cannot send email. */
export function ResetWithoutEmail() {
  return (
    <div className="space-y-4 text-sm text-slate-600">
      <p>
        This server cannot send email. The person who runs it can make a link for a new password.
        Run this command in the folder of GenReady, with the email of the account:
      </p>
      <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 text-slate-100">
        <code>{`docker compose exec app ${COMMAND}`}</code>
      </pre>
      <p>
        Without Docker, run <code className="text-slate-900">{COMMAND}</code>
      </p>
      <p>The link works once and ends after 1 hour.</p>
      <p className="text-center">
        <Link href="/auth/login" className="font-medium text-blue-600 hover:text-blue-800">
          Back to Sign In
        </Link>
      </p>
    </div>
  );
}
