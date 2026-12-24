import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSelfHosted } from './mode';

describe('isSelfHosted', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['1', ' 1 '])('is on for %j', (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    expect(isSelfHosted()).toBe(true);
  });

  it.each([undefined, '', '0', 'true', 'yes', '11', '01'])('is off for %j', (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    expect(isSelfHosted()).toBe(false);
  });
});
