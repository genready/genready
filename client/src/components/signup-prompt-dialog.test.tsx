import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';

const trackEvent = vi.hoisted(() => vi.fn());
vi.mock('@/lib/analytics', () => ({ trackEvent }));
// renderToString never runs effects. Run them inline so the open event is seen.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, useEffect: (fn: () => void) => void fn() };
});
// Radix portals render nothing on the server; flatten the dialog so the
// body text shows up in the markup.
vi.mock('@/components/ui/dialog', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
      open ? <div>{children}</div> : null,
    DialogContent: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
    DialogDescription: Pass,
  };
});

import { SignupPromptDialog } from './signup-prompt-dialog';

function render(open: boolean, reason?: 'anon_daily_cap' | 'header_signup'): string {
  return renderToString(
    <Router ssrPath="/">
      <SignupPromptDialog open={open} onOpenChange={() => {}} reason={reason} />
    </Router>,
  ).replace(/<!-- -->/g, '');
}

describe('SignupPromptDialog', () => {
  beforeEach(() => trackEvent.mockClear());

  it('says what an account adds: 30 scans a day, not the checklist', () => {
    for (const reason of ['anon_daily_cap', 'header_signup'] as const) {
      const html = render(true, reason);
      expect(html).toContain('30</span> scans a day');
      expect(html).not.toMatch(/checklist|scores only/);
      expect(html).toContain('Looking for scans of a whole site?');
      expect(html).toContain('See plans');
    }
  });

  it('says that the free scans are used only when they are', () => {
    expect(render(true)).toContain('You have used your 3 free scans for today');
    expect(render(true, 'header_signup')).not.toContain('You have used');
  });

  it('sends signup_gate_shown with the reason when it opens', () => {
    render(true);
    expect(trackEvent).toHaveBeenCalledWith('signup_gate_shown', { reason: 'anon_daily_cap' });
  });

  it('sends the reason the caller gives', () => {
    render(true, 'header_signup');
    expect(trackEvent).toHaveBeenCalledWith('signup_gate_shown', { reason: 'header_signup' });
  });

  it('shows the unchecked marketing consent box', () => {
    const html = render(true);
    expect(html).toContain('Email me product news and offers from GenReady.');
    expect(html).toContain('type="checkbox"');
    expect(html).not.toContain('checked=""');
  });

  it('puts the consent box right above the Google button, before the email link', () => {
    const html = render(true);
    const box = html.indexOf('Email me product news and offers from GenReady.');
    const google = html.indexOf('Sign up with Google');
    const email = html.indexOf('register with email');
    expect(box).toBeGreaterThan(-1);
    expect(box).toBeLessThan(google);
    expect(google).toBeLessThan(email);
  });

  it('sends the email link to the register page, which has its own consent box', () => {
    const html = render(true);
    expect(html).toMatch(/href="\/auth\/register"[^>]*>register with email/);
    expect(html).not.toContain('href="/auth/login"');
  });

  it('sends nothing while it is closed', () => {
    render(false);
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
