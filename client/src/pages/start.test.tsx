// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, stubFetch, type Reply } from '@/components/search-console/test-utils';
import StartPage from './start';

const sites = (count: number): Reply => ({
  body: {
    domains: Array.from({ length: count }, (_, i) => ({ id: `${i}`, hostname: `${i}.com` })),
  },
});
async function open(path: string, answer: Reply) {
  window.history.pushState({}, '', path);
  stubFetch({ '/api/domains': answer });
  await render(<StartPage />);
}
const address = () => window.location.pathname + window.location.search + window.location.hash;

afterEach(cleanup);

describe('the start of the app', () => {
  it('opens the sites of a person who has one', async () => {
    const entries = window.history.length;
    await open('/dashboard?ref=mail#top', sites(1));
    expect(address()).toBe('/dashboard/domains?ref=mail#top');
    expect(window.history.length).toBe(entries + 1);
  });

  it('opens the page scans of a person without a site', async () => {
    await open('/dashboard', sites(0));
    expect(address()).toBe('/dashboard/scans');
  });

  it('opens the page scans when the list of sites does not load', async () => {
    await open('/dashboard', { status: 500, body: {} });
    expect(address()).toBe('/dashboard/scans');
  });

  it('stays, and says that it loads, until the list answers', async () => {
    window.history.pushState({}, '', '/dashboard');
    const never = () => new Promise<Response>(() => {});
    stubFetch({}).mockImplementation(never);
    await render(<StartPage />);
    expect(address()).toBe('/dashboard');
    expect(document.querySelector('[role="status"]')?.textContent).toContain('Loading');
  });
});
