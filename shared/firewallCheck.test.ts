import { describe, it, expect } from 'vitest';
import { firewallCheckView } from './firewallCheck';

describe('how the report shows the firewall check', () => {
  it('says "Check needed" when crawler names were refused from our server', () => {
    const view = firewallCheckView({
      status: 'Warn',
      message: 'm',
      blockedUserAgents: ['OAI-SearchBot'],
      verified: false,
    });
    expect(view.label).toBe('Check needed');
    expect(view.namesLabel).toBe('Refused names');
    expect(view.claimsBlock).toBe(false);
    expect(view.recommendation).toMatch(/real crawler may still get through/);
  });

  it('says "Not verified" when the check got no usable answer', () => {
    const view = firewallCheckView({
      status: 'Warn',
      message: 'm',
      blockedUserAgents: [],
      unverifiedUserAgents: ['OAI-SearchBot'],
      verified: false,
    });
    expect(view.label).toBe('Not verified');
    expect(view.recommendation).toBeNull();
  });

  it('says "No blocks" on a pass, and shows what was tested', () => {
    const view = firewallCheckView({
      status: 'Pass',
      message: 'The site served the page to all 3 AI crawler names we tried.',
      blockedUserAgents: [],
      verified: false,
    });
    expect(view.label).toBe('No blocks');
    expect(view.text).toBe('The site served the page to all 3 AI crawler names we tried.');
  });

  it('keeps the wording of a report from before the change', () => {
    const view = firewallCheckView({
      status: 'Fail',
      message: 'All tested AI bots are blocked (PerplexityBot, GPTBot, ClaudeBot).',
      blockedUserAgents: ['PerplexityBot', 'GPTBot', 'ClaudeBot'],
    });
    expect(view.label).toBe('Blocks detected');
    expect(view.namesLabel).toBe('Blocked bots');
    expect(view.claimsBlock).toBe(true);
  });

  it('has a default for a report with no firewall check', () => {
    expect(firewallCheckView(undefined).label).toBe('No blocks');
  });
});
