// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STALE_BUNDLE_RELOAD_GUARD_KEY } from '@/lib/stale-bundle';
import { LEAVING_MS, watchLeaving } from '@/lib/leaving-page';
import { ErrorBoundary } from './error-boundary';

const reload = vi.fn();
let root: Root;
let stop: () => void;

function Broken({ message }: { message: string }): never {
  throw new Error(message);
}

/** The page after a part of it failed to load. */
function fail(message = 'error loading dynamically imported module: /assets/a.js') {
  act(() =>
    root.render(
      <ErrorBoundary>
        <Broken message={message} />
      </ErrorBoundary>,
    ),
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('location', { pathname: '/dashboard', reload });
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  sessionStorage.clear();
  reload.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  stop = watchLeaving();
});
afterEach(() => {
  act(() => root.unmount());
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('reloads once when a part of the page is gone after a deploy', () => {
    fail();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(STALE_BUNDLE_RELOAD_GUARD_KEY)).toBe('1');
  });

  // Firefox stops the parts that still load when a person follows a link. A
  // reload would cancel that link and keep the person on the old page.
  it('does not reload while the person leaves the page', () => {
    window.dispatchEvent(new Event('beforeunload'));
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STALE_BUNDLE_RELOAD_GUARD_KEY)).toBeNull();
    expect(document.body.textContent).toBe('');
  });

  it('reloads later when the page stays, for example after a download link', () => {
    window.dispatchEvent(new Event('beforeunload'));
    fail();
    act(() => vi.advanceTimersByTime(LEAVING_MS));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('A new version is available');
  });

  it('reloads at once when the last try to leave is long ago', () => {
    window.dispatchEvent(new Event('beforeunload'));
    vi.advanceTimersByTime(LEAVING_MS);
    fail();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('shows any other error at once, also while the person leaves', () => {
    window.dispatchEvent(new Event('beforeunload'));
    fail('Cannot read properties of null');
    expect(reload).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Something went wrong');
  });
});
