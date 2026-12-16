// @vitest-environment jsdom
import { cloneElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiVisibilityOverview } from '@shared/aiVisibilityTypes';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  requestedPaths,
  stubFetch,
} from '../search-console/test-utils';
import { apiFailure, BASE, DOMAIN, overview, week } from './test-fixtures';

// jsdom has no layout, so ResponsiveContainer measures 0 and draws nothing.
vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 800, height: 240 } as never),
}));

const { VisibilityChart } = await import('./visibility-chart');

const fix = (date: string, count = 1) => ({
  date,
  fixes: Array.from({ length: count }, (_, i) => ({
    findingId: `${date}-${i}`,
    ruleId: 'x.y',
    primaryUrl: null,
  })),
});
const series = [week('2026-11-02'), week('2026-11-09'), week('2026-11-16')];

async function show(over: Partial<AiVisibilityOverview>) {
  const mock = stubFetch({ [BASE]: ok(overview({ series, ...over })) });
  await render(<VisibilityChart domainId={DOMAIN} />);
  return mock;
}
const lines = (testClass: string) => document.querySelectorAll(`.${testClass} line`);

afterEach(cleanup);

describe('VisibilityChart', () => {
  it('chart draws one marker for each fix day and each prompt change', async () => {
    // 2026-11-20 is after the last Monday: the axis must reach it.
    await show({
      markers: [fix('2026-11-05', 2), fix('2026-11-20')],
      promptChanges: ['2026-11-10'],
    });
    expect(lines('aiv-fix')).toHaveLength(2);
    expect(lines('aiv-prompts')).toHaveLength(1);
    const dash = (c: string) => lines(c)[0].getAttribute('stroke-dasharray');
    expect(dash('aiv-fix')).not.toBe(dash('aiv-prompts'));
  });

  it('draws the 2 lines and the band from low to high', async () => {
    await show({});
    expect(document.querySelectorAll('.recharts-line-curve')).toHaveLength(2);
    expect(document.querySelectorAll('.recharts-area-area')).toHaveLength(1);
  });

  it('a week without data is a gap, not a line over it', async () => {
    await show({ series: [...series, week('2026-11-30'), week('2026-12-07')] });
    const d = document.querySelector('.recharts-line-curve')?.getAttribute('d') ?? '';
    expect(d.match(/M/g)).toHaveLength(2);
  });

  it('one week alone shows its range as a bar', async () => {
    await show({ series: [week('2026-11-02')] });
    expect(lines('aiv-range')).toHaveLength(1);
    expect(document.querySelectorAll('.recharts-area')).toHaveLength(0);
  });

  it('has a text alternative: a summary and a table with every week and event', async () => {
    await show({
      markers: [fix('2026-11-05', 2)],
      promptChanges: ['2026-11-10'],
      series: [
        ...series.slice(0, 2),
        week('2026-11-16', { mentionedPct: null, lowPct: null, highPct: null }),
      ],
    });
    const label = document.querySelector('[role="img"]')?.getAttribute('aria-label');
    expect(label).toContain('3 weeks');
    expect(document.querySelectorAll('table tbody tr')).toHaveLength(3);
    const text = document.querySelector('table')?.textContent;
    expect(text).toContain('28-40%');
    expect(pageText()).toContain('5 Nov 2026: 2 fixes verified');
    expect(pageText()).toContain('10 Nov 2026: prompts changed');
  });

  it('loads another range on request and says when it has no answers', async () => {
    const mock = await show({});
    stubFetch({ [BASE]: ok(overview({ series: [] })) });
    await click(buttonByName('6 months'));
    expect(buttonByName('6 months')?.getAttribute('aria-pressed')).toBe('true');
    expect(pageText()).toContain('No answers in this range.');
    expect(requestedPaths(mock)).toEqual([`${BASE}?range=12w`]);
  });

  it('a range that fails keeps the range buttons and offers a retry', async () => {
    await show({});
    stubFetch({ [BASE]: apiFailure(503, 'SERVICE_UNAVAILABLE') });
    await click(buttonByName('All'));
    expect(pageText()).toContain('Could not load AI visibility.');
    expect(buttonByName('Try again')).toBeDefined();
    expect(buttonByName('12 weeks')).toBeDefined();
  });
});
