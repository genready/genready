import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { McpToolsCard, type McpTools } from './mcp-tools-card';

const TOOLS: McpTools = {
  days: 30,
  tools: [
    { tool: 'get_report', calls: 41, errors: 3, accounts: 6, medianMs: 180 },
    { tool: 'analyze_website', calls: 12, errors: 0, accounts: 4, medianMs: 21460 },
  ],
};

function render(data?: McpTools): string {
  const client = new QueryClient();
  if (data) client.setQueryData(['/api/admin/analytics/mcp-tools'], data);
  return renderToString(
    <QueryClientProvider client={client}>
      <McpToolsCard />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}

describe('McpToolsCard', () => {
  it('has one row for each tool with its numbers', () => {
    const cells = [...render(TOOLS).matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map(([, text]) => text);
    expect(cells).toEqual([
      ...['get_report', '41', '3', '6', '180 ms'],
      ...['analyze_website', '12', '0', '4', '21.5 s'],
    ]);
  });

  it('says that a refusal counts as an error', () => {
    expect(render(TOOLS)).toContain(
      'An error can be a refusal: a wrong ID, a missing scope or no credits.',
    );
  });

  it('says so when no agent called a tool', () => {
    const html = render({ days: 30, tools: [] });
    expect(html).toContain('No agent has called a tool in the last 30 days.');
    expect(html).not.toContain('<table');
  });

  it('does not say so while it loads', () => {
    expect(render()).toContain('Loading');
    expect(render()).not.toContain('No agent');
  });
});
