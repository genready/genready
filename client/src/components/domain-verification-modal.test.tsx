import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { DomainVerificationModal } from './domain-verification-modal';

const verify = { mutate: vi.fn(), isPending: false, data: undefined as any };
vi.mock('../hooks/use-domains', () => ({ useVerifyDomain: () => verify }));
// Radix portals need a DOM; render the dialog content in place.
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: any) => (open ? <div role="dialog">{children}</div> : null),
  DialogContent: ({ children }: any) => <div>{children}</div>,
  DialogHeader: ({ children }: any) => <div>{children}</div>,
  DialogFooter: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
  DialogDescription: ({ children }: any) => <p>{children}</p>,
}));

const domain = (over: Record<string, unknown> = {}) =>
  ({
    id: 'd1',
    hostname: 'example.com',
    verificationStatus: 'unverified',
    verificationMethod: null,
    verificationToken: 'a'.repeat(64),
    ...over,
  }) as any;

const render = (d = domain()) =>
  renderToString(<DomainVerificationModal domain={d} open onClose={() => {}} />).replace(
    /<!-- -->/g,
    '',
  );

describe('DomainVerificationModal', () => {
  it('shows the methods and a Verify button while unverified', () => {
    verify.data = undefined;
    const html = render();
    expect(html).toContain('Verify example.com');
    expect(html).toContain('Verify now');
    expect(html).toContain('break-all');
    expect(html).toContain('aria-label="Copy Meta tag"');
  });

  // After a successful check the dialog kept an active "Verify now".
  it('switches to a success state with Done only once verified', () => {
    verify.data = { status: 'verified', detail: 'Found the TXT record.' };
    const html = render();
    expect(html).toContain('example.com is verified');
    expect(html).toContain('Done');
    expect(html).not.toContain('Verify now');
    expect(html).toContain('check it again every 7 days');
  });

  it('says how an already verified domain was verified', () => {
    verify.data = undefined;
    const html = render(domain({ verificationStatus: 'verified', verificationMethod: 'dns' }));
    expect(html).toContain('Verified with a DNS TXT record.');
    expect(html).toContain('Keep the TXT record in your DNS.');
    expect(html).not.toContain('Verify now');
  });

  it('says a Search Console verified site was verified with Google Search Console', () => {
    verify.data = undefined;
    const html = render(
      domain({ verificationStatus: 'verified', verificationMethod: 'search_console' }),
    );
    expect(html).toContain('Verified with Google Search Console.');
    expect(html).not.toContain('undefined');
  });

  it('says a plugin-verified site was verified by the WordPress plugin', () => {
    verify.data = undefined;
    const html = render(
      domain({ verificationStatus: 'verified', verificationMethod: 'wordpress' }),
    );
    expect(html).toContain('Verified with the GenReady WordPress plugin.');
    expect(html).toContain(
      'Keep the GenReady plugin active. It adds the meta tag to your homepage.',
    );
    expect(html).not.toContain('undefined');
  });

  it('shows what a failed check found', () => {
    verify.data = { status: 'failed', detail: 'No TXT records found on example.com.' };
    expect(render()).toContain('No TXT records found on example.com.');
  });
});
