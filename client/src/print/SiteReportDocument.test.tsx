/**
 * Block-level tests for the Site Health Report print document.
 *
 * Prop shapes here differ from the task-11 brief's guesses in three places -
 * see task-11-report.md for the source lines that settled each one:
 *   - PrintFixPlan actions: `impactTier` (not `impact`), `affectedPageCount`
 *     (not `affectedPages`), `fix` (not `instructions`) - real fields on
 *     server/services/fixPlanService.ts's FixPlanAction.
 *   - PrintRankedPages pages: unchanged from the brief (url, pageType, score,
 *     primaryIssue) - this is the block's own prop contract; the document
 *     derives `primaryIssue` since no such field exists on the real page row.
 *   - Everything else (PrintScoreCard, PrintSectionScores, PrintSiteChecks)
 *     matches the brief's pinned signatures.
 */
import { describe, it, expect } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { PrintBrandingProvider, parsePrintBranding } from './branding-context';
import { PrintScoreCard } from './blocks/PrintScoreCard';
import { PrintSectionScores } from './blocks/PrintSectionScores';
import { PrintSiteChecks } from './blocks/PrintSiteChecks';
import { PrintFixPlan } from './blocks/PrintFixPlan';
import { PrintRankedPages } from './blocks/PrintRankedPages';

const sections = [
  { id: 'blog', label: '/blog', score: 64, pageCount: 12 },
  { id: 'docs', label: '/docs', score: 81, pageCount: 7 },
];
const actions = [
  {
    id: 'a1',
    title: 'Add llms.txt',
    impactTier: 'high' as const,
    affectedPageCount: 18,
    fix: 'Publish /llms.txt listing your primary pages.',
  },
];
const pages = [
  {
    url: 'https://example.com/blog/a',
    pageType: 'blog_post',
    score: 41,
    primaryIssue: 'Thin content',
  },
];

function wrap(search: string, node: ReactNode) {
  return renderToString(
    <PrintBrandingProvider branding={parsePrintBranding(search)}>{node}</PrintBrandingProvider>,
  );
}

const WL = '?wl=1&brand=Acme%20Digital&color=%231d4ed8';

describe('site report blocks: white-label variant', () => {
  it('never mentions GenReady in any block', () => {
    const html = [
      wrap(WL, <PrintScoreCard score={72} verdict="Readable, not citable." delta={4} />),
      wrap(WL, <PrintSectionScores sections={sections} />),
      wrap(WL, <PrintSiteChecks checks={null} />),
      wrap(WL, <PrintFixPlan actions={actions} />),
      wrap(WL, <PrintRankedPages pages={pages} total={1} />),
    ].join('');
    expect(html).not.toMatch(/genready/i);
  });

  it('renders the same content as the GenReady variant', () => {
    const wl = wrap(WL, <PrintFixPlan actions={actions} />);
    const std = wrap('', <PrintFixPlan actions={actions} />);
    for (const text of ['Add llms.txt', 'High', '18']) {
      expect(wl).toContain(text);
      expect(std).toContain(text);
    }
  });

  it('applies the brand accent', () => {
    expect(wrap(WL, <PrintSectionScores sections={sections} />)).toContain('#1d4ed8');
  });
});

describe('site report blocks: empty and first-run states', () => {
  it('says so rather than rendering a blank fix plan', () => {
    expect(wrap('', <PrintFixPlan actions={[]} />)).toMatch(/no outstanding actions/i);
  });

  it('labels a first run instead of showing a zero delta', () => {
    const html = wrap('', <PrintScoreCard score={72} verdict="v" delta={null} />);
    expect(html).toMatch(/first run/i);
    expect(html).not.toContain('+0');
  });

  it('explains a run that predates site checks', () => {
    expect(wrap('', <PrintSiteChecks checks={null} />)).toMatch(/not available for this run/i);
  });

  it('caps the ranked pages table at 50 rows and names the total', () => {
    const many = Array.from({ length: 120 }, (_, i) => ({
      url: `https://example.com/p${i}`,
      pageType: 'other',
      score: i,
      primaryIssue: 'Thin content',
    }));
    const html = wrap('', <PrintRankedPages pages={many} total={120} />);
    expect(html).toContain('/p0');
    expect(html).not.toContain('/p60');
    expect(html).toContain('120');
  });
});

describe('scores, not grades', () => {
  // The report states numbers and lets the reader judge them. A letter grade
  // compresses that into a verdict the score already carries, so neither the
  // summary ring nor the section table shows one.
  it('shows the score out of 100 in the summary ring, with no letter grade', () => {
    const html = wrap('', <PrintScoreCard score={72} verdict="Readable, not citable." delta={4} />);
    expect(html).toContain('72');
    expect(html).toContain('/ 100');
    // A/B/C/D/F as a standalone element, which is how a grade would render.
    expect(html).not.toMatch(/>\s*[ABCDF][+-]?\s*</);
  });

  it('heads the section table "Section scores" and gives it no Grade column', () => {
    const html = wrap('', <PrintSectionScores sections={sections} />);
    expect(html).toContain('Section scores');
    expect(html).not.toContain('Section grades');
    expect(html).not.toContain('Grade');
    expect(html).toContain('Avg. score');
    expect(html).toContain('/blog');
    expect(html).toContain('64');
  });

  it('keeps the section table on the summary page rather than breaking to its own', () => {
    // The merge is what puts it there: a print-section-break would start a new
    // page and undo it.
    const html = wrap('', <PrintSectionScores sections={sections} />);
    expect(html).not.toContain('print-section-break');
    expect(html).toContain('print-avoid-break');
  });

  it('says so when no section had enough pages, without mentioning grading', () => {
    const html = wrap('', <PrintSectionScores sections={[]} />);
    expect(html).toMatch(/score separately/i);
    expect(html).not.toMatch(/grade/i);
  });
});

describe('pages without a result', () => {
  it('says how many there are below the score, only when there are some', () => {
    const card = (failedPages: number) =>
      wrap('', <PrintScoreCard score={80} verdict="v" delta={null} failedPages={failedPages} />);
    expect(card(1)).toContain('1 page could not be scanned.');
    expect(card(3)).toContain('3 pages could not be scanned.');
    expect(card(0)).not.toContain('could not be scanned');
  });
});
