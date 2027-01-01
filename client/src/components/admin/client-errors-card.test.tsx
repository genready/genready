import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClientErrorsCard, type ErrorRow } from './client-errors-card';

const PERSON: ErrorRow = {
  source: 'browser',
  automated: false,
  kind: 'render',
  message: 'TypeError: person',
  count: 3,
  visitors: 2,
  path: '/pricing',
  stack: 'at Page (index-a.js:1:2)',
  firstSeenAt: '2027-01-09T10:00:00Z',
  lastSeenAt: '2027-01-10T11:00:00Z',
  version: 'abc12345',
};
const SERVER: ErrorRow = {
  ...PERSON,
  source: 'server',
  kind: 'server',
  message: 'Error: server',
  path: 'POST /api/things/:id',
};
const BOT: ErrorRow = { ...PERSON, automated: true, message: 'TypeError: bot', version: null };

function render(errors?: ErrorRow[]): string {
  const client = new QueryClient();
  if (errors) {
    client.setQueryData(['/api/admin/analytics/client-errors?range=7d'], { errors });
  }
  return renderToString(
    <QueryClientProvider client={client}>
      <ClientErrorsCard period="range=7d" />
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');
}
const BOT_TITLE = 'Errors in bots and test browsers (1)';

describe('ClientErrorsCard', () => {
  it('has the errors of people and of the server first, and the ones of bots in a closed part', () => {
    const html = render([BOT, PERSON, SERVER]);
    const start = html.indexOf(BOT_TITLE);
    const [main, bots] = [html.slice(0, start), html.slice(start)];
    expect(main).toContain('TypeError: person');
    expect(main).toContain('Error: server');
    expect(main).not.toContain('TypeError: bot');
    expect(bots).toContain('TypeError: bot');
    expect(bots).not.toContain('TypeError: person');
    // The part around the title, not an error with its own details.
    expect(main.slice(main.lastIndexOf('<details'))).toMatch(/^<details(?![^>]* open)/);
  });

  it('shows where the error comes from, its release and its first and last time', () => {
    const html = render([PERSON, SERVER]);
    expect(html).toContain('Browser: page crash');
    expect(html).toContain('Server');
    expect(html).toContain('POST /api/things/:id');
    expect(html).toContain('release abc12345');
    for (const time of [PERSON.firstSeenAt, PERSON.lastSeenAt]) {
      expect(html).toContain(new Date(time).toLocaleString());
    }
  });

  it('names no visitors for an error without one, and says what the times are', () => {
    const html = render([{ ...SERVER, kind: 'process', visitors: 0 }]);
    expect(html).toContain('Server: not caught by a route');
    expect(html).not.toContain('0 visitors');
    expect(html).toContain('First, last and release count only this period.');
  });

  it('says so when people have no errors, also when bots have one', () => {
    expect(render([])).toContain('None in this period.');
    expect(render([])).not.toContain('Errors in bots');
    const html = render([BOT]);
    expect(html).toContain('None in this period.');
    expect(html).toContain(BOT_TITLE);
  });

  it('does not say none while it loads', () => {
    expect(render()).toContain('Loading');
    expect(render()).not.toContain('None');
  });
});
