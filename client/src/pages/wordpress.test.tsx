import { existsSync, readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { staticPageMeta } from '@shared/pageMeta';
import { PLANS } from '@shared/plans';
import WordPress from './wordpress';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

const html = renderToString(
  <QueryClientProvider client={new QueryClient()}>
    <Router ssrPath="/wordpress">
      <WordPress />
    </Router>
  </QueryClientProvider>,
).replace(/<!-- -->/g, '');

describe('WordPress page', () => {
  it('states the site count of the Agency plan from the plan table', () => {
    expect(html).toContain(
      `The ${PLANS.agency10.label} plan includes ${PLANS.agency10.monitoredDomains} to ${PLANS.agency50.monitoredDomains} sites`,
    );
  });

  const text = html
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');
  /** The text of the page from one heading to the next. */
  const part = (from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));

  it('leads with the AI bots: headline, numbers, first card and its picture', () => {
    expect(html.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe(
      'See which AI bots visit your WordPress site, and which ones get blocked',
    );
    const hero = text.slice(0, text.indexOf('What you get without an account'));
    expect(hero).toContain('GenReady counts the visits of 17 AI and search bots');
    expect(hero).toContain('17 AI and search bots');
    expect(hero).not.toContain('robots.txt parsers');

    const free = part('What you get without an account', 'A free account in one click');
    expect(free.indexOf('Which AI bots visit your site')).toBeLessThan(
      free.indexOf('A score for any public page'),
    );
    expect(free).toContain('To count the bots, open the "AI bots" tab and click "Turn on".');
    const picture = html.match(/<img[^>]*wordpress-ai-bots\.webp[^>]*>/)?.[0] ?? '';
    expect(picture).toMatch(/alt="[^"]{20,}"/);
    expect(picture).toContain('width="1098"');
    expect(picture).toContain('height="650"');
    expect(existsSync('client/public/images/wordpress-ai-bots.webp')).toBe(true);
  });

  it('has the same title and description in the browser and on the server', () => {
    const source = readFileSync('client/src/pages/wordpress.tsx', 'utf8');
    const meta = staticPageMeta('/wordpress');
    expect(meta?.title).toBe('AI Bot Tracker for WordPress | Free Plugin by GenReady');
    expect(source).toContain(`'${meta?.title}'`);
    expect(source).toContain(`'${meta?.description}'`);
  });

  it('shows the "AI bots" check as a free feature, with its limits', () => {
    const free = part('What you get without an account', 'A free account in one click');
    for (const sentence of [
      'Which AI bots visit your site, and which ones does it refuse?',
      'came to your site in the last 30 days',
      'is off until an administrator turns it on',
      'It does not work on a multisite network.',
      'It does not see a visit that a page cache answers before WordPress starts, so the numbers can be too low on a site with a page cache.',
      'It cannot see a refusal by your host or by Cloudflare',
    ]) {
      expect(free).toContain(sentence);
    }
  });

  it('names the weekly download in the list of what the plugin sends', () => {
    const sent = part('What the plugin sends, and when', 'For agencies');
    expect(sent).toContain('Nothing until an administrator clicks a button');
    expect(sent).toContain('once a week while the check is on');
    expect(sent).toContain(
      'GenReady receives the IP address of your server and the plugin version.',
    );
    expect(sent).toContain('It does not receive your site address, your counts');
  });

  // LlmsTxtFix::site_input(), JsonLdFix::preview() and wp_facts(), OAuth::revoke() of the plugin.
  it('names all that a fix preview and a disconnect send', () => {
    const sent = part('What the plugin sends, and when', 'For agencies');
    expect(sent).toContain('your current llms.txt, your site title and tagline, and the titles');
    expect(sent).toContain('the ID of your GenReady report');
    expect(sent).toContain('If your home page shows your latest posts, it sends your site title');
    expect(sent).toContain('dates of that one post or page');
    expect(sent).toContain('A request to end the connection');
  });

  it('links to the plugin in the WordPress.org directory and shows the install steps', () => {
    expect(html).toContain('href="https://wordpress.org/plugins/genready/"');
    expect(html).toContain('href="https://github.com/genready/genready-wordpress-plugin"');
    expect(html).not.toContain('github.com/odb366');
    expect(text).toContain('GenReady is free in the WordPress.org plugin directory.');
    expect(text).toContain('Click Install, then Activate.');
    expect(text).not.toContain('is coming to');
  });

  it('says what deactivate and delete do with the bot counts, also in the structured data', () => {
    const jsonLd = html.slice(html.indexOf('FAQPage'), html.indexOf('BreadcrumbList'));
    for (const answers of [text.slice(text.indexOf('Questions people ask')), jsonLd]) {
      expect(answers).toContain('Your settings, results and bot counts stay.');
      expect(answers).toContain('removes its file from the mu-plugins folder');
      expect(answers).toContain('removes the table with the bot counts');
      expect(answers).not.toContain('Nothing is deleted.');
    }
  });

  it('describes version 1.4.1 of the plugin', () => {
    expect(text).toContain('Version 1.4.1');
    expect(text).toContain('tested up to 7.2');
    expect(text).toContain('"Check AI readiness"');
    expect(text).not.toContain('Check this page');
  });
});
