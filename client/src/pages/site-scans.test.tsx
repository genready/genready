import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { load } from 'cheerio';
import { Router } from 'wouter';
import { PLANS, RESCANS_PER_SITE_PER_DAY, TRIAL_DAYS } from '@shared/plans';
import { staticPageMeta } from '@shared/pageMeta';
import { PRODUCT_LINKS, shownLinks } from '@/lib/public-nav';
import { productPageProblems } from '@/components/public/test-utils';
import SiteScans from './site-scans';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/components/url-input-form', () => ({ UrlInputForm: () => <form /> }));
vi.mock('@/components/signup-prompt-dialog', () => ({ SignupPromptDialog: () => null }));
vi.mock('@/components/upgrade-prompt-dialog', () => ({ UpgradePromptDialog: () => null }));
vi.mock('@/hooks/use-scan-launcher', () => ({
  useScanLauncher: () => ({ upgradePromptData: {} }),
}));

const html = renderToString(
  <Router ssrPath="/site-scans">
    <SiteScans />
  </Router>,
);
const $ = load(html);
const squash = (value: string) => value.replace(/\s+/g, ' ').trim();
const text = squash($('main').text());

describe('the page about site scans', () => {
  it('follows the rules of a product page', () => {
    expect(productPageProblems(html, '/site-scans')).toEqual([]);
  });

  it('asks the question of the reader and answers it in this order', () => {
    expect(squash($('h1').text())).toBe('Is my whole site ready for AI?');
    const ids = $('main h2')
      .toArray()
      .map((el) => $(el).attr('id'));
    expect(ids).toEqual(['how', 'result', 'week', 'faq', 'start']);
  });

  it('promises one site scan per week and no scan that starts by itself', () => {
    // sortIssues() puts the severity before the number of pages.
    expect(text).toContain('with the most serious problems at the top');
    expect(text).toContain('one site scan per week');
    expect(text).toContain('No site scan starts by itself');
    expect(text).toContain(`up to ${RESCANS_PER_SITE_PER_DAY} times a day`);
    expect(text).not.toMatch(/weekly site scan|every week/i);
  });

  it('shows a score for each section, and says that the numbers are made up', () => {
    const example = squash($('section[aria-labelledby="result"]').text());
    for (const part of ['72', 'Blog', '88', 'Docs', '71', 'Product', '43']) {
      expect(example).toContain(part);
    }
    expect(example).toContain('Example with made-up numbers');
  });

  it('takes the price, the trial and the limits from the code', () => {
    expect(text).toContain(`$${PLANS.pro1.monthlyPrice} a month`);
    expect(text).toContain(`${TRIAL_DAYS}-day free trial`);
    expect(text).toContain(PLANS.pro1.siteAnalysisPageCap.toLocaleString('en-US'));
    expect(text).toContain(PLANS.agency10.siteAnalysisPageCap.toLocaleString('en-US'));
  });

  it('is the first product page in the menu, and has its own title', () => {
    expect(shownLinks(PRODUCT_LINKS)[0]).toEqual({
      href: '/site-scans',
      label: 'Page and site scans',
    });
    expect(staticPageMeta('/site-scans')).toMatchObject({
      title: 'Site Scans | Is Your Whole Site Ready for AI?',
    });
  });
});
