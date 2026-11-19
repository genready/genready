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
  // The PDF cover once said "Needs Work" where the web report said "Pass".
  // Both read the same 85/50 bands now (shared/scoreBands.ts).
  it('uses the same verdict words as the web report', () => {
    expect(cover(85)).toContain('Pass');
    expect(cover(84)).toContain('Fair');
    expect(cover(84)).not.toContain('Needs Work');
    expect(cover(50)).toContain('Fair');
    expect(cover(49)).toContain('Fail');
  });

  // 84.6 prints as "85" and "Pass", so the ring must be green, not amber.
  it('colours the score by the rounded number, like the verdict', () => {
    expect(cover(84.6)).toContain('Pass');
    expect(cover(84.6)).toContain('#10b981');
    expect(cover(84.6)).toContain('>85</div>');
    expect(cover(84.6)).not.toContain('84.6');
    expect(cover(84.4)).toContain('#f59e0b');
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
