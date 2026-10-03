// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { deferHydration } from './defer-hydration';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Counter() {
  const [n, setN] = useState(0);
  return (
    <button type="button" onClick={() => setN(n + 1)}>
      clicked {n}
    </button>
  );
}

const DeferredCounter = deferHydration(Counter);

function Page() {
  return (
    <main>
      <h1>Top</h1>
      <DeferredCounter />
    </main>
  );
}

describe('deferHydration', () => {
  it('wraps the server HTML in a Suspense boundary React can hydrate later', () => {
    const html = renderToString(<Page />);
    expect(html).toContain('<!--$--><button');
    expect(html).toContain('clicked <!-- -->0</button><!--/$-->');
  });

  it('hydrates against the server HTML without a mismatch, and becomes interactive', () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Page />);
    const serverButton = container.querySelector('button');
    const onRecoverableError = vi.fn();

    act(() => {
      hydrateRoot(container, <Page />, { onRecoverableError });
    });

    // Same DOM node: hydrated in place, not thrown away and re-rendered.
    expect(container.querySelector('button')).toBe(serverButton);
    expect(onRecoverableError).not.toHaveBeenCalled();

    act(() => serverButton!.click());
    expect(serverButton!.textContent).toBe('clicked 1');
  });

  it('is memoised, so parent re-renders do not reach the boundary', () => {
    expect((DeferredCounter as unknown as { $$typeof: symbol }).$$typeof).toBe(
      Symbol.for('react.memo'),
    );
  });
});
