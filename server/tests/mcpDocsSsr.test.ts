/**
 * /docs/mcp is server-rendered (server/ssr/routes.ts), so the page and the
 * components it pulls in must render without a browser. Renders through the
 * production SSR entry, the same way server/ssr/entryServer.test.ts does.
 */
import { describe, it, expect, vi } from 'vitest';
vi.mock('../db', () => ({ db: {}, pool: {} }));

describe('/docs/mcp server render', () => {
  it('renders the remote setup, the full tool reference and the checklist sample', async () => {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');

    const html = await render('/docs/mcp', createQueryClient());

    expect(html).toContain('https://genready.ai/mcp');
    expect(html).toContain('get_fix_plan');
    expect(html).toContain('list_domains');
    expect(html).toContain('Fix checklist');
  });
});
