import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { load } from 'cheerio';
import { Router } from 'wouter';
import { BRIEFS_PER_MONTH, GAP_LIST_SIZE, GAP_WINDOW_DAYS, PROVE_WEEKS } from '@shared/aiGaps';
import { MAX_TRACK_PROMPTS, SETUP_PROMPTS } from '@shared/aiTracking';
import { PLANS, TRIAL_DAYS } from '@shared/plans';
import { staticPageMeta } from '@shared/pageMeta';
import { productPageProblems } from '@/components/public/test-utils';
import { ENGINE_LABELS } from '@/lib/ai-visibility';
import { PRODUCT_LINKS, shownLinks } from '@/lib/public-nav';
import AiVisibility from './ai-visibility';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/components/url-input-form', () => ({ UrlInputForm: () => <form /> }));
vi.mock('@/components/signup-prompt-dialog', () => ({ SignupPromptDialog: () => null }));
vi.mock('@/components/upgrade-prompt-dialog', () => ({ UpgradePromptDialog: () => null }));
vi.mock('@/hooks/use-scan-launcher', () => ({
  useScanLauncher: () => ({ upgradePromptData: {} }),
}));

const render = () =>
  renderToString(
    <Router ssrPath="/ai-visibility">
      <AiVisibility />
    </Router>,
  );
const html = render();
const $ = load(html);
const squash = (value: string) => value.replace(/\s+/g, ' ').trim();
const text = squash($('main').text());
const part = (id: string) => $(`section[aria-labelledby="${id}"]`);

describe('the page about AI visibility', () => {
  it('follows the rules of a product page', () => {
    expect(productPageProblems(html, '/ai-visibility')).toEqual([]);
  });

  it('says the result first, then how it works', () => {
    expect(squash($('h1').text())).toBe('See if AI answers name you, and where to add your site');
    const ids = $('main h2')
      .toArray()
      .map((el) => $(el).attr('id'));
    expect(ids).toEqual(['how', 'places', 'after', 'limits', 'faq', 'start']);
  });

  it('names each engine, and takes the numbers from the code', () => {
    for (const engine of Object.values(ENGINE_LABELS)) expect(text).toContain(engine);
    expect(text).toContain(`up to ${MAX_TRACK_PROMPTS} questions`);
    expect(text).toContain(`suggest ${SETUP_PROMPTS}`);
    expect(text).toContain(`up to ${GAP_LIST_SIZE} places`);
    expect(text).toContain(`last ${GAP_WINDOW_DAYS / 7} weeks`);
    expect(text).toContain(`for ${PROVE_WEEKS} weeks`);
    expect(text).toContain(`$${PLANS.pro1.monthlyPrice} a month`);
    expect(text).toContain(`${TRIAL_DAYS}-day free trial`);
  });

  it('states the limit of the plans, and promises no citation', () => {
    expect(squash(part('limits').text())).toContain(
      `${BRIEFS_PER_MONTH} plans for each site in a month`,
    );
    expect(text).toContain('raise your chance to be cited');
    expect(text).not.toMatch(/a plan for each place|guarantee|will be cited/i);
  });

  it('says what a free account gets, and that tracking needs a paid plan', () => {
    expect(text).toContain(
      'A free account gets one AI snapshot: we ask 5 questions in 4 AI engines',
    );
    expect(text).toContain('Tracking is part of the');
    expect(text).not.toContain('The Free plan does not track AI answers');
  });

  it('shows three places that nobody can click, because nothing would happen', () => {
    const example = part('places').find('[inert]');
    expect(example).toHaveLength(1);
    expect(example.find('li[class*="border-l-"]')).toHaveLength(3);
    const outside = part('places').clone();
    outside.find('[inert]').remove();
    expect(outside.find('button')).toHaveLength(0);
    // What the example shows is also in the text, for a reader who does not get the example.
    expect(squash(outside.text())).toMatch(/post ideas.*pitch email.*page outline/i);
  });

  it('does not name a source that is switched off', () => {
    expect(text).toContain('Reddit');
    expect(text).not.toMatch(/\bX\b|Twitter/);
  });

  it('gives the same HTML on each day', () => {
    vi.useFakeTimers({ now: new Date('2027-03-04T10:00:00Z') });
    expect(render()).toBe(html);
    vi.useRealTimers();
  });

  it('is in the product menu and has its own title', () => {
    expect(shownLinks(PRODUCT_LINKS)[1]).toEqual({
      href: '/ai-visibility',
      label: 'AI visibility',
    });
    expect(staticPageMeta('/ai-visibility')).toMatchObject({
      title: 'AI Visibility | See If ChatGPT and Google AI Name You',
    });
  });
});
