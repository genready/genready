import { describe, expect, it, vi } from 'vitest';
import { load } from 'cheerio';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { CRAWLABILITY_CAPS, CRAWLABILITY_CHECKS } from '@shared/scoreFacts';
import { contentCategories } from '@shared/scoring';
import HowTheScoreWorks from './how-the-score-works';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

const $ = load(
  renderToString(
    <Router ssrPath="/how-the-score-works">
      <HowTheScoreWorks />
    </Router>,
  ),
);
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
const text = squash($('main').text());
const rows = (section: string) =>
  $(`section[aria-labelledby="${section}"] tbody tr`)
    .toArray()
    .map((row) => squash($(row).text()));

describe('the page "How the score works"', () => {
  it('says first what the score is not', () => {
    expect(text).toContain('It does not predict if an AI cites your page');
    expect(text).toContain('we have not tested it against real citations');
    expect(text).toContain('We chose the weights and the limits ourselves');
  });

  it('shows every check with its points', () => {
    const shown = rows('access');
    expect(shown).toHaveLength(CRAWLABILITY_CHECKS.length);
    CRAWLABILITY_CHECKS.forEach(({ label, points, known }, i) => {
      expect(shown[i]).toBe(`${label}${points}${known}`);
    });
    for (const { cap, problem } of CRAWLABILITY_CAPS) {
      expect(text).toContain(`At most ${cap}${problem}`);
    }
  });

  it('shows every content group with the weight of the score', () => {
    const shown = rows('content');
    expect(shown).toHaveLength(contentCategories.length);
    contentCategories.forEach(({ name, weight }, i) => {
      expect(shown[i].startsWith(name)).toBe(true);
      expect(shown[i]).toContain(`${Math.round(weight * 100)}%`);
      expect(shown[i]).not.toContain('undefined');
      expect(shown[i].length).toBeGreaterThan(60);
    });
  });

  it('names both things that an AI model decides', () => {
    expect(text).toContain('an AI model can choose the type, and this can change the score');
    expect(text).toContain('An AI model says if the tone fits');
  });

  it('has one h1, no skipped heading level and links to its sources', () => {
    const levels = $('h1,h2,h3')
      .toArray()
      .map((h) => Number(h.tagName.slice(1)));
    expect(levels.filter((level) => level === 1)).toHaveLength(1);
    levels.slice(1).forEach((level, i) => expect(level - levels[i]).toBeLessThanOrEqual(1));
    expect($('main a[href^="https://"]').length).toBeGreaterThanOrEqual(6);
  });
});
