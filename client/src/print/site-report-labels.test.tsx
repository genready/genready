import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { PrintBrandingProvider, parsePrintBranding } from './branding-context';
import { PrintRankedPages } from './blocks/PrintRankedPages';
import { PrintFixPlan } from './blocks/PrintFixPlan';
import { PrintCover } from './blocks/PrintCover';
import { pageTypeLabel } from '@shared/siteGrades';

const wrap = (node: React.ReactNode) =>
  renderToString(
    <PrintBrandingProvider branding={parsePrintBranding('')}>{node}</PrintBrandingProvider>,
  ).replace(/<!-- -->/g, '');

describe('pageTypeLabel', () => {
  it('turns stored keys into words', () => {
    expect(pageTypeLabel('blog_post')).toBe('Blog post');
    expect(pageTypeLabel('other')).toBe('Other');
    expect(pageTypeLabel('homepage')).toBe('Homepage');
  });
});

describe('Site Health PDF labels', () => {
  it('shows page types as words, not stored keys', () => {
    const html = wrap(
      <PrintRankedPages
        pages={[
          {
            url: 'https://hdrobots.com/best-ai-meeting-assistants-in-2026',
            pageType: 'blog_post',
            score: 83,
            primaryIssue: 'x',
          },
        ]}
        total={1}
      />,
    );
    expect(html).toContain('Blog post');
    expect(html).not.toContain('blog_post');
  });

  it('lets long URLs break only after a slash or hyphen', () => {
    const html = wrap(
      <PrintRankedPages
        pages={[
          {
            url: 'https://hdrobots.com/best-ai-meeting-assistants-in-2026',
            pageType: 'blog_post',
            score: 83,
            primaryIssue: 'x',
          },
        ]}
        total={1}
      />,
    );
    expect(html).not.toContain('break-all');
    expect(html).toContain('/best-<wbr/>ai-<wbr/>meeting-');
  });

  it('says "Site-wide" instead of 0 pages for a site check', () => {
    const html = wrap(
      <PrintFixPlan
        actions={[
          {
            id: 'check-llms',
            title: 'Add an llms.txt file',
            impactTier: 'high',
            affectedPageCount: 0,
            siteWide: true,
            fix: 'Publish /llms.txt.',
          },
        ]}
      />,
    );
    expect(html).toContain('Site-wide');
  });

  it('titles the site PDF cover as a Site Health Report', () => {
    const html = wrap(
      <PrintCover
        url="https://hdrobots.com"
        jobId="x"
        score={84}
        createdAt="2026-10-03T00:00:00Z"
        title="Site Health Report"
      />,
    );
    expect(html).toContain('Site Health Report');
    expect(html).not.toContain('AI Readiness Report');
  });
});

describe('Site Health PDF follow-ups', () => {
  it('capitalises the catch-all section in path grouping too', async () => {
    const { sectionLabel } = await import('@shared/siteGrades');
    expect(sectionLabel('other', 'path')).toBe('Other');
    expect(sectionLabel('/blog', 'path')).toBe('/blog');
  });

  it('keeps "Site-wide" on one line in the narrow pages column', () => {
    const html = wrap(
      <PrintFixPlan
        actions={[
          {
            id: 'a',
            title: 'Adopt MCP server card',
            impactTier: 'low',
            affectedPageCount: 0,
            siteWide: true,
            fix: 'x',
          },
        ]}
      />,
    );
    expect(html).toMatch(/white-space:nowrap[^>]*>Site-wide|>Site-wide/);
    expect(html).toContain('white-space:nowrap');
  });
});
