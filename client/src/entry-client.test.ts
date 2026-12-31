// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// I3 regression coverage.
//
// The entry used to pick hydrate vs mount from `root.hasChildNodes()`. That is
// true for the 57 build-time pages in dist/prerendered that server/static.ts
// still serves, and scripts/prerender.cjs captures the DOM *after* hydration
// while shipping no dehydrated state. Hydrating one of those against an empty
// query cache is a structural mismatch: full re-render plus console errors on
// `/`, `/blog`, `/help` and every article - with SSR_ROUTES empty, so it fires
// on merge. Only a real server render (which always writes
// `window.__QUERY_STATE__`, see server/ssr/document.ts) may hydrate.

const { mockHydrateRoot, mockCreateRoot, mockPreloadRoute, mockReloadOnce, mockReport } =
  vi.hoisted(() => ({
    mockHydrateRoot: vi.fn(),
    mockCreateRoot: vi.fn(() => ({ render: vi.fn() })),
    mockPreloadRoute: vi.fn(async (): Promise<{ error: unknown } | undefined> => undefined),
    mockReloadOnce: vi.fn(() => false),
    mockReport: vi.fn(),
  }));

vi.mock('react-dom/client', () => ({
  hydrateRoot: mockHydrateRoot,
  createRoot: mockCreateRoot,
}));

// The real App pulls in the whole route tree; the entry's hydrate/mount
// decision does not depend on it.
vi.mock('./App', () => ({
  default: () => null,
  preloadRoute: mockPreloadRoute,
  warmClientRoute: vi.fn(),
}));
vi.mock('./index.css', () => ({}));
vi.mock('./lib/stale-bundle', async (original) => ({
  ...(await original<typeof import('./lib/stale-bundle')>()),
  reloadOnce: mockReloadOnce,
}));
vi.mock('./lib/client-errors', async (original) => ({
  ...(await original<typeof import('./lib/client-errors')>()),
  reportClientError: mockReport,
}));

type TestWindow = Window & { __QUERY_STATE__?: unknown };

function setupDom(rootHtml: string) {
  document.body.innerHTML = `<div id="root">${rootHtml}</div>`;
}

async function loadEntry() {
  await import('./entry-client');
  // Rendering waits for the route's chunk (preloadRoute); let that settle.
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  delete (window as TestWindow).__QUERY_STATE__;
});

afterEach(() => {
  delete (window as TestWindow).__QUERY_STATE__;
  document.body.innerHTML = '';
});

describe('entry-client', () => {
  it('waits for the page chunk before hydrating, so the first render matches the server', async () => {
    let release!: () => void;
    mockPreloadRoute.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve(undefined))),
    );
    setupDom('<h1>Server-rendered</h1>');
    (window as TestWindow).__QUERY_STATE__ = { queries: [], mutations: [] };
    await loadEntry();
    expect(mockHydrateRoot).not.toHaveBeenCalled();

    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockHydrateRoot).toHaveBeenCalledTimes(1);
  });

  it('mounts fresh on a prerendered page (populated #root, no query state)', async () => {
    setupDom('<h1>Prerendered article</h1>');
    await loadEntry();
    expect(mockCreateRoot).toHaveBeenCalledTimes(1);
    expect(mockHydrateRoot).not.toHaveBeenCalled();
  });

  it('mounts fresh on the empty SPA shell', async () => {
    setupDom('');
    await loadEntry();
    expect(mockCreateRoot).toHaveBeenCalledTimes(1);
    expect(mockHydrateRoot).not.toHaveBeenCalled();
  });

  it('hydrates when the server rendered this response', async () => {
    setupDom('<h1>Server rendered</h1>');
    (window as TestWindow).__QUERY_STATE__ = { queries: [], mutations: [] };
    await loadEntry();
    expect(mockHydrateRoot).toHaveBeenCalledTimes(1);
    expect(mockCreateRoot).not.toHaveBeenCalled();
  });

  it('hydrates on an empty dehydrated state, which is still a server render', async () => {
    // A static SSR route prefetches nothing, so dehydrate() returns empty
    // query/mutation arrays. That is still server HTML and must hydrate.
    setupDom('<h1>Privacy</h1>');
    (window as TestWindow).__QUERY_STATE__ = { queries: [], mutations: [] };
    await loadEntry();
    expect(mockHydrateRoot).toHaveBeenCalledTimes(1);
  });
});

// A page whose script did not load used to hydrate against an empty
// placeholder: React then removed the text of the server and showed an error.
describe('entry-client, when the script of the page does not load', () => {
  const notFetched = {
    error: new TypeError('Failed to fetch dynamically imported module: /assets/mcp-docs-1.js'),
  };
  const text = '<h1>Server rendered</h1>';
  const pageText = () => document.getElementById('root')!.innerHTML;

  beforeEach(() => {
    vi.useFakeTimers();
    (window as TestWindow).__QUERY_STATE__ = { queries: [], mutations: [] };
  });
  afterEach(() => {
    vi.useRealTimers();
    mockPreloadRoute.mockReset().mockResolvedValue(undefined);
    mockReloadOnce.mockReset().mockReturnValue(false);
  });

  async function start(ms = 2_000) {
    await import('./entry-client');
    await vi.advanceTimersByTimeAsync(ms);
  }

  it('tries a second time and then hydrates', async () => {
    mockPreloadRoute.mockResolvedValueOnce(notFetched);
    setupDom(text);
    await start();
    expect(mockHydrateRoot).toHaveBeenCalledTimes(1);
    expect(mockReloadOnce).not.toHaveBeenCalled();
    expect(mockReport).not.toHaveBeenCalled();
  });

  it('reloads the page once when the second try fails too', async () => {
    mockPreloadRoute.mockResolvedValue(notFetched);
    mockReloadOnce.mockReturnValue(true);
    setupDom(text);
    await start();
    expect(mockPreloadRoute).toHaveBeenCalledTimes(2);
    expect(mockReloadOnce).toHaveBeenCalledTimes(1);
    expect(mockHydrateRoot).not.toHaveBeenCalled();
    expect(mockReport).not.toHaveBeenCalled();
  });

  it('keeps the text of the server after the reload, and reports the error', async () => {
    mockPreloadRoute.mockResolvedValue(notFetched);
    setupDom(text);
    await start();
    expect(pageText()).toBe(text);
    expect(mockHydrateRoot).not.toHaveBeenCalled();
    expect(mockCreateRoot).not.toHaveBeenCalled();
    expect(mockReport).toHaveBeenCalledExactlyOnceWith('render', notFetched.error);
  });

  it('keeps the text of a prerendered page too', async () => {
    delete (window as TestWindow).__QUERY_STATE__;
    mockPreloadRoute.mockResolvedValue(notFetched);
    setupDom(text);
    await start();
    expect(pageText()).toBe(text);
    expect(mockCreateRoot).not.toHaveBeenCalled();
  });

  it('does not reload for a script that loads and throws: the next load throws too', async () => {
    mockPreloadRoute.mockResolvedValue({ error: new Error('boom') });
    setupDom(text);
    await start();
    expect(mockPreloadRoute).toHaveBeenCalledTimes(1);
    expect(mockReloadOnce).not.toHaveBeenCalled();
    expect(pageText()).toBe(text);
    expect(mockReport).toHaveBeenCalledTimes(1);
  });

  it('waits while the browser leaves the page, because that stops the scripts', async () => {
    mockPreloadRoute.mockImplementation(async () => {
      window.dispatchEvent(new Event('beforeunload'));
      return notFetched;
    });
    setupDom(text);
    await start();
    expect(mockPreloadRoute).toHaveBeenCalledTimes(1);
    expect(mockReloadOnce).not.toHaveBeenCalled();
  });

  it('starts the app on an empty shell, where the error boundary has the message', async () => {
    delete (window as TestWindow).__QUERY_STATE__;
    mockPreloadRoute.mockResolvedValue(notFetched);
    setupDom('');
    await start();
    expect(mockCreateRoot).toHaveBeenCalledTimes(1);
  });
});
