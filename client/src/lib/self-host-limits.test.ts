import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeAddDomainError } from './add-domain-errors';
import { deleteSiteCopy } from '@/components/delete-site-button';
import {
  describeFitDrops,
  describeOverCap,
  describeZeroSectionBudget,
  fitLabel,
} from './section-curation-utils';

// A self-hosted copy has no plan, but one analysis still has a limit of pages.
const texts = () => [
  describeOverCap(5200, 5000, true),
  describeZeroSectionBudget(5001, 5000),
  describeFitDrops([], ['/a']),
  fitLabel(),
  deleteSiteCopy('example.com').description,
];

beforeEach(() => vi.stubEnv('SELF_HOSTED', undefined));
afterEach(() => vi.unstubAllEnvs());

describe('the texts about the page limit of an analysis', () => {
  it('name the plan in the cloud', () => {
    for (const text of texts()) expect(text).toMatch(/\bplan\b/);
    expect(describeOverCap(60, 50, true)).toBe(
      '60 pages exceeds your plan limit of 50. Reduce a sample size, deselect a section, or fit everything to your plan automatically.',
    );
    expect(describeOverCap(60, 50, false)).toBe('60 pages exceeds your plan limit of 50.');
  });

  it('name no plan and no upgrade in a self-hosted copy', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    for (const text of texts()) expect(text).not.toMatch(/\bplan|upgrade/i);
    expect(describeOverCap(5200, 5000, true)).toContain('5,000');
    expect(describeZeroSectionBudget(5001, 5000)).toContain('5,000');
  });

  it('sends nobody to us because of a site of another account of the copy', () => {
    const text = () => describeAddDomainError('verified_elsewhere', 'selfhost').text;
    expect(text()).toContain('support@genready.ai');
    vi.stubEnv('SELF_HOSTED', '1');
    expect(text()).toBe('Another account on this server already has this site.');
  });
});
