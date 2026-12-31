import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { splitRoute, preloadMatchingRoute } from './split-route';

function Page({ name }: { name: string }) {
  return <h1>Hello {name}</h1>;
}

describe('splitRoute', () => {
  it('renders the page synchronously once preloaded, with no Suspense boundary', async () => {
    const Route = splitRoute(async () => ({ default: Page }));
    await Route.preload();
    const html = renderToString(<Route name="Kris" />);
    // Server HTML and the client's first render must be identical for
    // hydration, so a preloaded route may not add Suspense markers.
    expect(html).toBe(renderToString(<Page name="Kris" />));
    expect(html).not.toContain('<!--$');
  });

  it('falls back to lazy loading when the chunk is not loaded yet', () => {
    const Route = splitRoute(async () => ({ default: Page }));
    const html = renderToString(<Route name="Kris" />);
    expect(html).not.toContain('Hello');
  });

  it('loads the chunk once however often it is preloaded', async () => {
    const load = vi.fn(async () => ({ default: Page }));
    const Route = splitRoute(load);
    await Promise.all([Route.preload(), Route.preload()]);
    await Route.preload();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('lets a failed load be retried', async () => {
    const load = vi
      .fn<() => Promise<{ default: typeof Page }>>()
      .mockRejectedValueOnce(new Error('chunk failed'))
      .mockResolvedValue({ default: Page });
    const Route = splitRoute(load);
    await expect(Route.preload()).rejects.toThrow('chunk failed');
    await Route.preload();
    expect(renderToString(<Route name="Kris" />)).toContain('Hello');
  });
});

describe('preloadMatchingRoute', () => {
  const pricing = { preload: vi.fn(async () => {}) };
  const article = { preload: vi.fn(async () => {}) };
  const table = [
    { path: '/pricing', route: pricing },
    { path: '/blog/:slug', route: article },
  ];

  it('preloads the route matching the path, ignoring case, trailing slash and query', async () => {
    await preloadMatchingRoute(table, '/Pricing/?plan=pro');
    await preloadMatchingRoute(table, '/blog/llms-txt');
    expect(pricing.preload).toHaveBeenCalledTimes(1);
    expect(article.preload).toHaveBeenCalledTimes(1);
  });

  it('does nothing for a path no split route owns', async () => {
    pricing.preload.mockClear();
    article.preload.mockClear();
    await preloadMatchingRoute(table, '/dashboard');
    await preloadMatchingRoute(table, '/blog/a/b');
    expect(pricing.preload).not.toHaveBeenCalled();
    expect(article.preload).not.toHaveBeenCalled();
  });

  it('never rejects, and gives the error of a chunk that did not load', async () => {
    const error = new Error('offline');
    const broken = { preload: vi.fn(async () => Promise.reject(error)) };
    await expect(preloadMatchingRoute([{ path: '/x', route: broken }], '/x')).resolves.toEqual({
      error,
    });
    await expect(preloadMatchingRoute(table, '/pricing')).resolves.toBeUndefined();
  });
});
