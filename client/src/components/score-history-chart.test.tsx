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
  it('says what a page with one scan needs', async () => {
    stubFetch({ '/api/history': { body: [scan('a')] } });
    await open();
    expect(pageText()).toContain('one page scan');
  });

  it('says that it did not load, and tries again', async () => {
    const routes = { '/api/history': { status: 500, body: {} as unknown } };
    stubFetch(routes);
    await open();
    expect(pageText()).toContain('could not load');
    Object.assign(routes['/api/history'], { status: 200, body: [scan('a')] });
    await click(buttonByName('Try again'));
    expect(pageText()).toContain('one page scan');
  });

  it.each([
    ['one scan', { status: 200, body: [scan('a')] as unknown }],
    ['an error', { status: 500, body: {} as unknown }],
  ])('prints nothing for %s', async (_name, reply) => {
    stubFetch({ '/api/history': reply });
    await open(true);
    expect(pageText()).toBe('');
  });
});
