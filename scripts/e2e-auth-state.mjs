/**
 * Build the Playwright storageState the domain-report specs need.
 *
 * Domain reports are behind AuthGuard, so the visual baselines cannot be
 * captured anonymously. The login form is guarded by Turnstile and a CSRF
 * handshake, which is not automatable, and this host is headless so there is
 * no browser to log in with interactively. What is left is to reuse a session
 * you already have: copy the two cookies out of a logged-in browser and this
 * writes them into the file Playwright reads.
 *
 * In a browser on https://genready.ai, open DevTools > Application > Cookies
 * and copy the values of `auth-token` and `sessionId`. Then:
 *
 *   GENREADY_AUTH_TOKEN=... GENREADY_SESSION_ID=... \
 *     node scripts/e2e-auth-state.mjs
 *
 * The file lands in `.auth/state.json` (gitignored - it is a live session,
 * treat it like a password and delete it when you are done).
 */
import { mkdirSync, writeFileSync } from 'fs';
import { dirname } from 'path';

const OUT = process.env.E2E_STORAGE_STATE || '.auth/state.json';
const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';

const authToken = process.env.GENREADY_AUTH_TOKEN;
const sessionId = process.env.GENREADY_SESSION_ID;

if (!authToken) {
  console.error('GENREADY_AUTH_TOKEN is required (the `auth-token` cookie of a logged-in browser)');
  process.exit(1);
}

const { hostname, protocol } = new URL(BASE_URL);
// Cookies set over http on localhost cannot be Secure, or the browser drops
// them silently and every spec fails at the login redirect.
const secure = protocol === 'https:';
const expires = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;

const cookie = (name, value) => ({
  name,
  value,
  domain: hostname,
  path: '/',
  expires,
  httpOnly: true,
  secure,
  sameSite: 'Lax',
});

const cookies = [cookie('auth-token', authToken)];
if (sessionId) cookies.push(cookie('sessionId', sessionId));

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ cookies, origins: [] }, null, 2));

console.log(`Wrote ${cookies.length} cookie(s) for ${hostname} to ${OUT}`);
console.log('Now run: E2E_ENABLED=1 E2E_STORAGE_STATE=' + OUT + ' npx playwright test');
