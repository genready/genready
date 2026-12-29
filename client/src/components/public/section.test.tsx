import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { load } from 'cheerio';
import { Router } from 'wouter';
import { TRIAL_BUTTON, TRIAL_TERMS } from '@/components/pricing/pricing-content';
import type { useScanLauncher } from '@/hooks/use-scan-launcher';
import { ClosingAction, ExampleCard, PublicSection, StepsSection } from './section';

vi.mock('@/components/url-input-form', () => ({ UrlInputForm: () => <form /> }));

const render = (node: JSX.Element) =>
  load(renderToStaticMarkup(<Router ssrPath="/">{node}</Router>));

describe('the shared parts of the public pages', () => {
  it('labels a section with its title, and keeps the title clear of the header', () => {
    const $ = render(
      <PublicSection id="limits" title="Limits">
        <p>Text</p>
      </PublicSection>,
    );
    expect($('section').attr('aria-labelledby')).toBe('limits');
    expect($('h2#limits').text()).toBe('Limits');
    expect($('h2#limits').attr('class')).toContain('scroll-mt-24');
  });

  it('says next to each example that its numbers are made up', () => {
    const $ = render(<ExampleCard>Score 72</ExampleCard>);
    expect($.text()).toBe('Score 72Example with made-up numbers');
  });

  it('shows the steps in an ordered list', () => {
    const $ = render(
      <StepsSection
        id="how"
        title="How it works"
        steps={[
          { title: 'Add', body: 'Add the site.' },
          { title: 'Scan', body: 'Start it.' },
        ]}
      />,
    );
    expect(
      $('ol > li h3')
        .toArray()
        .map((el) => $(el).text()),
    ).toEqual(['Add', 'Scan']);
  });

  it('ends a page with the trial and with a free scan of one page', () => {
    const scan = {} as ReturnType<typeof useScanLauncher>;
    const $ = render(<ClosingAction title="Start now" body="It is quick." scan={scan} />);
    expect($('h2#start').text()).toBe('Start now');
    expect($('a[href="/pricing"]').text()).toBe(TRIAL_BUTTON);
    expect($.text()).toContain(TRIAL_TERMS);
    expect($('#scan form')).toHaveLength(1);
  });
});
