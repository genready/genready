/**
 * Check that the Polar webhook endpoint is actually accepting deliveries.
 *
 * Usage:
 *   npm run polar:probe
 *   npx tsx scripts/polar-webhook-probe.ts [url]
 *
 * Run this after rotating POLAR_WEBHOOK_SECRET, after re-enabling the endpoint
 * in Polar, or any time you want to know the billing webhook still works
 * without waiting to find out from a customer who paid and wasn't upgraded.
 *
 * It signs a request with the secret from .env exactly as Polar would, using a
 * deliberately unknown event type so it can match no handler and change no
 * data. What matters is the status code:
 *
 *   202  Signature verified. The endpoint is healthy.
 *   403  Signature rejected - the secret the SERVER is running does not match
 *        the one in .env. Remember `pm2 restart` does not reload .env; use
 *        `pm2 startOrRestart ecosystem.config.cjs --only genready --update-env`.
 *   500  The server errored instead of acknowledging. That is what gets an
 *        endpoint auto-disabled by Polar.
 *
 * Note: a successful probe deliberately triggers one operator alert email
 * (kind `webhook_unparseable`), throttled to one per 30 minutes.
 */
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { Webhook } from 'standardwebhooks';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load .env manually (no dotenv dependency)
const envPath = resolve(__dirname, '../.env');
const envContent = readFileSync(envPath, 'utf8');
for (const line of envContent.split('\n')) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) continue;
  const eqIdx = trimmed.indexOf('=');
  if (eqIdx === -1) continue;
  const key = trimmed.slice(0, eqIdx);
  const val = trimmed.slice(eqIdx + 1);
  if (!process.env[key]) process.env[key] = val;
}

const targetUrl =
  process.argv[2] ?? `${process.env.APP_BASE_URL ?? 'https://genready.ai'}/api/polar/webhooks`;

const secret = process.env.POLAR_WEBHOOK_SECRET;
if (!secret) {
  console.error('POLAR_WEBHOOK_SECRET is not set in .env - nothing to sign with.');
  process.exit(1);
}

// The Polar SDK base64-encodes the raw secret before handing it to
// standardwebhooks, so signing has to do the same or nothing will ever verify.
const webhook = new Webhook(Buffer.from(secret, 'utf-8').toString('base64'));

const payload = JSON.stringify({ type: 'genready.connectivity_probe', data: {} });
const messageId = `msg_probe_${Date.now()}`;
const timestamp = new Date();

const response = await fetch(targetUrl, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'webhook-id': messageId,
    'webhook-timestamp': Math.floor(timestamp.getTime() / 1000).toString(),
    'webhook-signature': webhook.sign(messageId, timestamp, payload),
  },
  body: payload,
});

const body = (await response.text()).slice(0, 200);
console.log(`POST ${targetUrl}`);
console.log(`status: ${response.status}`);
console.log(`body:   ${body}`);

if (response.status === 202) {
  console.log('\n✓ Signature verified. The webhook endpoint is healthy.');
  process.exit(0);
}

if (response.status === 403) {
  console.error(
    '\n✗ Signature rejected. The running server is using a different secret than .env.' +
      '\n  Fix: pm2 startOrRestart ecosystem.config.cjs --only genready --update-env' +
      '\n  Then re-run this probe. Until it returns 202, real Polar deliveries are failing too.',
  );
  process.exit(1);
}

console.error(
  `\n✗ Unexpected status ${response.status}. A non-2xx reply is what Polar counts as a failed` +
    '\n  delivery; enough of them and it disables the endpoint. Check the server logs.',
);
process.exit(1);
