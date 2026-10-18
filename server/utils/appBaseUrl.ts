import type { Request } from 'express';

/** The public origin for links in emails: APP_BASE_URL, else the request host. */
export function getAppBaseUrl(req?: Request): string {
  const configuredBaseUrl = process.env.APP_BASE_URL?.trim();
  if (configuredBaseUrl) {
    return configuredBaseUrl.replace(/\/$/, '');
  }

  const host = req?.get('host');
  const protocol = req?.protocol || 'http';
  if (host) {
    return `${protocol}://${host}`;
  }

  return 'http://localhost:5000';
}
