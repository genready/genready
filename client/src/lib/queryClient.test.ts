import { describe, it, expect } from 'vitest';
import { createQueryClient } from './queryClient';

describe('createQueryClient', () => {
  it('returns a fresh instance every call', () => {
    expect(createQueryClient()).not.toBe(createQueryClient());
  });

  it('does not share cached data between instances', () => {
    const a = createQueryClient();
    const b = createQueryClient();
    a.setQueryData(['/api/articles', 'blog'], { articles: [{ slug: 'secret' }] });
    expect(b.getQueryData(['/api/articles', 'blog'])).toBeUndefined();
  });

  it('keeps the existing default options', () => {
    const defaults = createQueryClient().getDefaultOptions().queries;
    expect(defaults?.staleTime).toBe(Infinity);
    expect(defaults?.retry).toBe(false);
    expect(defaults?.refetchOnWindowFocus).toBe(false);
  });
});
