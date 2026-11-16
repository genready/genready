import { describe, it, expect } from 'vitest';
import { firewallCheckView, pageBlockedByFirewall } from './firewallCheck';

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

  it('states a block when the site refused our own crawler and served a browser name', () => {
    const view = firewallCheckView(
      { status: 'Warn', message: 'm', blockedUserAgents: ['OAI-SearchBot'], verified: false },
      { status: 403 },
    );
    expect(view.label).toBe('Blocking detected');
    expect(view.claimsBlock).toBe(true);
    expect(view.text).toMatch(/refused our crawler, GenReadyBot, with HTTP 403/);
    expect(view.recommendation).toMatch(/come from the page a browser gets/);
  });

  it('has a default for a report with no firewall check', () => {
    expect(firewallCheckView(undefined).label).toBe('No blocks');
  });
});

describe('which pages count as blocked by a firewall in the site access map', () => {
  it('counts a page where the site refused our own crawler', () => {
    expect(
      pageBlockedByFirewall({
        wafAnalysis: { status: 'Warn', message: 'm' },
        botRefusal: { status: 403 },
      }),
    ).toBe(true);
  });

  it('does not count a page where only names sent from our server were refused', () => {
    expect(
      pageBlockedByFirewall({
        wafAnalysis: {
          status: 'Warn',
          message: 'm',
          blockedUserAgents: ['OAI-SearchBot'],
          verified: false,
        },
      }),
    ).toBe(false);
  });

  it('still counts a report from before the change that failed the check', () => {
    expect(pageBlockedByFirewall({ wafAnalysis: { status: 'Fail', message: 'm' } })).toBe(true);
  });

  it('does not count a page with no crawlability data', () => {
    expect(pageBlockedByFirewall(undefined)).toBe(false);
  });
});
