/** The address of this app, and what depends on it (see shared/selfHost.ts). */
import {
  CLOUD_ADDRESS,
  DEFAULT_SELF_HOST_ADDRESS,
  SELF_HOST_META,
  selfHostFromEnv,
} from '@shared/selfHost';
import { isSelfHosted } from '../selfHost/mode';
import { NO_INDEX } from '../selfHost/noIndex';
import { StartError } from '../selfHost/startErrors';

/** `https://genready.ai` in the cloud, APP_BASE_URL in a self-hosted copy. No slash at the end. */
export function ownAddress(): string {
  return selfHostFromEnv()?.address ?? CLOUD_ADDRESS;
}

/**
 * Where a link to a help page goes. A self-hosted copy has no help pages, so it
 * opens the ones of the cloud. `own` is the address that the cloud uses.
 */
export function helpAddress(own: string): string {
  return isSelfHosted() ? CLOUD_ADDRESS : own;
}

/** False only in a self-hosted copy with an http address. */
export function isHttpsApp(): boolean {
  return ownAddress().startsWith('https://');
}

/** The `secure` option of every cookie: a browser drops a Secure cookie from an http page. */
export function secureCookies(): boolean {
  return process.env.NODE_ENV === 'production' && isHttpsApp();
}

/**
 * The origins of a self-hosted copy, for CORS. People open both `localhost` and
 * `127.0.0.1`. Empty in the cloud, where ALLOWED_ORIGINS is the only list.
 */
export function ownOrigins(): string[] {
  if (!isSelfHosted()) return [];
  const address = ownAddress();
  const local = /^http:\/\/localhost(:\d+)?$/.exec(address);
  return local ? [address, `http://127.0.0.1${local[1] ?? ''}`] : [address];
}

const EXAMPLES = 'for example http://localhost:3030 or https://genready.example.com';

/** APP_BASE_URL as an origin, or an error whose message tells the user what to do. */
export function checkAddress(value: string | undefined): string {
  const address = value?.trim() || DEFAULT_SELF_HOST_ADDRESS;
  if (!/^https?:\/\//i.test(address)) {
    throw new StartError(`APP_BASE_URL must start with http:// or https://, ${EXAMPLES}.`);
  }
  const url = URL.canParse(address) ? new URL(address) : null;
  // URL accepts a quote or an ampersand in a host. The address goes into HTML and XML.
  if (!url || !/^([\w.-]+|\[[\da-f:.]+\])$/.test(url.hostname)) {
    throw new StartError(
      `APP_BASE_URL is not an address that a browser can open. Use one ${EXAMPLES}.`,
    );
  }
  if (/[^/]/.test(url.pathname) || url.search || url.hash || url.username || url.password) {
    throw new StartError(
      `APP_BASE_URL must be only http:// or https://, the host and the port, ${EXAMPLES}. GenReady needs its own host name and cannot run in a folder of another site.`,
    );
  }
  if (/^(www\.)?genready\.ai$/.test(url.hostname)) {
    throw new StartError(
      `APP_BASE_URL is the address of GenReady Cloud. Set it to the address where you open this copy, ${EXAMPLES}.`,
    );
  }
  return url.origin;
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '"': '&quot;',
  '<': '&lt;',
  '>': '&gt;',
};

/** Tells the browser about this copy (shared/selfHost.ts). Nothing in the cloud. */
export function selfHostTag(): string {
  const info = selfHostFromEnv();
  if (!info) return '';
  const content = JSON.stringify(info).replace(/[&"<>]/g, (char) => ENTITIES[char]);
  return `<meta name="${SELF_HOST_META}" content="${content}">`;
}

/** The script in client/index.html that counts the visits of genready.ai. */
const ANALYTICS_SCRIPT = /\s*<script[^>]*analytics\.hdrobots\.com[^>]*><\/script>/g;

/** client/index.html for this copy: the file has the address and the script of the cloud. */
export function shellWithOwnAddress(html: string): string {
  if (!isSelfHosted()) return html;
  return html
    .replaceAll(CLOUD_ADDRESS, ownAddress())
    .replace(ANALYTICS_SCRIPT, '')
    .replace('</head>', () => `<meta name="robots" content="${NO_INDEX}">${selfHostTag()}</head>`);
}
