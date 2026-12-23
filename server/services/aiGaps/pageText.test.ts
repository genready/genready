import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../../utils/fetchWithTimeout', () => ({ fetchWithTimeout: h.fetch }));

import { fetchPage, fetchPageForCheck } from './pageText';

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

describe('text extraction', () => {
  it('puts a space between block elements, so minified lists keep their words apart', async () => {
    h.fetch.mockResolvedValue(html('<body><ul><li>GenReady</li><li>Other</li></ul></body>'));
    expect((await fetchPage('https://a.example/l')).text).toBe('GenReady Other');
    h.fetch.mockResolvedValue(html('<body><p>One</p><p>Two<br>Three</p></body>'));
    expect((await fetchPage('https://a.example/p')).text).toBe('One Two Three');
  });

  it('keeps inline elements joined', async () => {
    h.fetch.mockResolvedValue(html('<body><p>Gen<b>Ready</b> tool</p></body>'));
    expect((await fetchPage('https://a.example/i')).text).toBe('GenReady tool');
  });

  it('an empty main falls through to article, then body', async () => {
    h.fetch.mockResolvedValueOnce(
      html('<body><main></main><article>The article</article><p>Body</p></body>'),
    );
    expect((await fetchPage('https://a.example/1')).text).toBe('The article');
    h.fetch.mockResolvedValueOnce(html('<body><main>  </main><p>Body text</p></body>'));
    expect((await fetchPage('https://a.example/2')).text).toBe('Body text');
  });
});

describe('text extraction cost and nesting', () => {
  it('nested blocks still get spaces', async () => {
    h.fetch.mockResolvedValue(html('<body><div><p>A</p><p>B</p></div><div>C</div></body>'));
    expect((await fetchPage('https://a.example/n')).text).toBe('A B C');
  });

  it('skips script, style, nav, noscript and template subtrees', async () => {
    h.fetch.mockResolvedValue(
      html(
        `<body><p>Keep</p><nav><ul><li>Menu</li></ul></nav><script>var a=1</script>
         <style>p{}</style><noscript>No JS</noscript><template><p>Tpl</p></template><p>Also</p></body>`,
      ),
    );
    expect((await fetchPage('https://a.example/s')).text).toBe('Keep Also');
  });

  it('a 300 KB body of flat br elements gives its text in a short time', async () => {
    // The old code did a DOM insert per element, which is quadratic in the siblings (about 4 s here).
    // The limit leaves room for a slow CI runner (516 ms seen once against the old 500 ms limit) and
    // still fails on the quadratic code.
    const body = `<body>${'<br>'.repeat(75_000)}GenReady${'<br>'.repeat(1000)}</body>`;
    expect(body.length).toBeGreaterThan(300_000 - 1000);
    h.fetch.mockResolvedValue(html(body));
    const started = performance.now();
    const page = await fetchPageForCheck('https://a.example/br');
    const elapsed = performance.now() - started;
    expect(page.text).toBe('GenReady');
    expect(elapsed).toBeLessThan(1500);
  });

  it('a deeply nested body does not overflow the stack', async () => {
    h.fetch.mockResolvedValue(
      html(`<body>${'<div>'.repeat(900)}deep${'</div>'.repeat(900)}</body>`),
    );
    expect((await fetchPage('https://a.example/deep')).text).toBe('deep');
  });
});

describe('fetchPageForCheck', () => {
  it('keeps the whole bounded text, with no cut at 8,000 chars', async () => {
    h.fetch.mockResolvedValue(
      html(`<body><p>${'word '.repeat(5000)}</p><p>GenReady is here</p></body>`),
    );
    const page = await fetchPageForCheck('https://a.example/long');
    expect(page.status).toBe(200);
    expect(page.text!.length).toBeGreaterThan(8000);
    expect(page.text).toContain('GenReady is here');
  });

  it('adds the title, the description and the og tags', async () => {
    h.fetch.mockResolvedValue(
      html(
        `<html><head><title>Plain title</title>
         <meta name="description" content="A desc">
         <meta property="og:title" content="GenReady review">
         <meta property="og:description" content="OG desc"></head>
         <body><div id="root"></div></body></html>`,
      ),
    );
    const page = await fetchPageForCheck('https://a.example/js');
    expect(page.text).toContain('GenReady review');
    expect(page.text).toContain('Plain title');
    expect(page.text).toContain('A desc');
    expect(page.text).toContain('OG desc');
  });

  it('a 403 gives the status and no text', async () => {
    h.fetch.mockResolvedValue(html('<body>Forbidden</body>', 403));
    expect(await fetchPageForCheck('https://a.example/x')).toEqual({ status: 403, text: null });
  });

  it('a throw gives null status', async () => {
    h.fetch.mockRejectedValue(new Error('Unsafe URL'));
    expect(await fetchPageForCheck('http://127.0.0.1/')).toEqual({ status: null, text: null });
  });
});
