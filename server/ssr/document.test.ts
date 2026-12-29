import { afterEach, describe, it, expect, vi } from 'vitest';
import { EARLY_SUBMIT_SCRIPT } from '@shared/earlySubmit';
import { buildDocument } from './document';
import { NONCE_PLACEHOLDER } from './htmlCache';
import type { PageMeta } from '@shared/pageMeta';

const meta: PageMeta = {
  title: 'Pricing | GenReady',
  description: 'Plans and pricing.',
  canonical: 'https://genready.ai/pricing',
  robots: 'index, follow',
  ogType: 'website',
  ogUrl: 'https://genready.ai/pricing',
};

afterEach(() => vi.unstubAllEnvs());

describe('buildDocument', () => {
  it.each([
    [undefined, 'development', false],
    ['1', 'development', false],
    ['1', 'production', false],
    [undefined, 'production', true],
  ])('with SELF_HOSTED=%s and %s has our statistics: %s', (mode, nodeEnv, has) => {
    vi.stubEnv('SELF_HOSTED', mode);
    vi.stubEnv('NODE_ENV', nodeEnv);
    vi.stubEnv('APP_BASE_URL', 'http://localhost:3030');
    const doc = buildDocument({ appHtml: '', meta, dehydratedState: {}, assetTags: '' });
    expect(doc.includes('analytics.hdrobots.com')).toBe(has);
  });

  it('has the script that keeps an early Enter, with the nonce, before the page', () => {
    const doc = buildDocument({ appHtml: '<form>', meta, dehydratedState: {}, assetTags: '' });
    const at = doc.indexOf(`<script nonce="${NONCE_PLACEHOLDER}">${EARLY_SUBMIT_SCRIPT}</script>`);
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(doc.indexOf('<form>'));
  });

  it('emits exactly one canonical, and it is the page canonical', () => {
    const doc = buildDocument({
      appHtml: '<h1>Pricing</h1>',
      meta,
      dehydratedState: {},
      assetTags: '',
    });
    expect(doc.match(/<link rel="canonical"/g) ?? []).toHaveLength(1);
    expect(doc).toContain('href="https://genready.ai/pricing"');
  });

  it('escapes the canonical URL attribute', () => {
    const docWithQuote = buildDocument({
      appHtml: '',
      meta: { ...meta, canonical: 'https://example.com/test"xss' },
      dehydratedState: {},
      assetTags: '',
    });
    // The quote should be escaped as &quot;, so the attribute doesn't break
    expect(docWithQuote).toContain('href="https://example.com/test&quot;xss"');
    expect(docWithQuote).not.toContain('href="https://example.com/test"xss"');
  });

  it('escapes the title attribute', () => {
    const docWithQuote = buildDocument({
      appHtml: '',
      meta: { ...meta, title: 'Test "Title" with <tags>' },
      dehydratedState: {},
      assetTags: '',
    });
    // Special characters in title should be escaped
    expect(docWithQuote).toContain('<title>Test &quot;Title&quot; with &lt;tags&gt;</title>');
    expect(docWithQuote).not.toContain('<title>Test "Title" with <tags></title>');
  });

  it('puts the rendered app inside the root element', () => {
    const doc = buildDocument({
      appHtml: '<h1>Pricing</h1>',
      meta,
      dehydratedState: {},
      assetTags: '',
    });
    expect(doc).toContain('<div id="root"><h1>Pricing</h1></div>');
  });

  it('carries the nonce placeholder on the state script for later substitution', () => {
    const doc = buildDocument({ appHtml: '', meta, dehydratedState: { a: 1 }, assetTags: '' });
    expect(doc).toContain(`<script nonce="${NONCE_PLACEHOLDER}">`);
    expect(doc).toContain('window.__QUERY_STATE__');
  });

  it('escapes dangerous content coming from the dehydrated state', () => {
    const doc = buildDocument({
      appHtml: '',
      meta,
      dehydratedState: { t: '</script><img onerror=x>' },
      assetTags: '',
    });
    // Extract the actual closing script tag by finding it from the end
    const lastScriptClose = doc.lastIndexOf('</script>');
    const stateContent = doc.slice(doc.indexOf('window.__QUERY_STATE__'), lastScriptClose);
    // Dangerous sequences should not appear unescaped in the state
    expect(stateContent).not.toContain('</script>');
    expect(stateContent).not.toContain('<img');
  });

  it('emits the robots directive it is given', () => {
    const doc = buildDocument({
      appHtml: '',
      meta: { ...meta, robots: 'noindex, follow' },
      dehydratedState: {},
      assetTags: '',
    });
    expect(doc).toContain('<meta name="robots" content="noindex, follow">');
  });

  it('renders json-ld when the meta carries it', () => {
    const doc = buildDocument({
      appHtml: '',
      meta: { ...meta, jsonLd: [{ '@type': 'Product', name: 'GenReady' }] },
      dehydratedState: {},
      assetTags: '',
    });
    expect(doc).toContain('application/ld+json');
    expect(doc).toContain('"@type"');
  });
});
