import { describe, it, expect } from 'vitest';
import { withKeyLock } from './keyedLock';

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('withKeyLock', () => {
  it('runs calls with one key one after another', async () => {
    const log: string[] = [];
    const job = (name: string) => async () => {
      log.push(`${name} start`);
      await tick();
      log.push(`${name} end`);
    };
    await Promise.all([withKeyLock('k', job('a')), withKeyLock('k', job('b'))]);
    expect(log).toEqual(['a start', 'a end', 'b start', 'b end']);
  });

  it('runs the next call after a failed one', async () => {
    const failed = withKeyLock('k', async () => {
      throw new Error('x');
    });
    const next = withKeyLock('k', async () => 'ok');
    await expect(failed).rejects.toThrow('x');
    await expect(next).resolves.toBe('ok');
  });

  it('does not hold back other keys', async () => {
    const log: string[] = [];
    await Promise.all([
      withKeyLock('a', async () => {
        await tick();
        log.push('a');
      }),
      withKeyLock('b', async () => {
        log.push('b');
      }),
    ]);
    expect(log).toEqual(['b', 'a']);
  });
});
