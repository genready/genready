import { describe, it, expect } from 'vitest';
import { canSubmitDeletion, describeDeletionError } from './delete-account';

describe('canSubmitDeletion', () => {
  const base = { accountEmail: 'kris@example.com', needsPassword: false, password: '' };

  it('waits until the typed email matches the account', () => {
    expect(canSubmitDeletion({ ...base, typedEmail: '' })).toBe(false);
    expect(canSubmitDeletion({ ...base, typedEmail: 'kris@example.co' })).toBe(false);
    expect(canSubmitDeletion({ ...base, typedEmail: 'kris@example.com' })).toBe(true);
  });

  it('ignores case and surrounding spaces, as the server does', () => {
    expect(canSubmitDeletion({ ...base, typedEmail: '  KRIS@example.com ' })).toBe(true);
  });

  it('also needs a password on a password account', () => {
    const withPassword = { ...base, needsPassword: true, typedEmail: 'kris@example.com' };
    expect(canSubmitDeletion({ ...withPassword, password: '' })).toBe(false);
    expect(canSubmitDeletion({ ...withPassword, password: 'secret' })).toBe(true);
  });
});

describe('describeDeletionError', () => {
  function apiError(code: string, message: string) {
    return Object.assign(new Error(message), { status: 409, body: { code, message } });
  }

  it('points a paying user at Billing', () => {
    const view = describeDeletionError(
      apiError('SUBSCRIPTION_ACTIVE', 'Your subscription is still set to renew.'),
    );
    expect(view.showBillingLink).toBe(true);
    expect(view.message).toBe('Your subscription is still set to renew.');
  });

  it("shows the server's own message for other refusals", () => {
    const view = describeDeletionError(
      apiError('PASSWORD_INCORRECT', 'That password is incorrect.'),
    );
    expect(view).toEqual({ message: 'That password is incorrect.', showBillingLink: false });
  });

  it('falls back to a plain message when the request never reached the server', () => {
    const view = describeDeletionError(new TypeError('Failed to fetch'));
    expect(view.showBillingLink).toBe(false);
    expect(view.message).toMatch(/nothing was deleted/i);
  });
});
