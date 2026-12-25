import { afterEach, describe, expect, it, vi } from 'vitest';

// The start warns about each paid plan without a Polar product. A self-hosted
// copy sells nothing, so there it must be silent.

vi.mock('@polar-sh/sdk', () => ({ Polar: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function polarLines(selfHosted: string): Promise<string[]> {
  const { missingPaidProductEnvVars } = await import('../services/polarService');
  for (const name of missingPaidProductEnvVars({})) vi.stubEnv(name, '');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('SELF_HOSTED', selfHosted);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.resetModules();
  await import('../services/polarService');
  return warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('not set'));
}

describe('the missing Polar products in the start log', () => {
  it('are named one by one in the cloud', async () => {
    const lines = await polarLines('0');
    expect(lines).toHaveLength(12);
    expect(lines[0]).toContain('[Polar] POLAR_PRO1_MONTH_PRODUCT_ID is not set');
  });

  it('are not named in a self-hosted copy', async () => {
    expect(await polarLines('1')).toEqual([]);
  });
});
