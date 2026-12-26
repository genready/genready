import type { Request } from 'express';
import { isSelfHosted } from '../selfHost/mode';
import { ownAddress } from './ownAddress';

/** The public origin for links in emails: APP_BASE_URL, else the request host in development. */
export function getAppBaseUrl(req?: Request): string {
  if (isSelfHosted()) return ownAddress();

  const configuredBaseUrl = process.env.APP_BASE_URL?.trim();
  if (configuredBaseUrl) {
    return configuredBaseUrl.replace(/\/$/, '');
  }

  // Whoever sends the request picks the host.
  if (process.env.NODE_ENV === 'production') return ownAddress();

  const host = req?.get('host');
  const protocol = req?.protocol || 'http';
  if (host) {
    return `${protocol}://${host}`;
  }

  return 'http://localhost:5000';
}
