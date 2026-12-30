import { CLAUDE_CONNECTOR, CLAUDE_PLUGIN } from '@/lib/agents';

export const WP_ORG_URL = 'https://wordpress.org/plugins/genready/';

/**
 * Our own pages on other sites, for `sameAs` in the structured data. They tell search engines that
 * these pages and genready.ai are about the same company and the same product.
 */
export const COMPANY_PAGES = ['https://x.com/HDRobots', 'https://github.com/genready'];
export const PRODUCT_PAGES = [
  'https://github.com/genready/genready',
  CLAUDE_CONNECTOR,
  CLAUDE_PLUGIN,
  WP_ORG_URL,
];
