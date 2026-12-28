import { describe, expect, it } from 'vitest';
import { evaluateAssertion } from '../services/findings/assertions';
import { loadHtml } from '../utils/htmlDepth';
import { imageAltCoverage } from '../utils/imageAlt';
import { expectLinearGrowth, many } from './helpers/growth';

const count = (html: string) => {
  const { total, handled } = imageAltCoverage(loadHtml(html));
  return `${handled} of ${total}`;
};

/** The /pricing page of 2026-12: the logo of the header and of the footer. */
const LOGO = '<a href="/"><img src="/logo.svg" alt=""><span>GenReady</span></a>';

describe('imageAltCoverage', () => {
  it.each([
    ['an alt text', '<img alt="An anvil">'],
    ['alt=""', '<img alt="">'],
    ['alt without a value', '<img alt>'],
    ['an alt of spaces', '<img alt="  ">'],
    ['aria-hidden', '<img aria-hidden="true">'],
    ['role presentation', '<img role="presentation">'],
    ['role none', '<img role="none">'],
    ['two roles', '<img role="none presentation">'],
    ['a parent with aria-hidden', '<div aria-hidden="true"><p><img></p></div>'],
    ['an aria-label', '<img aria-label="An anvil">'],
    ['an empty alt next to text in a link', LOGO],
    ['an empty alt next to text in a button', '<button><img alt=""> Save</button>'],
    ['an empty alt in a link with an aria-label', '<a href="/" aria-label="Home"><img alt=""></a>'],
    ['an empty alt in a link with a title', '<a href="/" title="Home"><img alt=""></a>'],
    [
      'an empty alt in a link with a label deeper',
      '<a href="/"><img alt=""><svg aria-label="Home"></svg></a>',
    ],
    ['an empty alt in an anchor without an address', '<a name="top"><img alt=""></a>'],
    [
      'an empty alt in a link that is hidden',
      '<div aria-hidden="true"><a href="/"><img alt=""></a></div>',
    ],
  ])('counts as handled: %s', (_name, html) => {
    expect(count(html)).toBe('1 of 1');
  });

  it.each([
    ['no alt', '<img src="a.png">'],
    ['no alt, next to text in a link', '<a href="/"><img> Home</a>'],
    ['an empty aria-label', '<img aria-label=" ">'],
    ['aria-hidden="false"', '<img aria-hidden="false">'],
    ['only a title', '<img title="An anvil">'],
    ['an empty alt alone in a link', '<a href="/"> <span><img alt=""></span>&nbsp;</a>'],
    ['an empty alt alone in a button', '<button><img alt=""></button>'],
    ['an empty alt alone in a role=button', '<div role="button"><img alt=""></div>'],
    ['an empty label and title', '<a href="/" aria-label="" title=" "><img alt=""></a>'],
    ['text for the eye only', '<a href="/"><img alt=""><i aria-hidden="true">x</i></a>'],
    [
      'a script, a style and a fallback are no name',
      '<a href="/"><img alt=""><script>x</script><style>b{}</style><noscript>Turn it on</noscript></a>',
    ],
    ['the text of an outer link', '<a href="/">Home <button><img alt=""></button></a>'],
  ])('counts as not handled: %s', (_name, html) => {
    expect(count(html)).toBe('0 of 1');
  });

  it('takes the alt text of another image as the name of the link', () => {
    expect(count('<a href="/"><img alt=""><img alt="Home"></a>')).toBe('2 of 2');
    expect(count('<a href="/"><img alt=""><img alt=""></a>')).toBe('0 of 2');
    // The name of an inner button is a part of the name of the link around it.
    const nested = '<img alt=""><button aria-label="Home"><img alt=""></button>';
    expect(count(`<a href="/">${nested}</a>`)).toBe('2 of 2');
  });

  it('counts the images that $("img") finds', () => {
    const $ = loadHtml('<img alt="A"><template><img><p>x</p></template><svg><image/></svg>');
    expect(imageAltCoverage($).total).toBe($('img').length);
  });

  it('gives 100% for a page without images, and for logos next to text in a link', () => {
    expect(imageAltCoverage(loadHtml('<p>Text</p>'))).toEqual({
      total: 0,
      handled: 0,
      percent: 100,
    });
    expect(imageAltCoverage(loadHtml(LOGO + LOGO)).percent).toBe(100);
  });

  it('stays fast with many images in one link, and in many nested buttons', async () => {
    const read = (html: string) => imageAltCoverage(loadHtml(html));
    await expectLinearGrowth((n) => `<a href="/">${many(n, () => '<img alt="">')}</a>`, read);
    const nested = many(400, () => '<div role="button"><img alt="">');
    await expectLinearGrowth((n) => nested + many(n, () => '<img alt="">'), read);
  });
});

describe('the check of a finding', () => {
  const URL = 'https://a.test/pricing';
  const verify = (html: string) =>
    evaluateAssertion(
      { check: 'alt_text_coverage', url: URL, minPercent: 100 },
      { pages: { [URL]: { status: 200, finalUrl: URL, html } } },
    );

  it('gives the same answer as the scan', () => {
    expect(verify(LOGO + LOGO).passed).toBe(true);
    const outcome = verify(`${LOGO}<a href="/"><img alt=""></a><img>`);
    expect(outcome.passed).toBe(false);
    expect(outcome.detail).toBe(
      '1 of 3 images have alt text or are correctly marked as decorative (33%), needed 100%.',
    );
  });

  it('does not round 299 of 300 images up to all of them', () => {
    const outcome = verify('<img alt="">'.repeat(299) + '<img>');
    expect(outcome.passed).toBe(false);
    expect(outcome.detail).toContain('(99%)');
  });
});
