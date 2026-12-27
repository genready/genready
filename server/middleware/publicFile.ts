/**
 * Public files under /api that any server may download: no login, no cookie, one cache
 * header. The session cookie, the CSRF check and the API request record skip them.
 */
const PUBLIC_FILE_PATHS: readonly string[] = ['/api/bot-lists.json'];

export function isPublicFile(path: string): boolean {
  return PUBLIC_FILE_PATHS.includes(path);
}
