import { isSelfHosted } from '../selfHost/mode';
import { GENREADY_BOT_USER_AGENT } from './crawlerIdentity';

/**
 * The User-Agent GenReady sends when it checks a customer's site. A self-hosted
 * copy has one name for all its requests.
 */
export const VERIFIER_USER_AGENT = isSelfHosted()
  ? GENREADY_BOT_USER_AGENT
  : 'GenReady-Verifier/1.0 (+https://genready.ai/docs/api)';
