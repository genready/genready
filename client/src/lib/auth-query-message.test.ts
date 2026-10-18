import { describe, it, expect } from 'vitest';
import { authQueryMessage } from './auth-query-message';
import { SET_PASSWORD_FIRST_MESSAGE } from '@shared/wpOnboarding';

describe('authQueryMessage', () => {
  it('gives the set-password text for ?error=set_password', () => {
    expect(authQueryMessage('?error=set_password')).toBe(SET_PASSWORD_FIRST_MESSAGE);
    expect(authQueryMessage('?returnTo=%2Fdashboard&error=set_password')).toBe(
      SET_PASSWORD_FIRST_MESSAGE,
    );
  });

  it('gives nothing for any other query', () => {
    expect(authQueryMessage('')).toBeNull();
    expect(authQueryMessage('?error=other')).toBeNull();
  });
});
