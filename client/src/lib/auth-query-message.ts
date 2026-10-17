import { SET_PASSWORD_FIRST_MESSAGE } from '@shared/wpOnboarding';

/** The message for a query that the server puts on /auth/login, or null. */
export function authQueryMessage(search: string): string | null {
  return new URLSearchParams(search).get('error') === 'set_password'
    ? SET_PASSWORD_FIRST_MESSAGE
    : null;
}
