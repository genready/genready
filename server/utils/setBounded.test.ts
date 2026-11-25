import { describe, it, expect } from 'vitest';
import { setBounded } from './setBounded';

describe('setBounded', () => {
  it('drops the oldest entry when the map is full', () => {
    const m = new Map([
      ['a', 1],
      ['b', 2],
    ]);
    setBounded(m, 'c', 3, 2);
    expect([...m.keys()]).toEqual(['b', 'c']);
  });

  it('drops nothing when it replaces a key that is already there', () => {
    const m = new Map([
      ['a', 1],
      ['b', 2],
    ]);
    setBounded(m, 'a', 9, 2);
    expect(Object.fromEntries(m)).toEqual({ a: 9, b: 2 });
  });
});
