import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router, Route } from 'wouter';
import type { AccountView } from '@shared/ee/agency';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SidebarClientsLink } from './sidebar-clients-link';

const view = (over: Partial<AccountView>): AccountView => ({
  role: 'owner',
  plan: 'agency10',
  off: false,
  agencyName: null,
  clientId: null,
  clientName: null,
  ...over,
});

function render(account: AccountView | null, variant: 'icon' | 'row' = 'icon'): string {
  return renderToString(
    <Router ssrPath="/domains">
      <TooltipProvider>
        <SidebarClientsLink account={account} variant={variant} />
      </TooltipProvider>
    </Router>,
  );
}

describe('SidebarClientsLink', () => {
  it('links to /clients for an Agency owner and an Agency member', () => {
    for (const role of ['owner', 'member'] as const) {
      const html = render(view({ role }));
      expect(html).toContain('href="/clients"');
      expect(html).toContain('aria-label="Clients"');
    }
  });

  it('shows the label in the row variant', () => {
    const html = render(view({}), 'row');
    expect(html).toContain('href="/clients"');
    expect(html).toContain('>Clients<');
  });

  it('renders nothing for Pro, Free, a client user and no account', () => {
    expect(render(view({ plan: 'pro3' }))).toBe('');
    expect(render(view({ plan: 'free' }))).toBe('');
    expect(render(view({ role: 'client' }))).toBe('');
    expect(render(null)).toBe('');
  });

  // Inside the /dashboard nest a plain href="/clients" resolves to /dashboard/clients,
  // which has no page. The link must open the top-level /clients.
  it('opens /clients, not /dashboard/clients, inside the dashboard nest', () => {
    for (const variant of ['icon', 'row'] as const) {
      const html = renderToString(
        <Router ssrPath="/dashboard/domains">
          <Route path="/dashboard" nest>
            <TooltipProvider>
              <SidebarClientsLink account={view({})} variant={variant} />
            </TooltipProvider>
          </Route>
        </Router>,
      );
      expect(html).toContain('href="/clients"');
      expect(html).not.toContain('/dashboard/clients');
    }
  });
});
