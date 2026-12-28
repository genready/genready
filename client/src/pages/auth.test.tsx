import { describe, it, expect, vi, beforeAll } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { registerUserSchema } from '@shared/schemas/auth';

vi.mock('@marsidev/react-turnstile', () => ({ Turnstile: () => null }));

let html = '';

async function renderAuth(pathname: string): Promise<string> {
  vi.stubGlobal('window', { location: { search: '', pathname } });
  const { default: AuthPage } = await import('./auth');
  const page = renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <Router ssrPath={pathname}>
        <AuthPage />
      </Router>
    </QueryClientProvider>,
  );
  vi.unstubAllGlobals();
  return page;
}

beforeAll(async () => {
  html = await renderAuth('/auth/register');
});

// 2026-12-07: the box sat above "Sign up with Google", so a person who
// registered with email scrolled past it and never saw it. It now sits
// directly above "Create Account". Google sign-up reads the same box.
describe('register page marketing consent box', () => {
  it('sits after the password field and directly before Create Account', () => {
    const box = html.indexOf('data-testid="checkbox-marketing-consent"');
    const password = html.indexOf('data-testid="input-register-password"');
    const google = html.indexOf('Sign up with Google');
    const submit = html.indexOf('data-testid="button-register"');
    expect(box).toBeGreaterThan(-1);
    expect(box).toBeGreaterThan(google);
    expect(box).toBeGreaterThan(password);
    expect(submit).toBeGreaterThan(box);
  });

  it('appears once, so one choice covers both sign-up options', () => {
    expect(html.split('data-testid="checkbox-marketing-consent"').length - 1).toBe(1);
  });
});

/** The attributes of the button with this test id. */
const buttonTag = (page: string, id: string) =>
  page.match(new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`))?.[0] ?? '';

describe('the main button of the page', () => {
  it('creates the account, and the sign-up with Google is an outline button', () => {
    expect(buttonTag(html, 'button-register')).toContain('bg-primary');
    expect(html.match(/<button[^>]*\bbg-primary\b/g)).toHaveLength(1);
  });

  it('signs in on the sign-in page', async () => {
    const login = await renderAuth('/auth/login');
    expect(buttonTag(login, 'button-login')).toContain('bg-primary');
    expect(login.match(/<button[^>]*\bbg-primary\b/g)).toHaveLength(1);
  });
});

describe('register page password hint', () => {
  it('names each part of the rule', () => {
    const hint = html.match(/<p[^>]*>(Must be at least 8[^<]*)<\/p>/)?.[1] ?? '';
    const { error } = registerUserSchema.shape.password.safeParse('');
    // "Password must contain at least one number" gives "number".
    const parts = error!.issues.map(({ message }) =>
      message.replace(/^Password must (be|contain at least one) /, ''),
    );
    expect(parts).toHaveLength(5);
    for (const part of parts) expect(hint).toContain(part);
  });
});
