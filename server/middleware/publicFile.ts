/**
 * Public files under /api that any server may download: no login, no cookie, one cache
 * header. The session cookie and the API request record skip them, for the exact path only:
 * the router of the file must match the exact path too (see `routes/botLists.ts`). The CSRF
 * check does not skip them: it passes GET and HEAD without a session by itself, and it still
 * refuses POST.
 */
const PUBLIC_FILE_PATHS: readonly string[] = ['/api/bot-lists.json'];

export function isPublicFile(path: string): boolean {
  return PUBLIC_FILE_PATHS.includes(path);
}
