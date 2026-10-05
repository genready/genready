import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { AgentReadiness, type AgentReadinessData } from './agent-readiness';
import type { MarkdownForAgentsDetails } from '@shared/agentReadiness';

vi.mock('@/components/ui/learn-more-button', () => ({
  LearnMore: ({ metricKey }: { metricKey: string }) => <span data-help={metricKey} />,
}));

const off = { status: 'not_detected' as const, message: '' };
const details = (over: Partial<MarkdownForAgentsDetails>): MarkdownForAgentsDetails => ({
  source: 'negotiation',
  reason: null,
  warnings: [],
  requestAccept: 'text/markdown, text/html;q=0.9, */*;q=0.8',
  status: 200,
  contentType: 'text/markdown; charset=utf-8',
  vary: 'Accept',
  alternateUrl: null,
  htmlBytes: 84 * 1024,
  markdownBytes: 9 * 1024,
  markdownBytesCapped: false,
  savingsPct: 89,
  markdownTokens: null,
  originalTokens: null,
  preview: '# Pricing',
  ...over,
});

const data = (md: AgentReadinessData['markdownNegotiation']): AgentReadinessData => ({
  mcpServerCard: off,
  a2aAgentCard: off,
  webmcp: off,
  nlweb: off,
  markdownNegotiation: md,
  agentSkillsIndex: off,
  ucp: off,
  x402: off,
  detectedCount: md.status === 'detected' ? 1 : 0,
  bonusPoints: md.status === 'detected' ? 1 : 0,
  summary: '',
});

const render = (md: AgentReadinessData['markdownNegotiation']) =>
  renderToString(
    <Router ssrPath="/report/r1">
      <AgentReadiness data={data(md)} pageUrl="https://example.com/pricing" />
    </Router>,
  ).replace(/<!-- -->/g, '');

/** Only the Markdown for agents row: the other seven rows have their own "How to improve". */
const mdRow = (html: string) => {
  const start = html.indexOf('Markdown for agents');
  return html.slice(start, html.indexOf('Agent Skills', start));
};

describe('Markdown for agents row', () => {
  it('shows the row value, savings and the request we sent', () => {
    const html = render({ status: 'detected', message: 'm', details: { ...details({}) } });
    expect(html).toContain('Markdown for agents');
    expect(html).toContain('Served as markdown');
    expect(html).toContain('Show what we checked');
    expect(html).toContain('89% smaller');
    expect(html).toContain('GET https://example.com/pricing');
    expect(html).toContain('curl -sS -D -');
  });

  it('shows the Vary note and fix steps on a detected row with a warning', () => {
    const html = render({
      status: 'detected',
      message: 'm',
      details: { ...details({ vary: null, warnings: ['vary_missing'] }) },
    });
    expect(html).toContain('Vary header missing');
    expect(mdRow(html)).toContain('How to improve');
    expect(html).toContain('Add Vary: Accept to the markdown response.');
  });

  it('shows no fix steps on a clean pass', () => {
    const html = render({ status: 'detected', message: 'm', details: { ...details({}) } });
    expect(mdRow(html)).not.toContain('How to improve');
  });

  it('escapes the preview', () => {
    const html = render({
      status: 'not_detected',
      message: 'm',
      details: {
        ...details({
          source: null,
          reason: 'html_labelled_markdown',
          preview: '<script>alert(1)</script>',
        }),
      },
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('uses the STE message for the reason and links the setup guide', () => {
    const html = render({
      status: 'not_detected',
      message: 'old server text',
      details: {
        ...details({
          source: null,
          reason: 'html_returned',
          contentType: 'text/html',
          preview: null,
        }),
      },
    });
    expect(html).toContain('Not served');
    expect(html).toContain('Your server sent HTML.');
    expect(html).toContain('href="/help/markdown-content-negotiation#platform-guides"');
  });

  it('links a detected row with a Vary warning to its row in the results table', () => {
    const html = render({
      status: 'detected',
      message: 'm',
      details: { ...details({ vary: null, warnings: ['vary_missing'] }) },
    });
    expect(html).toContain('href="/help/markdown-content-negotiation#reason-vary-missing"');
    expect(html).toContain('Read what this result means');
  });

  it('renders an old report without details with its own message and the setup steps', () => {
    const html = render({ status: 'not_detected', message: 'Server does not offer Markdown.' });
    expect(html).toContain('Not served');
    expect(html).toContain('Server does not offer Markdown.');
    expect(html).not.toContain('Show what we checked');
    expect(html).toContain('Find your platform in the setup guide.');
  });

  it('says when the markdown is not smaller', () => {
    const html = render({
      status: 'detected',
      message: 'm',
      details: { ...details({ savingsPct: -5 }) },
    });
    expect(html).toContain('The markdown version is not smaller than the HTML.');
  });

  it('single-quotes the URL in the copy-paste curl command', () => {
    const html = render({
      status: 'detected',
      message: 'm',
      details: {
        ...details({ source: 'alternate', alternateUrl: "https://x.com/a;touch /tmp/p'$(id)" }),
      },
    });
    const curl = /curl -sS[^<]*/.exec(html)?.[0] ?? '';
    // renderToString escapes ' as &#x27;
    expect(curl).toContain(
      '-H &quot;Accept: text/markdown, text/html;q=0.9, */*;q=0.8&quot; &#x27;https://x.com/a;touch /tmp/p&#x27;\\&#x27;&#x27;$(id)&#x27; | head -n 30',
    );
    expect(curl).not.toContain('&quot; https://x.com/a;touch');
  });
});

describe('AI usage preferences row', () => {
  const withPrefs = (prefs: AgentReadinessData['aiUsagePreferences']) =>
    renderToString(
      <Router ssrPath="/report/r1">
        <AgentReadiness
          data={{ ...data(off), aiUsagePreferences: prefs }}
          pageUrl="https://example.com/"
        />
      </Router>,
    ).replace(/<!-- -->/g, '');

  it('shows Not checked for a report from before the check', () => {
    expect(withPrefs(undefined)).toContain('Not checked');
  });

  it('shows the line to add when nothing is declared', () => {
    const html = withPrefs({
      status: 'not_detected',
      message: 'No preferences.',
      details: { issues: [{ code: 'missing', severity: 'warn' }] },
    });
    expect(html).toContain('Content-Signal: search=yes, ai-input=yes, ai-train=no');
  });

  it('lists problems in the robots.txt', () => {
    const html = withPrefs({
      status: 'detected',
      message: 'Declared.',
      details: { issues: [{ code: 'between_agents', severity: 'error', line: 2 }] },
    });
    expect(html).toContain('Problems in robots.txt');
    expect(html).toContain('Line 2 of robots.txt');
  });
});
