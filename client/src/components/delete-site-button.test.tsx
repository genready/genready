import { afterEach, describe, it, expect, vi } from 'vitest';
import { deleteSiteCopy } from './delete-site-button';

describe('deleteSiteCopy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [undefined, true],
    ['1', false],
  ])('with SELF_HOSTED=%s speaks about the verification: %s', (mode, has) => {
    vi.stubEnv('SELF_HOSTED', mode);
    const { description } = deleteSiteCopy('hdrobots.com');
    expect(/verif/.test(description)).toBe(has);
    expect(description).toMatch(/ You can add hdrobots\.com again later\b.*\.$/);
  });

  it('says what deleting removes and what it keeps before the user confirms', () => {
    const copy = deleteSiteCopy('hdrobots.com');

    expect(copy.title).toBe('Delete hdrobots.com?');
    expect(copy.description).toContain('frees a site slot on your plan');
    expect(copy.description).toContain('Reports for individual pages stay in your history');
  });
});
