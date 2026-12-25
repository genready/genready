import { afterEach, describe, expect, it, vi } from 'vitest';
import { announceMode, isSelfHosted, isSignupOpen } from './mode';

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

describe('isSignupOpen', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([undefined, '0', '1'])('is always open in the cloud (SIGNUP_OPEN=%j)', (value) => {
    vi.stubEnv('SELF_HOSTED', '0');
    vi.stubEnv('SIGNUP_OPEN', value);
    expect(isSignupOpen()).toBe(true);
  });

  it.each([
    ['1', true],
    [' 1 ', true],
    ['0', false],
    ['true', false],
    ['', false],
    [undefined, false],
  ])('in a self-hosted copy, SIGNUP_OPEN=%j gives %s', (value, open) => {
    vi.stubEnv('SELF_HOSTED', '1');
    vi.stubEnv('SIGNUP_OPEN', value);
    expect(isSignupOpen()).toBe(open);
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
