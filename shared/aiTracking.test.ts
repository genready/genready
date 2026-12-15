import { describe, it, expect } from 'vitest';
import { AI_ENGINES, ENGINE_CREDITS } from './aiTracking';

describe('aiTracking constants', () => {
  it('one prompt on the 4 engines costs 18 credits', () => {
    expect(AI_ENGINES.reduce((n, e) => n + ENGINE_CREDITS[e], 0)).toBe(18);
  });
});
