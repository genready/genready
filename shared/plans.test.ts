import { describe, expect, it } from 'vitest';
import { getPlanLabel, planFamilyLabel, PLANS } from './plans';

describe('planFamilyLabel', () => {
  it('gives the label that every plan of the family shares', () => {
    expect(planFamilyLabel('agency')).toBe('Agency');
    expect(planFamilyLabel('pro')).toBe('Pro');
    for (const [key, config] of Object.entries(PLANS)) {
      if (config.family === 'agency' || config.family === 'pro') {
        expect(getPlanLabel(key), key).toBe(planFamilyLabel(config.family));
      }
    }
  });
});
