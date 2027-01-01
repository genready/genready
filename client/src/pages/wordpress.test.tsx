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

  const picture = (name: string) =>
    html.match(new RegExp(`<img[^>]*${name}\\.webp[^>]*>`))?.[0] ?? '';

  it('leads with scan and fix: headline, line below it, score picture', () => {
    expect(html.match(/<h1[^>]*>([^<]*)<\/h1>/)?.[1]).toBe(
      'Get your WordPress site cited by ChatGPT, Claude and Perplexity',
    );
    const hero = text.slice(0, text.indexOf('Scan, see what is wrong, fix it'));
    expect(hero).toContain('GenReady scans your pages as an AI crawler does');
    expect(hero).toContain('The scan is free and needs no account. The fixes need a paid plan.');
    expect(hero).not.toMatch(/AI bots|17 AI/);
    expect(text).toContain('No tool can promise a citation.');

    const score = picture('wordpress-score');
    expect(score).toMatch(/alt="[^"]{20,}"/);
    expect(score).toContain('width="1098"');
    expect(score).toContain('height="420"');
    expect(existsSync('client/public/images/wordpress-score.webp')).toBe(true);
    expect(html.indexOf('wordpress-score.webp')).toBeLessThan(
      html.indexOf('What you get without an account'),
    );
  });

  it('shows the scan, then the fixes, then the AI bots', () => {
    const order = [
      'Scan, see what is wrong, fix it',
      'What you get without an account',
      'Fixes with a paid plan',
      'Also included: see which AI bots visit your site',
      'A free account in one click',
      'What the plugin sends, and when',
    ].map((heading) => text.indexOf(heading));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((x, y) => x - y));
  });

  it('says how to fix a problem, and shows the site issues as a part of the paid plans', () => {
    expect(part('Scan, see what is wrong, fix it', 'What you get without an account')).toContain(
      'Most content and crawlability problems also say how to fix them.',
    );
    const paid = part('Fixes with a paid plan', 'Also included: see which AI bots visit your site');
    expect(paid).toContain('The problems of your whole site');
    expect(paid).toContain('you can scan the whole site once a week');
    expect(paid).toContain('on genready.ai');
    expect(paid).not.toContain('GenReady also scans');
    const sent = part('What the plugin sends, and when', 'For agencies');
    expect(sent).toContain('The "Site issues" tab, when you open it or click "Refresh"');
    expect(sent).toContain('A request for the last site scan, with the key of your site.');
  });

  it('has the same title and description in the browser and on the server', () => {
    const source = readFileSync('client/src/pages/wordpress.tsx', 'utf8');
    const meta = staticPageMeta('/wordpress');
    expect(meta?.title).toBe('Get Your WordPress Site Cited by ChatGPT | GenReady Plugin');
    expect(source).toContain(`'${meta?.title}'`);
    expect(source).toContain(`'${meta?.description}'`);
  });

  it('shows the "AI bots" check as a free feature, with its limits', () => {
    const bots = part(
      'Also included: see which AI bots visit your site',
      'A free account in one click',
    );
    expect(picture('wordpress-ai-bots')).toMatch(/alt="[^"]{20,}"/);
    for (const sentence of [
      'To count the bots, open the "AI bots" tab and click "Turn on".',
      'came to your site in the last 30 days',
      'is off until an administrator turns it on',
      'It does not work on a multisite network.',
      'It does not see a visit that a page cache answers before WordPress starts, so the numbers can be too low on a site with a page cache.',
      'It cannot see a refusal by your host or by Cloudflare',
    ]) {
      expect(bots).toContain(sentence);
    }
  });

  it('names the weekly download in the list of what the plugin sends', () => {
    const sent = part('What the plugin sends, and when', 'For agencies');
    expect(sent).toContain(
      'Nothing until an administrator clicks a button on the GenReady page or in the editor.',
    );
    expect(sent).toContain('"Scan this page" in the editor');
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

  // The readme of the plugin links here for the full list, so this page has every detail.
  it('has the details that the short readme leaves out', () => {
    const sent = part('What the plugin sends, and when', 'For agencies');
    for (const sentence of [
      'The plugin keeps a random key for each result',
      '/wp-json/genready/v1/proof/',
      'within 2 minutes',
      'so GenReady receives your IP address',
      'It compares the IP address with public lists, in memory, and does not store it.',
      '0-genready-bots.php',
      'If WordPress cannot delete the file, it stays and does nothing.',
      'the logs of Wordfence and All-In-One Security (AIOS)',
      'The plugin deletes counts that are older than 30 days',
      'about once every 7 days',
      'the site loses its verified status',
    ]) {
      expect(sent).toContain(sentence);
    }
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

  it('describes version 1.6.0 of the plugin', () => {
    expect(text).toContain('Version 1.6.0');
    expect(text).toContain('tested up to 7.2');
    expect(text).toContain('"Check AI readiness"');
    expect(text).not.toContain('Check this page');
  });
});
