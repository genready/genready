const BINARY_EXTENSIONS = new Set([
  'pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'ico',
  'zip', 'tar', 'gz', 'rar', '7z',
  'mp4', 'mp3', 'wav', 'avi', 'mov', 'webm',
  'css', 'js', 'mjs',
  'woff', 'woff2', 'ttf', 'eot', 'otf',
  'xml', 'json', 'txt',
]);

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'fbclid', 'gclid', 'ref', 'mc_cid', 'mc_eid', 'yclid', 'msclkid',
]);

export function stripTrackingParams(url: URL): void {
  const keysToDelete: string[] = [];
  url.searchParams.forEach((_, key) => {
    if (TRACKING_PARAMS.has(key)) keysToDelete.push(key);
  });
  for (const k of keysToDelete) url.searchParams.delete(k);
}

export function normalizeUrl(href: string, baseUrl: string): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed) return null;

  if (/^(javascript:|mailto:|tel:|data:|ftp:|file:)/i.test(trimmed)) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(trimmed, baseUrl);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }

  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  stripTrackingParams(url);

  let result = url.toString();
  const u2 = new URL(result);
  if (u2.pathname !== '/' && u2.pathname.endsWith('/')) {
    u2.pathname = u2.pathname.replace(/\/+$/, '');
    result = u2.toString();
  }
  return result;
}

export function isBinaryAsset(url: string): boolean {
  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/\.([a-z0-9]+)$/i);
    if (!match) return false;
    return BINARY_EXTENSIONS.has(match[1].toLowerCase());
  } catch {
    return false;
  }
}

export function isSameDomain(url: string, hostname: string): boolean {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    const target = hostname.toLowerCase();
    return h === target || h === `www.${target}`;
  } catch {
    return false;
  }
}
