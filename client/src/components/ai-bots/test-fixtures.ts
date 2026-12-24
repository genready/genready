/** Data for the AI bot tests: the *.test.tsx files and e2e/ai-bots.spec.ts. */
import type { AiBotView, CloudflareConnectionView } from '@shared/aiBotTypes';
import type { Reply } from '../search-console/test-utils';

export const DOMAIN = '33333333-3333-4333-8333-333333333333';
export const VIEW = `/api/domains/${DOMAIN}/ai-bots`;
export const CONNECTIONS = '/api/cloudflare/connections';

export const cloudflareDisabled: Reply = {
  status: 404,
  body: {
    success: false,
    error: { code: 'CLOUDFLARE_DISABLED', message: 'The Cloudflare connection is turned off.' },
  },
};

/** The screen that the owner approved. */
export function botView(over: Partial<AiBotView> = {}): AiBotView {
  return {
    state: 'ok',
    accessLost: false,
    syncError: false,
    historyLoading: false,
    paused: false,
    outdated: false,
    estimated: false,
    range: { start: '2026-11-25', end: '2026-12-22' },
    warnings: [
      { bot: 'Claude-SearchBot', visits: 610, status: 403, by: 'cloudflare', estimated: true },
    ],
    groups: [
      {
        group: 'answers',
        bots: [
          { bot: 'ChatGPT-User', read: 90, refused: 0, refusedBy: null, errors: 0, block: 'none' },
          {
            bot: 'Claude-User',
            read: 20,
            refused: 3,
            refusedBy: 'server',
            errors: 0,
            block: 'none',
          },
        ],
      },
      {
        group: 'search',
        bots: [
          {
            bot: 'OAI-SearchBot',
            read: 1190,
            refused: 0,
            refusedBy: null,
            errors: 0,
            block: 'none',
          },
          {
            bot: 'Claude-SearchBot',
            read: 0,
            refused: 2400,
            refusedBy: 'cloudflare',
            errors: 0,
            block: 'none',
          },
        ],
      },
      {
        group: 'training',
        bots: [
          { bot: 'CCBot', read: 510, refused: 0, refusedBy: null, errors: 0, block: 'none' },
          { bot: 'ClaudeBot', read: 4, refused: 0, refusedBy: null, errors: 0, block: 'robots' },
        ],
      },
    ],
    pages: [
      {
        url: 'https://example.com/submit-ai-tool',
        visits: 40,
        bots: ['ChatGPT-User'],
        problem: { kind: 'issues', count: 4 },
        reportId: 'r1',
      },
      {
        url: 'https://example.com/pricing',
        visits: 25,
        bots: ['ChatGPT-User'],
        problem: { kind: 'issues', count: 1 },
      },
      {
        url: 'https://example.com/old-guide',
        visits: 18,
        bots: ['Claude-User', 'OAI-SearchBot', 'Claude-SearchBot'],
        problem: { kind: 'status', status: 404 },
      },
      {
        url: 'https://example.com/ai-tools/swimm',
        visits: 10,
        bots: ['ChatGPT-User'],
        problem: { kind: 'not_scanned' },
      },
      {
        url: 'https://example.com/ai-tools/other',
        visits: 8,
        bots: ['ChatGPT-User'],
        problem: { kind: 'not_scanned' },
      },
    ],
    unconfirmed: 120,
    ...over,
  };
}

/** Every state but 'ok' has no numbers. */
export const emptyBotView = (over: Partial<AiBotView>): AiBotView =>
  botView({ range: null, warnings: [], groups: [], pages: [], unconfirmed: 0, ...over });

export const connection = (
  over: Partial<CloudflareConnectionView> = {},
): CloudflareConnectionView => ({
  id: '11111111-1111-4111-8111-111111111111',
  label: 'Acme Agency',
  status: 'active',
  zones: [
    { name: 'example.com', domainIds: [DOMAIN] },
    { name: 'unused.org', domainIds: [] },
  ],
  ...over,
});
