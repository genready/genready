import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { UrgencyTrigger } from '@shared/urgencyTriggers';
import { UrgencyPanel } from './urgency-panel';

const render = (triggers: UrgencyTrigger[]) =>
  renderToString(<UrgencyPanel triggers={triggers} onSeeFixes={() => {}} />).replace(
    /<!-- -->/g,
    '',
  );

describe('UrgencyPanel', () => {
  it('renders nothing for an empty list', () => {
    expect(render([])).toBe('');
  });

  it('states each trigger in the final copy', () => {
    const html = render([
      { key: 'robots', blocked: ['OAI-SearchBot', 'PerplexityBot'], total: 6 },
      { key: 'firewall' },
      { key: 'jsGap', missingPercent: 62 },
    ]);
    expect(html).toContain('This scan found problems that stop AI search from citing this page');
    expect(html).toContain('robots.txt blocks 2 of 6 AI search bots: OAI-SearchBot, PerplexityBot');
    expect(html).toContain('Your server turned away an AI crawler, so it could not read this page');
    expect(html).toContain('AI crawlers miss 62% of this page because it needs JavaScript');
  });

  it('words the issues line for one issue on its own', () => {
    expect(render([{ key: 'issues', count: 1 }])).toContain(
      '1 critical or high-severity issue is open',
    );
  });

  it('words the issues line for several issues on their own', () => {
    expect(render([{ key: 'issues', count: 4 }])).toContain(
      '4 critical or high-severity issues are open',
    );
  });

  it('says "more" when another trigger shows', () => {
    const html = render([{ key: 'firewall' }, { key: 'issues', count: 1 }]);
    expect(html).toContain('1 more critical or high-severity issue is open');
    const many = render([{ key: 'firewall' }, { key: 'issues', count: 3 }]);
    expect(many).toContain('3 more critical or high-severity issues are open');
  });

  it('leads to the fixes, not to sign-up', () => {
    const html = render([{ key: 'firewall' }]);
    expect(html).toContain('See how to fix this');
    expect(html).not.toMatch(/sign up|register/i);
  });

  it('stays out of the printed report', () => {
    expect(render([{ key: 'firewall' }])).toMatch(/class="[^"]*print-hide/);
  });
});
