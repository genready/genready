import { selfHost } from './selfHost';

export const CLOUD_CRAWLER = 'GenReadyBot';
export const SELF_HOST_CRAWLER = 'GenReadyBot-SelfHosted';

/** The short name of the crawler of this copy, for texts and for robots.txt. */
export function crawlerName(): string {
  return selfHost() ? SELF_HOST_CRAWLER : CLOUD_CRAWLER;
}
