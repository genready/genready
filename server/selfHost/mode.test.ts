import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { selfHostFromEnv } from '@shared/selfHost';
import { announceMode, isSelfHosted, isSignupOpen, readFirstAccount } from './mode';

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('../db', () => ({ db: { execute } }));

describe('isSelfHosted', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is on only for 1, also for the address', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    expect(isSelfHosted()).toBe(true);
    expect(selfHostFromEnv()).not.toBeNull();
  });

  it.each([undefined, '', '0', 'true', 'yes', '11', '01', ' 1', '1 '])('is off for %j', (value) => {
    vi.stubEnv('SELF_HOSTED', value);
    expect(isSelfHosted()).toBe(false);
    expect(selfHostFromEnv()).toBeNull();
  });
});

describe('isSignupOpen', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue({ rows: [{ found: true }] });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([undefined, '0', '1'])(
    'is always open in the cloud, without a query (SIGNUP_OPEN=%j)',
    async (value) => {
      vi.stubEnv('SELF_HOSTED', '0');
      vi.stubEnv('SIGNUP_OPEN', value);
      expect(await isSignupOpen()).toBe(true);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['1', true],
    [' 1 ', true],
    ['0', false],
    ['true', false],
    ['', false],
    [undefined, false],
  ])('in a self-hosted copy with an account, SIGNUP_OPEN=%j gives %s', async (value, open) => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', value);
    expect(await isSignupOpen()).toBe(open);
  });

  it('is open in a self-hosted copy without an account', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', '0');
    execute.mockResolvedValue({ rows: [{ found: false }] });
    expect(await isSignupOpen()).toBe(true);
  });

  it('is closed when the database does not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', '0');
    execute.mockRejectedValue(new Error('down'));
    expect(await isSignupOpen()).toBe(false);
  });
});

describe('readFirstAccount', () => {
  beforeEach(() => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', '1');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    [false, true],
    [true, false],
  ])('with an account: %s gives %s, whatever SIGNUP_OPEN says', async (found, first) => {
    execute.mockReset().mockResolvedValue({ rows: [{ found }] });
    expect(await readFirstAccount()).toBe(first);
  });

  it('throws when the database does not answer', async () => {
    execute.mockReset().mockRejectedValue(new Error('down'));
    await expect(readFirstAccount()).rejects.toThrow('down');
  });
});

describe('announceMode', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('names the mode in the log of a self-hosted copy', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    const log = vi.fn();
    announceMode(log);
    expect(log.mock.calls).toEqual([['Mode: self-hosted (SELF_HOSTED=1)']]);
  });

  it('adds no line to the log of the cloud', () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const log = vi.fn();
    announceMode(log);
    expect(log).not.toHaveBeenCalled();
  });
});
