// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { Footer } from './footer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => vi.useRealTimers());

const page = (
  <Router ssrPath="/pricing">
    <Footer />
  </Router>
);

it('keeps the page of the server when the clock of the browser is in another year', () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T00:30:00Z') });
  const container = document.createElement('div');
  container.innerHTML = renderToString(page);
  const ofServer = container.querySelector('footer');
  const onRecoverableError = vi.fn();

  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
  act(() => {
    hydrateRoot(container, page, { onRecoverableError });
  });

  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(container.querySelector('footer')).toBe(ofServer);
});
