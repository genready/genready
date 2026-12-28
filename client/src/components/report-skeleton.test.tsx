import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { readClientFile } from '@/source-scan';
import { ReportSkeletonHeader } from './report-skeleton';

/** The classes of the logo link and of the box around it: they decide where the logo is. */
const LOGO_LINK = 'flex items-center gap-3';
const BOX = 'mx-auto max-w-page px-4 sm:px-6 lg:px-8';

describe('the header of the report placeholder', () => {
  it('has one logo with the name, in the place of the logo of the real header', () => {
    const html = renderToString(<ReportSkeletonHeader />);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toContain('GenReady</span>');
    expect(html).toContain(LOGO_LINK);
    expect(html).toContain(BOX);

    const header = readClientFile('components/header.tsx');
    expect(header).toContain(LOGO_LINK);
    expect(header).toContain(BOX);
  });
});
