import { beforeEach, describe, expect, it, vi } from 'vitest';

const updates = vi.hoisted((): Record<string, unknown>[] => []);
vi.mock('../db', () => ({
  db: {
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values);
        return { where: async () => undefined };
      },
    }),
  },
}));

import { refundApiCredit } from '../services/apiKeyService';

beforeEach(() => {
  updates.length = 0;
});

// Both give the credit back, because only 200 to 299 count as used.
describe('the usage row of a scan that failed after its 202', () => {
  it('is 422 when the website refused or did not answer', async () => {
    await refundApiCredit(7, 'site');
    expect(updates).toEqual([{ statusCode: 422 }]);
  });

  it('is 500 when the failure is ours', async () => {
    await refundApiCredit(7, 'internal');
    expect(updates).toEqual([{ statusCode: 500 }]);
  });
});
