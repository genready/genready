import { describe, it, expect } from 'vitest';
import { activeSiteCount, canAddSite, describeAddDomainError } from './add-domain-errors';

describe('describeAddDomainError', () => {
  it('turns the Pro site limit into an upgrade prompt that names the limit', () => {
    const view = describeAddDomainError('domain_limit_reached', 'pro');
    expect(view.text).toBe(
      'Your Pro 3 sites plan is full. Delete a site to add this one, or upgrade to Pro 5 sites.',
    );
    expect(view.upgrade).toBe(true);
  });

  it('says the plan size once, in the plan name', () => {
    for (const plan of ['pro1', 'pro3', 'pro5', 'agency10', 'agency25', 'agency50']) {
      const { text } = describeAddDomainError('domain_limit_reached', plan);
      expect(text.match(/\b\d+ sites?\b/g)?.length).toBeLessThanOrEqual(2);
      expect(text).not.toMatch(/plan includes \d+ sites/);
    }
  });

  it('tells a Free user that Free includes 1 site and offers an upgrade', () => {
    const view = describeAddDomainError('domain_limit_reached', 'free');
    expect(view.text).toBe(
      'Your Free plan includes 1 site. Delete it to add another, or upgrade for more.',
    );
    expect(view.upgrade).toBe(true);
  });

  it('offers the next size when legacy Agency is full', () => {
    expect(describeAddDomainError('domain_limit_reached', 'agency')).toEqual({
      text: 'Your Agency 20 sites plan is full. Delete a site to add this one, or upgrade to Agency 25 sites.',
      upgrade: true,
    });
  });

  it('does not offer an upgrade on the top plan', () => {
    expect(describeAddDomainError('domain_limit_reached', 'agency50')).toEqual({
      text: 'Your Agency 50 sites plan is full. Delete a site to add this one, or email support@genready.ai to talk about more.',
      upgrade: false,
    });
  });

  it('says the Agency trial caps the sites and names the date all of them open', () => {
    const trialEndsAt = new Date(Date.now() + 3 * 86_400_000);
    const view = describeAddDomainError('domain_limit_reached', 'agency25', { trialEndsAt });
    expect(view.upgrade).toBe(false);
    expect(view.text).toMatch(
      /^During the trial, Agency tracks up to 10 sites\. All 25 open on \d{1,2} [A-Z][a-z]+ \d{4}\.$/,
    );
  });

  it('reads the trial date from the ISO string the server sends', () => {
    const view = describeAddDomainError('domain_limit_reached', 'agency50', {
      trialEndsAt: '2099-01-19T00:00:00.000Z',
    });
    expect(view.text).toBe(
      'During the trial, Agency tracks up to 10 sites. All 50 open on 19 January 2099.',
    );
  });

  it('uses the normal full-plan text once the trial has ended', () => {
    const view = describeAddDomainError('domain_limit_reached', 'agency25', {
      trialEndsAt: new Date(Date.now() - 86_400_000),
    });
    expect(view.text).toContain('plan is full');
  });

  it('uses the normal text for Agency 10, where the trial cap equals the plan', () => {
    const view = describeAddDomainError('domain_limit_reached', 'agency10', {
      trialEndsAt: new Date(Date.now() + 86_400_000),
    });
    expect(view.text).toContain('plan is full');
  });

  it('says the site is already there instead of adding it twice', () => {
    expect(describeAddDomainError('domain_already_added', 'pro')).toEqual({
      text: 'This site is already in your sites. Open it from the Sites list.',
      upgrade: false,
    });
  });

  it('asks for a valid hostname on bad input', () => {
    expect(describeAddDomainError('invalid input', 'pro').text).toBe(
      'Enter an address such as example.com.',
    );
  });

  it('passes through a readable message it does not know', () => {
    expect(describeAddDomainError('Network down', 'pro')).toEqual({
      text: 'Network down',
      upgrade: false,
    });
  });

  it('never shows a raw snake_case code', () => {
    expect(describeAddDomainError('some_new_code', 'pro').text).not.toMatch(/_/);
  });

  it('tells the user another account has verified the site', () => {
    expect(describeAddDomainError('verified_elsewhere', 'pro')).toEqual({
      text: 'Another GenReady account has already verified this site. If it is yours, contact support@genready.ai.',
      upgrade: false,
    });
  });
});

describe('canAddSite', () => {
  it('stops Free at 1 site', () => {
    expect(canAddSite('free', 0)).toBe(true);
    expect(canAddSite('free', 1)).toBe(false);
  });
  it('lets Pro add up to 3 sites', () => {
    expect(canAddSite('pro', 1)).toBe(true);
    expect(canAddSite('pro', 3)).toBe(false);
  });
  it('lets legacy Agency add up to 20 sites', () => {
    expect(canAddSite('agency', 19)).toBe(true);
    expect(canAddSite('agency', 20)).toBe(false);
  });
  it('lets Agency add up to 50 sites', () => {
    expect(canAddSite('agency50', 49)).toBe(true);
    expect(canAddSite('agency50', 50)).toBe(false);
  });
  it('stops an Agency trial at 10 sites, whatever the plan size', () => {
    const trial = { trialEndsAt: new Date(Date.now() + 86_400_000) };
    expect(canAddSite('agency25', 9, trial)).toBe(true);
    expect(canAddSite('agency25', 10, trial)).toBe(false);
    expect(canAddSite('agency25', 10, { trialEndsAt: new Date(Date.now() - 86_400_000) })).toBe(
      true,
    );
    expect(canAddSite('agency25', 10, { trialEndsAt: null })).toBe(true);
  });
  it('does not cap a Pro trial below the plan', () => {
    expect(canAddSite('pro5', 4, { trialEndsAt: new Date(Date.now() + 86_400_000) })).toBe(true);
  });
  it('allows the click while usage is loading, so the server decides', () => {
    expect(canAddSite(undefined, 3)).toBe(true);
    expect(canAddSite(null, 10)).toBe(true);
  });
});

describe('activeSiteCount', () => {
  it('counts the sites that are not paused', () => {
    expect(
      activeSiteCount([{ pausedAt: null }, { pausedAt: '2026-12-01T00:00:00.000Z' }, {}]),
    ).toBe(2);
    expect(activeSiteCount(undefined)).toBe(0);
  });
});
