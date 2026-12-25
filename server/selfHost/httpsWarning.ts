import type { RequestHandler } from 'express';
import { ownAddress } from '../utils/ownAddress';

/**
 * For a self-hosted copy with an http address. Says once in the log that people
 * open it over https, because the cookies are then not Secure. The header
 * counts also without TRUST_PROXY: a false one only gives this line.
 */
export function warnAboutHttps(): RequestHandler {
  let warned = false;
  return (req, _res, next) => {
    if (!warned && (req.secure || /^https\b/i.test(req.get('x-forwarded-proto') ?? ''))) {
      warned = true;
      console.warn(
        `A request came over https, but APP_BASE_URL is ${ownAddress()}. If people open GenReady over https, set APP_BASE_URL to that address and start GenReady again. Until then, cookies are not limited to https, and links lead to the http address.`,
      );
    }
    next();
  };
}
