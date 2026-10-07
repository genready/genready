import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { formatElapsed, SiteDiscoveryProgress } from './site-discovery-progress';

describe('formatElapsed', () => {
  it('shows seconds under a minute', () => {
    expect(formatElapsed(0)).toBe('0 s');
    expect(formatElapsed(42_400)).toBe('42 s');
  });

  it('shows minutes and seconds from one minute on', () => {
    expect(formatElapsed(60_000)).toBe('1 min 0 s');
    expect(formatElapsed(185_000)).toBe('3 min 5 s');
  });

  it('never shows a negative time when the clocks disagree', () => {
    expect(formatElapsed(-5_000)).toBe('0 s');
  });
});

describe('SiteDiscoveryProgress', () => {
  const startedAt = '2026-10-07T17:56:59.000Z';
  const at = (seconds: number) => Date.parse(startedAt) + seconds * 1000;

  it('shows how long the scan has run and how long it can take', () => {
    const html = renderToString(<SiteDiscoveryProgress startedAt={startedAt} now={at(72)} />);
    expect(html).toContain('Finding the pages on your site');
    expect(html).toContain('1 min 12 s');
    expect(html).toContain('Large sites can take up to 3 minutes');
    expect(html).toContain('You can leave this page');
  });

  it('tells the user the scan still runs after the usual time', () => {
    const html = renderToString(<SiteDiscoveryProgress startedAt={startedAt} now={at(200)} />);
    expect(html).toContain('This site takes longer than usual');
  });
});
