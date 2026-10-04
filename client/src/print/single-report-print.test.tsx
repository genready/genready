import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { PrintBrandingProvider, parsePrintBranding } from './branding-context';
import { PrintCover } from './blocks/PrintCover';
import { CollapsibleMetric } from '@/components/ui/collapsible-metric';
import { PrintModeProvider } from '@/components/ui/print-mode';

const cover = (score: number) =>
  renderToString(
    <PrintBrandingProvider branding={parsePrintBranding('')}>
      <PrintCover url="https://en.wikipedia.org/wiki/Robots.txt" jobId="x" score={score} />
    </PrintBrandingProvider>,
  );

describe('PDF cover verdict', () => {
  // The web report says 84 is "Pass"; the PDF cover said "Needs Work".
  it('uses the same verdict words as the web report', () => {
    expect(cover(84)).toContain('Pass');
    expect(cover(84)).not.toContain('Needs Work');
    expect(cover(65)).toContain('Fair');
    expect(cover(30)).toContain('Fail');
  });
});

describe('collapsible rows in a PDF', () => {
  const row = (print: boolean) => {
    const node = (
      <CollapsibleMetric status="fail" name="Site Map" rawValue="Not found">
        <p>Create and submit an XML sitemap.</p>
      </CollapsibleMetric>
    );
    return renderToString(print ? <PrintModeProvider>{node}</PrintModeProvider> : node);
  };

  it('prints every row open, so what was found and how to fix it are on paper', () => {
    expect(row(true)).not.toContain('max-height:0px');
  });

  it('prints no chevron, which does nothing on paper', () => {
    expect(row(true)).not.toContain('lucide-chevron-down');
  });

  it('stays collapsed on screen', () => {
    expect(row(false)).toContain('max-height:0px');
  });
});
