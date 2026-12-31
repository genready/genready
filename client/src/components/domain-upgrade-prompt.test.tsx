import { describe, it, expect, vi } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { DomainUpgradePrompt } from './domain-upgrade-prompt';

// Radix portals render nothing on the server; flatten the dialog so the
// prompt's links show up in the markup.
vi.mock('@/components/ui/dialog', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Dialog: Pass,
    DialogContent: Pass,
    DialogHeader: Pass,
    DialogTitle: Pass,
    DialogDescription: Pass,
  };
});

function renderAt(path: string, node: ReactNode): string {
  return renderToString(<Router ssrPath={path}>{node}</Router>);
}

function hrefsOf(html: string): string[] {
  return [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
}

describe('DomainUpgradePrompt', () => {
  // The public report page mounts it too.
  it.each(['/dashboard/domains', '/report/abc'])('on %s it links the pricing page', (path) => {
    const html = renderAt(path, <DomainUpgradePrompt open onOpenChange={() => {}} />);
    expect(hrefsOf(html)).toEqual(['/pricing']);
  });

  it('words the prompt for the plan and drops the pricing link on the top plan', () => {
    const text = (plan?: string) =>
      renderAt('/dashboard', <DomainUpgradePrompt open onOpenChange={() => {}} plan={plan} />);
    expect(text('free')).toContain('Your Free plan includes 1 site.');
    expect(text(undefined)).toContain('Your Free plan includes 1 site.');
    const pro = text('pro');
    expect(pro).toContain('Your Pro 3 sites plan is full.');
    expect(hrefsOf(pro)).toEqual(['/pricing']);
    const agency = text('agency');
    expect(agency).toContain('Your Agency 20 sites plan is full.');
    expect(hrefsOf(agency)).toEqual(['/pricing']);
    const top = text('agency50');
    expect(top).toContain('Your Agency 50 sites plan is full.');
    expect(top).toContain('support@genready.ai');
    expect(top).not.toContain('upgrade');
    expect(hrefsOf(top)).toEqual([]);
  });
});
