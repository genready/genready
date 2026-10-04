import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AgentStandardsCard } from './agent-standards-card';
import type { AgentStandardsResult, MarkdownCoverage } from '@shared/siteChecks';

const check = (coverage?: MarkdownCoverage): AgentStandardsResult => ({
  status: 'pass',
  detectedCount: 1,
  totalCount: 8,
  standards: [
    { key: 'mcpServerCard', label: 'MCP server card', detected: false, fix: 'Publish it.' },
    {
      key: 'markdownNegotiation',
      label: 'Markdown for agents',
      detected: true,
      fix: '12 of 23 pages do not send a markdown version.',
      coverage,
    },
  ],
});

const render = (c: AgentStandardsResult) =>
  renderToString(<AgentStandardsCard check={c} />).replace(/<!-- -->/g, '');

describe('AgentStandardsCard markdown coverage', () => {
  it('shows coverage, fix text and the failing pages with reasons', () => {
    const failing = Array.from({ length: 10 }, (_, i) => ({
      url: `https://x.com/p${i}`,
      reason: 'html_returned' as const,
    }));
    const html = render(
      check({
        checkedPages: 23,
        servedPages: 11,
        viaAlternatePages: 0,
        unknownPages: 0,
        failingPages: failing,
        failingPagesTotal: 12,
        varyMissingPages: ['https://x.com/v'],
        varyMissingTotal: 1,
        medianSavingsPct: 80,
      }),
    );
    expect(html).toContain('Served on 11 of 23 pages.');
    expect(html).toContain('12 of 23 pages do not send a markdown version.');
    expect(html).toContain('https://x.com/p0');
    expect(html).toContain('the server sends HTML');
    expect(html).toContain('and 2 more');
    expect(html).toContain('https://x.com/v');
  });

  it('renders old runs without coverage as before', () => {
    const html = render(check(undefined));
    expect(html).toContain('Markdown for agents');
    expect(html).not.toContain('Served on');
  });
});
