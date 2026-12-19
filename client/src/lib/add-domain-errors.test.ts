import { describe, it, expect } from 'vitest';
import { canAddSite, describeAddDomainError } from './add-domain-errors';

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
      text: 'Your Agency 50 sites plan is full. Delete a site to add this one, or email kris@genready.ai to talk about more.',
      upgrade: false,
    });
  });

  it('says the site is already there instead of adding it twice', () => {
    expect(describeAddDomainError('domain_already_added', 'pro')).toEqual({
      text: 'This site is already in your sites. Open it from the Sites list.',
      upgrade: false,
    });
  });

  it('asks for a valid hostname on bad input', () => {
    expect(describeAddDomainError('invalid input', 'pro').text).toBe(
      'Enter a domain such as example.com.',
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
      text: 'Another GenReady account has already verified this site. If it is yours, contact kris@genready.ai.',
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
  it('allows the click while usage is loading, so the server decides', () => {
    expect(canAddSite(undefined, 3)).toBe(true);
    expect(canAddSite(null, 10)).toBe(true);
  });
});
