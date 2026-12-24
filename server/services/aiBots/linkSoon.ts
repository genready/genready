/**
 * Starts the Cloudflare link step for the callers outside the AI bot code: a site became
 * verified through Search Console or resumed after a pause, or an account got a plan with the
 * feature.
 */
import { createLogger } from '../../utils/logger';
import { cloudflareState } from './cloudflareClient';

// Log lines hold ids and error labels only.
const log = createLogger('aiBotLinks');

/**
 * Links the user's sites to their zones and loads what the links miss, in the background. It
 * never delays or fails the caller.
 */
export function linkCloudflareSoon(userId: string): void {
  if (cloudflareState() !== 'enabled') return;
  // A dynamic import: the job imports many services, so a static one could make a cycle.
  import('../../jobs/cloudflareSync')
    .then(({ cloudflareAfterDomainVerified }) => cloudflareAfterDomainVerified(userId))
    .catch((err: unknown) => {
      const name = err instanceof Error ? err.name : 'unknown';
      log.warn({ userId, err: name }, 'starting the Cloudflare link step failed');
    });
}
