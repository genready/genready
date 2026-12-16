import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { useReturnFocus } from './use-return-focus';

afterEach(() => vi.restoreAllMocks());

function Probe() {
  useReturnFocus();
  return <p>rendered</p>;
}

// This file runs in node, so there is no document, the same as in a server render.
it('does not read the document while it renders', () => {
  // React 18 warns about each layout effect in a server render.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(renderToString(<Probe />)).toContain('rendered');
});
