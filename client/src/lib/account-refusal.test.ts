import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountView } from '@shared/ee/agency';
import { ApiError, createQueryClient } from './queryClient';

const AUTH_KEY = ['/api/auth/user'];

const account = (over: Partial<AccountView> = {}): AccountView => ({
  role: 'member',
  plan: 'agency10',
  off: false,
  agencyName: 'Acme',
  clientId: null,
  clientName: null,
  ...over,
});
const refusal = (code: string, shape: 'flat' | 'envelope' = 'flat') =>
  new ApiError(
    403,
    shape === 'flat' ? { code, message: 'm' } : { error: { code, message: 'm' } },
    'm',
  );

function setup(cached?: AccountView) {
  const client = createQueryClient();
  if (cached) client.setQueryData(AUTH_KEY, { id: 'u1', account: cached });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  return { client, invalidate };
}
const failQuery = async (
  client: ReturnType<typeof createQueryClient>,
  error: unknown,
  key = ['/api/domains'],
) =>
  client
    .fetchQuery({
      queryKey: key,
      queryFn: () => {
        throw error;
      },
    })
    .catch(() => {});
const failMutation = async (client: ReturnType<typeof createQueryClient>, error: unknown) =>
  client
    .getMutationCache()
    .build(client, {
      mutationFn: async () => {
        throw error;
      },
    })
    .execute(undefined)
    .catch(() => {});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('a refusal of a paused seat or a client login', () => {
  it.each(['SEAT_SUSPENDED', 'CLIENT_ACCOUNT'])(
    'refreshes the account after a query is refused with %s',
    async (code) => {
      const { client, invalidate } = setup(account());
      await failQuery(client, refusal(code));
      expect(invalidate).toHaveBeenCalledWith({ queryKey: AUTH_KEY });
    },
  );

  it('reads the code from the { error: { code } } envelope too', async () => {
    const { client, invalidate } = setup(account());
    await failQuery(client, refusal('SEAT_SUSPENDED', 'envelope'));
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it('refreshes the account after a mutation is refused', async () => {
    const { client, invalidate } = setup(account());
    await failMutation(client, refusal('SEAT_SUSPENDED'));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: AUTH_KEY });
  });

  it('ignores other errors, other 403 codes and a status that is not 403', async () => {
    const { client, invalidate } = setup(account());
    await failQuery(client, refusal('OWNER_ONLY'));
    await failQuery(client, new ApiError(500, { code: 'SEAT_SUSPENDED' }, 'm'), ['/api/a']);
    await failQuery(client, new Error('network'), ['/api/b']);
    await failMutation(client, refusal('PLAN_REQUIRED'));
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('does not refresh again once the cached account is already paused or a client', async () => {
    const paused = setup(account({ off: true }));
    await failQuery(paused.client, refusal('SEAT_SUSPENDED'));
    expect(paused.invalidate).not.toHaveBeenCalled();
    const client = setup(account({ role: 'client' }));
    await failQuery(client.client, refusal('CLIENT_ACCOUNT'));
    expect(client.invalidate).not.toHaveBeenCalled();
  });

  it('never reacts to a failure of the account query itself', async () => {
    const { client, invalidate } = setup(account());
    await failQuery(client, refusal('SEAT_SUSPENDED'), AUTH_KEY);
    expect(invalidate).not.toHaveBeenCalled();
  });

  it('refreshes at most once in 5 seconds, then again later', async () => {
    const { client, invalidate } = setup(account());
    for (let i = 0; i < 6; i++) await failQuery(client, refusal('SEAT_SUSPENDED'), [`/api/q${i}`]);
    await failMutation(client, refusal('SEAT_SUSPENDED'));
    expect(invalidate).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-22T12:00:06Z'));
    await failQuery(client, refusal('SEAT_SUSPENDED'), ['/api/later']);
    expect(invalidate).toHaveBeenCalledTimes(2);
  });

  it('refreshes when no account is cached yet', async () => {
    const { client, invalidate } = setup();
    await failQuery(client, refusal('SEAT_SUSPENDED'));
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
