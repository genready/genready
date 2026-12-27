import { randomBytes } from 'node:crypto';

/**
 * Cached HTML stores this token where the per-request CSP nonce goes.
 *
 * It is random per process, never a fixed string: article HTML is rendered
 * unsanitized into the same document, and applyNonce replaces every
 * occurrence. A fixed, public token let stored content carry
 * `<script nonce="TOKEN">` and receive the real nonce. applyNonce replaces
 * the token in every response, so no response reveals it. The cache is
 * in-memory, so a restart (new token) also empties it.
 */
export const NONCE_PLACEHOLDER = `__SSR_CSP_NONCE_${randomBytes(16).toString('hex')}__`;

export const MAX_ENTRIES = 500;

/**
 * Markdown versions share the LRU with HTML, under `md:<canonical path>`.
 * Entries are written only for pages that load, so the key space is about
 * 2 x (published articles + list and static pages). Past ~230 published
 * articles an agent crawl starts evicting hot HTML; split the LRU then.
 */
export const MD_KEY_PREFIX = 'md:';

export const TTL = {
  content: 15 * 60 * 1000,
  static: 60 * 60 * 1000,
  immutable: null,
} as const;

interface Entry {
  html: string;
  expiresAt: number | null;
}

// Map preserves insertion order, so deleting and re-inserting on read gives LRU.
const store = new Map<string, Entry>();

export function cacheGet(key: string): string | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  store.delete(key);
  store.set(key, entry);
  return entry.html;
}

export function cacheSet(key: string, html: string, ttlMs: number | null): void {
  store.delete(key);
  store.set(key, { html, expiresAt: ttlMs === null ? null : Date.now() + ttlMs });
  // Invariant: cacheSet is net +1 entry (delete of non-existent key is no-op, set adds one),
  // so store.size can exceed MAX_ENTRIES by at most 1; a single eviction suffices.
  if (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value as string | undefined;
    if (oldest !== undefined) {
      store.delete(oldest);
    }
  }
}

let purges = 0;

/**
 * Drop a list page and every page below it, HTML and markdown: each article
 * page shows other articles of its list. Without this, a change takes up to
 * 15 minutes to appear, and an unpublished article stays readable.
 */
export function cachePurgeSection(listPath: string): void {
  purges++;
  for (const key of Array.from(store.keys())) {
    const path = key.startsWith(MD_KEY_PREFIX) ? key.slice(MD_KEY_PREFIX.length) : key;
    if (path === listPath || path.startsWith(`${listPath}/`)) store.delete(key);
  }
}

/**
 * Call it before the data of a page is loaded. The result stores the page, but
 * not when a purge came in between: the page can have the old data.
 */
export function cacheSetter(): typeof cacheSet {
  const before = purges;
  return (key, html, ttlMs) => {
    if (purges === before) cacheSet(key, html, ttlMs);
  };
}

export function cacheClear(): void {
  store.clear();
}

export function cacheSize(): number {
  return store.size;
}

export function applyNonce(html: string, nonce: string): string {
  return html.split(NONCE_PLACEHOLDER).join(nonce);
}
