import { describe, it, expect, vi } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router, Route } from 'wouter';
import type { FixFilesResponse } from '@shared/fixFiles';
import { FixFilesSection, ReportFixFiles } from './fix-files-section';
import { DomainFixFilesCard, DomainFixFilesView } from './domain-fix-files-card';

const { auth } = vi.hoisted(() => ({
  auth: { user: null as null | { id: string }, isLoading: false },
}));

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: () => undefined }) }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: auth.user, isLoading: auth.isLoading }),
}));

const ROBOTS_FILE = 'User-agent: GPTBot\nAllow: /';

function response(overrides: Partial<FixFilesResponse> = {}): FixFilesResponse {
  return {
    locked: true,
    files: [
      {
        kind: 'robots_txt',
        filename: 'robots.txt',
        contentType: 'text/plain',
        changed: true,
        unreadable: false,
        needsHumanInput: false,
        summary: ['Unblocks GPTBot'],
        notes: null,
        content: null,
      },
      {
        kind: 'jsonld',
        filename: 'jsonld.html',
        contentType: 'text/html',
        changed: false,
        unreadable: false,
        needsHumanInput: false,
        summary: ['This page already has complete Article markup. Nothing to change.'],
        notes: null,
        content: null,
      },
    ],
    llms: { available: false, reason: 'site_analysis', domainId: null },
    ...overrides,
  };
}

function proResponse(domainId: string | null = null): FixFilesResponse {
  const base = response();
  return {
    ...base,
    locked: false,
    files: [
      { ...base.files[0], content: ROBOTS_FILE, notes: ['Unblocked GPTBot.'] },
      base.files[1],
    ],
    llms: { ...base.llms, domainId },
  };
}

/** Renders at `path`, either top-level or inside the /dashboard nest. */
function render(node: ReactNode, path = '/report/abc'): string {
  return renderToString(
    <Router ssrPath={path}>
      <Route path="/dashboard" nest>
        {node}
      </Route>
      <Route path="/report/:id">{node}</Route>
    </Router>,
  );
}

function hrefsOf(html: string): string[] {
  return [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
}

describe('FixFilesSection', () => {
  it('shows an anonymous viewer the summary, a blurred file and a sign-up link', () => {
    const html = render(
      <FixFilesSection
        data={response()}
        isLoading={false}
        isError={false}
        isAuthenticated={false}
      />,
    );
    expect(html).toContain('Your fix files');
    expect(html).toContain('Unblocks GPTBot');
    expect(html).toContain('data-testid="fix-file-blur-robots_txt"');
    expect(html).toContain('Sign up to unlock');
    expect(hrefsOf(html).some((h) => h.startsWith('/auth/register'))).toBe(true);
    expect(html).not.toContain('data-testid="fix-file-content-robots_txt"');
  });

  it('asks a signed-in free viewer to upgrade', () => {
    const html = render(
      <FixFilesSection data={response()} isLoading={false} isError={false} isAuthenticated />,
    );
    expect(html).toContain('Upgrade to download');
    expect(hrefsOf(html)).toContain('/pricing');
  });

  it('gives a Pro viewer the file, notes and actions, and no call to action', () => {
    const html = render(
      <FixFilesSection data={proResponse()} isLoading={false} isError={false} isAuthenticated />,
    );
    expect(html).toContain('data-testid="fix-file-content-robots_txt"');
    expect(html).toContain('User-agent: GPTBot');
    expect(html).toContain('Download');
    expect(html).toContain('Copy');
    expect(html).not.toContain('Upgrade to download');
    expect(html).not.toContain('Sign up to unlock');
  });

  it('shows a file with nothing to change as a pill, with no blur and no buttons', () => {
    const html = render(
      <FixFilesSection
        data={response()}
        isLoading={false}
        isError={false}
        isAuthenticated={false}
      />,
    );
    expect(html).toContain('Nothing to change');
    expect(html).not.toContain('data-testid="fix-file-blur-jsonld"');
  });

  it('shows an unreadable robots.txt as its message alone, with no pill', () => {
    const base = proResponse();
    const message = "We couldn't read your robots.txt just now. Try again in a minute.";
    const data: FixFilesResponse = {
      ...base,
      files: [
        {
          ...base.files[0],
          changed: false,
          unreadable: true,
          summary: [message],
          notes: null,
          content: null,
        },
      ],
    };
    const html = render(
      <FixFilesSection data={data} isLoading={false} isError={false} isAuthenticated />,
    );
    expect(html).toContain('We couldn&#x27;t read your robots.txt just now.');
    expect(html).not.toContain('Nothing to change');
    expect(html).not.toContain('data-testid="fix-file-content-robots_txt"');
  });

  it('marks an unchanged file that still needs a look as "Review needed", not "Nothing to change"', () => {
    const base = response();
    const data: FixFilesResponse = {
      ...base,
      files: [
        {
          ...base.files[0],
          changed: false,
          needsHumanInput: true,
          summary: [
            'No site-wide AI crawler blocks to remove.',
            'Some rules still limit GPTBot. Review them yourself: they block specific paths or share a group with other crawlers.',
          ],
        },
      ],
    };
    const html = render(
      <FixFilesSection data={data} isLoading={false} isError={false} isAuthenticated={false} />,
    );
    expect(html).toContain('Review needed');
    expect(html).not.toContain('Nothing to change');
  });

  it('points a Pro viewer at their site report for llms.txt, from inside the dashboard too', () => {
    const DOMAIN = '22222222-2222-2222-2222-222222222222';
    const node = (
      <FixFilesSection
        data={proResponse(DOMAIN)}
        isLoading={false}
        isError={false}
        isAuthenticated
      />
    );
    expect(hrefsOf(render(node))).toContain(`/domains/${DOMAIN}`);
    const nested = hrefsOf(render(node, '/dashboard/report/abc'));
    expect(nested).toContain(`/domains/${DOMAIN}`);
    expect(nested).not.toContain(`/dashboard/domains/${DOMAIN}`);
  });

  it('sends a Pro viewer without that site to the domains page', () => {
    const html = render(
      <FixFilesSection
        data={proResponse(null)}
        isLoading={false}
        isError={false}
        isAuthenticated
      />,
    );
    expect(hrefsOf(html)).toContain('/domains');
  });

  it('explains to everyone else that llms.txt needs a site analysis', () => {
    const html = render(
      <FixFilesSection
        data={response()}
        isLoading={false}
        isError={false}
        isAuthenticated={false}
      />,
    );
    expect(html).toContain('llms.txt lists your most important pages');
  });

  it('labels the actions and makes the file reachable by keyboard', () => {
    const html = render(
      <FixFilesSection data={proResponse()} isLoading={false} isError={false} isAuthenticated />,
    );
    expect(html).toContain('aria-label="Copy robots.txt"');
    expect(html).toContain('aria-label="Download robots.txt"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="robots.txt contents"');
  });

  it('announces loading to screen readers', () => {
    const html = render(<FixFilesSection isLoading isError={false} isAuthenticated={false} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('Building your fix files');
  });

  it('keeps an error to one line', () => {
    const html = render(<FixFilesSection isLoading={false} isError isAuthenticated={false} />);
    // React escapes the apostrophe in server output.
    expect(html).toContain('We couldn&#x27;t build your fix files. Refresh to try again.');
  });
});

describe('DomainFixFilesView', () => {
  it('shows the robots file and asks for a site analysis when there is no run yet', () => {
    const pro = proResponse();
    const data: FixFilesResponse = {
      ...pro,
      files: [pro.files[0]],
      llms: { available: false, reason: 'no_run', domainId: 'd1' },
    };
    const html = render(<DomainFixFilesView data={data} isLoading={false} isError={false} />);
    expect(html).toContain('Run a site analysis to build your llms.txt.');
    expect(html).toContain('data-testid="fix-file-content-robots_txt"');
  });
});

describe('DomainFixFilesView loading', () => {
  it('announces loading to screen readers', () => {
    const html = render(<DomainFixFilesView isLoading isError={false} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('Building your fix files');
  });
});

describe('fix files query keys', () => {
  /** Renders a container and returns the keys of the queries it registered. */
  function keysAfterRender(node: ReactNode): unknown[][] {
    const client = new QueryClient();
    render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
    return client
      .getQueryCache()
      .getAll()
      .map((q) => q.queryKey as unknown[]);
  }

  it('keys the report files by viewer, so signing in does not show the locked copy', () => {
    auth.user = null;
    expect(
      keysAfterRender(<ReportFixFiles jobId="job-1" isAuthenticated={false} />),
    ).toContainEqual(['/api/report', 'job-1', 'fix-files', 'anon']);
    auth.user = { id: 'user-1' };
    expect(keysAfterRender(<ReportFixFiles jobId="job-1" isAuthenticated />)).toContainEqual([
      '/api/report',
      'job-1',
      'fix-files',
      'user-1',
    ]);
  });

  it('keys the domain files by viewer', () => {
    auth.user = { id: 'user-1' };
    expect(keysAfterRender(<DomainFixFilesCard domainId="d1" />)).toContainEqual([
      '/api/domains',
      'd1',
      'fix-files',
      'user-1',
    ]);
    auth.user = null;
  });

  /** The `enabled` option each registered query was built with. */
  function enabledAfterRender(node: ReactNode): unknown[] {
    const client = new QueryClient();
    render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
    return client
      .getQueryCache()
      .getAll()
      .map((q) => (q.options as { enabled?: unknown }).enabled);
  }

  it('waits for sign-in status before asking for files, so a page load fetches once', () => {
    auth.isLoading = true;
    expect(enabledAfterRender(<ReportFixFiles jobId="job-1" isAuthenticated={false} />)).toEqual([
      false,
    ]);
    expect(enabledAfterRender(<DomainFixFilesCard domainId="d1" />)).toEqual([false]);

    auth.isLoading = false;
    expect(enabledAfterRender(<ReportFixFiles jobId="job-1" isAuthenticated={false} />)).toEqual([
      true,
    ]);
    expect(enabledAfterRender(<DomainFixFilesCard domainId="d1" />)).toEqual([true]);
  });
});
