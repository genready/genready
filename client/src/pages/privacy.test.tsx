import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import Privacy from './privacy';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

const html = renderToString(
  <Router ssrPath="/privacy">
    <Privacy />
  </Router>,
).replace(/<!-- -->/g, '');
const thirdParties = html.slice(
  html.indexOf('5. Third-party services'),
  html.indexOf('6. International'),
);

describe('Privacy policy', () => {
  // Every outside service the server sends personal data to. When code starts
  // calling a new one, add it here and to section 5 in the same change.
  it.each([
    ['Hetzner', 'hosting'],
    ['Neon', 'DATABASE_URL'],
    ['Google OAuth', 'passport-google-oauth20'],
    ['Cloudflare', 'Turnstile, and the Umami script on analytics.hdrobots.com'],
    ['Resend', 'RESEND_API_KEY'],
    ['OpenAI', 'OPENAI_API_KEY'],
    ['Anthropic', 'ANTHROPIC_API_KEY'],
    ['Google', 'GEMINI_API_KEY'],
    ['Groq', 'GROQ_API_KEY'],
    ['OpenRouter', 'embeddingService.ts, page text for embeddings'],
    ['Site-shot', 'analysisWorker.ts captureScreenshot, scanned URLs'],
    ['Polar', 'POLAR_ACCESS_TOKEN'],
  ])('lists %s in section 5 (%s)', (name) => {
    expect(thirdParties).toContain(name);
  });

  it('does not say the analytics share nothing, since Cloudflare delivers the script', () => {
    expect(html).not.toContain('no data is shared with third parties');
  });
});

describe('Privacy policy: WordPress plugin', () => {
  it('describes what the plugin sends, rendered on the server', () => {
    const section = html.slice(
      html.indexOf('2.7 WordPress plugin'),
      html.indexOf('3. How we use your data'),
    );
    expect(html).toContain('2.7 WordPress plugin');
    expect(section).toContain('only when a site administrator uses it');
    expect(section).toContain(
      'To check a page without an account, it sends the site address, the page address',
    );
    expect(section).toContain('The plugin can show the result for 30 days.');
    expect(section).toContain(
      'If nobody sets the password within 30 days, we delete the account and its data.',
    );
    expect(section).toContain('the titles, addresses and types of published pages and posts');
    expect(section).toContain('sets no cookies');
  });

  it('promises the 30-day deletion in Data retention', () => {
    const retention = html.slice(html.indexOf('7. Data retention'), html.indexOf('8. Your rights'));
    expect(retention).toContain(
      'If nobody sets the password of an account that the WordPress plugin created within 30 days, we delete the account and all its data.',
    );
  });
});

describe('Privacy policy: marketing email', () => {
  const section = html.slice(
    html.indexOf('id="marketing-email"'),
    html.indexOf('3. How we use your data'),
  );

  it('has an anchored section with the consent record, basis and withdrawal', () => {
    expect(html).toContain('id="marketing-email"');
    expect(section).toContain('Art. 6(1)(a)');
    expect(section).toContain('account page');
    expect(section).toMatch(/we remove\s+the\s+record/);
    expect(section).not.toMatch(/delete\s+the\s+record/);
    expect(section).toContain('We send no marketing email without your consent.');
  });

  it('points to the section from the legal basis list', () => {
    const basis = html.slice(html.indexOf('4. Legal basis'), html.indexOf('5. Third-party'));
    expect(basis).toContain('href="#marketing-email"');
  });

  it('shows the new date', () => {
    expect(html).toContain('Last updated: December 11, 2026');
  });
});

describe('Privacy policy: Google Search Console data', () => {
  const section = html.slice(
    html.indexOf('id="google-search-console"'),
    html.indexOf('3. How we use your data'),
  );

  it('has an anchored section', () => {
    expect(html).toContain('id="google-search-console"');
    expect(section).toContain('Google Search Console data');
  });

  it('says what is read, what is stored, how long and how to delete', () => {
    expect(section).toContain('clicks and impressions');
    expect(section).toContain('paid plan');
    expect(section).toContain('90 days');
    expect(section).toContain('Disconnect');
    expect(section).toContain('Domains page');
    expect(section).toContain('encrypted');
  });

  it('carries the Limited Use sentence word for word', () => {
    const text = section
      .replace(/<[^>]+>/g, '')
      .replace(/&#x27;/g, "'")
      .replace(/\s+/g, ' ');
    expect(text).toContain(
      "GenReady's use and transfer to any other app of information received from Google APIs will adhere to the Google API Services User Data Policy, including the Limited Use requirements.",
    );
  });

  it('links the Google API Services User Data Policy', () => {
    expect(section).toMatch(
      /<a [^>]*href="https:\/\/developers\.google\.com\/terms\/api-services-user-data-policy"[^>]*>Google API Services User Data Policy<\/a>/,
    );
  });

  it('says what the first sync on a paid plan loads', () => {
    const text = section.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(text).toContain('up to 16 months of past days');
  });

  it('lists the Search Console API in section 5', () => {
    expect(thirdParties).toContain('Google (Search Console API)');
  });

  it('promises the deletion in Data retention', () => {
    const retention = html.slice(html.indexOf('7. Data retention'), html.indexOf('8. Your rights'));
    expect(retention).toContain('Search Console');
    expect(retention).toContain('90 days');
  });
});
