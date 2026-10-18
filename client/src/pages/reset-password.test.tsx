import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@marsidev/react-turnstile', () => ({ Turnstile: () => null }));

import ResetPasswordPage from './reset-password';

const render = (search: string) =>
  renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <Router ssrPath="/reset-password" ssrSearch={search}>
        <ResetPasswordPage />
      </Router>
    </QueryClientProvider>,
  ).replace(/<!-- -->/g, '');

describe('Reset password page', () => {
  it('says "Set your password" for the link in the WordPress account email', () => {
    const html = render('token=abc&set=1');
    expect(html).toContain('Set your password');
    expect(html).toContain('Set password');
    expect(html).not.toContain('Reset Password');
  });

  it('keeps the reset words for a normal reset link', () => {
    const html = render('token=abc');
    expect(html).toContain('Reset Password');
    expect(html).not.toContain('Set your password');
  });
});
