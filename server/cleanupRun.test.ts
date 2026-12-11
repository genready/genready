import { describe, it, expect, vi } from 'vitest';

// The hourly cleanup must not stop when the Search Console purge fails (for
// example on a database without the Search Console tables).

const h = vi.hoisted(() => ({ execute: vi.fn(), deleteOldSecurityLogs: vi.fn() }));

vi.mock('./db', () => {
  // delete(t).where(p) is awaited as is, or with .returning().
  const where = () => Object.assign(Promise.resolve(), { returning: async () => [{ id: 'x' }] });
  return {
    pool: {},
    db: {
      delete: () => ({ where }),
      select: () => {
        throw new Error('relation "search_console_domain_links" does not exist');
      },
      execute: h.execute,
    },
  };
});
vi.mock('./storage', () => ({ storage: { deleteOldSecurityLogs: h.deleteOldSecurityLogs } }));

import { runCleanup } from './cleanup';

describe('runCleanup', () => {
  it('runs the rest of the cleanup when the Search Console purge throws', async () => {
    h.execute.mockReset().mockResolvedValue(undefined);
    h.deleteOldSecurityLogs.mockReset().mockResolvedValue(0);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await runCleanup();

    // The rate-limit purge comes after the Search Console purge.
    expect(h.execute).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('[cleanup] Removed 1 expired sessions'),
    );
    // Both Search Console steps fail on their own and neither stops the other.
    const warned = warn.mock.calls.flat().join(' ');
    expect(warned).toContain('Search Console history mark failed');
    expect(warned).toContain('Search Console history purge failed');
    warn.mockRestore();
    log.mockRestore();
  });
});
