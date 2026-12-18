import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../../utils/fetchWithTimeout', () => ({ fetchWithTimeout: h.fetch }));

import { fetchPage } from './pageText';

const html = (body: string, status = 200, type = 'text/html; charset=utf-8') =>
  new Response(body, { status, headers: { 'content-type': type } });

beforeEach(() => {
  h.fetch.mockReset();
});

describe('fetchPage', () => {
  it('returns the main text and drops scripts and nav', async () => {
    h.fetch.mockResolvedValue(
      html(
        `<html><body><nav>Menu Home</nav><script>var x = 1;</script>
         <main><style>p{color:red}</style><h1>Best  CRM</h1>
         <p>We   list the top tools.</p><nav>Inner nav</nav></main></body></html>`,
      ),
    );
    const page = await fetchPage('https://a.example/post');
    expect(page).toEqual({ status: 200, text: 'Best CRM We list the top tools.' });
    const [url, options, timeout] = h.fetch.mock.calls[0];
    expect(url).toBe('https://a.example/post');
    expect(options.headers['User-Agent']).toMatch(/GenReady/i);
    expect(timeout).toBe(10_000);
  });

  it('falls back to article, then body, and cuts to 8,000 chars', async () => {
    h.fetch.mockResolvedValueOnce(html('<body><p>Side</p><article>The article</article></body>'));
    expect((await fetchPage('https://a.example/1')).text).toBe('The article');
    h.fetch.mockResolvedValueOnce(html(`<body><p>${'word '.repeat(5000)}</p></body>`));
    expect((await fetchPage('https://a.example/2')).text).toHaveLength(8000);
  });

  it('a 403 gives the status and no text', async () => {
    h.fetch.mockResolvedValue(html('<body>Forbidden page</body>', 403));
    expect(await fetchPage('https://a.example/x')).toEqual({ status: 403, text: null });
  });

  it('a body over 300 KB is cut', async () => {
    const chunk = new TextEncoder().encode('a'.repeat(100_000));
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(chunk);
        if (pulled >= 50) controller.close();
      },
    });
    h.fetch.mockResolvedValue(
      new Response(stream, { status: 200, headers: { 'content-type': 'text/plain' } }),
    );
    const page = await fetchPage('https://a.example/big');
    expect(page.status).toBe(200);
    expect(page.text).toHaveLength(8000);
    // 3 chunks of 100,000 bytes reach the limit. The stream is not read to its end.
    expect(pulled).toBeLessThan(10);
  });

  it('a body that stalls gives null status at the deadline', async () => {
    vi.useFakeTimers();
    try {
      const chunk = new TextEncoder().encode('<body>start of the page');
      let pulled = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled += 1;
          if (pulled === 1) controller.enqueue(chunk);
          // The second chunk never comes and the stream never closes.
          else return new Promise(() => undefined);
        },
      });
      h.fetch.mockResolvedValue(
        new Response(stream, { status: 200, headers: { 'content-type': 'text/html' } }),
      );
      const result = fetchPage('https://a.example/slow');
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await result).toEqual({ status: null, text: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('a PDF gives no text and the body is not read', async () => {
    const res = html('%PDF-1.4 binary', 200, 'application/pdf');
    const text = vi.spyOn(res, 'text');
    const reader = vi.spyOn(res.body!, 'getReader');
    h.fetch.mockResolvedValue(res);
    expect(await fetchPage('https://a.example/a.pdf')).toEqual({ status: 200, text: null });
    expect(text).not.toHaveBeenCalled();
    expect(reader).not.toHaveBeenCalled();
  });

  it('a page with no text gives null text', async () => {
    h.fetch.mockResolvedValue(html('<body><script>x</script></body>'));
    expect(await fetchPage('https://a.example/empty')).toEqual({ status: 200, text: null });
  });

  it('a throw gives null status', async () => {
    h.fetch.mockRejectedValue(new Error('Unsafe URL: private address'));
    expect(await fetchPage('http://127.0.0.1/')).toEqual({ status: null, text: null });
  });
});
