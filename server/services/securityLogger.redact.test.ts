import { describe, it, expect, vi } from 'vitest';

const h = vi.hoisted(() => ({ values: vi.fn() }));
vi.mock('../db', () => ({
  db: { insert: () => ({ values: h.values }) },
  pool: {},
}));

import { SecurityLogger } from './securityLogger';

const TOKEN = 'Zk3-_aB9'.repeat(5) + 'xyz';

describe('security logger', () => {
  it('stores the path and the metadata of an invite call without its token', async () => {
    h.values.mockResolvedValue(undefined);
    const logger = new SecurityLogger();
    await logger.log({
      eventType: 'rate_limit',
      severity: 'warning',
      requestMethod: 'POST',
      requestPath: `/api/ee/invites/${TOKEN}/signup`,
      metadata: { from: `https://genready.ai/invite/${TOKEN}` },
    } as never);
    await logger.flush();
    const [rows] = h.values.mock.calls[0];
    expect(rows[0].requestPath).toBe('/api/ee/invites/:token/signup');
    expect(JSON.stringify(rows)).not.toContain(TOKEN);
  });
});
