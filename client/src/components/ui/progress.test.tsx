import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Progress } from './progress';

describe('Progress', () => {
  // Radix reads the value from Root. The Indicator alone draws the bar but
  // leaves screen readers with an indeterminate progressbar and no number.
  it('exposes its value to assistive technology', () => {
    const html = renderToString(<Progress value={40} aria-label="Scans used today" />);

    expect(html).toContain('aria-valuenow="40"');
    expect(html).toContain('data-state="loading"');
    expect(html).toContain('aria-label="Scans used today"');
  });
});
