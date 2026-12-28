import { describe, it, expect, vi, beforeEach } from 'vitest';

// The real page parsing and schema scoring run. Only the parts that reach the
// network or an AI model are replaced.
const analyzeCrawlability = vi.fn();
vi.mock('./crawlabilityAnalysis', () => ({ analyzeCrawlability }));
vi.mock('./agentReadinessAnalysis', () => ({ analyzeAgentReadiness: vi.fn(async () => ({})) }));
vi.mock('../workers/analysisWorker', () => ({
  extractReadableContent: vi.fn(),
  cleanTextContent: vi.fn(),
}));
// No AI model: every call fails, so performEnhancedSchemaAnalysis takes its
// heuristic page type, as it does when the model is down.
vi.mock('./ai', () => ({
  aiService: new Proxy(
    {},
    {
      get: () => async () => {
        throw new Error('no AI in tests');
      },
    },
  ),
}));

const { performDeterministicAnalysis } = await import('./analysisService');

const URL = 'https://example.com/products/anvil';
const TEXT = 'An anvil for the workshop. It is heavy and it lasts.';

function page(body: string, head = ''): string {
  return `<!doctype html><html><head><title>Anvil</title>${head}</head><body>${body}</body></html>`;
}

beforeEach(() => {
  analyzeCrawlability.mockReset();
  analyzeCrawlability.mockResolvedValue({});
});

describe('performDeterministicAnalysis', () => {
  it('counts links by host, and skips mail, phone and in-page links', async () => {
    const html = page(`
      <a href="/about">About</a>
      <a href="contact">Contact</a>
      <a href="https://example.com/blog">Blog</a>
      <a href="https://other.org/">Other</a>
      <a href="//cdn.other.org/file.pdf">CDN</a>
      <a href="mailto:sales@example.com">Mail</a>
      <a href="tel:+15550100">Call</a>
      <a href="#top">Top</a>
    `);
    const result = await performDeterministicAnalysis(URL, html, TEXT);
    expect(result.structural_analysis.link_analysis.internal_links).toBe(3);
    expect(result.structural_analysis.link_analysis.external_links).toBe(2);
  });

  it.each([
    ['http://example.com/', 'https://example.com/', true],
    ['https://example.com/', 'http://example.com/', false],
    ['http://example.com/', undefined, false],
    ['https://example.com/', undefined, true],
  ])('reads https of %s from the final address %s', async (typed, finalUrl, secure) => {
    const result = await performDeterministicAnalysis(typed, page('<p>Text.</p>'), TEXT, {
      finalUrl,
    });
    expect(result.technical_trust_signals.https_enabled).toBe(secure);
    expect(analyzeCrawlability.mock.calls[0][2]).toMatchObject({ finalUrl });
  });

  it('counts links to the host that a redirect ended on as internal', async () => {
    const html = page(`
      <a href="https://www.example.com/about">About</a>
      <a href="https://example.com/blog">Blog</a>
      <a href="/contact">Contact</a>
      <a href="https://other.org/">Other</a>
    `);
    const result = await performDeterministicAnalysis('https://example.com/', html, TEXT, {
      finalUrl: 'https://www.example.com/',
    });
    expect(result.structural_analysis.link_analysis).toMatchObject({
      internal_links: 3,
      external_links: 1,
    });
  });

  it('gives a page without images full alt text coverage', async () => {
    const result = await performDeterministicAnalysis(URL, page('<p>Text only.</p>'), TEXT);
    expect(result.structural_analysis.multimedia_analysis.image_count).toBe(0);
    expect(result.structural_analysis.multimedia_analysis.alt_text_coverage).toBe(100);
    // The crawlability score reads the same number (computeAltTextScore).
    expect(analyzeCrawlability.mock.calls[0][2]).toMatchObject({ altTextCoverage: 100 });
  });

  it('measures alt text coverage over the images on the page', async () => {
    const html = page('<img src="a.png" alt="An anvil"><img src="b.png" alt=" "><img src="c.png">');
    const result = await performDeterministicAnalysis(URL, html, TEXT);
    // The blank alt text marks a decorative image, so only c.png is at fault.
    expect(result.structural_analysis.multimedia_analysis.alt_text_coverage).toBeCloseTo(66.67, 1);
  });

  it('gives full coverage to a page with two decorative logos next to text in a link', async () => {
    const logo = '<a href="/"><img src="/logo.svg" alt=""><span>GenReady</span></a>';
    const result = await performDeterministicAnalysis(URL, page(logo + logo), TEXT);
    expect(result.structural_analysis.multimedia_analysis).toMatchObject({
      image_count: 2,
      alt_text_coverage: 100,
    });
    expect(analyzeCrawlability.mock.calls[0][2]).toMatchObject({ altTextCoverage: 100 });
  });

  it('checks the heading order', async () => {
    const ok = await performDeterministicAnalysis(
      URL,
      page('<h1>A</h1><h2>B</h2><h3>C</h3>'),
      TEXT,
    );
    expect(ok.structural_analysis.heading_structure.proper_hierarchy).toBe(true);
    const skip = await performDeterministicAnalysis(URL, page('<h1>A</h1><h3>C</h3>'), TEXT);
    expect(skip.structural_analysis.heading_structure.proper_hierarchy).toBe(false);
  });

  it('lists the schema fields a rich result still needs', async () => {
    const jsonLd = `<script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Executive Anvil',
    })}</script>`;
    const result = await performDeterministicAnalysis(URL, page('<h1>Anvil</h1>', jsonLd), TEXT);
    const eligibility = result.enhanced_schema_analysis?.richResultEligibility;
    expect(eligibility?.missingForEligibility).toContain('Product.image');
    expect(eligibility?.missingForEligibility).not.toContain('Product.name');
  });
});
