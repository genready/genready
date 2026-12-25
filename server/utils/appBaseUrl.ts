import type { Request } from 'express';
import { isSelfHosted } from '../selfHost/mode';
import { ownAddress } from './ownAddress';

/** The public origin for links in emails: APP_BASE_URL, else the request host. */
export function getAppBaseUrl(req?: Request): string {
  // Never from the Host header: a link to reset a password goes there.
  if (isSelfHosted()) return ownAddress();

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
