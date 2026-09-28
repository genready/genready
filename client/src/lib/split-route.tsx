import { lazy, Suspense, type ComponentType } from 'react';

/**
 * A page in its own chunk that can still be server-rendered and hydrated.
 *
 * React.lazy() alone cannot serve a server-rendered route: renderToString
 * cannot wait for the import, so the server would send an empty Suspense
 * placeholder, and a hydrating client would disagree with the server's HTML.
 *
 * A split route is loaded before rendering instead. entry-server.tsx awaits
 * the current route's preload() before renderToString, entry-client.tsx
 * awaits it before hydrating, and from then on the route renders the page
 * directly, with no Suspense boundary, so both sides produce the same markup.
 * Only a client-side navigation to a route that is not loaded yet goes
 * through React.lazy and a Suspense fallback, which is safe after hydration.
 */
export interface SplitRoute<P extends object> {
  (props: P): JSX.Element;
  preload(): Promise<void>;
}

export function splitRoute<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
): SplitRoute<P> {
  let Loaded: ComponentType<P> | null = null;
  let pending: Promise<void> | null = null;

  const preload = (): Promise<void> => {
    pending ??= load().then(
      (mod) => {
        Loaded = mod.default;
      },
      (error) => {
        pending = null; // let the next attempt retry the chunk
        throw error;
      },
    );
    return pending;
  };

  // React.lazy's ref-aware props type does not narrow for a generic P; the
  // component it wraps is exactly ComponentType<P>.
  const Lazy = lazy(async () => {
    await preload();
    return { default: Loaded! };
  }) as unknown as ComponentType<P>;

  function Route(props: P) {
    if (Loaded) {
      const Page = Loaded;
      return <Page {...props} />;
    }
    return (
      <Suspense fallback={<div />}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  Route.preload = preload;
  return Route;
}

export interface SplitRouteEntry {
  /** A wouter pattern: static segments and `:params`. */
  path: string;
  route: { preload(): Promise<void> };
}

function toMatcher(pattern: string): RegExp {
  const body = pattern
    .split('/')
    .filter(Boolean)
    .map((segment) =>
      segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
    .join('/');
  return new RegExp(`^/${body}${body ? '/?' : ''}$`, 'i');
}

/**
 * Load the chunk for whichever split route owns `url`, before rendering it.
 * Never rejects: if a chunk cannot load, the route falls back to lazy loading
 * and the page still renders (the client re-renders it, as it would without
 * server rendering).
 */
export async function preloadMatchingRoute(
  table: readonly SplitRouteEntry[],
  url: string,
): Promise<void> {
  const pathname = url.split('?')[0].split('#')[0] || '/';
  const entry = table.find(({ path }) => toMatcher(path).test(pathname));
  if (!entry) return;
  try {
    await entry.route.preload();
  } catch {
    // Handled by the lazy fallback; see above.
  }
}
