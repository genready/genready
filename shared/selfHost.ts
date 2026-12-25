/**
 * What a self-hosted copy tells the browser: its address and the site key of
 * Turnstile. Only the server knows them, so each page has them in a meta tag
 * (server/utils/ownAddress.ts). The first render in the browser then has the
 * same links as the HTML of the server. In the cloud there is no tag.
 *
 * Do not add a value that changes while the server runs: pages are cached.
 */
export interface SelfHostInfo {
  /** No slash at the end. */
  address: string;
  /** Null when the copy has no Turnstile. */
  turnstileSiteKey: string | null;
}

export const CLOUD_ADDRESS = 'https://genready.ai';
/** Where the Docker Compose file opens the app on the computer of the user. */
export const DEFAULT_SELF_HOST_ADDRESS = 'http://localhost:3030';
export const SELF_HOST_META = 'genready-self-host';

/** For the server only. True in a self-hosted copy: only the exact value `1` turns it on. */
export function isSelfHosted(): boolean {
  return process.env.SELF_HOSTED === '1';
}

/** For the server only. Null in the cloud. */
export function selfHostFromEnv(): SelfHostInfo | null {
  if (!isSelfHosted()) return null;
  const siteKey = process.env.VITE_TURNSTILE_SITE_KEY?.trim();
  // One key alone cannot work: then Turnstile is off.
  const hasBoth = siteKey && process.env.TURNSTILE_SECRET_KEY?.trim();
  return {
    address: process.env.APP_BASE_URL?.trim().replace(/\/+$/, '') || DEFAULT_SELF_HOST_ADDRESS,
    turnstileSiteKey: hasBoth ? siteKey : null,
  };
}

function readTag(): SelfHostInfo | null {
  const tag = document.querySelector<HTMLMetaElement>(`meta[name="${SELF_HOST_META}"]`);
  return tag ? (JSON.parse(tag.content) as SelfHostInfo) : null;
}

let fromTag: SelfHostInfo | null | undefined;

/** Null in the cloud. The same value in the browser and in the render on the server. */
export function selfHost(): SelfHostInfo | null {
  if (typeof document === 'undefined') return selfHostFromEnv();
  if (fromTag === undefined) fromTag = readTag();
  return fromTag;
}
