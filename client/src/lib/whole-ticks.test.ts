import { describe, expect, it } from 'vitest';
import { wholeTicks } from './whole-ticks';

describe('the numbers on an axis that counts', () => {
  it.each([
    [1, [0, 1]],
    [2, [0, 1, 2]],
    [3, [0, 1, 2, 3]],
    [100, [0, 25, 50, 75, 100]],
  ])('for a highest value of %i has whole numbers, each once', (max, ticks) => {
    expect(wholeTicks(max)).toEqual(ticks);
  });
});
