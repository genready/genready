import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { UrlInputForm } from './url-input-form';

describe('UrlInputForm labels', () => {
  // The homepage renders the form twice. With a fixed id, both labels
  // named the first input and the second input had no label.
  it('gives each form on a page its own input id, matched by its label', () => {
    const html = renderToString(
      <>
        <UrlInputForm onSubmit={() => {}} />
        <UrlInputForm onSubmit={() => {}} />
      </>,
    );
    const ids = [...html.matchAll(/<input[^>]* id="([^"]+)"/g)].map((m) => m[1]);
    const fors = [...html.matchAll(/<label[^>]* for="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(fors).toEqual(ids);
  });
});
