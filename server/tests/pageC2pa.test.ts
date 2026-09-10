import { describe, it, expect } from 'vitest';
import { analyzePageC2pa, startPageC2paScan } from '../services/c2paService';

function pngWithManifest(): Uint8Array {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]);
  };
  return new Uint8Array(
    Buffer.concat([sig, chunk('caBX', Buffer.from('c2pa')), chunk('IEND', Buffer.alloc(0))]),
  );
}

function plainPng(): Uint8Array {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const len = Buffer.alloc(4);
  return new Uint8Array(Buffer.concat([sig, len, Buffer.from('IEND', 'ascii'), Buffer.alloc(4)]));
}

describe('analyzePageC2pa', () => {
  it('resolves relative image URLs against the page URL', async () => {
    const fetched: string[] = [];
    const result = await analyzePageC2pa(
      '<img src="/img/hero.png">',
      'https://example.com/blog/a',
      {
        fetchBytes: async (url) => {
          fetched.push(url);
          return plainPng();
        },
      },
    );

    expect(fetched).toEqual(['https://example.com/img/hero.png']);
    expect(result.checked).toBe(1);
  });

  it('reports a manifest when an image carries one', async () => {
    const result = await analyzePageC2pa(
      '<img src="https://example.com/a.png">',
      'https://example.com/',
      {
        fetchBytes: async () => pngWithManifest(),
      },
    );

    expect(result.withManifest).toBe(1);
    expect(result.verdict).toBe('found');
    expect(result.images[0].evidence).toBe('PNG caBX chunk');
  });

  it('skips formats that cannot carry a manifest', async () => {
    const fetched: string[] = [];
    const result = await analyzePageC2pa(
      '<img src="/a.gif"><img src="/b.ico"><img src="/c.png">',
      'https://example.com/',
      {
        fetchBytes: async (url) => {
          fetched.push(url);
          return plainPng();
        },
      },
    );

    expect(fetched).toEqual(['https://example.com/c.png']);
    expect(result.checked).toBe(1);
  });

  it('skips data URIs', async () => {
    const fetched: string[] = [];
    const result = await analyzePageC2pa(
      '<img src="data:image/png;base64,iVBORw0KGgo=">',
      'https://example.com/',
      {
        fetchBytes: async (url) => {
          fetched.push(url);
          return plainPng();
        },
      },
    );

    expect(fetched).toEqual([]);
    expect(result.checked).toBe(0);
    expect(result.verdict).toBe('none');
  });

  it('fetches each distinct image only once', async () => {
    const fetched: string[] = [];
    await analyzePageC2pa(
      '<img src="/a.png"><img src="/a.png"><img src="/b.png">',
      'https://example.com/',
      {
        fetchBytes: async (url) => {
          fetched.push(url);
          return plainPng();
        },
      },
    );

    expect(fetched).toEqual(['https://example.com/a.png', 'https://example.com/b.png']);
  });

  it('caps how many images it will fetch', async () => {
    const html = Array.from({ length: 12 }, (_, i) => `<img src="/i${i}.png">`).join('');
    const fetched: string[] = [];
    const result = await analyzePageC2pa(html, 'https://example.com/', {
      maxImages: 4,
      fetchBytes: async (url) => {
        fetched.push(url);
        return plainPng();
      },
    });

    expect(fetched).toHaveLength(4);
    expect(result.checked).toBe(4);
  });

  it('records a failed fetch without abandoning the remaining images', async () => {
    const result = await analyzePageC2pa(
      '<img src="/broken.png"><img src="/good.png">',
      'https://example.com/',
      {
        fetchBytes: async (url) =>
          url.endsWith('broken.png') ? Promise.reject(new Error('ECONNRESET')) : pngWithManifest(),
      },
    );

    expect(result.images.map((i) => i.status)).toEqual(['error', 'manifest']);
    expect(result.withManifest).toBe(1);
  });

  it('returns an empty result for a page with no images', async () => {
    const result = await analyzePageC2pa('<p>No pictures here.</p>', 'https://example.com/', {
      fetchBytes: async () => plainPng(),
    });

    expect(result.checked).toBe(0);
    expect(result.images).toEqual([]);
    expect(result.verdict).toBe('none');
  });
});

describe('analyzePageC2pa — "did not look" is not "found nothing"', () => {
  it('counts images it declined to fetch because the format cannot carry a manifest', async () => {
    const result = await analyzePageC2pa(
      '<img src="/a.gif"><img src="/b.ico"><img src="/c.png">',
      'https://example.com/',
      { fetchBytes: async () => plainPng() },
    );

    expect(result.checked).toBe(1);
    expect(result.skipped).toBe(2);
  });

  it('counts images beyond the fetch cap as skipped', async () => {
    const html = Array.from({ length: 12 }, (_, i) => `<img src="/i${i}.png">`).join('');
    const result = await analyzePageC2pa(html, 'https://example.com/', {
      maxImages: 4,
      fetchBytes: async () => plainPng(),
    });

    expect(result.checked).toBe(4);
    expect(result.skipped).toBe(8);
  });

  it('counts a CDN URL with no file extension as skipped, not as absence of a manifest', async () => {
    const result = await analyzePageC2pa(
      '<img src="https://res.cloudinary.com/demo/image/upload/v1/sample">',
      'https://example.com/',
      { fetchBytes: async () => plainPng() },
    );

    expect(result.checked).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.verdict).toBe('none');
  });
});

describe('startPageC2paScan', () => {
  it('begins fetching before the caller awaits it', async () => {
    let started = false;
    const pending = startPageC2paScan('<img src="/a.png">', 'https://example.com/', {
      fetchBytes: async () => {
        started = true;
        return plainPng();
      },
    });

    // The point of the helper: work is in flight while the caller does other
    // things, so the scan overlaps the AI stages instead of following them.
    await Promise.resolve();
    expect(started).toBe(true);

    await pending;
  });

  it('resolves to an empty result instead of rejecting when the scan throws', async () => {
    const result = await startPageC2paScan('<img src="/a.png">', 'https://example.com/', {
      fetchBytes: () => {
        throw new Error('DNS exploded');
      },
    });

    expect(result.verdict).toBe('none');
    expect(result.checked).toBe(1);
  });

  it('resolves rather than rejecting when the base URL is unusable', async () => {
    // Relative sources cannot be resolved against a malformed base, so they are
    // reported as skipped rather than taking the whole scan down.
    const result = await startPageC2paScan('<img src="/a.png">', '::::not a url::::', {
      fetchBytes: async () => plainPng(),
    });

    expect(result).toEqual({
      checked: 0,
      skipped: 1,
      withManifest: 0,
      images: [],
      verdict: 'none',
    });
  });
});
