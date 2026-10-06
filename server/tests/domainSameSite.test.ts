import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));
import { findSameSite } from '../services/domainService';

// The add-site route accepted a hostname the account already had, so one
// site got several rows with split histories.
describe('findSameSite', () => {
  const existing = [{ id: 'd1', hostname: 'example.com' }];

  it('matches however the hostname was typed', () => {
    for (const input of ['example.com', 'https://WWW.Example.com/', 'www.example.com']) {
      expect(findSameSite(existing, input).match?.id).toBe('d1');
    }
  });

  it('treats a subdomain as a different site', () => {
    expect(findSameSite(existing, 'shop.example.com').match).toBeUndefined();
  });

  it('throws on an invalid hostname', () => {
    expect(() => findSameSite(existing, 'not a host')).toThrow();
  });
});
