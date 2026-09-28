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

const { mockHydrateRoot, mockCreateRoot, mockRender, mockPreloadRoute } = vi.hoisted(() => {
  const mockRender = vi.fn();
  return {
    mockRender,
    mockHydrateRoot: vi.fn(),
    mockCreateRoot: vi.fn(() => ({ render: mockRender })),
    mockPreloadRoute: vi.fn(async () => {}),
  };
});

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
      () => new Promise<void>((resolve) => (release = resolve)),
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
