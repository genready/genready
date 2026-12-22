import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';

vi.mock('@/lib/queryClient', () => ({
  apiRequest: vi.fn(),
  queryClient: {},
  ApiError: class extends Error {},
}));

import {
  clientNameToSave,
  PdfClientFixed,
  PdfClientNameFields,
} from './domain-pdf-download-dialog';

describe('clientNameToSave', () => {
  it('returns null when the name did not change, so no request is sent', () => {
    expect(clientNameToSave('Northwind Ltd', 'Northwind Ltd')).toBeNull();
    expect(clientNameToSave(null, '')).toBeNull();
    expect(clientNameToSave(null, '   ')).toBeNull();
  });

  it('returns the trimmed new name', () => {
    expect(clientNameToSave(null, '  Acme  ')).toBe('Acme');
    expect(clientNameToSave('Acme', 'Northwind')).toBe('Northwind');
  });

  it('returns an empty string to clear a saved name', () => {
    expect(clientNameToSave('Acme', '')).toBe('');
  });
});

describe('PdfClientNameFields', () => {
  it('asks who the report is for, marks it optional, and explains the cover line', () => {
    const html = renderToString(<PdfClientNameFields value="Acme" onChange={() => {}} />)
      .replace(/&quot;/g, '"')
      .replace(/&#x27;/g, "'");

    expect(html).toContain('Who is this report for?');
    expect(html).toContain('(optional)');
    expect(html).toContain('Your PDF cover then says "Prepared for [client]"');
    expect(html).toContain('value="Acme"');
  });
});

describe('PdfClientFixed', () => {
  it('shows the client of the site as text, with no input, and points to the Clients page', () => {
    const html = renderToString(
      <Router ssrPath="/domains/d1">
        <PdfClientFixed name="Acme" />
      </Router>,
    ).replace(/<!-- -->/g, '');
    expect(html).toContain('This report is for Acme.');
    expect(html).toContain('href="/clients"');
    expect(html).not.toContain('<input');
  });
});
