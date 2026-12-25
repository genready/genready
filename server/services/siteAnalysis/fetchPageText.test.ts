import { describe, it, expect } from 'vitest';
import { fetchPageText } from './fetchPageText';

/** A response whose headers arrive at once and whose body never finishes. */
function stalledResponse(contentType = 'text/html'): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('<html><body>'));
      // Never closes: the server keeps the connection open.
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': contentType } });
}

describe('fetchPageText', () => {
  it('returns the body of an OK response', async () => {
    const fetchImpl = async () =>
      new Response('<html>hi</html>', { headers: { 'content-type': 'text/html' } });
    const result = await fetchPageText('https://a.test/', 1000, { fetchImpl });
    expect(result).toEqual({
      text: '<html>hi</html>',
      contentType: 'text/html',
      url: 'https://a.test/',
    });
  });

  it('gives the address that answered after a redirect', async () => {
    const response = new Response('hi', { headers: { 'content-type': 'text/html' } });
    Object.defineProperty(response, 'url', { value: 'https://a.test/new' });
    const result = await fetchPageText('https://a.test/', 1000, {
      fetchImpl: async () => response,
    });
    expect(result?.url).toBe('https://a.test/new');
  });

  it('gives up on a body that never finishes once the timeout passes', async () => {
    const fetchImpl = async () => stalledResponse();
    const started = Date.now();
    await expect(fetchPageText('https://a.test/', 100, { fetchImpl })).rejects.toThrow(
      'Body read timeout',
    );
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('counts the time spent waiting for headers against the same timeout', async () => {
    const fetchImpl = async () => {
      await new Promise((r) => setTimeout(r, 80));
      return stalledResponse();
    };
    const started = Date.now();
    await expect(fetchPageText('https://a.test/', 100, { fetchImpl })).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(400);
  });

  it('returns null for a non-OK status without reading the body', async () => {
    const fetchImpl = async () => new Response('gone', { status: 404 });
    expect(await fetchPageText('https://a.test/', 1000, { fetchImpl })).toBeNull();
  });

  it('returns null when the content type is not accepted, without reading the body', async () => {
    const fetchImpl = async () => stalledResponse('application/pdf');
    const result = await fetchPageText('https://a.test/', 1000, {
      fetchImpl,
      accept: (type) => type.includes('text/html'),
    });
    expect(result).toBeNull();
  });

  it('keeps only the first maxBytes of a large body', async () => {
    const fetchImpl = async () => new Response('x'.repeat(5000));
    const result = await fetchPageText('https://a.test/', 1000, { fetchImpl, maxBytes: 10 });
    expect(result?.text).toBe('x'.repeat(10));
  });
});
