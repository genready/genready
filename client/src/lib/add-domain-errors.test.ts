import { describe, it, expect } from 'vitest';
import { describeAddDomainError } from './add-domain-errors';

describe('describeAddDomainError', () => {
  it('turns the Pro site limit into an upgrade prompt that names the limit', () => {
    const view = describeAddDomainError('domain_limit_reached', 'pro');
    expect(view.text).toBe(
      'Your Pro plan includes 3 sites. Delete a site to add this one, or upgrade for more.',
    );
    expect(view.upgrade).toBe(true);
  });

  it('tells a Free user that Free includes 1 site and offers an upgrade', () => {
    const view = describeAddDomainError('domain_limit_reached', 'free');
    expect(view.text).toBe(
      'Your Free plan includes 1 site. Delete it to add another, or upgrade for more.',
    );
    expect(view.upgrade).toBe(true);
  });

  it('explains the weekly limit instead of showing a code', () => {
    const view = describeAddDomainError('weekly_cap_reached', 'pro');
    expect(view.text).toContain('one analysis per site each week');
    expect(view.upgrade).toBe(false);
  });

  it('does not offer an upgrade on the top plan', () => {
    expect(describeAddDomainError('domain_limit_reached', 'agency')).toEqual({
      text: 'Your Agency plan includes 10 sites. Delete a site to add this one, or email kris@genready.ai to talk about more.',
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
