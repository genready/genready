/**
 * The example site of the public page /ai-bot-visits. All numbers are made up, and the page says
 * so next to them. The real case of our own site is REAL_CASE in content.ts.
 */
import type { AiBotLine, AiBotView, AiBotWarning } from '@shared/aiBotTypes';
import { EXAMPLE_LABEL } from '@/components/public/example-label';

const line = (bot: string, read: number, over: Partial<AiBotLine> = {}): AiBotLine => ({
  bot,
  read,
  refused: 0,
  refusedBy: null,
  errors: 0,
  block: 'none',
  ...over,
});

interface Example {
  label: string;
  warning: AiBotWarning;
  groups: AiBotView['groups'];
  pages: AiBotView['pages'];
  unconfirmed: number;
}

export const EXAMPLE: Example = {
  label: EXAMPLE_LABEL,
  warning: {
    bot: 'Claude-SearchBot',
    visits: 146,
    status: 403,
    by: 'cloudflare',
    estimated: false,
  },
  groups: [
    {
      group: 'answers',
      bots: [line('ChatGPT-User', 312), line('Claude-User', 48), line('Perplexity-User', 27)],
    },
    {
      group: 'search',
      bots: [
        line('OAI-SearchBot', 655),
        line('Claude-SearchBot', 0, { refused: 583, refusedBy: 'cloudflare' }),
        line('PerplexityBot', 204),
        line('Applebot', 96),
      ],
    },
    {
      group: 'training',
      bots: [line('GPTBot', 418), line('ClaudeBot', 0, { block: 'robots' }), line('CCBot', 73)],
    },
    { group: 'engines', bots: [line('Googlebot', 1320), line('bingbot', 540)] },
  ],
  pages: [
    {
      url: 'https://example.com/services',
      visits: 64,
      bots: ['ChatGPT-User', 'OAI-SearchBot'],
      problem: { kind: 'issues', count: 3 },
    },
    {
      url: 'https://example.com/pricing',
      visits: 41,
      bots: ['ChatGPT-User', 'PerplexityBot'],
      problem: { kind: 'issues', count: 1 },
    },
    {
      url: 'https://example.com/blog/old-price-list',
      visits: 22,
      bots: ['OAI-SearchBot'],
      problem: { kind: 'status', status: 404 },
    },
    {
      url: 'https://example.com/case-studies',
      visits: 19,
      bots: ['Claude-User'],
      problem: { kind: 'not_scanned' },
    },
  ],
  unconfirmed: 57,
};
