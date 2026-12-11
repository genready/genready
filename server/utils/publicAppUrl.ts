/** The public base URL of the app, for links in emails and OAuth redirect URIs. */
export function publicAppUrl(): string {
  return process.env.PUBLIC_APP_URL || 'https://genready.ai';
}
