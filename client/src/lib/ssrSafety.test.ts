import { describe, it, expect } from 'vitest';

describe('SSR import safety', () => {
  it('has no DOM globals in this environment', () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');
  });

  it('imports the report page without touching browser globals at module scope', async () => {
    await expect(import('../pages/report')).resolves.toBeDefined();
  });

  it('imports the article page without touching browser globals at module scope', async () => {
    await expect(import('../pages/article')).resolves.toBeDefined();
  });

  it('returns a usable session id on the server without persisting it', async () => {
    const { getSessionId } = await import('./session');
    expect(getSessionId()).toMatch(/^[0-9a-f]{64}$/);
  });

  it('clearSessionId is a no-op on the server rather than a crash', async () => {
    const { clearSessionId } = await import('./session');
    expect(() => clearSessionId()).not.toThrow();
  });
});
