import { createHmac, timingSafeEqual } from 'crypto';
import { JWT_SECRET } from '../auth';
import { publicAppUrl } from '../utils/publicAppUrl';

export type EmailLinkPurpose = 'regression-alerts-unsubscribe';

/** Derived from the JWT secret, so a link token is useless as a session token and no new env variable is needed. */
function linkKey(): Buffer {
  return createHmac('sha256', JWT_SECRET).update('genready-email-link-v1').digest();
}

/** A token for one user and one purpose. It has no expiry: an unsubscribe link must keep working. */
export function signEmailLink(userId: string, purpose: EmailLinkPurpose): string {
  return createHmac('sha256', linkKey()).update(`${purpose}:${userId}`).digest('base64url');
}

export function verifyEmailLink(userId: string, purpose: EmailLinkPurpose, token: string): boolean {
  const expected = Buffer.from(signEmailLink(userId, purpose));
  const given = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function unsubscribeUrl(userId: string): string {
  const token = signEmailLink(userId, 'regression-alerts-unsubscribe');
  return `${publicAppUrl()}/api/email/regression-alerts/unsubscribe?u=${encodeURIComponent(userId)}&t=${token}`;
}
