import { describe, it, expect, vi } from 'vitest';

// The hourly cleanup must not stop when the Search Console purge fails (for
// example on a database without the Search Console tables).

const h = vi.hoisted(() => ({
  execute: vi.fn(),
  deleteOldSecurityLogs: vi.fn(),
  select: vi.fn(),
  deleteCalls: vi.fn(),
}));

vi.mock('./db', () => {
  // delete(t).where(p) is awaited as is, or with .returning().
  const where = () => Object.assign(Promise.resolve(), { returning: async () => [{ id: 'x' }] });
  return {
    pool: {},
    db: {
      delete: () => {
        h.deleteCalls();
        return { where };
      },
      select: h.select,
      execute: h.execute,
    },
  };
});
vi.mock('./storage', () => ({ storage: { deleteOldSecurityLogs: h.deleteOldSecurityLogs } }));

import { runCleanup } from './cleanup';

const missingTable = () => {
  throw new Error('relation "search_console_domain_links" does not exist');
};
/** A select chain that answers with no rows. */
const noRows = () => {
  const chain: Record<string, unknown> = {
    from: () => chain,
    innerJoin: () => chain,
    where: () => chain,
    then: (resolve: (v: unknown[]) => void) => resolve([]),
  };
  return chain;
};

function arrange() {
  h.execute.mockReset().mockResolvedValue(undefined);
  h.deleteOldSecurityLogs.mockReset().mockResolvedValue(0);
  h.select.mockReset();
  h.deleteCalls.mockReset();
  return {
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    log: vi.spyOn(console, 'log').mockImplementation(() => {}),
  };
}

describe('runCleanup', () => {
  it('skips the purge and runs the rest of the cleanup when the plan pass throws', async () => {
    const { warn, log } = arrange();
    h.select.mockImplementation(missingTable);

    await runCleanup();

    // Only the plan pass read the links: the purge never started.
    expect(h.select).toHaveBeenCalledTimes(1);
    // The delete calls are the sessions, reset tokens and analytics events. No daily-row delete.
    expect(h.deleteCalls).toHaveBeenCalledTimes(3);
    // The rate-limit purge comes after the Search Console steps.
    expect(h.execute).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('[cleanup] Removed 1 expired sessions'),
    );
    const warned = warn.mock.calls.flat().join(' ');
    expect(warned).toContain('Search Console history mark failed');
    expect(warned).toContain('Search Console history purge skipped');
    expect(warned).not.toContain('Search Console history purge failed');
    warn.mockRestore();
    log.mockRestore();
  });

  it('runs the purge when the plan pass works, and a purge failure stops nothing else', async () => {
    const { warn, log } = arrange();
    h.select.mockImplementationOnce(noRows).mockImplementationOnce(missingTable);

    await runCleanup();

    expect(h.select).toHaveBeenCalledTimes(2);
    expect(h.execute).toHaveBeenCalledTimes(1);
    const warned = warn.mock.calls.flat().join(' ');
    expect(warned).not.toContain('history mark failed');
    expect(warned).not.toContain('purge skipped');
    expect(warned).toContain('Search Console history purge failed');
    warn.mockRestore();
    log.mockRestore();
  });
});
