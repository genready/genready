import { isSelfHosted } from '../selfHost/mode';
import { ownAddress } from './ownAddress';

/** The public base URL of the app, for links in emails and OAuth redirect URIs. */
export function publicAppUrl(): string {
  if (isSelfHosted()) return ownAddress();
  return process.env.PUBLIC_APP_URL || ownAddress();
}
