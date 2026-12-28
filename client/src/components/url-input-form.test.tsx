import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { UrlInputForm, withScheme } from './url-input-form';

describe('withScheme', () => {
  // iOS capitalizes the first letter of a text field, so a typed scheme
  // arrives as "Https://". It used to become "https://Https://example.com".
  it('keeps a scheme in any case and adds https:// only when none is there', () => {
    expect(withScheme('Https://example.com')).toBe('Https://example.com');
    expect(withScheme('HTTP://example.com/a')).toBe('HTTP://example.com/a');
    expect(withScheme('example.com')).toBe('https://example.com');
    expect(new URL(withScheme('Https://Example.com')).hostname).toBe('example.com');
  });
});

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

describe('UrlInputForm in the app', () => {
  it('says "scan", in a main button of the app', () => {
    const app = renderToString(<UrlInputForm inApp onSubmit={() => {}} />);
    expect(app).toContain('Scan page');
    expect(app.replace(/<[^>]*>/g, ' ')).not.toMatch(/analyz|domain/i);
    expect(app).not.toContain('rounded-full');
    const busy = renderToString(<UrlInputForm inApp isLoading onSubmit={() => {}} />);
    expect(busy).toContain('Starting the scan');
    expect(renderToString(<UrlInputForm onSubmit={() => {}} />)).toContain('Analyze');
  });
});
