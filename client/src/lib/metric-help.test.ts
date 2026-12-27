import { describe, it, expect } from 'vitest';
import { metricHelpContent } from './metric-help';
import { PASS_SCORE, FAIR_SCORE } from '@shared/scoreBands';

describe('Site Health Score help', () => {
  const extra = metricHelpContent['Site Health Score'].extra ?? '';

  // The help once gave an 80/60/40 scale with a "Poor" label, after the
  // report had moved to one 85/50 scale (shared/scoreBands.ts).
  it('states the same Pass/Fair/Fail scale as the report', () => {
    expect(extra).toContain(`${PASS_SCORE} and above shows green with the label Pass`);
    expect(extra).toContain(`${FAIR_SCORE} to ${PASS_SCORE - 1} shows amber with the label Fair`);
    expect(extra).toContain(`below ${FAIR_SCORE} shows red with the label Fail`);
  });

  it('says that a page without a result does not count', () => {
    expect(extra).toContain('A page that we could not scan does not count in the score.');
  });

  it('names no label the report does not use', () => {
    expect(extra).not.toMatch(/\bPoor\b/);
    expect(extra).not.toContain('80+');
  });
});
