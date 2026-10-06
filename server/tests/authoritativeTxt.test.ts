import { describe, it, expect, vi } from 'vitest';
import { resolveTxtAuthoritative, type TxtLookupDeps } from '../services/authoritativeTxt';

const enodata = () => Object.assign(new Error('queryTxt ENODATA'), { code: 'ENODATA' });
const timeout = () => Object.assign(new Error('queryTxt ETIMEOUT'), { code: 'ETIMEOUT' });

function deps(over: Partial<TxtLookupDeps> = {}): TxtLookupDeps {
  return {
    resolveNs: vi.fn(async (name: string) => {
      if (name === 'example.com') return ['ns1.cf.com', 'ns2.cf.com'];
      throw enodata();
    }),
    resolve4: vi.fn(async (host: string) => (host === 'ns1.cf.com' ? ['1.1.1.10'] : ['1.1.1.11'])),
    txtVia: vi.fn(() => vi.fn(async () => [['genready-verification=abc']])),
    fallback: vi.fn(async () => [['from-system-resolver']]),
    ...over,
  };
}

// Our resolver cached "no TXT record" for the zone's 1,800 s negative TTL
// after a user clicked Verify before adding the record, so a record public
// resolvers already saw stayed invisible to us for up to 30 minutes.
describe('resolveTxtAuthoritative', () => {
  it("asks the domain's own name servers", async () => {
    const d = deps();
    await expect(resolveTxtAuthoritative('example.com', d)).resolves.toEqual([
      ['genready-verification=abc'],
    ]);
    expect(d.txtVia).toHaveBeenCalledWith(['1.1.1.10', '1.1.1.11']);
    expect(d.fallback).not.toHaveBeenCalled();
  });

  it('walks up from a subdomain to the zone that has name servers', async () => {
    const d = deps();
    await resolveTxtAuthoritative('shop.example.com', d);
    expect(d.resolveNs).toHaveBeenCalledWith('shop.example.com');
    expect(d.resolveNs).toHaveBeenCalledWith('example.com');
    expect(d.txtVia).toHaveBeenCalled();
  });

  it("passes on the name servers' own no-record answer", async () => {
    const d = deps({ txtVia: vi.fn(() => vi.fn(async () => Promise.reject(enodata()))) });
    await expect(resolveTxtAuthoritative('example.com', d)).rejects.toMatchObject({
      code: 'ENODATA',
    });
    expect(d.fallback).not.toHaveBeenCalled();
  });

  it('falls back to the system resolver when the name servers cannot be reached', async () => {
    const d = deps({ txtVia: vi.fn(() => vi.fn(async () => Promise.reject(timeout()))) });
    await expect(resolveTxtAuthoritative('example.com', d)).resolves.toEqual([
      ['from-system-resolver'],
    ]);
  });

  it('falls back when no name server is found', async () => {
    const d = deps({ resolveNs: vi.fn(async () => Promise.reject(enodata())) });
    await expect(resolveTxtAuthoritative('example.com', d)).resolves.toEqual([
      ['from-system-resolver'],
    ]);
  });
});
