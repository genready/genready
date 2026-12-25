// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

const own = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/self-host', () => ({
  selfHost: () => (own.on ? { address: 'http://192.0.2.7:3030', turnstileSiteKey: null } : null),
}));
const auth = { user: { plan: 'selfhost' }, isAdmin: true, account: null };
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

import { AiBotsSection } from './ai-bots/ai-bots-section';
import { CloudflareConnections } from './ai-bots/cloudflare-connections';
import { cloudflareDisabled } from './ai-bots/test-fixtures';
import { AiVisibilitySection } from './ai-visibility/ai-visibility-section';
import { ConnectionsPanel } from './search-console/connections-panel';
import { GoogleSearchSection } from './search-console/google-search-section';
import {
  cleanup,
  disabled,
  notFound,
  pageText,
  render,
  stubFetch,
  type Reply,
} from './search-console/test-utils';

const DOMAIN = '33333333-3333-4333-8333-333333333333';
const site = { domainId: DOMAIN, hostname: 'example.com', verified: true };
const KEYS_GUIDE = 'https://github.com/genready/genready/blob/main/docs/self-host/keys.md';

/** Without the key, the server answers 404. The client got nothing back but that. */
const PANELS: [string, Reply, ReactElement][] = [
  ['AI visibility', notFound, <AiVisibilitySection key="a" {...site} />],
  ['Google Search of a site', notFound, <GoogleSearchSection key="b" {...site} />],
  ['Google Search, switched off', disabled, <GoogleSearchSection key="c" {...site} />],
  ['the Google accounts', notFound, <ConnectionsPanel key="d" />],
  ['the Google accounts, switched off', disabled, <ConnectionsPanel key="e" />],
  [
    'AI bot visits',
    cloudflareDisabled,
    <AiBotsSection key="f" {...site} hasIssues={false} onVerify={() => {}} />,
  ],
  ['the Cloudflare accounts', cloudflareDisabled, <CloudflareConnections key="g" sites={[]} />],
];

const show = async (reply: Reply, panel: ReactElement) => {
  const base = `/api/domains/${DOMAIN}`;
  stubFetch(
    Object.fromEntries(
      [
        `${base}/ai-visibility`,
        `${base}/ai-bots`,
        `${base}/search-console/summary`,
        '/api/search-console/connections',
        '/api/cloudflare/connections',
      ].map((path) => [path, reply]),
    ),
  );
  await render(panel);
};

afterEach(() => {
  cleanup();
  own.on = true;
});

describe('a feature without its key', () => {
  it.each(PANELS)('%s: a self-hosted copy says it and links to the guide', async (_, reply, el) => {
    await show(reply, el);
    expect(pageText()).toContain('Not configured.');
    expect([...document.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      KEYS_GUIDE,
    ]);
  });

  it.each(PANELS)('%s: the cloud does not name the guide', async (_, reply, el) => {
    own.on = false;
    await show(reply, el);
    expect(document.body.innerHTML).not.toContain(KEYS_GUIDE);
  });
});
