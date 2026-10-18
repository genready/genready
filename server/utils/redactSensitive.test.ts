import { describe, it, expect } from 'vitest';
import { redactSensitive } from './redactSensitive';

describe('redactSensitive', () => {
  it('redacts the scan token of a WordPress scan answer', () => {
    expect(redactSensitive({ data: { scanId: 'abc', scanToken: 'x' } })).toEqual({
      data: { scanId: 'abc', scanToken: '[redacted]' },
    });
  });

  it('redacts known keys in any letter case, also inside arrays', () => {
    expect(redactSensitive([{ ApiKey: 'k', name: 'n' }, { nested: { PASSWORD: 'p' } }])).toEqual([
      { ApiKey: '[redacted]', name: 'n' },
      { nested: { PASSWORD: '[redacted]' } },
    ]);
  });

  it('keeps values that are not objects', () => {
    expect(redactSensitive('token')).toBe('token');
    expect(redactSensitive(null)).toBeNull();
  });
});
