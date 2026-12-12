// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cloneElement, type ReactElement } from 'react';
import type { SearchConsoleDaily, SeriesRow } from '@shared/searchConsoleTypes';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  planRequired,
  render,
  requestedPaths,
  stubFetch,
} from './test-utils';

// jsdom has no layout, so ResponsiveContainer measures 0 and draws nothing.
vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 800, height: 280 } as never),
}));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: { plan: 'pro' }, isAdmin: false }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const { AiTrendChart } = await import('./ai-trend-chart');

const DOMAIN = '33333333-3333-4333-8333-333333333333';
const DAILY = `/api/domains/${DOMAIN}/search-console/daily`;

function days(n: number): SeriesRow[] {
  return Array.from({ length: n }, (_, i) => ({
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
    aiClicks: 2,
    aiImpressions: 40,
    webClicks: 10,
  }));
}

const withMarkers: SearchConsoleDaily = {
  status: 'ok',
  series: days(28),
  markers: [
    {
      date: '2026-11-05',
      fixes: [
        { findingId: 'f1', ruleId: 'content.entities.thin', primaryUrl: 'https://example.com/a' },
        { findingId: 'f2', ruleId: 'content.entities.thin', primaryUrl: 'https://example.com/b' },
      ],
    },
    { date: '2026-11-20', fixes: [{ findingId: 'f3', ruleId: 'x.y', primaryUrl: null }] },
  ],
};

afterEach(cleanup);

describe('AiTrendChart', () => {
  it('draws one reference line per marker day', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok(withMarkers) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    expect(document.querySelectorAll('.recharts-reference-line')).toHaveLength(2);
    expect(document.querySelectorAll('[data-testid="gsc-marker"]')).toHaveLength(2);
  });

  it('gives the chart an accessible summary with the range totals', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok(withMarkers) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    const label = document.querySelector('[role="img"]')?.getAttribute('aria-label');
    expect(label).toBe(
      'Last 28 days: 1,120 Google AI impressions, 56 AI clicks, 280 web clicks. Fixes verified on 2 days.',
    );
  });

  it('does not count days without AI data as 0 in the summary', async () => {
    const series = days(4).map((r, i) =>
      i < 2 ? { ...r, aiClicks: null, aiImpressions: null } : r,
    );
    stubFetch({ [`${DAILY}?range=28d`]: ok({ status: 'ok', series, markers: [] }) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    const label = document.querySelector('[role="img"]')?.getAttribute('aria-label');
    expect(label).toBe(
      'Last 28 days: 80 Google AI impressions, 4 AI clicks, 40 web clicks. No AI data for 2 days.',
    );
  });

  it('draws a gap, not a line to 0, on days without AI data', async () => {
    const series = days(5).map((r, i) =>
      i === 2 ? { ...r, aiClicks: null, aiImpressions: null } : r,
    );
    stubFetch({ [`${DAILY}?range=28d`]: ok({ status: 'ok', series, markers: [] }) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    const paths = [...document.querySelectorAll('.recharts-line-curve')].map(
      (p) => p.getAttribute('d') ?? '',
    );
    const moves = (d: string) => (d.match(/M/g) ?? []).length;
    // AI impressions, web clicks, AI clicks (draw order): the two AI lines break in two.
    expect(paths.map(moves)).toEqual([2, 1, 2]);
  });

  it('uses the Search Console colors and straight lines', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok(withMarkers) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    const curves = [...document.querySelectorAll('.recharts-line-curve')];
    // AI impressions purple, web clicks teal, AI clicks blue (drawn last, on top), as in Search Console.
    expect(curves.map((p) => p.getAttribute('stroke'))).toEqual(['#5e35b1', '#00796b', '#1a73e8']);
    // Straight segments between days: a smooth curve would show values that do not exist.
    for (const p of curves) expect(p.getAttribute('d')).not.toMatch(/C/);
    const marker = document.querySelector('.recharts-reference-line line');
    expect(marker?.getAttribute('stroke')).toBe('#e8710a');
  });

  it('shows one pressed metric card per line, with the range total', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok(withMarkers) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    const cards = [...document.querySelectorAll('[data-testid="gsc-metric"]')];
    expect(cards.map((c) => c.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'AI clicks 56',
      'Web clicks 280',
      'AI impressions 1,120',
    ]);
    for (const c of cards) expect(c.getAttribute('aria-pressed')).toBe('true');
  });

  it('hides a line and its axis when its card is clicked, and shows it again', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok(withMarkers) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    const strokes = () =>
      [...document.querySelectorAll('.recharts-line-curve')].map((p) => p.getAttribute('stroke'));
    // Only the right axis has purple tick labels.
    const rightAxis = () => document.querySelector('.recharts-yAxis text[fill="#5e35b1"]');

    await click(buttonByName(/^AI impressions/));
    expect(buttonByName(/^AI impressions/)?.getAttribute('aria-pressed')).toBe('false');
    expect(strokes()).toEqual(['#00796b', '#1a73e8']);
    expect(rightAxis()).toBeNull();

    await click(buttonByName(/^AI impressions/));
    expect(strokes()).toEqual(['#5e35b1', '#00796b', '#1a73e8']);
  });

  it('keeps the last shown line: its card cannot be turned off', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok(withMarkers) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    await click(buttonByName(/^AI impressions/));
    await click(buttonByName(/^Web clicks/));
    const last = buttonByName(/^AI clicks/);
    expect(last?.disabled).toBe(true);
    expect(document.querySelectorAll('.recharts-line-curve')).toHaveLength(1);
  });

  it('notes when the AI numbers cover the whole property', async () => {
    stubFetch({
      [`${DAILY}?range=28d`]: ok({
        ...withMarkers,
        property: 'sc-domain:example.com',
        aiScopeWholeProperty: true,
      }),
    });
    await render(<AiTrendChart domainId={DOMAIN} />);
    expect(pageText()).toContain('AI numbers cover the whole property sc-domain:example.com.');
  });

  it('has no whole-property note otherwise', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok(withMarkers) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    expect(pageText()).not.toContain('cover the whole property');
  });

  it('exposes the pressed range and loads the range that is chosen', async () => {
    const fetchMock = stubFetch({
      [`${DAILY}?range=28d`]: ok(withMarkers),
      [`${DAILY}?range=3m`]: ok({ status: 'ok', series: days(28), markers: [] }),
    });
    await render(<AiTrendChart domainId={DOMAIN} />);
    expect(buttonByName('28 days')?.getAttribute('aria-pressed')).toBe('true');
    expect(buttonByName('3 months')?.getAttribute('aria-pressed')).toBe('false');

    await click(buttonByName('3 months'));
    expect(requestedPaths(fetchMock)).toContain(`${DAILY}?range=3m`);
    expect(buttonByName('3 months')?.getAttribute('aria-pressed')).toBe('true');
    expect(buttonByName('16 months')).toBeDefined();
  });

  it('opens the before and after of the fixes of a marker day', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok(withMarkers) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    await click(document.querySelector('[data-testid="gsc-marker"]') ?? undefined);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(pageText()).toContain('Fixes verified on 5 Nov 2026');
  });

  it('says No data yet for an empty series', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok({ status: 'ok', series: [], markers: [] }) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    expect(pageText()).toContain('No data yet.');
  });

  it('says when the series could not be loaded', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: ok({ status: 'error', series: [], markers: [] }) });
    await render(<AiTrendChart domainId={DOMAIN} />);
    expect(pageText()).toContain('Could not load Google data. Try again later.');
  });

  it('shows the upgrade card on PLAN_REQUIRED', async () => {
    stubFetch({ [`${DAILY}?range=28d`]: planRequired });
    await render(<AiTrendChart domainId={DOMAIN} />);
    expect(document.querySelector('[data-testid="gsc-upgrade"]')).not.toBeNull();
  });
});
