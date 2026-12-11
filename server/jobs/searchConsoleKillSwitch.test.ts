import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * The SEARCH_CONSOLE_ENABLED kill switch with the real isSearchConsoleConfigured:
 * configured but switched off, the daily sync and the link refresh after a
 * domain is added do nothing. Any database use fails the test.
 */
const h = vi.hoisted(() => ({ touched: vi.fn() }));

vi.mock('../db', () => ({
  db: new Proxy(
    {},
    {
      get() {
        h.touched();
        throw new Error('the database must not be used while Search Console is off');
      },
    },
  ),
}));

import { resetSearchConsoleSyncState, tickSearchConsoleSync } from './searchConsoleSync';
import { refreshAfterDomainAdded } from '../services/searchConsole/connections';

const CONFIG = {
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  SEARCH_CONSOLE_TOKEN_KEY: 'a'.repeat(64),
};
const AFTER_FOUR = new Date('2026-12-11T05:00:00Z');

beforeEach(() => {
  Object.assign(process.env, CONFIG);
  delete process.env.SEARCH_CONSOLE_ENABLED;
  resetSearchConsoleSyncState();
  h.touched.mockReset();
});

afterEach(() => {
  for (const k of [...Object.keys(CONFIG), 'SEARCH_CONSOLE_ENABLED']) delete process.env[k];
});

describe('kill switch off (configured, SEARCH_CONSOLE_ENABLED unset)', () => {
  it('the daily sync tick does not run', async () => {
    const run = vi.fn();
    expect(await tickSearchConsoleSync(AFTER_FOUR, run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('the refresh after a domain is added does nothing', async () => {
    refreshAfterDomainAdded('user-1');
    await new Promise((r) => setTimeout(r, 0));
    expect(h.touched).not.toHaveBeenCalled();
  });

  it('switched on, the tick runs', async () => {
    process.env.SEARCH_CONSOLE_ENABLED = '1';
    const run = vi.fn().mockResolvedValue(undefined);
    expect(await tickSearchConsoleSync(AFTER_FOUR, run)).toBe(true);
    expect(run).toHaveBeenCalledOnce();
  });
});
