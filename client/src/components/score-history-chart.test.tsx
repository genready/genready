// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  stubFetch,
} from './search-console/test-utils';
import { ScoreHistoryChart } from './score-history-chart';

const scan = (id: string) => ({
  id,
  createdAt: '2026-12-24T10:00:00.000Z',
  finalScores: { overall: 72 },
});
const open = (printMode = false) =>
  render(
    <ScoreHistoryChart url="https://example.com/a" currentReportId="a" printMode={printMode} />,
  );

afterEach(cleanup);

describe('the score history without a chart', () => {
  // The history has only the scans of the reader. Another person can have more.
  it.each([
    ['no scan', [], 'You have no page scans of this address in your history.'],
    ['one scan', [scan('a')], 'You have one page scan of this address.'],
  ])('speaks only of the scans of the reader: %s', async (_name, body, text) => {
    stubFetch({ '/api/history': { body } });
    await open();
    expect(pageText()).toContain(text);
    expect(pageText()).not.toContain('There is one');
  });

  it('says that it did not load, and tries again', async () => {
    const routes = { '/api/history': { status: 500, body: {} as unknown } };
    stubFetch(routes);
    await open();
    expect(pageText()).toContain('could not load');
    expect(pageText()).not.toMatch(/You have|No history yet/);
    Object.assign(routes['/api/history'], { status: 200, body: [scan('a')] });
    await click(buttonByName('Try again'));
    expect(pageText()).toContain('one page scan');
  });

  it.each([
    ['no scan', { status: 200, body: [] as unknown }],
    ['one scan', { status: 200, body: [scan('a')] as unknown }],
    ['an error', { status: 500, body: {} as unknown }],
  ])('prints nothing for %s', async (_name, reply) => {
    stubFetch({ '/api/history': reply });
    await open(true);
    expect(pageText()).toBe('');
  });
});
